<div align="center">

# <img src="./icon.svg" width="40" height="40" align="top" alt=""> Modulo

**Explore your codebase through interactive architecture diagrams.**

Run `/modulo-architecture` in [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) to turn your codebase into an interactive dependency map.

[Install the plugin](#installation) · [Python example](https://github.com/Nicelife1450/dsh-modulo/tree/main/examples/python) · [npm](https://www.npmjs.com/package/@hexperus/dsh-modulo) · [简体中文](./README.zh.md)

</div>

<p align="center">
<picture>
  <source media="(prefers-reduced-motion: no-preference)" srcset="./docs/modulo-demo.gif">
  <img src="./docs/modulo-architecture.jpg" alt="Selecting Order highlights two files to check. Receipt prints the total and CsvExporter writes it to a CSV row.">
</picture>
</p>

**Renaming `Order.total`?** Select **Order** to see which files use it. Double-click either file to check the source beside the chat.

- The solid arrow comes from [Receipt](https://github.com/Nicelife1450/dsh-modulo/blob/main/examples/python/reporting/receipt.py#L13). It stores the order and prints `self.order.total` on the receipt.
- The dashed arrow comes from [CsvExporter](https://github.com/Nicelife1450/dsh-modulo/blob/main/examples/python/reporting/csv_exporter.py#L13). It takes the order as an argument and writes `item.total` to a CSV row.

## Installation

Install Modulo from npm using the plugin manager in DSH Desktop or Web, or use the DSH CLI. The integration tests run against DSH `0.3.0-rc.1`.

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
| Zoom | The diagram opens at 100%. Scroll to zoom around the pointer or use the + and − buttons. |
| Fit the diagram | Click the zoom percentage to fit and center the diagram once. Resizing the window or switching folders keeps that zoom level. |
| Explore a folder | Double-click the folder. Click a breadcrumb to go back up. |
| Preview source | Double-click a file or click its path to open it in the right sidebar. |
| Inspect a relationship | Expand it in the details to see the original file, declarations, field and any saved excerpt. A folder relationship can group several file relationships. |
| Toggle external dependencies | Click the eye icon. Files outside the folder have dashed borders. |

Use **Tab** to focus a node, **Space** to select it, and **Enter** to open a folder. Browsing a saved diagram makes no model requests. Files without connections are hidden.

## Check source files

Open **modulo** to see the saved diagram while Modulo checks its sources. Expand **Source files** for the full list. Changing folders or hiding external dependencies keeps the same scope. After editing a file, click the circular arrow **Recheck sources**. Checks work without Git, make no model requests and leave the diagram untouched.

| Status | Meaning |
| --- | --- |
| Unchanged | The file matches the fingerprint recorded at its last review. |
| Modified | The contents differ from the last review. Even a comment counts. Restore the original contents and recheck to clear the marker. |
| Missing | The path disappeared or no longer points to a file. Its node and connections remain available to investigate a move or deletion. |
| Unknown | The saved diagram lacks a fingerprint or the file could not be read. Expand the list for the reason. |
| New or Not mapped | New files appeared since the last full scan and have yet to be reviewed. Other unmapped paths were already known or have no reliable scan baseline. |
| Check evidence | Modulo could not verify a saved excerpt or declaration. A path beside an excerpt opens at a specific line only after that location passes verification. |

Discovery uses common source extensions under `sourceRoot` and skips symbolic links, version control, dependency, build and Modulo storage directories. It uses built-in rules, independent of `.gitignore`, so it can miss extensionless scripts and uncommon languages. Incomplete scans list the affected directories. Modulo checks every mapped file, including those outside `sourceRoot`.

## Update and share

When you want the agent to update the diagram, specify the area to review in chat.

```text
/modulo-architecture Incrementally update reporting/csv_exporter.py. Check how it uses Order and review any affected callers.
```

Incremental updates preserve unrelated files and their fingerprints. Each reviewed file replaces all its outgoing edges. Removing a node also removes its incoming and outgoing edges. The complete merged graph must pass validation before the save takes effect. Use a full review to create a diagram, change its source root or migrate a legacy graph with grouped files.

Expand **Graph changes** to compare nodes and relationships before and after the most recent save. A renamed file with the same ID shows a path change. Reordering items or moving evidence to another line leaves relationships unchanged. The first save has no previous version to compare.

All chats in the same working directory share `.agents/modulo/architecture.json`. Open tabs refresh after each save. Concurrent edits to the same file or full graph replacements can overwrite earlier changes.

The file may include member names, source excerpts, scanned relative paths, SHA-256 fingerprints and the latest structural comparison. Modulo stores no historical copies of source files. Review the file before sharing, or add `.agents/modulo/architecture.json` to your project's `.gitignore` to keep it local.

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
