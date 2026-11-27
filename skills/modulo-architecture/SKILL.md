---
name: modulo-architecture
description: Builds or updates the shared architecture diagram for the current DSH project directory. Use when asked to draw or revise the diagram or when the user invokes /modulo-architecture.
---

# Modulo architecture

1. Inspect the current project's source and respect the user's requested scope. Call `modulo_get_architecture` before updating the shared graph and reuse the IDs of modules that still represent the same code.
2. Choose the source root that should be visible when the graph opens, such as `src`. Use `.` for the session workspace root when the relevant source spans several top-level directories. Include relevant source files even if they have no edges.
3. Inspect the files, their direct dependencies, and their cross-file members before every save. Include relevant direct dependencies from elsewhere in the workspace. Read declarations and their callers or consumers. Convert legacy `uml` groups into file-level `members` or named `declarations` after checking the source.
4. Submit one node per file, with verified file-to-file edges, using `modulo_set_architecture`. This saves `.agents/modulo/architecture.json` relative to the project directory and updates the project graph across its DSH conversations. Summarize the saved update in the current conversation.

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
