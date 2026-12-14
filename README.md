---
description: "Explore your project in DeepSeek Harness with an interactive architecture diagram. See which files depend on each other and open the source from the diagram."
kind: "package-bundle"
---

# @hexperus/dsh-modulo

English | [中文](README.zh.md)

## Summary

**Modulo** is a DeepSeek Harness (DSH) plugin that maps your project’s dependencies in an interactive architecture diagram. Expand a directory and select a file to see which files it depends on and which files depend on it.

**Which files should you check before renaming `Order.total`?** In the example below, the two blue arrows show that [`Receipt`](examples/python/reporting/receipt.py#L13) and [`CsvExporter`](examples/python/reporting/csv_exporter.py#L13) both depend on `Order`. Double-click either file in Modulo to see where it reads `total`.

**How do I get started?** [Install and enable Modulo](#use-this-package), then send `/modulo-architecture` in your project chat. Once the agent saves the diagram, open the **modulo** tab beside the chat.

![The reporting directory in Modulo contains five Python files and a Delivery package. Delivery uses Receipt and CsvExporter, which both point to the selected Order.](docs/modulo-architecture.jpg)

*In the [Python demo](#python-demo), the solid blue arrow shows that `Receipt` stores the order. The dashed blue arrow shows that `CsvExporter` only uses it during export.*

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Use a project conversation with a configured model, source access and permission to write the graph. The plugin has no separate API key or settings.

| DSH | modulo | Compatibility |
| --- | --- | --- |
| `0.3.0-rc.1` | `0.8.7` | Tested with React 19 and Node.js 24.22.3 |
| Later `0.3.x` releases and prereleases | `0.8.7` | The manifest accepts `^0.3.0-rc.1`. Only `0.3.0-rc.1` has been tested so far. |
| `0.2.2-rc.5` | `0.7.10` | Use the previous build |

**Upgrading from `@local/modulo`** — Remove the old package from the same profile before installing `@hexperus/dsh-modulo`. Both register the `modulo` plugin. Your saved diagrams and the `/modulo-architecture` command stay the same.

### Install into a profile

If you already have a trusted `hexperus-dsh-modulo-0.8.7.tgz`, skip the build. Otherwise, use **Node.js 24.22.3** and npm in the repository root. The Node.js range matches DSH (`^24.22.3 || >=26.13.1`).

```sh
npm ci
npm run build
npm pack
```

The last command creates `hexperus-dsh-modulo-0.8.7.tgz`. Install this tarball. The Git checkout omits `dist/` and has no `prepare` script to build it during installation. The manifest sets `private: true` to prevent publishing `@hexperus/dsh-modulo` to npm.

**Desktop.** Open **Plugins → Add plugin**, paste the absolute path to the tarball, install it and enable **modulo**. To update a local build, uninstall the old copy from its plugin page, then install and enable the new tarball. Keep the previous tarball for rollback.

**Web CLI.** If you run the `web` profile with the DSH CLI, run these commands from the directory containing the tarball.

```sh
dsh plugin --profile web add ./hexperus-dsh-modulo-0.8.7.tgz
dsh --profile web --dump-config
```

Look for `# == @hexperus/dsh-modulo` and `id: modulo` in the configuration. This checks the profile without starting a conversation. Desktop and `web` have separate plugin lists. To uninstall from `web`, run the following command.

```sh
dsh plugin --profile web remove @hexperus/dsh-modulo
```

### Draw your first diagram

1. Open the target project in DSH. Send this command in the conversation.

   ```text
   /modulo-architecture
   ```

2. Wait for the agent to report a successful save. Open **modulo** beside the chat tab. In a narrow window, look in the **…** menu.
3. Click a node to see **Depends on** and **Used by**. Click it again to clear the selection. Double-click a package to enter it and use the breadcrumb to go back. With the keyboard, use Tab to focus a node, Space to select it and Enter to open a package.
4. Double-click a file or click a source path to preview it in the right sidebar. Click the zoom percentage (**Fit diagram**) to fit the graph above the message box.

Arrows point from the user of a dependency to the file it uses. Faded cards with dashed borders show directly connected files outside the package. Hover over one or focus it with the keyboard to highlight its connections.

Use the eye icon to hide or show external dependencies.

<a id="python-demo"></a>
### Try the Python demo

Open `examples/python` as the working directory in DSH and switch to **modulo**. The [saved diagram](examples/python/.agents/modulo/architecture.json) is ready to explore without sending a command to the agent.

1. Select **Order** in `reporting/` to reproduce the screenshot. The overview shows five files and the **Delivery** subdirectory.
2. Double-click **Delivery** to see [EmailDraft](examples/python/reporting/delivery/email_draft.py) and the **Attachments** subdirectory. The eye button hides the two files outside this package, leaving the link from **EmailDraft** to **Attachments**.
3. Open **Attachments** to see how [OrderCsv](examples/python/reporting/delivery/attachments/order_csv.py) builds an [Attachment](examples/python/reporting/delivery/attachments/attachment.py). Show external dependencies to trace the CSV back to its exporter and the email draft that requests it.

| Relationship | Line and arrowhead | Source in the demo |
| --- | --- | --- |
| Inheritance | Solid, hollow triangle | [`Receipt` inherits `Document`](examples/python/reporting/receipt.py#L8) |
| Association | Solid, open arrow | [`Receipt.order` holds an `Order`](examples/python/reporting/receipt.py#L9) |
| Dependency | Dashed, open arrow | [`CsvExporter.export()` takes an `Order` argument](examples/python/reporting/csv_exporter.py#L9) |
| Realization | Dashed, hollow triangle | [`CsvExporter` implements the `Exporter` protocol](examples/python/reporting/csv_exporter.py#L8) |

Run the [demo script](examples/python/demo.py) from the repository root to preview a receipt email and its CSV attachment in the terminal. It uses only the Python standard library and sends no email.

```sh
python3 examples/python/demo.py
```

### Update and share the graph

Send the command again with a focused request. In the Python demo, you can ask the agent to check how the exporter uses the order.

```text
/modulo-architecture Review reporting/ only. Check whether CsvExporter stores the Order or only uses it during export. Update that relationship and keep the rest of the graph.
```

Conversations in the same working directory share one diagram. Each save replaces the **whole graph** in `.agents/modulo/architecture.json`. Open panels watch that file. Different working directories have separate graphs. Back up the file before a major rewrite.

**Before sharing**, review the graph for paths, responsibilities, member names and verbatim source excerpts. To keep the diagram local, ignore `.agents/modulo/architecture.json` in the target project's Git configuration. Generating a graph uses your current agent and model settings.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>How the profile loads modulo and how a save reaches the diagram</summary>

DSH resolves built-in bundles from its installation. When it reconciles the profile, the `dsh.bundle.patch` entry in [package.json](package.json) activates [cordis.patch.yml](cordis.patch.yml). The patch registers `@hexperus/dsh-modulo` with ID `modulo`. DSH uses the package name to load the host entry and find the [component title](locale/en.json) and [icon](icon.svg). A later profile patch can override that ID. A package with no `dsh.bundle` installs as a plain dependency and adds no layer.

The same package supplies the Web client. The agent writes one node per source file. The client derives packages from paths and shows direct incoming and outgoing connections at the current level.

| Source | Responsibility |
| --- | --- |
| [Host](src/host/index.ts) and [project service](src/host/project-service.ts) | Bind tool calls to the active session and validate the graph, paths and supplied source evidence before a write. |
| [Store](src/persistence/architecture-store.ts) | Write a versioned project file and notify readers when it changes. |
| [Protocol](src/contracts/architecture-protocol.ts) | Expose read-only `getArchitecture` and `watchArchitecture` operations to the conversation view. |
| [Client](src/client/SessionGraph.tsx) | Lay out the diagram, highlight relationships and open source previews. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Skill instructions](skills/modulo-architecture/SKILL.md) explain file selection and evidence for dependency, inheritance, realization and association.
- [DSH bundle installation](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.md) explains profiles, patch order and Git installs.
- [MIT license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md) cover the project and the components distributed with it.

-----

<a id="model-experience"></a>
## Model Experience

The bundle activates the `modulo` host plugin. The host contributes a skill and two tools. Opening, selecting or zooming in the diagram makes no model request.

### Skill and tool availability

#### What the model sees

When the session exposes them, the agent can discover the [architecture skill](skills/modulo-architecture/SKILL.md) and the [two tool definitions](src/host/architecture-tools.ts). Invoking the skill supplies instructions for inspecting source files, checking relationships and saving the graph.

#### Token effect

Tool descriptions and schemas use context when DSH includes them. Loading the skill adds its instructions. The saved graph is read on demand.

#### KV Cache effect

The definitions stay the same across graph edits. Changing enabled tools or the skill text can change the corresponding part of the request prefix.

### Reading and saving

#### What the model sees

`modulo_get_architecture` returns the session ID, revision and graph, or `graph: null` before the first save. `modulo_set_architecture` accepts the complete graph and returns the revision, module count and dependency count on success. Validation errors identify the fields to correct.

#### Token effect

Reads and write arguments grow with the graph. Source inspection also consumes context. A successful write returns only the three counters.

#### KV Cache effect

Tool calls and results extend the conversation. Saving a file leaves earlier messages intact. A later read can append a different graph. Cache reuse depends on the model provider.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Empty view.** A generation prompt means there is no saved graph or it has no modules. `No connected files to display.` means all saved files are isolated. The diagram hides isolated files.
- **Stale diagram.** Source edits alone do not redraw the graph. Ask the agent to inspect the changed files again. Path and excerpt checks cannot establish that every dependency is correct or complete.
- **Failed save.** If an excerpt has moved, ask the agent to re-read the file and correct the line and text. If the existing graph is malformed, back it up and repair or restore it before saving again.
- **Interface.** The diagram requires the DSH Web surface, including the one in Desktop. Plugin controls are in English. Responsibility text keeps the language the agent used.
- **Concurrent edits.** Saves replace the graph without merging it. Coordinate edits across conversations to avoid overwriting someone else's changes.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Development and contribution checks</summary>

After `npm ci`, run the checks from the repository root with Node.js 24.22.3.

```sh
npm run build
npm test
npm run test:integration
```

The build checks layer boundaries, TypeScript and the browser bundle. For UI changes, install a fresh tarball in a test profile and check generation, package navigation, source preview and updates. Include the DSH version, the reproduction steps and a sanitized example when reporting a problem.

Before a release, check the DSH version and tarball name in both READMEs, verify the bundled licenses and test installation from the exact archive you plan to share. The [DSH contribution guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/CONTRIBUTING.md) recommends the GitHub topic `dsh-plugin` for discoverability.

</details>
