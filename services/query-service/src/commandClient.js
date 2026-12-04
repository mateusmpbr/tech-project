'use strict';
const path = require('node:path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const { GraphQLError } = require('graphql');

const PROTO_PATH = process.env.PROTO_PATH || path.resolve(__dirname, '../../../proto/order.proto');

/** Cliente gRPC para o command-service (lado de escrita). */
function createCommandClient(address) {
  const definition = protoLoader.loadSync(PROTO_PATH, {
    keepCase: false,
    longs: String,
    enums: String,
    defaults: true,
  });
  const { OrderCommandService } = grpc.loadPackageDefinition(definition).orders.v1;
  const client = new OrderCommandService(address, grpc.credentials.createInsecure(), {
    // Com "dns:///host:porta" + Service headless, balanceia entre todos os pods.
    'grpc.service_config': JSON.stringify({ loadBalancingConfig: [{ round_robin: {} }] }),
    'grpc.keepalive_time_ms': 30000,
  });

  const call = (method, request) =>
    new Promise((resolve, reject) => {
      const deadline = new Date(Date.now() + 5000);
      client[method](request, { deadline }, (err, response) => {
        if (err) return reject(toGraphQLError(err));
        resolve(response);
      });
    });

  return {
    createOrder: (input) => call('createOrder', input),
    payOrder: (orderId, paymentRef) => call('payOrder', { orderId, paymentRef }),
    cancelOrder: (orderId, reason) => call('cancelOrder', { orderId, reason }),
    close: () => client.close(),
  };
}

function toGraphQLError(err) {
  const codes = {
    [grpc.status.INVALID_ARGUMENT]: 'BAD_USER_INPUT',
    [grpc.status.NOT_FOUND]: 'NOT_FOUND',
    [grpc.status.ALREADY_EXISTS]: 'CONFLICT',
    [grpc.status.FAILED_PRECONDITION]: 'FAILED_PRECONDITION',
    [grpc.status.ABORTED]: 'CONFLICT',
    [grpc.status.DEADLINE_EXCEEDED]: 'TIMEOUT',
    [grpc.status.UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
  };
  return new GraphQLError(err.details || err.message, {
    extensions: { code: codes[err.code] || 'INTERNAL_SERVER_ERROR', grpcCode: err.code },
  });
}

module.exports = { createCommandClient, toGraphQLError };
