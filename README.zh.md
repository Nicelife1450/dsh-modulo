---
description: "在 DeepSeek Harness 里用交互式架构图浏览项目，查看文件之间的依赖关系，直接从图中打开源码。"
kind: "package-bundle"
---

# @hexperus/dsh-modulo

[English](README.md) | 中文

## 概述

**Modulo** 是一款 DeepSeek Harness（DSH）插件，能把项目的目录结构和代码依赖画成一张交互式架构图。你可以逐层展开目录，选中一个文件，查看它依赖哪些文件，又有哪些文件依赖它。

**给订单金额字段 `Order.total` 改名，要检查哪些文件？** 下图中的两条蓝色箭头表明，收据 [`Receipt`](examples/python/reporting/receipt.py#L13) 和 CSV 导出器 [`CsvExporter`](examples/python/reporting/csv_exporter.py#L13) 都依赖 `Order`。在 Modulo 里双击任一文件，就能看到它在哪里读取了 `total`。

**怎么开始？** [安装并启用 Modulo](#use-this-package) 后，在项目对话中发送 `/modulo-architecture`。等 Agent 保存好架构图，打开对话旁的 **modulo** 标签即可查看。

![Modulo 中的 reporting 目录包含五个 Python 文件和一个 Delivery 子目录。Delivery 使用 Receipt 和 CsvExporter，两者都指向选中的 Order。](docs/modulo-architecture.jpg)

*[Python 示例](#python-demo) 中的蓝色实线表示 `Receipt` 把订单保存在字段里，蓝色虚线表示 `CsvExporter` 只在导出时使用订单。*

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

请选择已配置模型、能读取项目源码并有权写入图文件的会话。插件无须另配 API 密钥或其他参数。

| DSH | modulo | 兼容情况 |
| --- | --- | --- |
| `0.3.0-rc.1` | `0.8.7` | 已使用 React 19 和 Node.js 24.22.3 验证 |
| 后续 `0.3.x` 预发布版和正式版 | `0.8.7` | 清单声明 `^0.3.0-rc.1`，目前仅实测了 `0.3.0-rc.1` |
| `0.2.2-rc.5` | `0.7.10` | 请使用上一版安装包 |

**从 `@local/modulo` 升级**　新旧包都注册了 `modulo` 插件。请先从当前 profile 卸载旧包，再安装 `@hexperus/dsh-modulo`。已有架构图可以直接打开，`/modulo-architecture` 指令保持不变。

### 安装到指定 profile

已有来源可信的 `hexperus-dsh-modulo-0.8.7.tgz` 时，可以跳过构建。自行打包时，建议使用 **Node.js 24.22.3** 和 npm，在仓库根目录执行以下命令。支持的 Node.js 范围与 DSH 一致（`^24.22.3 || >=26.13.1`）。

```sh
npm ci
npm run build
npm pack
```

最后一条命令会生成 `hexperus-dsh-modulo-0.8.7.tgz`。请用这个文件安装。当前仓库不跟踪 `dist/`，也没有在 Git 安装时自动构建的 `prepare` 脚本。清单设置了 `private: true`，防止将 `@hexperus/dsh-modulo` 误发布到 npm。

**桌面端**　打开 **插件 → 添加插件**，粘贴安装包的绝对路径，安装后启用 **modulo**。更新本地版本时，先在插件详情页卸载旧版，再安装并启用新包。保留旧安装包以便回退。

**Web 命令行**　如果你通过 DSH CLI 使用 `web` profile，请在安装包所在目录执行以下命令。

```sh
dsh plugin --profile web add ./hexperus-dsh-modulo-0.8.7.tgz
dsh --profile web --dump-config
```

在配置输出中查找 `# == @hexperus/dsh-modulo` 和 `id: modulo`，即可确认插件已加入该 profile，无须启动会话。桌面端和 `web` 分别维护插件列表。要从 `web` 卸载，请执行以下命令。

```sh
dsh plugin --profile web remove @hexperus/dsh-modulo
```

### 画出第一张图

1. 在 DSH 打开要分析的项目，在对话中发送以下指令。

   ```text
   /modulo-architecture
   ```

2. 等 Agent 报告保存成功后，打开对话旁的 **modulo** 标签。窗口较窄时，可以从 **…** 菜单找到它。
3. 单击节点查看它依赖谁（**Depends on**）以及谁使用它（**Used by**），再次单击取消选择。双击目录包进入下一层，点击顶部路径返回上层。也可以用 Tab 聚焦节点，空格键切换选中状态，回车键进入目录包。
4. 双击文件节点或点击源码路径，在右侧栏预览文件。点击缩放百分比（**Fit diagram**），让整张图适配输入框上方的空间。

箭头从使用方指向被使用方。带虚线边框的浅色卡片表示与当前包直接相连的包外文件。鼠标悬停或用键盘聚焦某张卡片，可以突出显示该文件及其连线。

点击眼睛图标可隐藏或显示包外依赖。

<a id="python-demo"></a>
### 体验 Python 示例

在 DSH 中将 `examples/python` 设为工作目录，打开 **modulo** 标签即可浏览[预存的架构图](examples/python/.agents/modulo/architecture.json)，无须向 Agent 发送指令。

1. 在 `reporting/` 总览中选中 **Order** 即可复现上图。这里有五个文件和一个 **Delivery** 子目录。
2. 双击 **Delivery**，可以看到 [EmailDraft](examples/python/reporting/delivery/email_draft.py) 文件和 **Attachments** 子目录。点击眼睛图标隐藏两个包外文件，图中会保留 **EmailDraft** 指向 **Attachments** 的连线。
3. 进入 **Attachments**，查看 [OrderCsv](examples/python/reporting/delivery/attachments/order_csv.py) 如何生成 [Attachment](examples/python/reporting/delivery/attachments/attachment.py)。显示包外依赖后，可以沿着连线找到生成 CSV 的导出器和请求附件的邮件草稿。

| 关系 | 线型与箭头 | 示例源码 |
| --- | --- | --- |
| 继承 | 实线，空心三角 | [`Receipt` 继承 `Document`](examples/python/reporting/receipt.py#L8) |
| 关联 | 实线，开放箭头 | [`Receipt.order` 字段持有 `Order`](examples/python/reporting/receipt.py#L9) |
| 依赖 | 虚线，开放箭头 | [`CsvExporter.export()` 接收 `Order` 参数](examples/python/reporting/csv_exporter.py#L9) |
| 实现 | 虚线，空心三角 | [`CsvExporter` 实现 `Exporter` 协议](examples/python/reporting/csv_exporter.py#L8) |

在仓库根目录运行[示例脚本](examples/python/demo.py)，即可在终端预览收据邮件和 CSV 附件。脚本只用 Python 标准库，不会发送邮件。

```sh
python3 examples/python/demo.py
```

### 更新和共享架构图

再次发送指令时可以附上具体要求。例如，在 Python 示例中，可以请 Agent 核对导出器如何使用订单。

```text
/modulo-architecture 只检查 reporting/ 目录。核对 CsvExporter 是否保存了 Order，还是仅在导出时使用它。更新这条关系，保留图中其余内容。
```

同一工作目录下的会话共享一张架构图。每次保存都会替换 `.agents/modulo/architecture.json` 中的**整张图**。打开的面板会监听这个文件。不同工作目录各自保存一张图。大幅修改前可以先备份该文件。

**分享前请检查图文件**。其中可能包含源码路径、职责、成员名和逐字引用的源码片段。如果只想保留在本地，请在目标项目的 Git 配置中忽略 `.agents/modulo/architecture.json`。生成架构图沿用当前会话的 Agent 和模型设置。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>展开查看 profile 如何加载插件，以及保存结果如何显示在图中</summary>

DSH 从自身安装目录解析内置组合包。同步 profile 时，[package.json](package.json) 中的 `dsh.bundle.patch` 声明让 [cordis.patch.yml](cordis.patch.yml) 生效。补丁将 `@hexperus/dsh-modulo` 注册为 ID 为 `modulo` 的组件。DSH 通过包名加载 Host 入口，并查找[组件标题](locale/en.json)和[图标](icon.svg)。后续 profile 补丁可覆盖同一 ID。缺少 `dsh.bundle` 声明的包只会成为普通依赖，不会加入配置层。

同一个包也提供 Web 客户端。Agent 按源文件保存节点，客户端根据路径聚合目录包，在当前层级展示直接依赖和直接引用方。

| 源码 | 职责 |
| --- | --- |
| [宿主入口](src/host/index.ts) 和 [项目服务](src/host/project-service.ts) | 将工具调用绑定到当前会话，写入前校验图结构、路径和提交的源码证据。 |
| [存储](src/persistence/architecture-store.ts) | 保存带修订号的图文件，并在文件变化时通知读取方。 |
| [通信协议](src/contracts/architecture-protocol.ts) | 向会话视图提供只读的 `getArchitecture` 和 `watchArchitecture` 接口。 |
| [客户端](src/client/SessionGraph.tsx) | 排列节点、突出显示关系并打开源码预览。 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Skill 说明](skills/modulo-architecture/SKILL.md) 介绍文件选择以及依赖、继承、实现、关联四类关系的证据要求。
- [DSH 官方打包与安装指南](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md) 介绍 profile、配置层顺序和 Git 安装方式。
- [MIT 许可证](LICENSE) 和 [第三方声明](THIRD_PARTY_NOTICES.md) 分别说明本项目和随包分发组件的许可信息。

-----

<a id="model-experience"></a>
## 模型体验

组合包启用的 `modulo` 宿主插件提供一个 Skill 和两个工具。打开图、选择节点或缩放画布都不会发起模型请求。

### 会话中的 Skill 和工具

#### 模型看到什么

会话开放这些能力时，Agent 可以发现[架构图 Skill](skills/modulo-architecture/SKILL.md) 和[两个工具的定义](src/host/architecture-tools.ts)。调用 Skill 后，Agent 会收到检查源码、核对关系和保存图的指引。

#### Token 影响

DSH 将工具描述和参数结构加入请求时会占用上下文。加载 Skill 时还会加入指令正文。已保存的图按需读取。

#### KV Cache 影响

修改图不会改变工具定义。更改启用的工具或 Skill 正文，可能改变请求前缀中的对应部分。

### 读取与保存

#### 模型看到什么

`modulo_get_architecture` 返回会话 ID、修订号和图，首次保存前返回 `graph: null`。`modulo_set_architecture` 接收完整图，成功后返回修订号、模块数和依赖数。校验失败时，错误信息指出需要修正的字段。

#### Token 影响

图越大，读取结果和保存参数通常越长。检查源码也会占用上下文。成功保存后只返回上述三个数值。

#### KV Cache 影响

工具调用和结果会追加到会话。保存文件不会改写已有消息，下次读取时可能追加不同的图内容。实际缓存复用由模型提供方决定。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **面板为空。** 显示生成提示表示尚未保存图或图中没有模块。显示 `No connected files to display.` 表示已保存的文件均无连线。画布会隐藏孤立文件。
- **图与源码不一致。** 仅修改源码不会重新生成图，请让 Agent 复查变更。路径和摘录校验无法保证每条依赖都准确无遗漏。
- **保存失败。** 如果源码行号变化，请让 Agent 重新读取文件，修正行号和摘录。如果已有图文件损坏，请先备份，再修复或恢复该文件后重试。
- **界面与语言。** 架构图依赖 DSH Web 界面，桌面端也提供该界面。插件控件使用英文，职责说明保留 Agent 写入时的语言。
- **并发修改。** 保存时整图替换，不会自动合并。多个会话同时改图时，请协调保存顺序，以免覆盖彼此的修改。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>开发与贡献前的检查</summary>

执行 `npm ci` 后，在仓库根目录使用 Node.js 24 运行以下检查。

```sh
npm run build
npm test
npm run test:integration
```

构建会检查分层依赖、TypeScript 类型和浏览器打包内容。修改界面后，请在测试 profile 中安装新构建的包，检查生成、目录导航、源码预览和图更新。反馈问题时请附 DSH 版本、复现步骤和已脱敏的示例。

发布前，请核对中英文 README 中的 DSH 版本和安装包名，检查包内的许可声明，并用准备分发的最终安装包试装。[DSH 官方贡献指南](https://github.com/deepseek-ai/deepseek-harness/blob/master/CONTRIBUTING.zh.md) 建议给 GitHub 仓库添加 `dsh-plugin` 话题，方便用户发现插件。

</details>
