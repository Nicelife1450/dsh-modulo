# Web 与 Agent 契约

## 原生 DSH 会话工具

由 Host 向当前 DSH Agent 注册 `modulo` 工具，复用 DSH 的工具声明、调用、结果展示和生命周期。两项工具从 DSH 提供的执行上下文取得真实会话身份，并在当前 profile 校验会话。参数不包含 `sessionId`、工作目录、模型或凭据。

| 工具 | 参数 | 成功结果 |
| --- | --- | --- |
| `modulo_get_architecture` | 空对象 | 当前项目图封装为 `{ sessionId, revision, graph }`。项目文件不存在时 `revision` 为 `0` 且 `graph` 为 `null`。 |
| `modulo_set_architecture` | `{ graph }`，完整的[架构图](project-artifacts.md) | 保存到项目文件后返回 `{ revision, moduleCount, dependencyCount }`，结果出现在当前聊天的工具记录。 |

工具的输入校验错误包含原因及相关字段或节点。无法确认会话身份时拒绝调用。工具执行失败或保存失败时，面板维持最近保存的状态。Agent 可根据工具错误在同一会话修正，再重新提交。

## 会话面板

使用 `conversation.view` 注册小写 **modulo** 标签。浏览器以该标签的 DSH 会话 ID 读取或订阅。Host 使用现有 DSH Gateway 身份验证，确认调用者可访问该会话并且会话在当前 profile。未授权的会话不会返回图或存储状态。

| 只读 Remote | 请求 | 响应 |
| --- | --- | --- |
| `getArchitecture` | `{ sessionId }` | 一次读取 `{ sessionId, revision, graph }`。 |
| `watchArchitecture` | `{ sessionId }` | 首帧为同一完整记录，后续发送持久化成功的完整更新。重连建立新的首帧。 |

面板只接收当前所选会话的帧，并按流中的顺序显示项目文件更新。切换会话或关闭标签时清理旧订阅。项目文件不存在时展示空态，断线或读取失败时呈现相应状态。网络恢复后重新读取。

## 会话 Skill

Host 将随包的英文 Skill `modulo-architecture` 注册到 DSH 的 `skills` 服务。用户在当前会话发送 `/modulo-architecture` 后，DSH 向该次模型请求注入 Skill 正文。Agent 在当前会话回复和调用工具。图以工具成功保存的结果为准，浏览器 Remote 负责读取和订阅。
