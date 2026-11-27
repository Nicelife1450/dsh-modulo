# 架构数据契约

架构图由当前会话的 Agent 通过工具提交。Host 将整张图保存在项目的 `.agents/modulo/architecture.json`，同一工作目录的所有 Web 面板用这份文件展示节点、连线和详情。文件外层包含 `revision` 和 `graph`，下面的示例是 `graph` 的内容。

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
- 同一文件可以同时有文件级 `members` 和多项命名 `declarations`。详情按声明列出成员，文件卡片预览其中一部分。
- 文件间的导入、调用和局部使用用依赖表示。继承、实现与关联分别要求显式基类声明、显式接口实现、持有目标引用的字段。它们必须填写两端的声明名和源文件摘录，关联还需填字段名。
- 图中模块的增删和依赖变更在一次保存中生效。格式错误、重复 ID、关系端点缺失、源码摘录不匹配或存储失败时，沿用上一份保存结果。
