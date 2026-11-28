# Web 与 Agent 契约


**修订日期** 2026-11-27\
**范围** 保留现有工具、Remote、项目文件与交互契约；内部重构遵循[分层架构](../architecture.md)，不新增 wire-format 或产品功能。

## 原生 DSH 会话工具

由 Host 向当前 DSH Agent 注册 `modulo` 工具，复用 DSH 的工具声明、调用、结果展示和生命周期。两项工具从 DSH 提供的执行上下文取得真实会话身份，并在当前 profile 校验会话。参数不包含 `sessionId`、工作目录、模型或凭据。

| 工具 | 参数 | 成功结果 |
| --- | --- | --- |
| `modulo_get_architecture` | 空对象 | 当前项目图封装为 `{ sessionId, revision, graph }`。项目文件不存在时 `revision` 为 `0` 且 `graph` 为 `null`。 |
| `modulo_set_architecture` | `{ graph }`，完整的[架构图](project-artifacts.md) | 保存到项目文件后返回 `{ revision, moduleCount, dependencyCount }`，结果出现在当前聊天的工具记录。 |

工具的输入校验错误包含原因及相关字段或节点。无法确认会话身份时拒绝调用。工具执行失败或保存失败时，面板维持最近保存的状态。Agent 可根据工具错误在同一会话修正，再重新提交。会话身份用于权限与项目目录解析；同一项目工作目录的会话共享 `.agents/modulo/architecture.json` 中的图，不新增会话私有存储或数据库迁移。声明、成员与源码证据的保存和校验契约保持不变。

## 会话面板

使用 `conversation.view` 注册小写 **modulo** 标签。浏览器以该标签的 DSH 会话 ID 读取或订阅。Host 使用现有 DSH Gateway 身份验证，确认调用者可访问该会话并且会话在当前 profile。未授权的会话不会返回图或存储状态。

| 只读 Remote | 请求 | 响应 |
| --- | --- | --- |
| `getArchitecture` | `{ sessionId }` | 一次读取 `{ sessionId, revision, graph }`。 |
| `watchArchitecture` | `{ sessionId }` | 首帧为同一完整记录，后续发送持久化成功的完整更新。重连建立新的首帧。 |

面板只接收当前所选会话的帧，并按流中的顺序显示项目文件更新。切换会话或关闭标签时清理旧订阅。项目文件不存在时展示空态，断线或读取失败时呈现相应状态。网络恢复后重新读取。不同工作目录分别读取自己的图；同一目录的面板收到同一项目图的保存更新。

### 文案与关系列表

modulo 自有 UI 固定使用英文，沿用现有主题和 DSH 会话视图能力。Agent 提交的职责描述逐字展示，不自动翻译。用户项目的声明名、源码路径和摘录保留确切拼写，标识不做自然语言翻译；节点标题、成员标签与方法签名继续按既有 PascalCase／lowerCamelCase 及精简签名规则展示。两个关系列表固定使用 `Depends on` 与 `Used by`，每个条目只显示 `node name · kind`，例如 `PaymentsIndex · Dependency`。列表中不附加路径、声明、`Member` 或 `Source evidence`。这些字段继续存储和校验；节点详情的源码路径、成员及文件打开能力保持既有行为。

### 包目录与注册生命周期

当前包目录由浏览器按会话分别记忆，范围是本次 Client 注册的生命周期。用户进入嵌套包后切换 **modulo → Chat → modulo**，恢复同一会话的最后目录；不同会话分别恢复各自目录，包含同一项目目录下的两个会话。清理面板订阅不会清除此目录记忆。图更新使目录失效或成为新源码根时，回到有效总览并清理旧记录。整页刷新或重新注册 Client 后，目录回到图的源码根；共享架构图仍由项目文件恢复。目录记忆不新增 Remote 字段或持久化记录，也不扩展选择、焦点与缩放状态的生命周期承诺。

## 会话 Skill

Host 将随包的英文 Skill `modulo-architecture` 注册到 DSH 的 `skills` 服务。用户在当前会话发送 `/modulo-architecture` 后，DSH 向该次模型请求注入 Skill 正文。Agent 在当前会话回复和调用工具。图以工具成功保存的结果为准，浏览器 Remote 负责读取和订阅。

## 重构后的内部接入边界

逻辑职责分为前端、后端服务与数据持久化，公开契约单列 contracts，四目录不是严格相邻四层。client 只依赖本目录及精确 contracts/architecture-protocol.ts 公开入口，不能导入 Host 或持久化。host 可依赖 host/contracts/persistence，contracts 和 persistence 各自仅依赖本目录；contracts 整目录 browser-safe。服务层的工具与 Remote 入口复用 ProjectService，由它完成可信调用者授权、会话目录解析、图及源码校验、记录解释和修订号计算。

persistence/architecture-store 只提供原始文本读写和变化观察，不导入 contracts 图模型或 Host 服务。服务在原子更新回调中根据最近文本计算新记录；持久化负责实际路径、DSH策略、版本保护、有限冲突重试和取消。

普通、类型、动态导入、重导出和路径别名均服从目录矩阵。前端投影、布局、订阅反馈与页面交互在 client；Host 入口与静态 Skill 归 host，没有根目录生产文件例外；文件后缀按职责选择，不再统一 Controller／Service／Adapter。具体范围见[分层架构](../architecture.md)。既有工具身份、参数、响应、订阅帧、持久化和 UI 行为保持。
