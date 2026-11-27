# Architecture · modulo 封闭分层与命名约束

**修订日期** 2026-11-27\
**状态** 已确认的重构设计；本文记录目标，运行代码尚未按此迁移。

本文是 [实施计划](plan.md) 的架构约束，覆盖整个插件。采用 **封闭分层架构（Closed Layered Architecture）**，逻辑方向为 **表现层 → 业务逻辑层 → 数据／资源访问层**。成熟实践及取舍见 [研究 D5–D7](research.md#d5--采用有明确职责的封闭分层)。此前 `docs/architecture-design/` 中的交互／应用／能力草案及统一 `Graph` 前缀方案已被本规格取代，不作为实施依据。

## 1 · 三层职责

| 层 | 负责 | 禁止承担 |
| --- | --- | --- |
| 表现层 | 图、详情、工具栏和 DOM 效果；当前包、选中项、缩放和页面状态；会话内浏览位置记忆；Agent 工具与浏览器请求的参数、结果适配。 | 投影和布局计算规则、图的业务校验、项目读写流程、直接读取项目文件。 |
| 业务逻辑层 | 项目图读写与订阅用例、调用者访问授权决策、图结构与关系规则、源码摘录核对、包投影、成员预览、卡片尺寸及完整布局计算流程。 | JSX、React Hook、DOM、侧栏 UI 控制、直接调用文件系统或直接操作 DSH 传输。 |
| 数据／资源访问层 | 受策略约束的文件读写、真实路径及文件事实读取、文件版本和变化观察；DSH 传输及编解码；ELK 等外部计算引擎适配。 | 根据用户操作决定业务流程、判断模块关系的业务含义、页面状态、调用上层模块。 |

表现层保留 React 状态，业务计算从表现层移出。Controller 决定页面何时使用或停止订阅，并忽略过期任务结果；SubscriptionService 负责已启动数据流内部的顺序、重连、取消和资源清理。布局算法的输入准备和结果含义归业务服务，调用外部布局引擎及读取其坐标的细节归资源适配器。DSH 侧栏打开属于表现层的宿主 UI 操作；项目源码内容的读取属于资源访问层。两者不使用一个含糊的“源码模块”混装。

## 2 · 依赖规则

| 发起方 | 允许的项目内依赖 |
| --- | --- |
| 表现层 | 本层模块、业务逻辑层的公开接口。 |
| 业务逻辑层 | 本层模块、数据／资源访问层的公开接口。 |
| 数据／资源访问层 | 本层模块。 |

- 禁止表现层直接导入、实例化或调用资源适配器；禁止低层导入上层。
- 上述约束覆盖运行时导入、`import type`、动态导入、路径别名以及转发导出。不能通过一个公共转发文件绕过约束。
- 本层的内部辅助模块由本层公开入口协调；调用方不安排其内部步骤。表现层不串联“投影 → 测量 → ELK”，一次调用图服务即可取得完整显示结果。
- 公开的请求、结果和错误类型由相邻层接口提供。资源端的数据形状和传输 DTO 可以作为资源接口的一部分；业务层据此建立并验证业务值，再向表现层提供自己的公开结果。资源模块不得反向导入业务模型或业务校验实现。
- 不新增任意层均可导入的 `common`、`utils`、全局状态容器或共享业务实现。复用逻辑必须有明确归属。
- 调用后返回结果、流式通知、取消信号，以及通过接口传递的函数值，不等于低层可以导入或定位上层实现。接口需要的值和回调由调用方提供，低层不得形成上层源文件依赖。
- 每个独立模块必须隐藏一项实际复杂性。只为满足层数而新增逐个转发参数的空服务不算完成重构；应先收拢现有用例或将行为归到合适的层。

### 启动与配套资产

DSH 加载入口、静态 Skill 注册、构建配置、样式、图标和类型声明是启动或配套资产，不构成第四个业务层。启动代码只调用表现层的公开注册入口，负责静态资产注册和清理，不承载项目业务或直接装配项目存储。下层资源由拥有它的业务入口在 DSH Context 生命周期中创建和复用。读取随包 Skill 属于静态资源加载，不等于读取用户项目源码。

例外范围必须通过具体入口和资产路径登记，不能将包含业务的文件标成“启动代码”以逃过依赖检查。

## 3 · 同层统一后缀

| 层／范围 | 模块名规则 | 文件名规则 | 示例 |
| --- | --- | --- | --- |
| 表现层 | `<职责>Controller` | `<职责>-controller.ts` 或 `.tsx` | `DiagramController`、`SessionController`、`AgentController`、`RemoteController`、`SourceController` |
| 业务逻辑层 | `<职责>Service` | `<职责>-service.ts` | `ProjectService`、`DiagramService`、`GraphValidationService`、`SourceValidationService`、`SubscriptionService` |
| 数据／资源访问层 | `<职责>Adapter` | `<职责>-adapter.ts` | `ProjectAdapter`、`SourceAdapter`、`LayoutAdapter`、`TransportAdapter` |
| 启动入口 | `<运行入口>Entry` | `<运行入口>-entry.ts` | `HostEntry`、`WebEntry`、`SkillEntry` |

命名依据是 **同层后缀一致，前半部分说明职责**，不要求统一 `Graph` 前缀。模块可以用函数实现，后缀不要求引入同名类、基类或继承体系。类型用 PascalCase，函数及方法用 lowerCamelCase；React Hook 的函数继续遵守 `use...` 约定，但所在业务模块文件仍按本层后缀命名。

以上是 `modulo` 自身源码的约束，不是对用户项目的命名要求。用户提交的架构图仍按真实文件和声明命名，不因使用本插件而被强制改成 Controller／Service／Adapter。样式、类型声明和测试按所属模块命名，不能在这些资产里隐藏生产业务逻辑。

## 4 · 目标目录与主要模块

生产目录按逻辑职责组织，不以浏览器／宿主作为两套顶层架构。迁移后原则上使用 `src/presentation/`、`src/services/`、`src/resources/`，启动入口位于 `src/entries/`。运行位置是模块及构建约束。

| 目标模块 | 运行位置 | 核心责任和接口 |
| --- | --- | --- |
| DiagramController | 浏览器 | 注册 modulo 视图，渲染卡片、连线、详情、工具栏和空态。消费页面状态和图服务结果。 |
| SessionController | 浏览器 | 当前会话的目录、选择、缩放、焦点、错误反馈和异步任务有效期；持有切换标签后仍存在的包路径记录。 |
| SourceController | 浏览器 | 生成可点击的文件 UI 地址并调用 DSH 既有侧栏，反馈打开失败。不会读取项目文件内容。 |
| AgentController | 宿主 | 注册既有读／保存工具，提取可信工具执行上下文，调用项目服务并适配工具结果和字段错误。 |
| RemoteController | 宿主 | 既有浏览器读／订阅入口，提取可信 RPC 上下文，只开放原有只读方法。 |
| ProjectService | 宿主 | 统一项目读取、验证后保存、订阅、授权和工作目录解析；协调两个宿主入口，共享项目资源生命周期。 |
| DiagramService | 浏览器 | 从原始图及请求目录得到完整显示结果，包括有效包路径、节点／边、预览内容、尺寸和布局。内部控制投影、尺寸准备和布局顺序。 |
| GraphValidationService | 浏览器可用的共享逻辑 | 图结构、标识、端点、声明和关系业务约束；旧图读取兼容及本层公开图值类型。 |
| SourceValidationService | 宿主 | 根据 SourceAdapter 提供的事实核对源码根、文件唯一性、引用和摘录；不直接读取文件。 |
| SubscriptionService | 浏览器 | 通过 TransportAdapter 完成既有读取／订阅用例，处理首帧、顺序、重连、取消和最近快照；向 Controller 提供可映射的连接结果。 |
| ProjectAdapter | 宿主 | 取得 DSH 当前注册 Agent、浏览器 peer、profile、活动／冷会话头及既有策略等项目访问事实；通过 DSH 文件系统执行文本读取、带版本保护的写入及变化观察。只返回可信事实并执行既有资源策略，业务授权决定归 ProjectService。 |
| SourceAdapter | 宿主 | 通过 DSH 文件系统提供源文件、目录、真实路径和文本事实，保持实际路径归属与写入策略边界。 |
| LayoutAdapter | 浏览器 | 将准备好的几何数据交给 ELK，返回坐标、端口和走线，隔离引擎格式与异常。 |
| TransportAdapter | 浏览器安全的协议定义及按执行位置绑定的实现 | 保留 DSH Typert 请求／快照形状、编解码、Client 挂载与 Host 注册所需适配；不决定项目权限或图业务规则。 |

必要的同层实现可以拆分，但必须保持同一后缀，并说明其隐藏的复杂性；不按旧文件一对一机械拆出一组空壳。目录和模块表是实施目标，不声称这些文件已存在。

### 原有职责的迁移归属

| 当前源码／职责 | 迁移目标 |
| --- | --- |
| `src/client/SessionGraph.tsx` 的 JSX、工具栏、详情和 DOM 效果 | DiagramController。 |
| 同文件的选择、缩放、目录及 `src/client/index.tsx` 的包路径记忆 | SessionController；渲染使用 Controller 的状态和动作。 |
| 同文件的名称／旧签名处理、包投影、成员预览 | DiagramService；业务数据准备集中管理。 |
| `src/client/architecture-scope.ts` | DiagramService 内部的投影实现。 |
| `src/client/architecture-layout.ts` | 卡片内容和尺寸规则归 DiagramService；ELK 格式与调用归 LayoutAdapter。二者使用同一份预览／尺寸输入。 |
| `src/client/use-architecture-layout.ts` | 页面任务的有效期归 SessionController；实际计算入口归 DiagramService，不保留纯转发 Hook。 |
| `src/client/ArchitectureSubscription.ts` | SubscriptionService；传输绑定细节下沉 TransportAdapter。 |
| `src/client/source-navigation.ts` | SourceController，作为既有宿主 UI 行为。 |
| `src/host/architecture-tools.ts` | 工具声明和结果适配归 AgentController；保存用例归 ProjectService；图和源码核对归相应 ValidationService。 |
| `src/host/architecture-service.ts` | RPC 注册和响应适配归 RemoteController；授权、冷／活动会话目录解析和读／订阅用例归 ProjectService，底层 DSH 会话事实通过资源接口取得。 |
| `src/host/architecture-store.ts` | 文件与版本原语归 ProjectAdapter；保存记录解释、修订号规则和读写用例归 ProjectService，既有并发保护必须保持。 |
| `src/host/architecture-sources.ts` | 摘录和关系规则归 SourceValidationService；读取文本／目录／真实路径事实归 SourceAdapter。 |
| `src/contracts/session-architecture.ts` | 业务约束和公开图值归 GraphValidationService；需要在传输接口表达的 DTO 形状归 TransportAdapter 的公开契约；禁止 Adapter 导入 Service。 |
| `src/contracts/architecture-remote.ts` | 既有传输标识、描述和绑定归 TransportAdapter；表现层从 Service 接口取得所需类型和注册能力。 |
| 原有 Host／Client 入口及 `src/architecture-skill.ts` | Entry 启动及随包静态 Skill 资产注册，不作为用户项目业务模块。 |

## 5 · 两个执行位置，一套分层

浏览器与 DSH 宿主之间仍有运行边界：浏览器运行 React 与 ELK，宿主运行 Agent 工具、源码核对和文件持久化。后缀表示逻辑职责，不表示部署位置。保留 DSH 要求的两个构建／加载入口及既有 Typert 通信，不新增服务器，不将宿主代码打进浏览器。

- 浏览器 Controller → DiagramService → LayoutAdapter 是同进程显示计算。
- 浏览器 Controller → SubscriptionService → TransportAdapter → 既有 DSH 消息通道，是浏览器的数据读取路径。
- 宿主 RemoteController → ProjectService → ProjectAdapter 是同一读取请求在宿主的处理路径。
- AgentController → ProjectService，协调同层 GraphValidationService／SourceValidationService 并通过 ProjectAdapter 保存；SourceValidationService 通过 SourceAdapter 获取源码事实。
- 浏览器到宿主的消息不是资源层反向导入宿主 Controller。源码依赖与运行时消息流分别检查。

共享或浏览器使用的 Service／Adapter 不得运行时导入宿主文件系统、会话存储实现或 Host 专用服务。类型引用也必须满足逻辑层方向。协议仍只开放浏览器 `getArchitecture`、`watchArchitecture`，工具仍为 `modulo_get_architecture`、`modulo_set_architecture`；内部重命名不改变这些标识。

## 6 · 保持的行为与契约

1. 图继续以 `{ revision, graph }` 写入项目 `.agents/modulo/architecture.json`，不改为会话表或新数据库；同目录共享，不同目录隔离。
2. 保留逐文件节点、按真实目录投影的包、直接外部依赖、声明分组、关联／继承／实现及来源校验；旧图兼容规则保持。
3. UI 只提供英文，Agent 职责描述按原文展示。源码路径、摘录和声明名保持核对所需的实际拼写；节点标题和成员标签继续既有大小写与签名精简规则，不作自然语言翻译或新增语言校验。
4. 文件级成员分组保留 Module scope 文案。关系固定使用 Depends on／Used by，每项只显示“节点名 · 关系类型”；不恢复路径、声明端点、Member 或 Source evidence。`member`／`evidence` 字段仍用于保存和验证。
5. 同一会话切到聊天再切回时保留嵌套包路径；会话各自记忆；浏览器刷新或插件重新加载后回到总览，图仍从项目文件读取。目录失效或变成新源码根时清理旧路径。
6. 并发保存、失败不覆盖原图、未经授权不可读、冷会话读取、连接恢复、版本回退、流取消和卸载清理保持。
7. 布局的边界连接、独立端口、避免穿卡片和现有缩放／源码预览保持。

## 7 · 实施与验收门槛

本次只更新文档。后续实施按 [任务清单](tasks.md) 逐项验证，不把目标目录、声明草案或文档校验视为已完成重构。

- 依赖检查覆盖三个目录、路径别名、类型导入、动态导入和转发导出；非法方向及跨级依赖数为零。
- 生产业务模块后缀全部符合所属层；资产和 Entry 采用明确路径范围，不允许扩大例外。
- 浏览器产物不存在宿主运行时导入；既有两项工具、两项只读 Remote 和 Skill 均可注册与清理。
- 用图服务的完整计算接口验证内容和布局，测试不依赖 React Hook 的调用序号，也不为每个私有函数制造测试出口。
- 通过既有产品行为和新增依赖边界验收；真实已登录页面的结果与自动化检查分开记录。
- 不以删了多少文件作为成功标准，以职责清楚、规则有唯一归属、调用方无需掌握下层内部步骤来验收。
