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

可以通过 DSH 桌面端或 Web 端的插件管理器安装，也可以使用 DSH 命令行。两种方式都直接从 npm 获取 Modulo。已在 DSH `0.3.0-rc.1` 上测试。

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

等 Agent 确认保存成功后，打开对话旁的 **modulo** 标签。窗口较窄时，可以在 **…** 菜单中找到它。

**体验 Python 示例。** 将本仓库的 `examples/python` 设为 DSH 工作目录，发送 `/modulo-architecture 为 reporting/ 目录生成架构图`。保存后打开 **modulo** 标签，选中 **Order** 查看哪些文件用到了它。

## 浏览架构图

箭头 **A → B** 表示 A 使用了 B。单击节点，**Depends on** 列出它依赖的文件，**Used by** 列出使用它的文件。再次单击即可取消选中。

| 操作 | 方法 |
| --- | --- |
| 平移画布 | 按住鼠标左键拖动。 |
| 缩放 | 默认按 100% 显示。滚动滚轮以指针为中心缩放，或点击加减按钮。 |
| 查看全图 | 点击缩放百分比，按当前窗口大小居中显示全图。调整窗口或切换目录时保持该比例。 |
| 进入或返回目录 | 双击目录进入下一层，点击顶部路径返回上层。 |
| 预览源码 | 双击文件节点或点击文件路径，在右侧栏打开源码。 |
| 显示或隐藏外部依赖 | 点击眼睛图标。虚线边框表示当前目录之外的文件。 |

用 **Tab** 键移动焦点，按空格键选中节点，按回车键进入目录。浏览已保存的架构图不会调用模型。没有连线的文件会自动隐藏。

## 更新与分享

修改源码后，架构图不会自动重新生成。再次发送指令即可让 Agent 更新，也可以指定要检查的范围。

```text
/modulo-architecture 检查 reporting/csv_exporter.py 如何使用 Order，更新它的依赖关系，保留图中其余内容。
```

同一工作目录下的所有对话共享 `.agents/modulo/architecture.json`。保存后，已打开的面板会自动刷新。**每次保存都会替换整张图**，多个对话同时改图可能会覆盖彼此的修改。

图文件可能包含项目路径、成员名和源码片段。分享前请检查文件内容。如果只想保留在本地，可以将 `.agents/modulo/architecture.json` 加入项目的 `.gitignore`。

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
