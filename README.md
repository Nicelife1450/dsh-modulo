---
description: "Draw a project architecture diagram in DeepSeek Harness, trace dependencies and open source files from the same conversation."
kind: "package-bundle"
---

# @local/modulo

English | [中文](README.zh.md)

## Summary

Ask your DeepSeek Harness (DSH) agent to draw the project, then follow a dependency from a directory to the source file that uses it. Conversations in the same working directory share the last saved diagram. Install this community bundle in the Desktop or Web profile you use, and remove it through the same plugin manager. Browsing uses the saved graph. Run `/modulo-architecture` again after changing the code.

![Modulo's src directory with Host selected. Host depends on Contracts and Persistence. Client also depends on Contracts.](docs/modulo-architecture.jpg)

*Modulo showing its own architecture. Select `Host` to highlight its dependencies, then choose **Open package** to explore the files inside.*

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
| `0.3.0-rc.1` | `0.8.0` | Tested with React 19 and Node.js 24.22.3 |
| Later `0.3.x` releases and prereleases | `0.8.0` | The manifest accepts `^0.3.0-rc.1`. Only `0.3.0-rc.1` has been tested so far. |
| `0.2.2-rc.5` | `0.7.10` | Use the previous build |

Upgrading to 0.8.0 keeps the existing graph file and the same chat command. You can open a previously saved diagram without regenerating it.

### Install into a profile

If you already have a trusted `local-modulo-0.8.0.tgz`, skip the build. Otherwise, use **Node.js 24.22.3** and npm in the repository root. The Node.js range matches DSH (`^24.22.3 || >=26.13.1`).

```sh
npm ci
npm run build
npm pack
```

The last command creates `local-modulo-0.8.0.tgz`. Install this tarball. The Git checkout omits `dist/` and has no `prepare` script to build it during installation. The manifest sets `private: true` to prevent publishing `@local/modulo` to npm.

**Desktop.** Open **Plugins → Add plugin**, paste the absolute path to the tarball, install it and enable **modulo**. To update a local build, uninstall the old copy from its plugin page, then install and enable the new tarball. Keep the previous tarball for rollback.

**Web CLI.** If you run the `web` profile with the DSH CLI, run these commands from the directory containing the tarball.

```sh
dsh plugin --profile web add ./local-modulo-0.8.0.tgz
dsh --profile web --dump-config
```

Look for `# == @local/modulo` and `id: modulo` in the configuration. This checks the profile without starting a conversation. Desktop and `web` have separate plugin lists. To uninstall from `web`, run the following command.

```sh
dsh plugin --profile web remove @local/modulo
```

### Draw your first diagram

1. Open the target project in DSH. Send this command in the conversation.

   ```text
   /modulo-architecture
   ```

2. Wait for the agent to report a successful save. Open **modulo** beside the chat tab. In a narrow window, look in the **…** menu.
3. Select a package to see **Depends on** and **Used by**. Double-click the package or select **Open package** to enter it. Use the breadcrumb to go back.
4. Double-click a file or click a source path to preview it in the right sidebar. Click the zoom percentage (**Fit diagram**) to fit the graph above the message box.

For example, if `Checkout` calls `Stock` and holds a reference to `PaymentGateway`, the same relationships appear at two levels.

| View | What you can trace |
| --- | --- |
| `src` | `Orders → Inventory` and `Orders → Payments` |
| `src/orders/processing` | `Checkout → Stock` (dependency) and `Checkout → PaymentGateway` (association) |

Arrows point from the user of a dependency to the file it uses. Faded cards with dashed borders show directly connected files outside the package. Hover over one or focus it with the keyboard to highlight its connections.

### Update and share the graph

Send the command again with a focused request. For the example above, you could ask the agent to check a change to checkout.

```text
/modulo-architecture Check the order in which Checkout reserves stock and charges the customer. Update its responsibility and keep the rest of the graph.
```

Each save replaces the **whole graph** in `.agents/modulo/architecture.json` under the project working directory. Open panels watch that file. Different working directories have separate graphs. Back up the file before a major rewrite.

**Before sharing**, review the graph for paths, responsibilities, member names and verbatim source excerpts. To keep the diagram local, ignore `.agents/modulo/architecture.json` in the target project's Git configuration. Generating a graph uses your current agent and model settings.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>How the profile loads modulo and how a save reaches the diagram</summary>

DSH resolves built-in bundles from its installation. When it reconciles the profile, the `dsh.bundle.patch` entry in [package.json](package.json) activates [cordis.patch.yml](cordis.patch.yml). The patch inserts one row with ID `modulo`, loading `./dist/host.js` with empty configuration. A later profile patch can override that ID. A package with no `dsh.bundle` installs as a plain dependency and adds no layer.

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

- **Empty view.** A generation prompt means there is no saved graph or it has no modules. `No connected files to display.` means all saved files are isolated. The diagram and selector hide isolated files.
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
