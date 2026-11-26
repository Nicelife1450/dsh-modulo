# 架构数据契约

架构图由当前会话的 Agent 通过工具提交。Host 将整张图保存在 DSH 的本地插件状态，Web 面板用同一数据展示节点、连线和详情。用户可在各自项目中用已有文档辅助分析。插件读取和保存架构图时无需在项目里创建清单或改动源码。

## 图结构

所有字段和约束以[数据模型](../data-model.md#架构图字段)为准。以下例子表示订单模块依赖支付模块。

```json
{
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
- `sourcePaths` 列出经过校验的工作区相对文件路径。多文件模块必须用 `sourceDirectory` 关联一个包含所有文件的实际目录。单文件模块关联文件，外部或概念模块可以没有路径。所属目录以纯文本显示。文件链接和单文件节点双击通过同一个接口在当前会话右侧栏打开文件。
- 模块与边以提交图为准。图是当前会话可更新的架构描述。模块同时可有多条入边、出边，也可独立成点。不同节点之间的双向或循环依赖按各条独立边展示。
- 图中模块的增删和依赖变更在一次保存中生效。格式错误、重复 ID、边两端无法解析或存储失败时，沿用上一份保存结果。
