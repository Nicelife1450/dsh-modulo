# 架构数据契约

架构图由当前会话的 Agent 通过工具提交。Host 将整张图保存在 DSH 的本地插件状态，Web 面板用同一数据展示节点、连线和详情。用户可在各自项目中用已有文档辅助分析。插件读取和保存架构图时无需在项目里创建清单或改动源码。

## 图结构

所有字段和约束以[数据模型](../data-model.md#架构图字段)为准。以下例子表示订单模块依赖支付模块。

```json
{
  "sourceRoot": "src",
  "modules": [
    {
      "id": "orders",
      "name": "OrdersIndex",
      "responsibility": "Creates and retrieves orders",
      "sourcePaths": ["src/orders/index.ts"]
    },
    {
      "id": "payments",
      "name": "PaymentsIndex",
      "responsibility": "Authorizes payments",
      "sourcePaths": ["src/payments/index.ts"]
    }
  ],
  "dependencies": [
    { "from": "orders", "to": "payments" }
  ]
}
```

- `orders → payments` 表示订单依赖支付。详情中订单的依赖项包含支付，支付的被依赖项包含订单。
- Agent 更新局部内容前可以先读当前图，沿用其他模块和依赖，再提交完整的修订图。模块职责变化时可以沿用模块原有 ID。
- 新提交包含 `sourceRoot`，以及以文件为端点的模块和依赖。`sourcePaths` 恰好包含一条经过校验的工作区相对文件路径。文件链接和文件节点双击通过同一个接口在当前会话右侧栏打开文件。
- 面板根据实际相对路径从源码根逐级形成包。每层显示其直接子目录和文件。同方向的文件关系汇总成一条包级依赖，落在同一节点内的关系进入包后才展开。包内附带直接依赖的外部文件，并标记其来源。
- 图中模块的增删和依赖变更在一次保存中生效。格式错误、重复 ID、边两端无法解析或存储失败时，沿用上一份保存结果。
