<div align="center">

# <img src="./icon.svg" width="40" height="40" align="top" alt=""> Modulo

**一张图看懂项目架构。**

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的对话中发送 `/modulo-architecture`，让 Agent 根据源码画出交互式架构图。

[安装插件](#安装) · [Python 示例](https://github.com/Nicelife1450/dsh-modulo/tree/main/examples/python) · [npm](https://www.npmjs.com/package/@hexperus/dsh-modulo) · [English](./README.md)

</div>

<p align="center">
<picture>
  <source media="(prefers-reduced-motion: no-preference)" srcset="./docs/modulo-demo.gif">
  <img src="./docs/modulo-architecture.jpg" alt="选中 Order 后，两条蓝色箭头指向它。Receipt 读取订单总额生成收据，CsvExporter 将总额写入 CSV。">
</picture>
</p>

**给 `Order.total` 改名，要检查哪些文件？** 选中 **Order**，沿蓝色箭头找到两个引用它的文件，双击即可查看源码。

- 实线来自 [Receipt](https://github.com/Nicelife1450/dsh-modulo/blob/main/examples/python/reporting/receipt.py#L13)。它把订单保存在字段里，生成收据时读取 `self.order.total`。
- 虚线来自 [CsvExporter](https://github.com/Nicelife1450/dsh-modulo/blob/main/examples/python/reporting/csv_exporter.py#L13)。它在导出时接收订单参数，把 `item.total` 写入 CSV。

## 安装

可以通过 DSH 桌面端或 Web 端的插件管理器安装，也可以使用 DSH 命令行。两种方式都直接从 npm 获取 Modulo。项目使用 DSH `0.3.0-rc.1` 运行集成测试。

### 插件管理器

1. 在 DSH 侧边栏打开 **插件 → 添加插件**。
2. 输入 npm 包名 `@hexperus/dsh-modulo`。
3. 点击 **安装**，然后选择 **立即启用**。

### DSH 命令行

使用 `web` 配置时，在终端运行以下命令。

```sh
dsh plugin --profile web add @hexperus/dsh-modulo
```

如果 DSH Web 已在运行，请重启服务。桌面端和 Web 端的插件列表相互独立。

## 生成第一张架构图

在 DSH 中打开项目，在对话里发送以下指令。

```text
/modulo-architecture
```

请确保当前 Agent 有权读取项目源码，并能在项目目录下保存架构图。Modulo 使用 DSH 已配置的模型，无需额外的 API 密钥。

等 Agent 确认保存成功后，打开对话旁的 **modulo** 标签。窗口较窄时，可以在 **…** 菜单中找到它。Modulo 面板使用英文，切换 DSH 语言不会改变面板文案。

**体验 Python 示例。** 将本仓库的 `examples/python` 设为 DSH 工作目录，发送 `/modulo-architecture 为 reporting/ 目录生成架构图`。保存后打开 **modulo** 标签，选中 **Order** 查看哪些文件用到了它。

## 浏览架构图

箭头 **A → B** 表示 A 使用了 B。单击节点，在 **Depends on** 下查看它依赖的模块，在 **Used by** 下查看引用它的模块。再次单击即可取消选中。

| 操作 | 方法 |
| --- | --- |
| 平移画布 | 按住鼠标左键拖动。 |
| 缩放 | 默认按 100% 显示。滚动滚轮以指针为中心缩放，或点击加减按钮。 |
| 查看全图 | 点击缩放百分比，按当前窗口大小居中显示全图。调整窗口或切换目录时保持该比例。 |
| 进入或返回目录 | 双击目录进入下一层，点击顶部路径返回上层。 |
| 预览源码 | 双击文件节点或点击文件路径，在右侧栏打开源码。 |
| 核对关系 | 展开详情中的关系，查看原始文件、声明、字段和已保存的摘录。目录间的连线也能展开到具体文件。 |
| 显示或隐藏外部依赖 | 点击眼睛图标。虚线边框表示当前目录之外的文件。 |

用 **Tab** 键移动焦点，按空格键选中节点，按回车键进入目录。浏览已保存的架构图不会调用模型。没有连线的文件会自动隐藏。

## 检查源码变化

打开 **modulo** 标签后会先显示已有图，再检查整张图涉及的源码。展开 **Source files** 可查看文件列表。切换目录或隐藏外部依赖不会改变检查范围。编辑源码后，点击环形箭头 **Recheck sources** 获取最新状态。检查不需要 Git，不调用模型，也不会改写图。

| 状态 | 含义 |
| --- | --- |
| Unchanged | 文件内容与上次复核时相同。 |
| Modified | 内容与上次复核时不同。只改注释也会出现，恢复原内容后重新检查即可清除。 |
| Missing | 原路径消失或不再指向文件。图中保留原节点和连线，方便核对移动或删除。 |
| Unknown | 旧图缺少基准，或本次无法读取。展开后可见具体原因。 |
| New | 上次完整扫描后首次出现且尚未复核的源码。 |
| Not mapped | 路径尚未入图，之前已发现或缺少可靠的扫描基准。 |
| Check evidence | 旧摘录或声明无法核实。只有位置核实后，点击摘录旁的路径才会定位到具体行。 |

文件发现按 `sourceRoot` 和常用源码扩展名扫描，跳过符号链接、版本库、依赖、构建产物及 Modulo 存储目录。扫描使用内置规则，不读取 `.gitignore`，可能漏掉无扩展名的脚本或特殊语言。未能扫描的目录会单独列出。已入图的文件即使在源码根目录之外也会检查。

## 增量更新与分享

源码检查只列出线索。要让 Agent 更新架构图，可在对话中指定范围。

```text
/modulo-architecture 增量更新 reporting/csv_exporter.py，检查它如何使用 Order，并复核受影响的调用方。
```

增量更新保留其他文件的分析结果和指纹。每个复核过的文件会替换它的全部出边。删除节点会清除关联的入边和出边。合并后的整张图都要通过校验，失败时保留上次成功保存的内容。首次建图、更换源码根目录或迁移旧版分组图时需完整分析。

展开 **Graph changes**，可以对比最近一次保存前后的节点和关系。保留 ID 的文件改名会显示路径变化。仅移动证据行号或调整排列顺序不会产生关系变动。首次保存没有上一版可对比。

同一工作目录下的对话共享 `.agents/modulo/architecture.json`，保存后面板自动刷新。多个对话同时替换整图或修改同一文件时，较晚的保存可能覆盖较早的修改。

图文件可能包含成员名、源码摘录、扫描到的相对路径、SHA-256 指纹和最近一次结构差异。它不保存历史源码副本。分享前请检查文件内容。若只想保留在本地，可以将 `.agents/modulo/architecture.json` 加入项目的 `.gitignore`。

## 本地开发

使用 Node.js 24.22.3 和 npm，在仓库根目录构建项目并运行测试。

```sh
npm ci
npm run build
npm test
npm run test:integration
```

## 许可证

[MIT 许可证](https://github.com/Nicelife1450/dsh-modulo/blob/main/LICENSE) · [第三方声明](https://github.com/Nicelife1450/dsh-modulo/blob/main/THIRD_PARTY_NOTICES.md)
