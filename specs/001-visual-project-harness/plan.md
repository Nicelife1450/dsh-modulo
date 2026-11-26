# Implementation Plan · modulo 会话内架构可视化

**功能标识** `001-visual-project-harness`\
**修订日期** 2026-11-26\
**输入** [功能规格](spec.md)与[已确认的产品需求](../../docs/harness-requirements.md)

## Summary

`modulo` 作为 DSH Web bundle 安装并注册 `/modulo-architecture` Skill。原生会话 Agent 调用两个架构工具，Host 按会话保存一张图。Web 的会话标签订阅图并展示详情。

```mermaid
flowchart LR
    User[用户] -->|/modulo-architecture| Chat[当前 DSH 会话]
    Chat --> Agent[当前 Agent]
    Agent -->|读取或保存| Store[modulo 会话图存储]
    Store -->|完整记录与更新| Panel
```

## Technical Context

| 项目 | 首版选择 |
| --- | --- |
| 平台 | DSH Web `0.2.2-rc.5`，使用已经可以正常聊天的会话。首版在当前 Windows 环境验收。 |
| Host | 复用 DSH 工具和 Skill 注册、会话身份、Storage Domain 和 Typert Gateway。Agent 的模型、权限和工作目录由 DSH 管理。 |
| Client | 复用宿主 React、`conversation.view`、主题与语言。架构图、模块列表和详情共享会话图状态。 |
| 测试 | 用小型样例覆盖图校验、会话身份、持久化与订阅。用已构建包和真实 DSH Web 会话验证从聊天到图的完整使用路径。 |
| 发行 | 一个预构建 DSH bundle。保留必要的 Host、Client、Typert、图标和文案，移除旧工作流的资源与依赖。 |

## Constitution Check

项目章程目前仍是初始化模板。设计遵循本次已确认的产品需求。各设计决策记录在[研究](research.md)。

## Project Structure

- `src/contracts/` 保存图数据和只读 Remote 契约。
- `src/host/` 保存会话图服务、DSH 工具注册与只读 Remote。
- `src/client/` 保存会话标签、图和模块详情。
- `skills/modulo-architecture/` 保存随包英文 Skill。
- bundle、构建与测试保留现有入口，围绕新的功能验收整理。

细节见[数据模型](data-model.md)、[Web 与 Agent 契约](contracts/web-and-agent.md)和[架构数据契约](contracts/project-artifacts.md)。

## Design

1. **保存一张图。** 用共享结构校验模块、路径和边。以 DSH 会话 ID 绑定存储，在同一条记录中写入图和递增版本。存储成功后发布完整记录。浏览器可一次读取或订阅。
2. **复用原生 Agent。** 用 DSH 的工具注册接口为会话 Agent 提供读图和保存工具，从可信执行上下文取会话身份。Agent 用当前会话已有工具查看源文件，理解架构并提交。工具返回错误时由当前会话接续处理。
3. **展示并调用。** 在会话标签中呈现空态或图。节点与列表共用详情。在当前聊天发送 `/modulo-architecture` 来生成或更新图，由 DSH 加载 Skill。面板订阅保存事件显示图变化。
4. **精简旧版入口。** 以会话工具、Skill 和会话标签提供架构可视化。移除旧工作流的侧栏项目页、远程方法、独立执行、测试调度与资源打包。新图按会话写入独立数据表，预先存在的旧运行数据不参与显示。此次实施不删除用户已经持久化的旧记录。

## Implementation Order

先实现图契约、会话存储和 DSH 工具，随后使会话面板能读取、更新与展示，再收尾移除旧运行路径并从发行包验证。依赖和具体任务见[任务清单](tasks.md)，真实浏览器走查见[快速验收指南](quickstart.md)。
