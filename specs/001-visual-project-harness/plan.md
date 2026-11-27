# Implementation Plan · modulo 封闭分层重构

**功能标识** `001-visual-project-harness`\
**修订日期** 2026-11-27\
**输入** [功能规格](spec.md)、[架构约束](architecture.md)、[研究](research.md)\
**状态** 本次更新文档；实现和发行按任务逐项验证。

## Summary

modulo 继续作为一个 DSH Web bundle，通过普通会话的两个工具和随包 Skill 生成／更新项目图，浏览器面板读取和展示同一项目文件。重构采用 **表现层 → 业务逻辑层 → 数据／资源访问层** 的封闭分层，覆盖整个插件，不再把浏览器与宿主各画成一套架构。

目标是减少调用方需要理解的细节、统一规则归属并保持现有行为。文件数减少不是完成标准。层次和命名的规范入口为 [architecture.md](architecture.md)，此前统一 Graph 前缀及“交互／应用／能力”草案不再有效。

## Technical Context

| 项目 | 约束 |
| --- | --- |
| 平台 | DSH Web `0.2.2-rc.5`，当前 Windows 环境，Node 24、宿主 React 与现有构建链。 |
| 运行位置 | 浏览器负责 React／DOM／ELK；宿主负责 Agent 工具、可信会话访问和文件读写。保留两个 DSH 加载产物及现有通信，逻辑层统一。 |
| 数据 | 项目 `.agents/modulo/architecture.json` 保存 `{ revision, graph }`；同目录共享、不同目录隔离；不使用按会话 Storage Domain 作为新图来源。 |
| 集成 | 复用 DSH Context、工具／Skill 注册、文件系统策略、Typert、会话查询和侧栏。保持既有标识和生命周期。 |
| 命名 | 表现模块 Controller、业务模块 Service、资源模块 Adapter；文件使用同样的小写 kebab-case 职责后缀，启动入口使用 Entry。 |
| 产品基线 | 英文 UI、原文职责、固定简洁关系列表、逐文件声明分组、源码预览、既有布局及按会话恢复包路径。 |
| 验证 | 现有产品回归，加逻辑依赖、后缀与浏览器运行时边界检查。实际浏览器检查单独记录。 |
| 发行 | 一个预构建 bundle，保留 Host／Client 和协议资源；本次文档更新不改包版本或安装状态。 |

## Constitution Check

项目 constitution 仍是初始化模板，本次不把模板占位内容当作已确认规则。以本规格中的用户约束和成熟分层实践为依据；不修改章程、不自动新建规格目录或分支。

## Project Structure

目标生产目录按职责组织：

```text
src/
  entries/             # HostEntry、WebEntry、静态 SkillEntry；DSH 启动与配套资产
  presentation/        # *-controller.ts[x]；界面／页面状态／工具和 Remote 入口
  services/            # *-service.ts；业务用例、计算、校验、订阅用例
  resources/           # *-adapter.ts；受策略约束的资源与外部引擎／传输访问
skills/modulo-architecture/
  SKILL.md             # 既有英文 Skill
specs/001-visual-project-harness/
  architecture.md      # 层次、命名、运行边界及迁移归属的规范
```

文件的运行位置在模块定义和构建检查中明确，必要的资源实现可以按执行位置绑定；不能据此恢复两套顶层业务架构。样式、图标和 CSS 声明归所属表现／启动模块，保持为资产。

## Design

### 1 · 公开入口与同层后缀

每层只依赖同层及相邻下层的公开接口；这同时约束类型、动态导入和转发。完整允许矩阵、资产范围、目标模块及当前源码迁移表见 [架构约束](architecture.md)。

表现层通过 Service 的公开请求／结果／错误类型工作，不直接导入 Adapter。Service 使用 Adapter 的公开资源值和错误，再向 Controller 提供业务结果。Adapter 不反向导入 Service；不引入可被任意层访问的共享业务目录。

后缀表达模块层次，不强制面向对象实现，也不创建 BaseController／BaseService／BaseAdapter 继承体系。不为每个函数建立文件或增加逐层转发的空壳。

### 2 · 图显示和页面状态

DiagramController 负责 JSX、画布、卡片、详情及 DOM；SessionController 保留当前包、选中项、缩放、焦点、加载反馈和任务生命周期。源码链接及侧栏操作归 SourceController，沿用 DSH 的现有 UI 能力。

DiagramService 接受原图和请求目录，返回完整显示结果：有效目录、节点和边、成员分组与预览、卡片尺寸、坐标和走线。投影、旧标签兼容、预览和尺寸规则在该业务入口内协调；LayoutAdapter 仅适配 ELK 格式和调用。Controller 不安排内部计算步骤。

包路径记录属于页面状态，按会话键在插件注册期间保存；卸载当前标签不清空该记录。刷新或重新加载清空页面记忆。记录失效或成为新源码根时归一化为总览。选中项、缩放和浏览记录不写入项目文件。

异步任务的过期与取消由 Controller 管理，计算服务不依赖 React。重构测试通过公开状态和用户动作验证，不继续依赖 Hook 的调用序号。

### 3 · 项目读取、保存与授权

AgentController 和 RemoteController 从 DSH 提取可信执行上下文，调用同一个 ProjectService。Agent 工具仅保留当前读／保存操作；浏览器 Remote 仅保留读取／订阅。请求参数不能自行提供受信任的身份、权限或工作目录。

ProjectService 通过资源接口取得 DSH 会话和调用者事实，验证 Agent／浏览器身份和 profile 归属，解析活动或已保存冷会话的项目目录及写入策略。GraphValidationService 完成结构和关系业务约束，SourceValidationService 通过 SourceAdapter 取得并核对实际文件及摘录。

ProjectAdapter 提供文件文本、真实版本、策略保护的原子写入和变化观察。保存用例负责生成下一份完整记录并处理有限冲突重试，保留失败不覆盖旧图、并发修订号唯一及外部替换／删除可见的行为。已授权读取附加 sessionId；磁盘记录仍只保存 revision 和 graph。

ProjectService 和其项目资源在 DSH Context 生命周期内复用，并由所属 Context 清理；两个入口不能各自建立互不相干的项目状态。

### 4 · 协议及运行边界

浏览器页面通过 SubscriptionService 调用 TransportAdapter，沿用既有 getArchitecture／watchArchitecture。SubscriptionService 保留首帧、最近快照、顺序、重连及取消规则，Controller 映射为页面反馈。宿主通过 RemoteController 接收同一条 DSH 通信，再进入 ProjectService。

传输 DTO／描述符与编解码属于资源公开契约；业务图约束属于 Service。需要共享的值按相邻层接口暴露，不能让资源模块导入业务校验实现，或让 Controller 越过 Service 导入协议实现。源依赖和跨进程消息路径分别核对。

浏览器使用的 Service 和 Adapter 必须是浏览器安全实现，不得运行时导入 Host 文件系统、会话存储实现或宿主服务。DSH 要求的 Host／Client exports、只读方法名、工具名和 Skill 名保持稳定。启动入口不自行创建底层业务资源。

### 5 · 保持数据和 UI

数据字段以 [数据模型](data-model.md) 和 [架构数据契约](contracts/project-artifacts.md) 为准；不因 UI 隐藏 Member／Source evidence 而删除 member／evidence 验证信息。旧图兼容保持，不自动迁移用户图或改变用户源码的命名。

固定英文文案与简洁关系展示，以及按会话恢复包路径，是已交付基线。重构不恢复被移除的路径／证据 UI，也不新增设置、状态框架、模型调用、服务器或审批流程。新的功能／显示规则先由用户确认。

## Implementation Order

1. 记录当前基线和接口不变量，建立依赖／命名／运行边界检查，添加能代表真实调用路径的回归场景。
2. 按资源公开接口拆出文件、源码事实、布局引擎和传输适配。为避免半迁移过程中假装通过，过渡引用逐项记录，最终不得留下豁免或旧入口转发壳。
3. 建立业务服务，迁移结构及源码业务校验、项目读写／授权用例、完整图计算和订阅用例。
4. 将 UI、页面状态、工具和 Remote 入口迁入 Controller；接回既有 DSH 注册、资源生命周期和资产。
5. 旧生产路径无使用后删除旧文件，更新构建入口和测试，核对目标模块具有实际职责而非空转发。
6. 运行构建、全部必要回归及边界检查，核对包内容和当前环境；真实页面按 [快速验收](quickstart.md) 单独完成并记录。

本次仅完成文档阶段。具体执行和完成标记以 [任务清单](tasks.md) 为准。
