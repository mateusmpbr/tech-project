'use strict';
const pino = require('pino');
const { metrics, trace } = require('@opentelemetry/api');

const serviceName = process.env.OTEL_SERVICE_NAME || 'unknown-service';

/**
 * Logger JSON (stdout). A instrumentação do Pino no OTel:
 *  - injeta trace_id/span_id em cada linha (correlação Loki/Kibana -> Tempo);
 *  - envia o log também como OTel Log Record para o Collector (-> Loki / New Relic).
 * O stdout é coletado pelo Filebeat e indexado no Elasticsearch.
 */
const loggerOptions = {
  level: process.env.LOG_LEVEL || 'info',
  base: { service: serviceName, env: process.env.DEPLOY_ENV || 'local' },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: { level: (label) => ({ level: label }) },
};

// LOG_FILE (opcional): grava também em arquivo, lido pelo Filebeat no docker compose.
// No Kubernetes não é necessário: o Filebeat (DaemonSet) lê /var/log/containers.
const logger = process.env.LOG_FILE
  ? pino(
      loggerOptions,
      pino.multistream([
        { stream: process.stdout },
        { stream: pino.destination({ dest: process.env.LOG_FILE, mkdir: true, sync: false }) },
      ]),
    )
  : pino(loggerOptions);

const meter = metrics.getMeter(serviceName);
const tracer = trace.getTracer(serviceName);

/** Lê variável de ambiente obrigatória. */
function requireEnv(name, fallback) {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === '') {
    throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
  }
  return value;
}

/**
 * Registra handlers de SIGTERM/SIGINT para desligamento gracioso
 * (essencial no Kubernetes para não perder mensagens em voo).
 */
function onShutdown(fn) {
  let closing = false;
  const handler = async (signal) => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, 'Encerrando serviço');
    try {
      await fn();
    } catch (err) {
      logger.error({ err }, 'Erro durante o encerramento');
    } finally {
      // Faz flush dos últimos spans/métricas/logs, se a telemetria foi carregada.
      if (typeof globalThis.__otelShutdown === 'function') {
        await globalThis.__otelShutdown();
      }
      process.exit(0);
    }
  };
  process.on('SIGTERM', handler);
  process.on('SIGINT', handler);
}

module.exports = { logger, meter, tracer, requireEnv, onShutdown, serviceName };
