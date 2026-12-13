# Implementation Plan · modulo 职责分层与目录重构

**修订日期** 2026-11-27\
**状态** 用户已授权直接重构生产源码；验证与交付状态见 [任务记录](tasks.md)。

## 目标

逻辑上划分前端、后端服务与数据持久化，公开契约单列目录。生产源码采用 host/client/contracts/persistence，不将四目录解释为严格相邻四层。client 仅依赖本目录及精确 contracts/architecture-protocol.ts；host 可依赖 host/contracts/persistence；contracts 和 persistence 各自仅依赖本目录。contracts 整目录 browser-safe，没有根目录生产文件例外。不再规定同层统一 Controller／Service／Adapter 后缀。职责和允许矩阵以 [架构约束](architecture.md) 为准。

## 生产目录

```text
src/
  client/                       # 全部前端；原view文件名保留
  contracts/                    # 整目录browser-safe，仅依赖本目录
    architecture-protocol.ts    # 前端唯一跨目录入口
    architecture-model.ts       # 数据结构、校验与旧图兼容
  host/
    index.ts                    # 原根目录host-entry.ts
    architecture-skill.ts       # 原根目录静态Skill注册
    project-service.ts          # 共享项目用例、授权、读写与订阅
    architecture-tools.ts       # Agent工具入口
    architecture-service.ts     # 只读Remote入口
    architecture-sources.ts     # 源码事实与证据核对
  persistence/
    architecture-store.ts      # 原始文本、文件版本、原子更新和观察
```

前端保留原有视图、投影、布局、导航和订阅模块的真实职责，不机械增加Controller。服务层统一Agent和浏览器入口，持久化不依赖上层图模型。源码读取由服务通过DSH文件系统完成；ELK保持浏览器执行。

## 接口与行为保持

- 工具仍为 modulo_get_architecture／modulo_set_architecture；Remote仍为 getArchitecture／watchArchitecture。
- 磁盘仍为项目 `.agents/modulo/architecture.json` 中 `{ revision, graph }`，同目录共享，不同目录隔离。
- ProjectService从可信DSH上下文授权并解析目录，协调图及源码核对，解释保存记录和修订号。公开入口仅为完整的Agent／浏览器用例及close；原始读取、提交与观察作为私有步骤。
- Host包内入口不直接依赖存储或源码核对，业务和源码核对不反向依赖接入模块。业务抛出中立项目错误，工具／Remote入口分别转换为原有错误协议；Contracts模型不能反向导入协议。
- ArchitectureStore仅返回文本或缺失状态，通过纯变换回调完成带版本保护的原子更新；冲突重试重新读取并重新计算修订号，失败不覆盖旧图。
- 浏览器只引用公开协议，不引用后端或持久化实现。既有英文UI、原文职责、简洁关系、目录恢复和错误反馈保持。
- 插件注册和资源清理继续使用DSH Context，不创建新服务器、状态框架或运行环境。

## 执行顺序

1. 将全部前端迁入 client，公开协议与模型迁入 contracts，Host 入口、Skill 与服务归入 host，Store 保留 persistence；保留行为、原前端文件名及对外标识。
2. 拆出纯持久化接口，统一服务层用例并接回工具／Remote。
3. 更新构建与测试引用，删除已无职责的旧生产路径，不保留转发壳。
4. 建立TS AST及模块解析的边界检查，覆盖类型、动态、转发、别名和浏览器运行约束。
5. 构建时检查实际浏览器输入；运行单元、集成及边界场景，核对最终diff。
6. 按真实源码更新项目架构图。安装及实际页面验收另列，不将自动化结果当作浏览器视觉成功。

## 环境

modulo 0.8.0 使用 DSH `0.3.0-rc.1` 开发和验收。清单声明 `^0.3.0-rc.1`，允许后续 `0.3.x` 预发布版和正式版，排除 `0.4.0` 及其预发布版。Node.js 范围与宿主一致（`^24.22.3 || >=26.13.1`）。macOS 上使用独立的 Node.js 24.22.3 运行构建与测试，避免桌面端内置运行时对开发原生库的签名限制。
