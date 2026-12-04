'use strict';
const path = require('node:path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const { logger } = require('@tech/shared');

const PROTO_PATH = process.env.PROTO_PATH || path.resolve(__dirname, '../../../../proto/order.proto');

function loadProto() {
  const definition = protoLoader.loadSync(PROTO_PATH, {
    keepCase: false, // customer_id -> customerId
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true,
  });
  return grpc.loadPackageDefinition(definition).orders.v1;
}

function toGrpcError(err) {
  const map = {
    INVALID_ARGUMENT: grpc.status.INVALID_ARGUMENT,
    NOT_FOUND: grpc.status.NOT_FOUND,
    ALREADY_EXISTS: grpc.status.ALREADY_EXISTS,
    FAILED_PRECONDITION: grpc.status.FAILED_PRECONDITION,
  };
  if (err.name === 'DomainError') return { code: map[err.code] ?? grpc.status.FAILED_PRECONDITION, details: err.message };
  if (err.name === 'ConcurrencyError') return { code: grpc.status.ABORTED, details: err.message };
  logger.error({ err }, 'Erro inesperado no comando');
  return { code: grpc.status.INTERNAL, details: 'Erro interno' };
}

function unary(fn) {
  return (call, callback) => {
    fn(call.request)
      .then((state) => callback(null, { orderId: state.id, version: state.version, status: state.status }))
      .catch((err) => callback(toGrpcError(err)));
  };
}

function createGrpcServer(handler) {
  const proto = loadProto();
  const server = new grpc.Server();

  server.addService(proto.OrderCommandService.service, {
    createOrder: unary((req) =>
      handler.execute({
        type: 'CreateOrder',
        customerId: req.customerId,
        items: req.items.map((i) => ({ sku: i.sku, quantity: i.quantity, unitPrice: i.unitPrice })),
      }),
    ),
    payOrder: unary((req) =>
      handler.execute({ type: 'PayOrder', orderId: req.orderId, paymentRef: req.paymentRef }),
    ),
    cancelOrder: unary((req) =>
      handler.execute({ type: 'CancelOrder', orderId: req.orderId, reason: req.reason }),
    ),
  });

  return {
    start(port) {
      return new Promise((resolve, reject) => {
        server.bindAsync(`0.0.0.0:${port}`, grpc.ServerCredentials.createInsecure(), (err, boundPort) => {
          if (err) return reject(err);
          logger.info({ port: boundPort }, 'Servidor gRPC escutando');
          resolve(boundPort);
        });
      });
    },
    stop() {
      return new Promise((resolve) => server.tryShutdown(() => resolve()));
    },
  };
}

module.exports = { createGrpcServer, loadProto, PROTO_PATH };
