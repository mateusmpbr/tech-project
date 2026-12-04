'use strict';
const { randomUUID } = require('node:crypto');
const { meter, logger } = require('@tech/shared');
const { decide, rehydrate, evolve } = require('./domain/order');

const commandCounter = meter.createCounter('orders.commands', {
  description: 'Comandos processados, por tipo e resultado',
});
const commandDuration = meter.createHistogram('order.command.duration', {
  description: 'Duração do processamento de comandos',
  unit: 's',
});
const ordersCreated = meter.createCounter('orders.created', {
  description: 'Pedidos criados',
});
const orderValue = meter.createHistogram('order.value', {
  description: 'Valor (em reais) dos pedidos criados',
});

/**
 * Pipeline de um comando no lado de escrita do CQRS:
 *   1. carrega eventos do aggregate (Event Store)
 *   2. reconstrói o estado (rehydrate)
 *   3. decide novos eventos (regras de negócio)
 *   4. grava com controle de concorrência otimista
 *   5. publica no Kafka para o lado de leitura
 */
class CommandHandler {
  constructor({ eventStore, publisher }) {
    this.eventStore = eventStore;
    this.publisher = publisher;
  }

  async execute(command) {
    const start = process.hrtime.bigint();
    let outcome = 'success';
    try {
      const orderId = command.orderId || randomUUID();
      const history = await this.eventStore.load(orderId);
      const state = rehydrate(history);
      const newEvents = decide({ ...command, orderId }, state);
      const stored = await this.eventStore.append(orderId, state.version, newEvents, {
        command: command.type,
      });
      await this.publisher.publish(stored);

      const finalState = stored.reduce(evolve, state);
      if (command.type === 'CreateOrder') {
        ordersCreated.add(1);
        orderValue.record(finalState.total);
      }
      logger.info(
        { orderId, command: command.type, version: finalState.version, events: stored.map((e) => e.type) },
        'Comando processado',
      );
      return finalState;
    } catch (err) {
      outcome = err.name === 'DomainError' ? 'rejected' : 'error';
      throw err;
    } finally {
      const seconds = Number(process.hrtime.bigint() - start) / 1e9;
      commandCounter.add(1, { command: command.type, outcome });
      commandDuration.record(seconds, { command: command.type, outcome });
    }
  }
}

module.exports = { CommandHandler };
