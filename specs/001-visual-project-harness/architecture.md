# Architecture · modulo Host、Client、Contracts 与 Persistence

**修订日期** 2026-11-28\
**状态** 用户已授权直接重构生产源码；实现与验证结果见 [任务记录](tasks.md)。

本设计取代此前表现／业务／资源分层、统一 Controller／Service／Adapter 后缀，以及 `view/`、`service/` 生产目录方案。逻辑职责仍为**前端、后端服务与数据持久化**，公开契约单列 `contracts/`；生产源码使用 `host/`、`client/`、`contracts/`、`persistence/` 四个目录。四目录不是严格相邻的四层，依赖以如下矩阵为准。模块按实际职责命名，不强制统一后缀；此次目录调整保留 ProjectService 归拢与纯文本 Store 的重构成果。

## 1 · 职责与依赖

| 职责 | 目录 | 内容 | 允许的项目内依赖 |
| --- | --- | --- | --- |
| 前端 | `src/client/` | 全部前端：React 展示、导航、选择、缩放、页面状态、源码打开、订阅反馈；包投影、成员预览、尺寸与 ELK 布局；保留原 view 文件名 | `client/`；仅精确入口 `contracts/architecture-protocol.ts` |
| 后端服务与入口 | `src/host/` | Host／Skill 注册、Agent 工具与 Remote 接入、可信调用者授权、会话／目录解析、源码核对、读写和订阅用例、修订号与旧图解释 | `host/`、`contracts/`、`persistence/` |
| 公开契约 | `src/contracts/` | `architecture-protocol.ts` 公开图类型、现有 Remote 描述符与只读接口；`architecture-model.ts` 提供数据结构、校验与旧图兼容 | 仅 `contracts/` |
| 数据持久化 | `src/persistence/` | 受策略保护的原始文本读取、原子更新、文件版本观察、并发冲突重试与取消 | 仅 `persistence/` |

矩阵以外的项目内依赖均禁止。约束覆盖普通／类型导入、动态导入、require、重导出和路径别名。所有生产文件必须归属这四个目录，没有根目录生产文件例外；不能借助转发文件绕过边界。

`contracts/` 整个目录必须 browser-safe，不能导出或导入 Host 服务、持久化实现、Node 专用能力。前端跨目录导入只允许精确入口 `contracts/architecture-protocol.ts`，不能直接导入 `architecture-model.ts`。源码依赖与 RPC 消息路径分别理解；浏览器通过现有 DSH 通道抵达 Host 服务入口。

### Host 包内职责边界

目录矩阵只说明包间关系；同包不代表任何模块都能相互调用。Host 内继续按以下职责约束源码依赖，包括类型导入和转发：

| 模块职责 | 允许的 Host 内依赖 | 持久化访问 |
| --- | --- | --- |
| index 启动注册 | Skill、工具接入、Remote 接入、ProjectService | 禁止直接访问 |
| architecture-skill 静态资产 | 不依赖项目业务模块 | 禁止 |
| architecture-tools／architecture-service 接入 | ProjectService、中立项目错误 | 禁止直接访问 |
| project-service 项目用例 | architecture-sources、中立项目错误 | 允许 |
| architecture-sources 源码核对 | 中立项目错误 | 不依赖项目图存储，通过 DSH 读取源文件事实 |
| project-errors 中立错误 | 无其他 Host 模块依赖 | 禁止 |

ProjectService 与源码核对不能在运行时导入工具或 RPC 错误封装；它们抛出中立的校验／访问错误，接入模块才转换为 ToolArgsError 或既有 RemoteError。可信执行上下文的纯类型引用保留。

ProjectService 对入口只公开完整的 Agent／浏览器用例及生命周期清理，内部原始读取、提交和观察步骤不作为公开接口。测试通过受保护用例验证保存规则，不能为了测试保留绕过源码核对的保存入口。

Contracts 内协议可依赖图模型，图模型不能反向依赖协议。Client 的视图、投影、尺寸与 ELK 显示计算沿用已确认职责，不据此给每个包再套一套三层；Persistence 当前只有一个独立文本存储模块。

## 2 · 前端

- 会话标签、英文文案、每会话包路径记忆和连接状态归视图。
- 前端投影在完整文件图上过滤无入边且无出边的孤立文件，再做包聚合，隐藏仅含孤立文件的包；保留被依赖目标和包内关系。保存图不因显示过滤改变。
- 包投影保留跨边界的双向一跳关系，补齐包外引用者和被依赖文件；根总览也包含直接关联的根外工作区文件。新增外部节点不成为递归展开入口，包聚合仍保留方向并按端点对去重。
- 包外卡片及其相邻跨包连线默认淡化，通过原生hover／focus-visible同步恢复该卡片和对应连线；选中的外部模块及任何选中模块的相邻边保持清晰。初始不默认选中，未选择时仍绘制画布，只有显式选择才显示详情；失效选择清空，不回退首项。索引来自实际布局scope，避免异步布局期间混用新旧图。
- 图渲染与交互保留在 SessionGraph；投影、布局及源码导航仍按各自复杂性分文件。
- 计算不依赖 DOM 的部分保持纯输入／输出；ELK 在浏览器执行，无须绕行后端。
- 浏览器可达的运行模块不得导入 Node 文件系统、宿主会话实现或其他 Host 专用服务。
- 不承诺额外持久化选择与缩放；包路径仅在当前插件注册生命周期内记忆。

## 3 · 服务接口

浏览器 Remote 保持 `getArchitecture({ sessionId })`、`watchArchitecture({ sessionId })`。Agent 保持 `modulo_get_architecture`、`modulo_set_architecture({ graph })`。工具执行上下文和 RPC 上下文只能从 DSH 取得，不能把输入参数中的身份或目录当成可信事实。

ProjectService 统一这些入口的项目操作：

1. 校验 Agent 或浏览器身份及 profile；解析活动／冷会话工作目录与写入策略。
2. 读取时解释持久化文本，校验保存记录并附加会话 ID；不存在文件时返回 revision 0 与 null 图。
3. 保存时先校验图与实际源码，再在持久化原子更新回调内解释最近记录、计算下一修订号并序列化。
4. 订阅时将原始文件首帧和变化映射为完整项目图视图，包括合法文件回退和删除。

图结构／兼容校验归 contracts/architecture-model；源码事实和证据核对归 host/architecture-sources，允许通过 DSH 文件系统读取源码。这不是项目图持久化，不能为凑层数引入空转发。

工具模块负责 schema、字段错误和工具结果；Remote 模块负责既有 RPC 注册与响应适配。两者复用同一 ProjectService 和 Context 生命周期，不能各自维护另一套图状态。

## 4 · 持久化接口

ArchitectureStore 面向原始文本，不导入 contracts 图模型、Host 服务或校验器。核心操作为读取、带版本保护的更新和变化观察；具体签名以生产源码为准。

- 读取返回现有文本或缺失状态。
- 原子更新接收可信 DSH 写入策略及纯同步变换回调。每次冲突重试都重读文本并重新运行回调；服务负责 JSON 格式、图规则及修订号。
- 写入继续采用 createIfAbsent／replaceIfVersion，最多初次尝试加三次冲突重试。回调失败不得覆盖原图。
- 真实路径、父目录类型、工作区归属和既有文件策略继续核对；不能通过符号链接逃出项目。
- 观察提供完整首帧，按文件版本检测创建、替换、回退、删除；取消及 Context 清理终止等待。

保存仍为项目 `.agents/modulo/architecture.json` 中的 `{ revision, graph }`。业务修订号与底层文件版本是两个不同概念，合法修订号回退不能被订阅丢弃。

## 5 · 外部依赖与启动范围

依赖矩阵针对项目内源码关系。React／ELK 属于视图使用的外部能力，DSH 会话和源码读取属于服务使用的能力，DSH 图文件 I/O 属于持久化能力。外部 API 无须一律绕经持久化。

Host 入口为 `src/host/index.ts`，静态 Skill 注册为 `src/host/architecture-skill.ts`；CSS 与类型声明随前端归入 `src/client/`。Host 入口调用同目录服务注册入口及静态 Skill 注册，不直接装配存储。Host 服务负责共享存储的创建和 Context 清理。静态 Skill 读取不能扩展成用户项目业务访问。所有启动文件均服从四目录矩阵，不设根目录例外。

构建、工具／Remote、图标、Skill 和 UI 行为保持兼容；不新增服务器、数据库、模型、用户设置或审批机制。

## 6 · 验收

- 运行依赖检查，覆盖包间矩阵及 Host 包内职责方向、工具／RPC 错误适配边界、Contracts 模型反向协议依赖，以及类型、动态、转发和别名违规。目录检查通过不能单独证明服务公开用例满足授权与校验保证；相应行为还须经集成测试验证。
- 构建并检查实际浏览器产物的输入，确保不带入 Host 或持久化运行代码。
- 回归授权、冷会话、共享项目、并发修订号、失败不覆盖、外部文件变化、取消、重连、投影、布局和原有 UI。
- 实际已登录页面的视觉／交互验收单列，不能用构建与自动化通过代替。
- 更新 modulo 图时引用实际源码文件，不将接口草稿或未来模块当成已实现代码。
