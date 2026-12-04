'use strict';
/**
 * Aggregate "Order" modelado como um Decider (Event Sourcing funcional):
 *
 *   decide(command, state) -> eventos[]   (regras de negócio, pode lançar DomainError)
 *   evolve(state, event)   -> novo state  (pura, sem validação)
 *
 * O estado nunca é persistido diretamente: ele é reconstruído a partir
 * dos eventos gravados no Event Store (MongoDB).
 */

const OrderStatus = Object.freeze({
  NONE: 'NONE',
  CREATED: 'CREATED',
  PAID: 'PAID',
  CANCELLED: 'CANCELLED',
});

const EventTypes = Object.freeze({
  OrderCreated: 'OrderCreated',
  OrderPaid: 'OrderPaid',
  OrderCancelled: 'OrderCancelled',
});

class DomainError extends Error {
  constructor(message, code = 'FAILED_PRECONDITION') {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}

const initialState = Object.freeze({
  id: null,
  status: OrderStatus.NONE,
  customerId: null,
  items: [],
  total: 0,
  version: 0,
});

function calculateTotal(items) {
  const cents = items.reduce((acc, i) => acc + Math.round(i.unitPrice * 100) * i.quantity, 0);
  return cents / 100;
}

function validateItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new DomainError('O pedido precisa de ao menos um item', 'INVALID_ARGUMENT');
  }
  for (const item of items) {
    if (!item.sku) throw new DomainError('Item sem SKU', 'INVALID_ARGUMENT');
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new DomainError(`Quantidade inválida para ${item.sku}`, 'INVALID_ARGUMENT');
    }
    if (typeof item.unitPrice !== 'number' || item.unitPrice < 0) {
      throw new DomainError(`Preço inválido para ${item.sku}`, 'INVALID_ARGUMENT');
    }
  }
}

function decide(command, state) {
  switch (command.type) {
    case 'CreateOrder': {
      if (state.status !== OrderStatus.NONE) {
        throw new DomainError(`Pedido ${command.orderId} já existe`, 'ALREADY_EXISTS');
      }
      if (!command.customerId) {
        throw new DomainError('customerId é obrigatório', 'INVALID_ARGUMENT');
      }
      validateItems(command.items);
      return [
        {
          type: EventTypes.OrderCreated,
          data: {
            orderId: command.orderId,
            customerId: command.customerId,
            items: command.items,
            total: calculateTotal(command.items),
          },
        },
      ];
    }

    case 'PayOrder': {
      assertExists(state, command.orderId);
      if (state.status !== OrderStatus.CREATED) {
        throw new DomainError(`Pedido em status ${state.status} não pode ser pago`);
      }
      return [
        {
          type: EventTypes.OrderPaid,
          data: { orderId: state.id, amount: state.total, paymentRef: command.paymentRef || null },
        },
      ];
    }

    case 'CancelOrder': {
      assertExists(state, command.orderId);
      if (state.status === OrderStatus.CANCELLED) {
        throw new DomainError('Pedido já está cancelado');
      }
      return [
        {
          type: EventTypes.OrderCancelled,
          data: {
            orderId: state.id,
            reason: command.reason || 'não informado',
            refund: state.status === OrderStatus.PAID,
          },
        },
      ];
    }

    default:
      throw new DomainError(`Comando desconhecido: ${command.type}`, 'INVALID_ARGUMENT');
  }
}

function assertExists(state, orderId) {
  if (state.status === OrderStatus.NONE) {
    throw new DomainError(`Pedido ${orderId} não encontrado`, 'NOT_FOUND');
  }
}

function evolve(state, event) {
  const version = event.version ?? state.version + 1;
  switch (event.type) {
    case EventTypes.OrderCreated:
      return {
        ...state,
        id: event.data.orderId,
        customerId: event.data.customerId,
        items: event.data.items,
        total: event.data.total,
        status: OrderStatus.CREATED,
        version,
      };
    case EventTypes.OrderPaid:
      return { ...state, status: OrderStatus.PAID, version };
    case EventTypes.OrderCancelled:
      return { ...state, status: OrderStatus.CANCELLED, version };
    default:
      return { ...state, version };
  }
}

function rehydrate(events) {
  return events.reduce(evolve, initialState);
}

module.exports = {
  OrderStatus,
  EventTypes,
  DomainError,
  initialState,
  decide,
  evolve,
  rehydrate,
  calculateTotal,
};
