'use strict';
/**
 * Projeção pura: (view atual, evento) -> nova view.
 * Mantida sem I/O para ser facilmente testável.
 *
 * Idempotência/ordem: um evento só é aplicado se event.version === view.version + 1.
 *  - version <= view.version  -> duplicado (reentrega do Kafka): ignorado
 *  - version >  view.version+1 -> lacuna: erro, a mensagem será reprocessada
 */

class ProjectionGapError extends Error {
  constructor(orderId, expected, got) {
    super(`Lacuna na projeção do pedido ${orderId}: esperava versão ${expected}, recebeu ${got}`);
    this.name = 'ProjectionGapError';
  }
}

/** @returns {{ action: 'apply'|'skip', view?: object }} */
function project(view, event) {
  const currentVersion = view ? view.version : 0;

  if (event.version <= currentVersion) return { action: 'skip' };
  if (event.version !== currentVersion + 1) {
    throw new ProjectionGapError(event.aggregateId, currentVersion + 1, event.version);
  }

  const historyEntry = { type: event.type, version: event.version, at: event.occurredAt };

  switch (event.type) {
    case 'OrderCreated':
      return {
        action: 'apply',
        view: {
          _id: event.aggregateId,
          customerId: event.data.customerId,
          items: event.data.items,
          total: event.data.total,
          status: 'CREATED',
          version: event.version,
          createdAt: event.occurredAt,
          updatedAt: event.occurredAt,
          history: [historyEntry],
        },
      };
    case 'OrderPaid':
      return {
        action: 'apply',
        view: {
          ...view,
          status: 'PAID',
          paymentRef: event.data.paymentRef,
          version: event.version,
          updatedAt: event.occurredAt,
          history: [...view.history, historyEntry],
        },
      };
    case 'OrderCancelled':
      return {
        action: 'apply',
        view: {
          ...view,
          status: 'CANCELLED',
          cancelReason: event.data.reason,
          version: event.version,
          updatedAt: event.occurredAt,
          history: [...view.history, historyEntry],
        },
      };
    default:
      // Evento desconhecido: avança a versão para não travar a projeção.
      return {
        action: 'apply',
        view: { ...view, version: event.version, updatedAt: event.occurredAt },
      };
  }
}

/** Mapeia evento de domínio -> notificação de integração (RabbitMQ). */
function toNotification(event, view) {
  const templates = {
    OrderCreated: 'order-confirmation',
    OrderPaid: 'payment-received',
    OrderCancelled: 'order-cancelled',
  };
  const template = templates[event.type];
  if (!template) return null;
  return {
    routingKey: `order.${event.type.replace(/^Order/, '').toLowerCase()}`,
    message: {
      notificationId: event.eventId,
      template,
      orderId: event.aggregateId,
      customerId: view.customerId,
      total: view.total,
      status: view.status,
      occurredAt: event.occurredAt,
    },
  };
}

module.exports = { project, toNotification, ProjectionGapError };
