# Research · modulo 会话内架构可视化

本研究记录新规格所用的 DSH 扩展点。结论依据当前安装的 DSH `0.2.2-rc.5` 源码。实际安装、模型工具可见性和浏览器交互由[快速验收指南](quickstart.md)验证。

## D1 · 使用当前会话的 Agent

DSH 的工具注册接口支持为 Agent 提供工具定义和输入约束。工具执行上下文可识别调用的 Agent，Host 可据此把读写绑定到 DSH 的会话标识，并验证会话仍属于本 profile。客户端发送消息和工具执行均使用当前会话的 DSH 配置。插件注册工具时沿用现有能力设置。

源码依据为 `@deepseek-ai/dsh-tools` 的 `defineTool`、`tools.register`、`ToolRunContext`，以及 `@deepseek-ai/dsh-agent` 与 `@deepseek-ai/dsh-session` 的会话归属。实现验收须在普通项目会话中确认两项工具可发现、可调用，且调用只读写该会话的图。[工具契约](contracts/web-and-agent.md#原生-dsh-会话工具)

## D2 · 原生会话标签和消息通道

`conversation.view` 是会话作用域的列表槽。其条目提供会话标识。Host 通过 `ctx.skills.register` 注册随包 Skill，DSH Web 通过 `skills/list` 发现它。发送 `/modulo-architecture` 时，`dsh-tool-skill` 将说明注入当前会话的模型步骤。

依据 `@deepseek-ai/dsh-client-ui-conversation` 的 `src/client/apply.ts`、`src/client/contract/slots.ts` 与 `src/client/service.ts`。Client 仍由 DSH 模块加载器加载，挂载 Typert 描述符后显式注入对应 `remote.modulo` 服务。会话标签的显示时机沿用 DSH 原生的会话视图。[面板契约](contracts/web-and-agent.md#会话面板)

## D3 · 按会话持久化并发布

Storage Domain 提供持久化后的变更事件。这里只保存每个会话的一条图记录，因此一次原子替换就能覆盖节点和边，发布完整记录也能简化重连。使用独立图存储域，避免把旧版运行结构当作图数据加载或迁移。

依据 `@deepseek-ai/dsh-storage-domain` 的 `defineDomain`、`KvTable` 和 `domain/changed`，以及 `@deepseek-ai/dsh-api-gateway` 的 Remote 调用与订阅能力。现有客户端的重连处理可缩减到同一会话的完整记录。 [数据模型](data-model.md)

## D4 · 由 Agent 描述架构

用户可在聊天中指定希望看到的粒度。Agent 利用原生工具查看现有项目，根据代码或用户提供的描述提交模块和方向，`modulo` 校验结构并画图。图允许孤立节点、双向依赖和跨节点依赖环。仅有模块职责和相关路径时也能保存一张有用的图，因而无需语言专用解析器或项目清单。[架构数据契约](contracts/project-artifacts.md)
