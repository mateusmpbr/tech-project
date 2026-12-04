'use strict';
const amqp = require('amqplib');
const { logger, meter, tracer, requireEnv, onShutdown } = require('@tech/shared');

const EXCHANGE = process.env.RABBITMQ_EXCHANGE || 'notifications';
const QUEUE = process.env.RABBITMQ_QUEUE || 'notifications.email';
const DLX = `${EXCHANGE}.dlx`;
const DLQ = `${QUEUE}.dlq`;

const sent = meter.createCounter('notifications.sent', { description: 'Notificações enviadas por template' });
const failed = meter.createCounter('notifications.failed', { description: 'Notificações enviadas para a DLQ' });

/** Simula o envio de e-mail (troque por SES/SendGrid/etc). */
async function sendEmail(notification) {
  return tracer.startActiveSpan('email.send', async (span) => {
    span.setAttribute('notification.template', notification.template);
    span.setAttribute('order.id', notification.orderId);
    try {
      await new Promise((r) => setTimeout(r, 20 + Math.random() * 80));
      // Falha simulada para demonstrar a DLQ (configurável).
      if (Math.random() < Number(process.env.SIMULATED_FAILURE_RATE || 0)) {
        throw new Error('Falha simulada no provedor de e-mail');
      }
    } catch (err) {
      span.recordException(err);
      span.setStatus({ code: 2, message: err.message });
      throw err;
    } finally {
      span.end();
    }
  });
}

async function main() {
  const conn = await amqp.connect(requireEnv('RABBITMQ_URL', 'amqp://guest:guest@localhost:5672'));
  const channel = await conn.createChannel();

  // Topologia: exchange topic -> fila de e-mail; rejeitadas vão para a DLQ.
  await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
  await channel.assertExchange(DLX, 'fanout', { durable: true });
  await channel.assertQueue(DLQ, { durable: true });
  await channel.bindQueue(DLQ, DLX, '');
  await channel.assertQueue(QUEUE, {
    durable: true,
    arguments: { 'x-queue-type': 'quorum', 'x-dead-letter-exchange': DLX, 'x-delivery-limit': 3 },
  });
  await channel.bindQueue(QUEUE, EXCHANGE, 'order.*');
  await channel.prefetch(10);

  await channel.consume(QUEUE, async (msg) => {
    if (!msg) return;
    const notification = JSON.parse(msg.content.toString());
    const log = logger.child({ orderId: notification.orderId, template: notification.template });
    try {
      await sendEmail(notification);
      sent.add(1, { template: notification.template });
      log.info({ customerId: notification.customerId }, 'E-mail enviado');
      channel.ack(msg);
    } catch (err) {
      failed.add(1, { template: notification.template });
      log.warn({ err }, 'Falha ao enviar e-mail, devolvendo à fila');
      // Quorum queue + x-delivery-limit: após 3 tentativas vai para a DLQ.
      channel.nack(msg, false, true);
    }
  });

  logger.info({ queue: QUEUE }, 'Notification service consumindo do RabbitMQ');

  onShutdown(async () => {
    await channel.close();
    await conn.close();
  });
}

main().catch((err) => {
  logger.fatal({ err }, 'Falha ao iniciar notification-service');
  process.exit(1);
});
