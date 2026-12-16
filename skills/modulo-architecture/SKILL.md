---
name: modulo-architecture
description: Builds or updates the shared architecture diagram for the current DSH project directory. Use when asked to draw or revise the diagram or when the user invokes /modulo-architecture.
---

# Modulo architecture

1. Inspect the current project's source and respect the user's requested scope. Call `modulo_get_architecture` before updating the shared graph and reuse the IDs of modules that still represent the same code.
2. Choose the source root that should be visible when the graph opens, such as `src`. Use `.` for the session workspace root when the relevant source spans several top-level directories. Include relevant source files even if they have no edges.
3. For a saved graph, call `modulo_review_architecture` to check files and evidence. Compare the revision with the graph you read. Fetch it again if the revision changed. Set `includeChanges` to true for the last saved structural comparison. For a status question, report the findings without writing.
4. For a new graph, a full redraw, a different source root or a legacy graph without `sourceRoot`, inspect every included file, its direct dependencies and its cross-file members. Convert legacy `uml` groups into `members` or named `declarations`. Save one node per file with verified file-to-file edges using `modulo_set_architecture`.
5. For a targeted update, follow the incremental procedure below. Both save tools update the shared project file `.agents/modulo/architecture.json` and the project’s DSH panels. Summarize the saved revision and any remaining gaps.

## Incremental updates

- Check modified, missing and unknown paths, new and previously unmapped files, and skipped directories. `staleEvidence` contains zero-based indices into the saved `dependencies`. An unchanged file is omitted from `files`. Check the actual source to confirm any move, deletion or dependency change.
- Inspect the affected callers and targets, following references across directories. Include files from elsewhere in the workspace when relevant. Expand the review if incoming references, declarations or cross-file members changed.
- Use `modulo_update_architecture` with the existing `graph.sourceRoot`. Send complete `graph.modules` entries for new and reanalyzed files and **all** their outgoing `graph.dependencies`, including edges to unchanged files. Omitted outgoing edges of these nodes are removed. Include the caller to change an incoming edge. Reuse a moved file’s ID.
- Put confirmed removals in `removeIds`. Their incoming and outgoing edges are removed together. For removals alone use empty module and dependency arrays. Leave unrelated files out of the update so their fingerprints remain intact. If validation fails, correct the reported paths or evidence before saving again.

## Graph fields

- `sourceRoot` is an existing directory relative to the session workspace. Use `/` separators and `.` for the workspace root. A nonempty graph must contain a file under that root.
- `modules[].id` is a stable, unique kebab-case key, such as `host-index`. Reuse saved IDs for the same source files. When revising a legacy graph, split grouped nodes into individual file nodes and keep the relationships supported by those files.
- `modules[].name` is the English PascalCase file card title. Convert the filename stem to PascalCase, such as `architecture-tools.ts` to `ArchitectureTools`. Qualify common stems with the nearest distinguishing directory, such as `src/host/index.ts` to `HostIndex`.
- `modules[].responsibility` summarizes the file. `sourcePaths` contains exactly one actual file relative to the session workspace. Retain its spelling, extension, and case. List each file once.
- Submit file nodes and file edges only. Omit `sourceDirectory`. The panel derives packages from real directories and combines file edges into package dependencies. When opened, a package displays its immediate children and any outside files that its descendants directly depend on.
- Put file-level attributes and operations in `modules[].members`. Put each relevant named class and interface in `modules[].declarations`, using its exact `name`, `kind` (`class` or `interface`), and its own `attributes` and `operations` arrays. A file may contain both groups and multiple declarations. Include named endpoints of typed relationships even if their member arrays are empty.
- Include a member only when you verify an actual use in another production file in scope. Resolve calls, property accesses, and indirect references to their definitions, following aliases and re-exports. Tests count when the diagram covers tests. Use empty arrays for categories without verified members. Use lowerCamelCase labels and optional UML visibility markers. Attributes omit types and values. Operations preserve parameter names. Omit parameter types, default values, and return types.

## Relationships

`from` and `to` identify the source and target files. Use the source construct to decide `kind`.

| Kind | Required source construct | Direction |
| --- | --- | --- |
| `dependency` (default) | Direct use such as an import, call, parameter type, or temporary variable. | User → used file |
| `generalization` | The source declaration explicitly names the target as its base. Both declarations must be classes or both interfaces. | Derived type → base type |
| `realization` | The class explicitly declares implementation of the target interface. Matching methods alone are insufficient. | Implementing class → interface |
| `association` | A source class field or property stores a reference to a target class or interface. Verify that the reference is stored on the object. A constructor parameter alone, or a temporary reference inside a method, is a dependency. | Class holding the reference → referenced type |

For inheritance, implementation, and association, give `fromDeclaration` and `toDeclaration` matching the names in the respective files. Add `evidence: { line, text }` with the exact excerpt in the source file and its one-based starting line. The excerpt must show the source declaration or stored field and the reference to the target. For association, set `member` to the exact field or property name. When the target is named differently in the excerpt, resolve that reference to the target declaration and supply its spelling in `evidence.targetReference`.

Submit one edge per independently verified relationship. Use a dependency for direct use when the evidence is insufficient to establish a typed relationship. Omit the edge when direct use is also unverified.
