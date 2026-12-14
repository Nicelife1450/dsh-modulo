# Modulo

English · [简体中文](https://github.com/Nicelife1450/dsh-modulo/blob/main/README.zh.md) · [Install](#installation)

Modulo is a community plugin for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness). Run `/modulo-architecture` in a project chat to turn your code into an interactive dependency diagram. Select a file to see what it depends on and where it’s used, then open the source beside the chat.

![Modulo highlights two arrows pointing to Order from Receipt and CsvExporter in the reporting folder.](./docs/modulo-architecture.jpg)

**Renaming `Order.total`?** In the [Python example](https://github.com/Nicelife1450/dsh-modulo/tree/main/examples/python), selecting **Order** highlights two files to check.

- The solid arrow comes from [Receipt](https://github.com/Nicelife1450/dsh-modulo/blob/main/examples/python/reporting/receipt.py#L13), which stores the order and displays its total.
- The dashed arrow comes from [CsvExporter](https://github.com/Nicelife1450/dsh-modulo/blob/main/examples/python/reporting/csv_exporter.py#L13), which only needs the order while writing a CSV row.

## Installation

Install Modulo from npm using the plugin manager in DSH Desktop or Web, or use the DSH CLI. Modulo has been tested with DSH `0.3.0-rc.1`.

### Plugin manager

1. In the DSH sidebar, open **Plugins → Add plugin**.
2. Enter the npm package name `@hexperus/dsh-modulo`.
3. Click **Install**, then **Enable now**.

### DSH CLI

For the `web` profile, run this command in a terminal.

```sh
dsh plugin --profile web add @hexperus/dsh-modulo
```

If DSH Web is already running, restart it. Desktop and Web have separate plugin lists.

## Draw your first diagram

Open your project in DSH and send this command in the chat.

```text
/modulo-architecture
```

Give the agent access to read your source and save the diagram in the project directory. It uses the model you configured in DSH. No additional API key is required.

Once the agent confirms the save, open the **modulo** tab beside the chat. In a narrow window, look under **…**.

**Try the Python example.** Open `examples/python` from this repository as your DSH working directory. Send `/modulo-architecture Map the reporting/ folder`, then open **modulo** and select **Order** to see which files use it.

## Explore the diagram

An arrow **A → B** means A uses B. Click a node to see its dependencies under **Depends on** and the files that use it under **Used by**. Click it again to clear the selection.

| Task | Action |
| --- | --- |
| Pan | Hold the left mouse button and drag. |
| Zoom | Scroll up to zoom in or down to zoom out around the pointer. |
| Fit the diagram | Click the zoom percentage to center the diagram and fit it in the window. |
| Explore a folder | Double-click the folder. Click a breadcrumb to go back up. |
| Preview source | Double-click a file or click its path to open it in the right sidebar. |
| Toggle external dependencies | Click the eye icon. Files outside the folder have dashed borders. |

Use **Tab** to focus a node, **Space** to select it, and **Enter** to open a folder. Browsing a saved diagram makes no model requests. Files without connections are hidden.

## Update and share

Editing source files does not regenerate the diagram. Run the command again after a change. You can also tell the agent which part to review.

```text
/modulo-architecture Check how reporting/csv_exporter.py uses Order. Update its dependencies and keep the rest of the diagram intact.
```

All chats in the same working directory share `.agents/modulo/architecture.json`. Open tabs refresh after each save. **Each save replaces the entire diagram**, so simultaneous edits in separate chats can overwrite one another.

The file may contain project paths, member names, and source excerpts. Review it before sharing, or add `.agents/modulo/architecture.json` to your project's `.gitignore` to keep it local.

## Development

From the repository root, use Node.js 24.22.3 and npm to build and run the tests.

```sh
npm ci
npm run build
npm test
npm run test:integration
```

## License

[MIT](https://github.com/Nicelife1450/dsh-modulo/blob/main/LICENSE) · [Third-party notices](https://github.com/Nicelife1450/dsh-modulo/blob/main/THIRD_PARTY_NOTICES.md)
