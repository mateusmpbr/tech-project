'use strict';

const MAX_LIMIT = 100;

function toOrder(doc) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return { id: _id, ...rest };
}

function createResolvers({ readModel, commands }) {
  return {
    Query: {
      order: async (_, { id }) => toOrder(await readModel.findOne({ _id: id })),

      orders: async (_, { customerId, status, limit, offset }) => {
        const filter = {};
        if (customerId) filter.customerId = customerId;
        if (status) filter.status = status;
        const docs = await readModel
          .find(filter)
          .sort({ createdAt: -1 })
          .skip(Math.max(0, offset))
          .limit(Math.min(Math.max(1, limit), MAX_LIMIT))
          .toArray();
        return docs.map(toOrder);
      },

      orderStats: async () => {
        const rows = await readModel
          .aggregate([
            {
              $group: {
                _id: '$status',
                count: { $sum: 1 },
                revenue: { $sum: { $cond: [{ $eq: ['$status', 'PAID'] }, '$total', 0] } },
              },
            },
          ])
          .toArray();
        return {
          totalOrders: rows.reduce((a, r) => a + r.count, 0),
          revenue: Math.round(rows.reduce((a, r) => a + r.revenue, 0) * 100) / 100,
          byStatus: rows.map((r) => ({ status: r._id, count: r.count })),
        };
      },
    },

    Order: {
      history: (order) => order.history ?? [],
    },

    Mutation: {
      createOrder: (_, { input }) => commands.createOrder(input),
      payOrder: (_, { id, paymentRef }) => commands.payOrder(id, paymentRef ?? ''),
      cancelOrder: (_, { id, reason }) => commands.cancelOrder(id, reason ?? ''),
    },
  };
}

module.exports = { createResolvers, toOrder };
