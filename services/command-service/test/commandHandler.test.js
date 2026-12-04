'use strict';
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { CommandHandler } = require('../src/commandHandler');
const { ConcurrencyError } = require('../src/infra/eventStore');

/** Event Store em memória com a mesma semântica de concorrência do Mongo. */
class InMemoryEventStore {
  constructor() {
    this.events = [];
  }
  async load(id) {
    return this.events.filter((e) => e.aggregateId === id).sort((a, b) => a.version - b.version);
  }
  async append(id, expectedVersion, events) {
    const current = this.events.filter((e) => e.aggregateId === id).length;
    if (current !== expectedVersion) throw new ConcurrencyError(id, expectedVersion);
    const docs = events.map((e, i) => ({ ...e, aggregateId: id, version: expectedVersion + i + 1, eventId: `${id}-${expectedVersion + i + 1}` }));
    this.events.push(...docs);
    return docs;
  }
}

describe('CommandHandler', () => {
  let store;
  let published;
  let handler;

  beforeEach(() => {
    store = new InMemoryEventStore();
    published = [];
    handler = new CommandHandler({ eventStore: store, publisher: { publish: async (e) => published.push(...e) } });
  });

  it('executa o fluxo completo e publica eventos versionados', async () => {
    const created = await handler.execute({
      type: 'CreateOrder',
      customerId: 'c-9',
      items: [{ sku: 'A', quantity: 1, unitPrice: 10 }],
    });
    assert.ok(created.id);
    assert.equal(created.version, 1);

    const paid = await handler.execute({ type: 'PayOrder', orderId: created.id });
    assert.equal(paid.status, 'PAID');
    assert.equal(paid.version, 2);

    assert.deepEqual(
      published.map((e) => [e.type, e.version]),
      [
        ['OrderCreated', 1],
        ['OrderPaid', 2],
      ],
    );
  });

  it('não publica nada quando o domínio rejeita o comando', async () => {
    await assert.rejects(handler.execute({ type: 'PayOrder', orderId: 'inexistente' }), { name: 'DomainError' });
    assert.equal(published.length, 0);
  });

  it('propaga erro de concorrência', async () => {
    const created = await handler.execute({
      type: 'CreateOrder',
      customerId: 'c',
      items: [{ sku: 'A', quantity: 1, unitPrice: 1 }],
    });
    const original = store.load.bind(store);
    store.load = async (id) => (await original(id)).slice(0, 0); // simula leitura desatualizada
    await assert.rejects(
      handler.execute({ type: 'CreateOrder', orderId: created.id, customerId: 'c', items: [{ sku: 'A', quantity: 1, unitPrice: 1 }] }),
      { name: 'ConcurrencyError' },
    );
  });
});
