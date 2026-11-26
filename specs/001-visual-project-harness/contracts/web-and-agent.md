# Web 与 Agent 契约

## 原生 DSH 会话工具

由 Host 向当前 DSH Agent 注册 `modulo` 工具，复用 DSH 的工具声明、调用、结果展示和生命周期。两项工具从 DSH 提供的执行上下文取得真实会话身份，并在当前 profile 校验会话。参数不包含 `sessionId`、工作目录、模型或凭据。

| 工具 | 参数 | 成功结果 |
| --- | --- | --- |
| `modulo_get_architecture` | 空对象 | 当前会话的 `{ sessionId, revision, graph }`。尚未保存时 `revision` 为 `0` 且 `graph` 为 `null`。 |
| `modulo_set_architecture` | `{ graph }`，完整的[架构图](project-artifacts.md) | 保存完整图后返回 `{ revision, moduleCount, dependencyCount }`，结果出现在当前聊天的工具记录。 |

工具的输入校验错误包含原因及相关字段或节点。无法确认会话身份时拒绝调用。工具执行失败或保存失败时，面板维持最近保存的状态。Agent 可根据工具错误在同一会话修正，再重新提交。

## 会话面板

使用 `conversation.view` 注册小写 **modulo** 标签。浏览器以该标签的 DSH 会话 ID 读取或订阅。Host 使用现有 DSH Gateway 身份验证，确认调用者可访问该会话并且会话在当前 profile。未授权的会话不会返回图或存储状态。

| 只读 Remote | 请求 | 响应 |
| --- | --- | --- |
| `getArchitecture` | `{ sessionId }` | 一次读取 `{ sessionId, revision, graph }`。 |
| `watchArchitecture` | `{ sessionId }` | 首帧为同一完整记录，后续发送持久化成功的完整更新。重连建立新的首帧。 |

面板只接收当前所选会话的帧，忽略旧会话及低于已显示 revision 的帧。切换会话或关闭标签时清理旧订阅。无图展示空态，断线或读取失败时呈现相应状态。网络恢复后重新读取。

## 面板发送消息

**更新架构** 在当前 `conversation.view` 的会话作用域调用 DSH 原生的普通消息发送能力。提示 Agent 根据当前会话的项目源码更新 UML 架构图。有类和接口时，使用源码中的名称、属性、方法和关系。英文界面采用等义提示。发送进入该会话的原生队列并出现在聊天中，Agent 仍在该聊天里回复和调用工具。发送失败需反馈给用户，按钮仅在当前这次发送尚未结算时避免重复提交。

图以 Agent 工具成功保存的结果为准。按钮的发送回执只表示消息已进入会话，图的更新由保存结果触发。浏览器 Remote 只负责读取和订阅。
