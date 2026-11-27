# Data Model · 会话架构图

## 项目文件和会话读取

每个 DSH 项目工作目录使用 `.agents/modulo/architecture.json` 保存一条 `{ revision, graph }` 记录。同一目录的会话读写同一文件。Host 从已授权的浏览器会话或 Agent 执行上下文取得工作目录。图中的源码路径也以该目录为基准。

| 字段 | 类型与约束 |
| --- | --- |
| `revision` | 必填，正整数。每次成功保存完整图递增 `1`，失败时不变。无文件时的读取视图为 `0`。 |
| `graph` | 必填 `ArchitectureGraph`。无文件时的读取视图用 `null`。空图以两个空数组表示。 |

Host 为浏览器读取和订阅补上已授权的 `sessionId`，用来关联请求。写入以整张图为单位，使用 DSH 文件系统的带版本保护的原子替换。面板根据文件版本读取更新，刷新与重连也直接读取项目文件。

## 架构图字段

| 字段 | 类型与约束 |
| --- | --- |
| `ArchitectureGraph.sourceRoot` | 新写入必填。实际存在的工作区相对目录，工作区根用 `.`。非空图至少有一个文件位于其下。旧图缺少此字段时仍可读取。 |
| `ArchitectureGraph.modules` | 必填，文件节点数组，可为空。每个 ID 和每个源文件在图内唯一。 |
| `ArchitectureGraph.dependencies` | 必填，有向关系数组。允许为空。同一对文件可有多条不同关系。关系类型、声明端点和关联字段均相同时视为重复。 |
| `ArchitectureModule.id` | 必填，小写 kebab-case。文件节点修订时沿用现有 ID。 |
| `ArchitectureModule.name` | 必填，英文大驼峰标题。源码模块从主文件名去掉扩展名后转换，例如 `architecture-tools.ts` 对应 `ArchitectureTools`。常见文件名加目录前缀，例如 `host/index.ts` 对应 `HostIndex`。 |
| `ArchitectureModule.responsibility` | 必填，说明模块用途的非空文本。 |
| `ArchitectureModule.sourcePaths` | 必填，恰好一条当前会话工作区内实际存在的相对文件路径。使用 `/` 分隔，保存时检查文件类型和归属。 |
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

浏览器里的节点选中、图或列表焦点和缩放状态都随面板使用维护。图的数据契约与示例见[架构数据契约](contracts/project-artifacts.md)。
