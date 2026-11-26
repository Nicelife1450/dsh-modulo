export const sessionGraph = {
  modules: [
    { id: 'orders', name: '订单', responsibility: '创建与查询订单', sourcePaths: ['src/orders/index.ts'] },
    { id: 'payments', name: '支付', responsibility: '执行付款授权', sourcePaths: ['src/payments/index.ts'] },
    { id: 'inventory', name: '库存', responsibility: '保留可售库存', sourcePaths: ['src/inventory/index.ts'] },
  ],
  dependencies: [{ from: 'orders', to: 'payments' }, { from: 'orders', to: 'inventory' }],
};
