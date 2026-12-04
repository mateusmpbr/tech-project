'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  decide,
  evolve,
  rehydrate,
  initialState,
  OrderStatus,
  EventTypes,
  calculateTotal,
} = require('../src/domain/order');

const items = [
  { sku: 'BOOK-1', quantity: 2, unitPrice: 39.9 },
  { sku: 'PEN-7', quantity: 3, unitPrice: 0.1 },
];

function created(orderId = 'o-1') {
  return decide({ type: 'CreateOrder', orderId, customerId: 'c-1', items }, initialState).map((e, i) => ({
    ...e,
    version: i + 1,
  }));
}

describe('Order decider', () => {
  it('calcula total sem erro de ponto flutuante', () => {
    assert.equal(calculateTotal(items), 80.1);
  });

  it('cria pedido', () => {
    const events = created();
    assert.equal(events.length, 1);
    assert.equal(events[0].type, EventTypes.OrderCreated);
    const state = rehydrate(events);
    assert.equal(state.status, OrderStatus.CREATED);
    assert.equal(state.version, 1);
    assert.equal(state.total, 80.1);
  });

  it('rejeita pedido sem itens', () => {
    assert.throws(
      () => decide({ type: 'CreateOrder', orderId: 'x', customerId: 'c', items: [] }, initialState),
      { name: 'DomainError', code: 'INVALID_ARGUMENT' },
    );
  });

  it('rejeita quantidade inválida', () => {
    assert.throws(
      () =>
        decide(
          { type: 'CreateOrder', orderId: 'x', customerId: 'c', items: [{ sku: 'a', quantity: 0, unitPrice: 1 }] },
          initialState,
        ),
      { code: 'INVALID_ARGUMENT' },
    );
  });

  it('não cria pedido duplicado', () => {
    const state = rehydrate(created());
    assert.throws(() => decide({ type: 'CreateOrder', orderId: 'o-1', customerId: 'c', items }, state), {
      code: 'ALREADY_EXISTS',
    });
  });

  it('paga pedido criado', () => {
    const state = rehydrate(created());
    const [event] = decide({ type: 'PayOrder', orderId: 'o-1', paymentRef: 'pix-123' }, state);
    assert.equal(event.type, EventTypes.OrderPaid);
    assert.equal(event.data.amount, 80.1);
    assert.equal(evolve(state, event).status, OrderStatus.PAID);
  });

  it('não paga pedido inexistente', () => {
    assert.throws(() => decide({ type: 'PayOrder', orderId: 'nope' }, initialState), { code: 'NOT_FOUND' });
  });

  it('cancelar pedido pago gera reembolso', () => {
    let state = rehydrate(created());
    state = evolve(state, decide({ type: 'PayOrder', orderId: 'o-1' }, state)[0]);
    const [event] = decide({ type: 'CancelOrder', orderId: 'o-1', reason: 'desistiu' }, state);
    assert.equal(event.data.refund, true);
    assert.equal(evolve(state, event).status, OrderStatus.CANCELLED);
  });

  it('não paga pedido cancelado', () => {
    let state = rehydrate(created());
    state = evolve(state, decide({ type: 'CancelOrder', orderId: 'o-1' }, state)[0]);
    assert.throws(() => decide({ type: 'PayOrder', orderId: 'o-1' }, state), { code: 'FAILED_PRECONDITION' });
    assert.throws(() => decide({ type: 'CancelOrder', orderId: 'o-1' }, state), { code: 'FAILED_PRECONDITION' });
  });

  it('rejeita comando desconhecido', () => {
    assert.throws(() => decide({ type: 'Refund' }, initialState), { code: 'INVALID_ARGUMENT' });
  });
});
