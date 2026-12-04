'use strict';
/**
 * Bootstrap do OpenTelemetry. DEVE ser carregado antes de qualquer outro módulo:
 *
 *   node --require @tech/shared/telemetry src/index.js
 *
 * Envia traces, métricas e logs via OTLP/gRPC para o OpenTelemetry Collector,
 * que distribui para Tempo (traces), Prometheus (métricas), Loki (logs) e,
 * opcionalmente, New Relic (os três sinais).
 *
 * Configuração 100% por variáveis de ambiente padrão do OTel:
 *   OTEL_SERVICE_NAME, OTEL_RESOURCE_ATTRIBUTES, OTEL_EXPORTER_OTLP_ENDPOINT ...
 */
const { NodeSDK } = require('@opentelemetry/sdk-node');
const { getNodeAutoInstrumentations } = require('@opentelemetry/auto-instrumentations-node');

if (process.env.OTEL_SDK_DISABLED === 'true') {
  module.exports = { shutdown: async () => {} };
  return;
}

// Padrões sensatos; qualquer um pode ser sobrescrito pelo ambiente.
// O NodeSDK monta os exporters OTLP (traces, métricas e logs) a partir delas.
const defaults = {
  OTEL_TRACES_EXPORTER: 'otlp',
  OTEL_METRICS_EXPORTER: 'otlp',
  OTEL_LOGS_EXPORTER: 'otlp',
  OTEL_EXPORTER_OTLP_PROTOCOL: 'grpc',
  OTEL_EXPORTER_OTLP_ENDPOINT: 'http://localhost:4317',
  OTEL_METRIC_EXPORT_INTERVAL: '10000',
};
for (const [key, value] of Object.entries(defaults)) {
  if (!process.env[key]) process.env[key] = value;
}

const sdk = new NodeSDK({
  instrumentations: [
    getNodeAutoInstrumentations({
      // Instrumentações de baixo nível geram muito ruído; desligadas no exemplo.
      '@opentelemetry/instrumentation-fs': { enabled: false },
      '@opentelemetry/instrumentation-dns': { enabled: false },
      '@opentelemetry/instrumentation-net': { enabled: false },
      // gRPC, HTTP, GraphQL, MongoDB, KafkaJS, amqplib (RabbitMQ) e Pino
      // ficam habilitadas: a propagação de contexto entre serviços é automática.
      '@opentelemetry/instrumentation-graphql': { mergeItems: true },
    }),
  ],
});

sdk.start();

async function shutdown() {
  try {
    await sdk.shutdown();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Erro ao finalizar OpenTelemetry', err);
  }
}

globalThis.__otelShutdown = shutdown;
module.exports = { shutdown };
