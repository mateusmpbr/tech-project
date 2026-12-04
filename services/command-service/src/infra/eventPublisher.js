'use strict';
const { Kafka, Partitioners, logLevel } = require('kafkajs');
const { logger } = require('@tech/shared');

/**
 * Publica eventos de domínio no Kafka (tópico "orders.events").
 *
 * - key = aggregateId -> todos os eventos de um pedido caem na mesma partição,
 *   preservando a ordem para o projector.
 * - idempotent producer -> sem duplicatas em retries do broker.
 * - O contexto de trace (W3C traceparent) é injetado nos headers
 *   automaticamente pela instrumentação KafkaJS do OpenTelemetry.
 *
 * Observação: em produção use o padrão Transactional Outbox para garantir
 * atomicidade entre "gravar no Event Store" e "publicar no Kafka".
 */
class KafkaEventPublisher {
  constructor({ brokers, clientId, topic }) {
    this.topic = topic;
    this.kafka = new Kafka({ clientId, brokers, logLevel: logLevel.WARN });
    this.producer = this.kafka.producer({
      idempotent: true,
      maxInFlightRequests: 1,
      createPartitioner: Partitioners.DefaultPartitioner,
    });
  }

  async connect() {
    const admin = this.kafka.admin();
    await admin.connect();
    try {
      await admin.createTopics({
        waitForLeaders: true,
        topics: [{ topic: this.topic, numPartitions: 3, replicationFactor: 1 }],
      });
    } finally {
      await admin.disconnect();
    }
    await this.producer.connect();
    logger.info({ topic: this.topic }, 'Kafka producer conectado');
  }

  async publish(events) {
    if (events.length === 0) return;
    await this.producer.send({
      topic: this.topic,
      messages: events.map((e) => ({
        key: e.aggregateId,
        value: JSON.stringify(e),
        headers: { 'event-type': e.type, 'event-id': e.eventId },
      })),
    });
  }

  async disconnect() {
    await this.producer.disconnect();
  }
}

module.exports = { KafkaEventPublisher };
