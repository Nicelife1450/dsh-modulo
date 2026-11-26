---
name: modulo-architecture
description: Builds or updates the project architecture diagram for the current DSH conversation. Use when asked to draw or revise the diagram or when the user invokes /modulo-architecture.
---

# Modulo architecture

1. Inspect the current project's source and respect the user's requested scope. For a revision, call `modulo_get_architecture` to read the saved graph and reuse the IDs of modules that still represent the same code.
2. Choose the source root that should be visible when the graph opens, such as `src`. Use `.` for the session workspace root when the relevant source spans several top-level directories. Include relevant source files even if they have no edges.
3. Inspect the files and their direct dependencies. Include a workspace file outside the source root when it is a relevant direct dependency. Submit one node per file, with verified file-to-file edges, using `modulo_set_architecture`. Summarize the saved update in the current conversation.

## Graph fields

- `sourceRoot` is an existing directory relative to the session workspace. Use `/` separators and `.` for the workspace root. A nonempty graph must contain a file under that root.
- `modules[].id` is a stable, unique kebab-case key, such as `host-index`. Reuse saved IDs for the same source files. When revising a legacy graph, split grouped nodes into individual file nodes and keep the relationships supported by those files.
- `modules[].name` is the English PascalCase card title. Convert the source filename stem to PascalCase, such as `architecture-tools.ts` to `ArchitectureTools`. Qualify common stems with the nearest distinguishing directory, such as `src/host/index.ts` to `HostIndex`. For a file represented by its principal class or interface, derive the title from its declared identifier.
- `modules[].responsibility` summarizes the file. `sourcePaths` contains exactly one actual file relative to the session workspace. Retain its spelling, extension, and case. List each file once.
- Submit file nodes and file edges only. Omit `sourceDirectory`. The panel derives packages from real directories and combines file edges into package dependencies. When opened, a package displays its immediate children and any outside files that its descendants directly depend on.
- `modules[].uml.kind` is `module`, `class`, or `interface`, based on the source. Include meaningful, verified attributes and operations. Use empty arrays when there are no members to show.
- `uml.attributes` uses lowerCamelCase names, such as `- currentCount`. Omit field types and values.
- `uml.operations` uses lowerCamelCase method names with parameter names, such as `+ findOrder(orderId)`. Omit parameter types, default values, and return types. Use UML visibility markers (`+`, `-`, `#`, `~`) when known.
- `dependencies[].from` and `.to` use module IDs. Point from the dependent to the module it uses. For `generalization`, point from the subclass to the base class. For `realization`, point from the implementing class to the interface. Use `association` for a structural relationship and omit `kind` for an ordinary dependency.
