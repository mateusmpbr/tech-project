'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { project, toNotification, ProjectionGapError } = require('../src/projection');

const at = '2026-01-01T10:00:00.000Z';
const createdEvent = {
  eventId: 'e1',
  aggregateId: 'o-1',
  version: 1,
  type: 'OrderCreated',
  occurredAt: at,
  data: { orderId: 'o-1', customerId: 'c-1', items: [{ sku: 'A', quantity: 1, unitPrice: 10 }], total: 10 },
};

describe('projection', () => {
  it('cria a view a partir de OrderCreated', () => {
    const { action, view } = project(null, createdEvent);
    assert.equal(action, 'apply');
    assert.equal(view._id, 'o-1');
    assert.equal(view.status, 'CREATED');
    assert.equal(view.history.length, 1);
  });

  it('aplica OrderPaid e OrderCancelled em sequência', () => {
    let { view } = project(null, createdEvent);
    ({ view } = project(view, { ...createdEvent, eventId: 'e2', version: 2, type: 'OrderPaid', data: { paymentRef: 'p1' } }));
    assert.equal(view.status, 'PAID');
    assert.equal(view.paymentRef, 'p1');
    ({ view } = project(view, { ...createdEvent, eventId: 'e3', version: 3, type: 'OrderCancelled', data: { reason: 'x' } }));
    assert.equal(view.status, 'CANCELLED');
    assert.equal(view.cancelReason, 'x');
    assert.deepEqual(view.history.map((h) => h.version), [1, 2, 3]);
  });

  it('ignora evento duplicado (idempotência)', () => {
    const { view } = project(null, createdEvent);
    assert.equal(project(view, createdEvent).action, 'skip');
  });

  it('detecta lacuna de versão', () => {
    assert.throws(() => project(null, { ...createdEvent, version: 3 }), ProjectionGapError);
  });

  it('evento desconhecido apenas avança a versão', () => {
    const { view } = project(null, createdEvent);
    const next = project(view, { ...createdEvent, version: 2, type: 'OrderShipped' });
    assert.equal(next.view.version, 2);
    assert.equal(next.view.status, 'CREATED');
  });

  it('gera notificações com routing key correta', () => {
    const { view } = project(null, createdEvent);
    const n = toNotification(createdEvent, view);
    assert.equal(n.routingKey, 'order.created');
    assert.equal(n.message.template, 'order-confirmation');
    assert.equal(toNotification({ ...createdEvent, type: 'OrderPaid' }, view).routingKey, 'order.paid');
    assert.equal(toNotification({ ...createdEvent, type: 'Other' }, view), null);
  });
});
