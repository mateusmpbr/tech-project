'use strict';
const { createServer } = require('node:http');
const { createSchema, createYoga } = require('graphql-yoga');
const { MongoClient } = require('mongodb');
const { logger, requireEnv, onShutdown } = require('@tech/shared');
const { typeDefs } = require('./schema');
const { createResolvers } = require('./resolvers');
const { createCommandClient } = require('./commandClient');

async function main() {
  const mongo = new MongoClient(requireEnv('MONGO_URL', 'mongodb://localhost:27017'));
  await mongo.connect();
  const readModel = mongo.db(process.env.MONGO_READ_DB || 'orders_read').collection('orders_view');

  const commands = createCommandClient(requireEnv('COMMAND_SERVICE_ADDR', 'localhost:50051'));

  const yoga = createYoga({
    schema: createSchema({ typeDefs, resolvers: createResolvers({ readModel, commands }) }),
    graphqlEndpoint: '/graphql',
    graphiql: { title: 'Orders API (CQRS)' },
  });

  const server = createServer((req, res) => {
    // Probes de liveness/readiness para o Kubernetes
    if (req.url === '/healthz') {
      res.writeHead(200).end('ok');
      return;
    }
    if (req.url === '/readyz') {
      mongo
        .db('admin')
        .command({ ping: 1 })
        .then(() => res.writeHead(200).end('ready'))
        .catch(() => res.writeHead(503).end('mongo indisponível'));
      return;
    }
    Promise.resolve(yoga(req, res)).catch((err) => {
      logger.error({ err }, 'Erro não tratado no handler GraphQL');
      if (!res.headersSent) res.writeHead(500).end();
    });
  });

  const port = Number(process.env.HTTP_PORT || 4000);
  server.listen(port, () => logger.info({ port }, `GraphQL em http://localhost:${port}/graphql`));

  onShutdown(async () => {
    await new Promise((resolve) => server.close(resolve));
    commands.close();
    await mongo.close();
  });
}

main().catch((err) => {
  logger.fatal({ err }, 'Falha ao iniciar query-service');
  process.exit(1);
});
