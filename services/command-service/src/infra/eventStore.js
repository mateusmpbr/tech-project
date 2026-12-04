'use strict';
const { randomUUID } = require('node:crypto');

class ConcurrencyError extends Error {
  constructor(aggregateId, expectedVersion) {
    super(`Conflito de concorrência no aggregate ${aggregateId} (versão esperada ${expectedVersion})`);
    this.name = 'ConcurrencyError';
  }
}

/**
 * Event Store sobre MongoDB.
 *
 * Coleção "events": um documento por evento. O índice único
 * (aggregateId, version) garante controle de concorrência otimista:
 * dois comandos simultâneos no mesmo pedido não conseguem gravar a
 * mesma versão — o segundo recebe ConcurrencyError (gRPC ABORTED).
 */
class MongoEventStore {
  constructor(db) {
    this.collection = db.collection('events');
  }

  async init() {
    await this.collection.createIndex({ aggregateId: 1, version: 1 }, { unique: true });
    await this.collection.createIndex({ occurredAt: 1 });
  }

  async load(aggregateId) {
    return this.collection
      .find({ aggregateId }, { projection: { _id: 0 } })
      .sort({ version: 1 })
      .toArray();
  }

  /**
   * Grava os novos eventos a partir de expectedVersion + 1.
   * Retorna os eventos enriquecidos (id, versão, timestamp) prontos para publicação.
   */
  async append(aggregateId, expectedVersion, events, metadata = {}) {
    const now = new Date().toISOString();
    const docs = events.map((event, idx) => ({
      eventId: randomUUID(),
      aggregateId,
      aggregateType: 'Order',
      version: expectedVersion + idx + 1,
      type: event.type,
      data: event.data,
      occurredAt: now,
      metadata,
    }));

    try {
      await this.collection.insertMany(docs.map((d) => ({ ...d })), { ordered: true });
    } catch (err) {
      if (err && err.code === 11000) throw new ConcurrencyError(aggregateId, expectedVersion);
      throw err;
    }
    return docs;
  }
}

module.exports = { MongoEventStore, ConcurrencyError };
