# Research · modulo 接入与封闭分层决策

> 2026-11-27 后续决定：用户已明确生产目录采用 host/client/contracts/persistence，替代 view/service 目录方案。逻辑职责为前端、后端服务与数据持久化，公开契约单列，不把四目录视为严格相邻四层；不再统一 Controller／Service／Adapter 后缀。下文 D5–D7 的封闭相邻层、目录及命名决定均已被取代，D2 的 SessionController、D3 的 ProjectAdapter 归属也仅作旧设计历史记录；当前分别由 client 页面状态与纯文本 ArchitectureStore 承担。其余当时环境、安装、测试状态同为历史记录，当前职责与依赖规则以 [架构约束](architecture.md) 为准，交付状态以 [任务记录](tasks.md) 为准。

**修订日期** 2026-11-27

DSH 接入结论依据当前安装的 `0.2.2-rc.5` 源码及现有插件实现。分层依据使用下列公开的一手资料。本文件保留研究历史，不将旧设计或历史验证记为本轮迁移结果；规范以 [架构约束](architecture.md) 为准。

## D1 · 使用当前会话的 Agent

沿用 DSH 工具注册、调用、结果展示和资源清理。工具执行上下文提供可信 Agent／会话身份，服务还需核对该身份属于当前 profile。请求参数不能自带受信任的工作目录、权限、模型或凭据。

源码依据包括 `@deepseek-ai/dsh-tools` 的 defineTool／tools.register／ToolRunContext，以及 Agent 和 Session 注册关系。两项工具仍为 modulo_get_architecture 和 modulo_set_architecture。身份事实由入口及资源接口取得，授权和项目用例归 ProjectService。[契约](contracts/web-and-agent.md)

## D2 · 原生标签、Skill 与浏览位置

保留 conversation.view、现有 Typert Client 挂载和随包 Skill 注册；DSH 在当前聊天处理 /modulo-architecture。

安装版本的 DefaultConversationViews 只渲染当前选中的视图，切换到聊天会卸载 modulo 面板。包路径必须放在插件注册生命周期的会话页面状态中，不能只放在被卸载的渲染函数内。该记录按 sessionId 区分，不写入共享项目图；刷新或重载后从总览开始。目标归属为表现层 SessionController。

## D3 · 项目文件持久化及观察

当前图保存在项目 `.agents/modulo/architecture.json`，内容为 `{ revision, graph }`。同目录会话共享图，读取时附加已授权的 sessionId；不同目录隔离。此决定取代早期“按会话使用 Storage Domain”的方案。

当前实现使用 DSH 文件系统的实际路径、文件类型及归属检查和版本保护的写入；检测图文件版本变化可处理创建、原子替换、外部替换、删除和 Git 回退。内存事件或修订号的单调增加不能代替对项目文件的读取。

重构中，原始文件和版本访问归 ProjectAdapter，保存记录及修订号用例归 ProjectService。保留取消、卸载、有限冲突重试、失败不覆盖图和冷会话读取。[数据模型](data-model.md)

## D4 · Agent 检查源码并提交图

图仍由当前 Agent 检查项目后提交，一文件一节点。插件保留结构、实际路径、声明、必要摘录及名称引用核对，图可以包含孤立节点、双向边和依赖环。保存校验不能被描述成完整编译器语义证明。

成员分组、关系字段和必要证据仍保存。UI 仅用英文显示已有简洁关系信息；隐藏 member／evidence 的展示不等于删除其数据或验证。没有新增自动翻译、源码分析框架或后台自动改图。[架构数据契约](contracts/project-artifacts.md)

## D5 · 采用有明确职责的封闭分层（已取代的历史决定）

**决定** 整个插件采用表现层 → 业务逻辑层 → 数据／资源访问层，并选择封闭层约束，只依赖同层或相邻下层公开接口。类型导入、动态导入和转发不能绕过该规则。

**依据**：

1. [Martin Fowler：Presentation Domain Data Layering](https://martinfowler.com/bliki/PresentationDomainDataLayering.html) 将表现、领域／业务逻辑、数据访问分开。计算与业务校验属于业务逻辑，持久化或外部服务交互归数据访问；降低每次修改所需关注的范围。文章明确区分逻辑层与物理部署，并允许同一逻辑层跨执行位置。
2. [Microsoft：N-tier architecture style](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/n-tier) 明确定义 closed layer 只能调用紧邻下层、open layer 可以跳过中间层，并提示封闭分层可能产生无价值的转发。这里采纳其逻辑依赖定义，不采纳 Azure 虚拟机、数据库或网络拓扑作为插件需求。
3. [Patterns of Enterprise Application Architecture：Service Layer](https://martinfowler.com/eaaCatalog/serviceLayer.html) 描述多个交互入口复用同一组应用操作，避免在 UI、工具或集成入口重复业务流程。项目读写与授权因此集中在 ProjectService，而非分别复制到 Agent 工具和浏览器 Remote。

**修正此前草案**：交互／应用／能力的自定义划分将布局计算、业务校验、存储和宿主适配混为“能力”，分类不稳定；此前统一 Graph 前缀也不能表达层次。两者均不作为本次实施依据。

**取舍**：使用小规模、可验证的分层，不引入大型 DDD／微服务／通用服务容器。允许业务服务有内部同层函数或模块，但不能让调用方拼装内部管线。任何只做机械转发的新增模块都需重新审视归属，不以文件数量作为质量指标。

## D6 · 以同层后缀表达职责（已取代的历史决定）

**决定** 表现层模块统一 Controller 后缀，业务模块统一 Service 后缀，数据／资源模块统一 Adapter 后缀。文件名使用同样的 kebab-case 后缀。职责词在前，不强制统一 Graph 前缀。

Controller 用来表示交互／页面控制，不要求引入控制器类；Service 表示业务计算或用例，不等同于独立进程；Adapter 表示外部资源和库的适配，不要求新增继承体系。React Hook 仍使用 use 函数名前缀，文件按本层规则命名。

入口和资产按明确范围处理，不能给业务文件挂“工具／公共／配置”标签规避规则。该命名决定仅适用于 modulo，自然不限制用户项目真实文件的命名。

## D7 · 统一逻辑设计，保留执行与接口事实（已取代的历史决定）

**决定** 源目录按层次组织；浏览器／宿主只是运行位置。保留 DSH 所需 Host／Client 加载入口、普通 Agent 工具、只读 Typert Remote、包文件和 Skill，不创建新服务器或改动线协议。

浏览器 Controller 经业务服务使用浏览器安全的传输／布局适配；宿主 Controller 经 ProjectService 使用文件与会话事实适配。消息传输抵达宿主入口，是两个执行上下文间的运行路径，不是资源模块在源码中反向导入表现模块。

公开 DTO 与资源返回事实按相邻层接口暴露。Adapter 不导入 Service 的业务模型／校验代码；Controller 不越层导入 Adapter。浏览器可用模块不得导入 Host 实现。通过类型转发把下层实现伪装为上层公开入口同样不允许。

上述分层、目录和后缀决定仅保留为被取代的历史记录；当前规范直接更新现有 specs，不新增接口稿。ProjectService 统一项目用例、Store 不反向依赖模型等职责成果继续保留。后续代码完成与安装、真实页面结果以 [任务记录](tasks.md) 为准。
