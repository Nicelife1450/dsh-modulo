# Data Model · 项目共享架构图


**修订日期** 2026-11-28\
**范围** 本次更新记录已确认的行为与[分层架构](architecture.md)约束，沿用现有图字段和持久化格式。

## 项目文件和会话读取

每个 DSH 项目工作目录使用 `.agents/modulo/architecture.json` 保存一条 `{ revision, graph }` 记录。同一目录的会话读写同一文件。Host 从已授权的浏览器会话或 Agent 执行上下文取得工作目录。图中的源码路径也以该目录为基准。

| 字段 | 类型与约束 |
| --- | --- |
| `revision` | 必填，正整数。每次成功保存完整图递增 `1`，失败时不变。无文件时的读取视图为 `0`。 |
| `graph` | 必填 `ArchitectureGraph`。无文件时的读取视图用 `null`。空图的 `modules` 和 `dependencies` 为空数组，新写入仍包含 `sourceRoot`。 |

Host 为浏览器读取和订阅补上已授权的 `sessionId`，用来关联请求及解析项目工作目录；该标识不把项目图变成会话私有记录。写入以整张图为单位，使用 DSH 文件系统的带版本保护的原子替换。面板根据文件版本读取更新，刷新与重连也直接读取项目文件。本次重构沿用这一文件记录，不引入数据库、Schema 迁移、模型或额外服务端。

## 架构图字段

| 字段 | 类型与约束 |
| --- | --- |
| `ArchitectureGraph.sourceRoot` | 新写入必填。实际存在的工作区相对目录，工作区根用 `.`。非空图至少有一个文件位于其下。旧图缺少此字段时仍可读取。 |
| `ArchitectureGraph.modules` | 必填，文件节点数组，可为空。每个 ID 和每个源文件在图内唯一。 |
| `ArchitectureGraph.dependencies` | 必填，有向关系数组。允许为空。同一对文件可有多条不同关系。关系类型、声明端点和关联字段均相同时视为重复。 |
| `ArchitectureModule.id` | 必填，小写 kebab-case。文件节点修订时沿用现有 ID。 |
| `ArchitectureModule.name` | 必填，英文大驼峰标题。源码模块从主文件名去掉扩展名后转换，例如 `architecture-tools.ts` 对应 `ArchitectureTools`。常见文件名加目录前缀，例如 `host/index.ts` 对应 `HostIndex`。 |
| `ArchitectureModule.responsibility` | 必填，说明模块用途的非空文本。 |
| `ArchitectureModule.sourcePaths` | 必填，恰好一条当前项目工作区内实际存在的相对文件路径。使用 `/` 分隔，保存时检查文件类型和归属。 |
| `ArchitectureModule.sourceDirectory` | 旧版图可读字段。新版的包路径由文件路径推导。 |
| `ArchitectureModule.members` | 可选，包含文件级 `attributes` 属性数组和 `operations` 函数数组，只列其他文件实际使用的成员。 |
| `ArchitectureModule.declarations` | 可选，每个类或接口包含确切的 `name`、`kind` 及各自的 `attributes` 和 `operations`。文件级和类型成员可以同时存在。 |
| `ArchitectureModule.uml` | 旧版图的单组成员字段。保存新版图时改用 `members` 和 `declarations`。 |
| `ArchitectureDependency.from` | 必填，关系起点的模块 ID，必须存在于本图。 |
| `ArchitectureDependency.to` | 必填，关系目标的模块 ID，必须存在于本图，且与 `from` 不同。允许不同模块之间形成依赖环。 |
| `ArchitectureDependency.kind` | 省略时为 `dependency`，表示直接使用。`generalization` 表示显式继承，`realization` 表示显式实现接口，`association` 表示类的字段或属性持有另一类型的引用。 |
| `ArchitectureDependency.fromDeclaration`、`toDeclaration` | 继承、实现和关联必填，分别指向两份文件内的命名声明。 |
| `ArchitectureDependency.member` | 关联必填，使用保存目标引用的字段或属性在源码中的确切名称。 |
| `ArchitectureDependency.evidence` | 继承、实现和关联必填。包含源码文件内的一基行号 `line` 和逐字摘录 `text`。若源码使用目标的别名，填 `targetReference`。 |

关系中的声明名、`member` 和 `evidence` 继续保存并按既有规则校验；文件级 `members` 和类型级 `declarations` 也继续用于成员展示。关系列表的精简只改变 UI，不删除或放宽这些字段。外部用户项目的声明名、源码路径和摘录保留确切拼写，标识不做自然语言翻译；节点标题、成员标签与方法签名继续按既有 PascalCase／lowerCamelCase 及精简签名规则展示。modulo 自身的目录依赖规则不约束其他项目提交的架构图。

## 浏览器状态与展示

孤立文件的隐藏只发生在前端投影：以完整已保存图的所有关系端点确定可见文件，任何关系种类的入边或出边都保留该文件。过滤先于目录包聚合，因此只有内部关系而没有包外连线的包仍显示；只含孤立文件的包不显示。没有sourceRoot的旧图同样过滤。当前目录因最后一条关系消失而不可见时回总览并清理会话目录记忆；全图均孤立时显示英文 No connected files to display.。保存的数据和修订号不因显示过滤而改变。

每个包包括当前层及直接关联的包外文件，兼顾包内依赖外部和外部引用包内两方向；源码根也显示直接关联的根外工作区文件。只展开一跳，不展示外部之间的关系。所有图中包外卡片及跨包连线默认淡化，悬停或键盘可见聚焦时恢复对应文件和相邻连线；悬停与可见焦点由浏览器原生交互状态决定，不保存曝光状态；选中的外部模块始终清晰，任何选中模块的相邻连线也保持清晰。包内节点和内部连线保持清晰。

初始及进入包后没有默认选择，未选择时仍显示完整画布，模块下拉框显示选择提示，详情区域不显示。用户可点卡片或下拉框显式选择，也可选择提示项清空。选中项在当前可见图中消失时清空选择与对应失败状态，不自动选择首个模块，恢复该模块也不会复活旧选择。

浏览器视图 维护页面挂载、节点选中、图或列表焦点、缩放、包导航和任务有效期，并启停页面对订阅的使用；前端订阅模块 负责运行流的重连、顺序、取消和清理。当前包目录按 DSH 会话分别保存在浏览器 Client 注册的生命周期内：进入嵌套包后从 **modulo** 切回 Chat，再返回 **modulo**，仍显示该会话最后的包目录；切换会话时各自恢复。目录记忆不写入图文件或 Remote 消息。原目录被移除或成为新的源码根时，归一化为有效总览并清理旧目录记录。整页刷新或结束该注册生命周期后，目录回到图的源码根；项目共享图仍从文件恢复。此目录规则不新增选择或缩放的持久化承诺。

modulo 自有 UI 文案使用英文；Agent 提交的职责描述逐字展示。外部项目标识不做自然语言翻译，节点标题、成员标签和方法签名保留既有格式化规则。详情的两个关系列表固定名为 `Depends on` 和 `Used by`，每项只展示 `node name · kind`。路径、两端声明、`Member` 和 `Source evidence` 不出现在这两个列表中。源码路径、文件打开入口及节点成员仍在各自既有位置展示。

## 内部职责边界

[分层架构](architecture.md)按前端、后端服务与数据持久化划分逻辑职责，公开契约单列 contracts。生产目录为 host/client/contracts/persistence，依赖矩阵覆盖类型、动态导入、转发和别名。client 只通过精确 contracts/architecture-protocol.ts 公开入口跨目录取得图及订阅，显示计算仍在前端；contracts 整目录 browser-safe，结构校验与兼容模型位于 contracts/architecture-model.ts。服务负责授权、图校验、源码匹配、记录解释与修订号，源码事实通过 DSH 文件系统读取。持久化仅提供原始文本及版本保护，不导入上层模型；原子更新回调由服务计算完整保存记录。Host 与 Skill 入口归 host，所有生产文件归四目录，没有根目录例外。本次不增加图字段或改变线协议。

图的数据契约与示例见[架构数据契约](contracts/project-artifacts.md)。
