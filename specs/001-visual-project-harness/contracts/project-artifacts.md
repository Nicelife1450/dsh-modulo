# 架构数据契约


**修订日期** 2026-11-28

架构图由当前会话的 Agent 通过工具提交。Host 将整张图保存在项目的 `.agents/modulo/architecture.json`，同一工作目录的所有 Web 面板用这份文件展示节点、连线和详情。会话用于身份授权与目录解析，项目文件是共享图的持久来源。文件外层包含 `revision` 和 `graph`，下面的示例是 `graph` 的内容。[分层架构](../architecture.md)约束内部实现；本次重构沿用当前数据格式、工具与 Remote，不新增图字段、数据库、迁移、模型或额外服务端。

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

- `orders → payments` 表示订单依赖支付。订单详情的 `Depends on` 包含 `PaymentsIndex · Dependency`，支付详情的 `Used by` 包含 `OrdersIndex · Dependency`。这两个固定英文列表中的条目只显示 `node name · kind`，不展示路径、声明、`Member` 或 `Source evidence`。
- Agent 更新局部内容前可以先读当前图，沿用其他模块和依赖，再提交完整的修订图。模块职责变化时可以沿用模块原有 ID。
- 新提交包含 `sourceRoot`，以及以文件为端点的模块和依赖。`sourcePaths` 恰好包含一条经过校验的工作区相对文件路径。文件链接和文件节点双击通过同一个接口在当前会话右侧栏打开文件。
- 面板根据实际相对路径从源码根逐级形成包。每层显示其直接子目录和文件。同方向的文件关系汇总成一条包级依赖，落在同一节点内的关系进入包后才展开。包内附带直接依赖的外部文件，以及直接引用包内组件的外部文件，保留原始方向与来源标记；根总览也适用。只展开跨边界一跳，不扩散外部之间的关系。图中外部卡片与其跨包连线默认淡化，悬停或键盘可见聚焦时恢复该卡片及其连线；选中的外部模块和任何选中模块的相邻连线保持清晰。初始及进入包后不默认选择模块，未选择时画布可见、详情不显示。
- 显示前按完整图过滤没有入边及出边的孤立文件；仅含这些文件的包也隐藏。只有入边的目标文件、仍有内部关系的包保留。过滤作用于图、选择列表及详情，不删除保存记录或改变工具读取结果。全图无关联文件时显示 No connected files to display.。
- 同一文件可以同时有文件级 `members` 和多项命名 `declarations`。详情按声明列出成员，文件卡片预览其中一部分。
- 文件间的导入、调用和局部使用用依赖表示。继承、实现与关联分别要求显式基类声明、显式接口实现、持有目标引用的字段。它们必须填写两端的声明名和源文件摘录，关联还需填字段名。`fromDeclaration`、`toDeclaration`、`member`、`evidence` 及其中的行号、摘录和别名继续保存、读取并按既有规则校验；精简关系列表只影响 UI。
- 图中模块的增删和依赖变更在一次保存中生效。格式错误、重复 ID、关系端点缺失、源码摘录不匹配或存储失败时，沿用上一份保存结果。
- modulo 自有 UI 使用英文，Agent 提交的职责描述逐字展示。外部项目的声明名、源码路径和摘录保留确切拼写，标识不做自然语言翻译；节点标题、成员标签与方法签名继续按既有 PascalCase／lowerCamelCase 及精简签名规则展示。modulo 自身的目录与依赖矩阵不用于拒绝其他项目的图。
- 当前包目录属于浏览器按会话维护的导航状态，在同一次 Client 注册内从 Chat 返回 **modulo** 时恢复。刷新后目录回到源码根，项目共享图继续从文件读取。导航状态不加入图数据或 wire-format。
