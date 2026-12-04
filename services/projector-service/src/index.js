'use strict';
const { Kafka, logLevel } = require('kafkajs');
const amqp = require('amqplib');
const { MongoClient } = require('mongodb');
const { logger, meter, requireEnv, onShutdown } = require('@tech/shared');
const { project, toNotification } = require('./projection');

const processed = meter.createCounter('projector.events.processed', {
  description: 'Eventos consumidos do Kafka, por tipo e resultado',
});
const lag = meter.createHistogram('projector.event.lag', {
  description: 'Tempo entre o evento ocorrer e ser projetado (consistência eventual)',
  unit: 's',
});

const EXCHANGE = process.env.RABBITMQ_EXCHANGE || 'notifications';

async function main() {
  // --- MongoDB (read model) ---
  const mongo = new MongoClient(requireEnv('MONGO_URL', 'mongodb://localhost:27017'));
  await mongo.connect();
  const views = mongo.db(process.env.MONGO_READ_DB || 'orders_read').collection('orders_view');
  await views.createIndex({ customerId: 1, createdAt: -1 });
  await views.createIndex({ status: 1 });

  // --- RabbitMQ (notificações) ---
  const amqpConn = await amqp.connect(requireEnv('RABBITMQ_URL', 'amqp://guest:guest@localhost:5672'));
  const channel = await amqpConn.createConfirmChannel();
  await channel.assertExchange(EXCHANGE, 'topic', { durable: true });

  // --- Kafka (eventos de domínio) ---
  const kafka = new Kafka({
    clientId: 'projector-service',
    brokers: requireEnv('KAFKA_BROKERS', 'localhost:9094').split(','),
    logLevel: logLevel.WARN,
  });
  const consumer = kafka.consumer({ groupId: process.env.KAFKA_GROUP_ID || 'orders-projector' });
  await consumer.connect();
  await consumer.subscribe({ topic: process.env.KAFKA_TOPIC || 'orders.events', fromBeginning: true });

  await consumer.run({
    // eachMessage: o offset só é commitado se o handler concluir sem erro.
    eachMessage: async ({ message, partition }) => {
      const event = JSON.parse(message.value.toString());
      const log = logger.child({ orderId: event.aggregateId, eventType: event.type, version: event.version, partition });

      const current = await views.findOne({ _id: event.aggregateId });
      const result = project(current, event);

      if (result.action === 'skip') {
        processed.add(1, { event_type: event.type, result: 'duplicate' });
        log.debug('Evento já projetado, ignorando');
        return;
      }

      // Atualização condicional na versão anterior = concorrência otimista também no read model.
      const filter = { _id: event.aggregateId, version: current ? current.version : { $exists: false } };
      const write = await views.replaceOne(filter, result.view, { upsert: !current });
      if (write.matchedCount === 0 && write.upsertedCount === 0) {
        // Outra instância alterou a view no meio do caminho: lança para o Kafka reentregar.
        throw new Error(`View do pedido ${event.aggregateId} mudou durante a projeção`);
      }

      const notification = toNotification(event, result.view);
      if (notification) {
        channel.publish(EXCHANGE, notification.routingKey, Buffer.from(JSON.stringify(notification.message)), {
          persistent: true,
          contentType: 'application/json',
          messageId: notification.message.notificationId,
        });
        await channel.waitForConfirms();
      }

      processed.add(1, { event_type: event.type, result: 'applied' });
      lag.record((Date.now() - Date.parse(event.occurredAt)) / 1000, { event_type: event.type });
      log.info('Evento projetado no read model');
    },
  });

  logger.info('Projector consumindo eventos do Kafka');

  onShutdown(async () => {
    await consumer.disconnect();
    await channel.close();
    await amqpConn.close();
    await mongo.close();
  });
}

main().catch((err) => {
  logger.fatal({ err }, 'Falha ao iniciar projector-service');
  process.exit(1);
});
