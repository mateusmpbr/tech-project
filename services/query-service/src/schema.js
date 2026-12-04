'use strict';

const typeDefs = /* GraphQL */ `
  enum OrderStatus {
    CREATED
    PAID
    CANCELLED
  }

  type OrderItem {
    sku: String!
    quantity: Int!
    unitPrice: Float!
  }

  type Order {
    id: ID!
    customerId: String!
    status: OrderStatus!
    items: [OrderItem!]!
    total: Float!
    "Versão do aggregate refletida neste read model"
    version: Int!
    cancelReason: String
    paymentRef: String
    createdAt: String!
    updatedAt: String!
    "Linha do tempo de eventos aplicados à projeção"
    history: [OrderHistoryEntry!]!
  }

  type OrderHistoryEntry {
    type: String!
    version: Int!
    at: String!
  }

  type StatusCount {
    status: OrderStatus!
    count: Int!
  }

  type OrderStats {
    totalOrders: Int!
    revenue: Float!
    byStatus: [StatusCount!]!
  }

  type Query {
    "Lado de LEITURA do CQRS: consulta o read model (MongoDB orders_read)"
    order(id: ID!): Order
    orders(customerId: String, status: OrderStatus, limit: Int = 20, offset: Int = 0): [Order!]!
    orderStats: OrderStats!
  }

  input OrderItemInput {
    sku: String!
    quantity: Int!
    unitPrice: Float!
  }

  input CreateOrderInput {
    customerId: String!
    items: [OrderItemInput!]!
  }

  "Resultado de um comando. O read model é eventualmente consistente: use 'version' para saber quando a projeção alcançou o comando."
  type CommandResult {
    orderId: ID!
    version: Int!
    status: OrderStatus!
  }

  type Mutation {
    "Mutations são traduzidas em comandos gRPC para o command-service"
    createOrder(input: CreateOrderInput!): CommandResult!
    payOrder(id: ID!, paymentRef: String): CommandResult!
    cancelOrder(id: ID!, reason: String): CommandResult!
  }
`;

module.exports = { typeDefs };
