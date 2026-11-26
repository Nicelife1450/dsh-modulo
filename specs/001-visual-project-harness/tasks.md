---
description: "modulo 会话内架构可视化实施任务"
---

# Tasks · modulo 会话内架构可视化

依据[功能规格](spec.md)、[实施计划](plan.md)、[研究](research.md)、[数据模型](data-model.md)和[快速验收指南](quickstart.md)。本清单对应新范围。实施并验证一项后才勾选该项。

## 共用基础

- [X] T001 定义共享图结构与校验，落实 [ArchitectureGraph.modules](data-model.md#架构图字段)、[ArchitectureGraph.dependencies](data-model.md#架构图字段)、[ArchitectureModule.id](data-model.md#架构图字段)、[ArchitectureModule.name](data-model.md#架构图字段)、[ArchitectureModule.responsibility](data-model.md#架构图字段)、[ArchitectureModule.sourcePaths](data-model.md#架构图字段)、[ArchitectureDependency.from](data-model.md#架构图字段)和 [ArchitectureDependency.to](data-model.md#架构图字段) 的约束。准备用于图与列表验收的三模块样例。覆盖 FR-004、FR-006。
- [X] T002 复用 DSH Storage Domain 实现按会话读取、原子保存和持久化后发布，落实 [SessionArchitecture.sessionId](data-model.md#会话绑定与记录)、[SessionArchitecture.revision](data-model.md#会话绑定与记录)和 [SessionArchitecture.graph](data-model.md#会话绑定与记录) 的约束。验证无图、失败写入、重连和双会话数据隔离。覆盖 FR-005、FR-006。

## 当前会话生成和更新图

- [X] T003 [US1] 通过 DSH 工具注册声明 `modulo_get_architecture`、`modulo_set_architecture`，将读写绑定到调用工具的普通会话。验证结果在该聊天可见，非法调用不能变更图。覆盖 FR-002、FR-006。
- [X] T004 [US3] 发布只读的 `getArchitecture`、`watchArchitecture`，校验会话访问权限。测试每次连接首帧、保存更新和未经授权读取。覆盖 FR-005、FR-006。
- [X] T005 [US1] 将 **modulo** 注册为普通会话标签，按当前会话读取并订阅完整图。处理空态、错误、刷新、重连和切换会话。覆盖 FR-001、FR-005。
- [X] T006 [US1] 从 bundle 注册 `modulo-architecture` Skill，由 DSH 在当前聊天中提供 `/modulo-architecture`。验证技能可发现、可加载及随插件卸载。覆盖 FR-003。

## 读图

- [X] T007 [US2] 复用现有图和列表的通用部分，渲染模块与有向依赖。节点与列表使用同一套模块详情，展示职责、源码路径、依赖项和被依赖项。验证孤立节点、双向边、键盘选择和窄布局。覆盖 FR-004、SC-002。

## 发行与走查

- [X] T008 清理旧项目页、运行与阶段入口、审批和进度验证、返修、快照和导出。移除 Spec Kit、私有 SDK、容器及额外工作目录相关的运行代码、资源、脚本和包依赖。保留用户已有数据。覆盖 FR-007。
- [X] T009 从构建产物验证 Host、Client、Typert 与工具注册，核对发行包只携带架构可视化所需文件。覆盖 FR-001、FR-007、SC-004。
- [ ] T010 按快速验收指南在实际 DSH Web 安装和启用包，用当前 Agent 生成并更新架构图，检查图、详情、斜杠 Skill 调用、会话切换及重连恢复，记录实际结果。覆盖 SC-001 至 SC-004。

## 验收记录

- `@local/modulo@0.2.2` 已通过 DSH 插件管理器安装并启用于当前 `web` profile。19 项单元测试和 8 项集成测试通过。安装包的 Host 加载后通过 DSH Typert 注册读图端点，卸载时撤销注册。DSH 客户端模块注册表可从已安装补丁发现面板。用实际架构记录的副本，通过新版 Gateway 订阅读回第 1 版图（9 个模块，14 条依赖）。
- `@local/modulo@0.4.1` 已通过 DSH 插件管理器启用。24 项单元测试和 9 项集成测试通过。真实会话的 Skill 目录已提供 `modulo-architecture`，加载正文后使用会话工具保存了第 4 版架构图（12 个模块，17 条依赖）。浏览器内的渲染、详情交互、斜杠菜单发送、切换会话和刷新仍需在已登录的页面确认。

## Dependencies & Execution Order

1. T001 → T002。先建立数据契约和持久记录。
2. T002 → T003、T004。工具和只读 Remote 共享存储。
3. T004 → T005，随后完成 T006、T007。T006 注册随包 Skill，T007 复用共享图结构。
4. T003、T006、T007 → T008 → T009 → T010。先打通可用路径，再清理旧入口、核对包并实测。
