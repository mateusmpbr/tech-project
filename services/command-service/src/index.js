'use strict';
const { MongoClient } = require('mongodb');
const { logger, requireEnv, onShutdown } = require('@tech/shared');
const { MongoEventStore } = require('./infra/eventStore');
const { KafkaEventPublisher } = require('./infra/eventPublisher');
const { CommandHandler } = require('./commandHandler');
const { createGrpcServer } = require('./grpc/server');

async function main() {
  const mongo = new MongoClient(requireEnv('MONGO_URL', 'mongodb://localhost:27017'));
  await mongo.connect();
  const eventStore = new MongoEventStore(mongo.db(process.env.MONGO_WRITE_DB || 'orders_write'));
  await eventStore.init();

  const publisher = new KafkaEventPublisher({
    brokers: requireEnv('KAFKA_BROKERS', 'localhost:9094').split(','),
    clientId: 'command-service',
    topic: process.env.KAFKA_TOPIC || 'orders.events',
  });
  await publisher.connect();

  const handler = new CommandHandler({ eventStore, publisher });
  const server = createGrpcServer(handler);
  await server.start(Number(process.env.GRPC_PORT || 50051));

  onShutdown(async () => {
    await server.stop();
    await publisher.disconnect();
    await mongo.close();
  });
}

main().catch((err) => {
  logger.fatal({ err }, 'Falha ao iniciar command-service');
  process.exit(1);
});
