# Data Model · 会话架构图

## 会话绑定与记录

每个 DSH profile 使用一个插件存储域。域内以 DSH `sessionId` 为键保存一条最新记录。Host 从浏览器授权的会话上下文或 Agent 的可信执行上下文核实绑定。模型写图时无需提供会话标识。两个会话即使具有相同的工作目录，也独立读取和更新。

| 字段 | 类型与约束 |
| --- | --- |
| `SessionArchitecture.sessionId` | 必填，使用经过 Host 验证的 DSH 会话标识。profile 内唯一。 |
| `SessionArchitecture.revision` | 必填，非负整数。无记录时的读取视图为 `0`。每次成功保存完整图递增 `1`，失败时不变。 |
| `SessionArchitecture.graph` | 持久记录中的必填 `ArchitectureGraph`。无记录的读取视图用 `null`。空图以两个空数组表示。 |

读取和订阅共享投影 `{ sessionId, revision, graph }`。写图以整张图为单位，在持久化成功后发布更新。并发保存按持久化顺序生效。刷新与重连重新读取该会话的当前完整记录。

## 架构图字段

| 字段 | 类型与约束 |
| --- | --- |
| `ArchitectureGraph.modules` | 必填，模块数组。允许为空。数组中的 `ArchitectureModule.id` 唯一。 |
| `ArchitectureGraph.dependencies` | 必填，有向依赖数组。允许为空。`from` 与 `to` 的有序组合唯一。 |
| `ArchitectureModule.id` | 必填，非空标识字符串。去除首尾空白后在图内唯一。同一模块修订时沿用现有 ID。 |
| `ArchitectureModule.name` | 必填，英文大驼峰标题。源码模块从主文件名去掉扩展名后转换，例如 `architecture-tools.ts` 对应 `ArchitectureTools`。常见文件名加目录前缀，例如 `host/index.ts` 对应 `HostIndex`。类和接口从源码声明名派生标题。 |
| `ArchitectureModule.responsibility` | 必填，说明模块用途的非空文本。 |
| `ArchitectureModule.sourcePaths` | 必填，当前会话工作区内实际存在的相对文件路径，可以为空。使用 `/` 分隔，保存时检查文件类型和归属。路径在详情中可点击打开。 |
| `ArchitectureModule.sourceDirectory` | 多文件模块必填。一个包含所有列出文件的工作区相对目录，工作区根目录用 `.`。目录在详情中以纯文本显示。 |
| `ArchitectureModule.uml` | 可选，包含 `kind`（`class`、`interface` 或 `module`）、`attributes` 属性数组和 `operations` 方法数组。从源码核对成员，属性和方法用小驼峰。属性省略类型，方法保留参数名并省略参数类型、默认值和返回类型。 |
| `ArchitectureDependency.from` | 必填，关系起点的模块 ID，必须存在于本图。 |
| `ArchitectureDependency.to` | 必填，关系目标的模块 ID，必须存在于本图，且与 `from` 不同。允许不同模块之间形成依赖环。 |
| `ArchitectureDependency.kind` | 可选，省略时为 `dependency`。也可取 `association`、`generalization` 或 `realization`。继承指向基类，实现指向接口。 |

浏览器里的节点选中、图或列表焦点和缩放状态都随面板使用维护。图的数据契约与示例见[架构数据契约](contracts/project-artifacts.md)。
