---
name: modulo-architecture
description: Builds or updates the project architecture diagram for the current DSH conversation. Use when asked to draw or revise the diagram or when the user invokes /modulo-architecture.
---

# Modulo architecture

1. Inspect the current project's source and respect the user's requested scope. For a revision, call `modulo_get_architecture` to read the saved graph and reuse the IDs of modules that still represent the same code.
2. Identify the significant modules, classes, interfaces, and verified relationships. Include relevant modules even if they have no edges.
3. Submit the complete graph with `modulo_set_architecture`. Summarize the saved update in the current conversation.

## Graph fields

- `modules[].id` is a stable, unique kebab-case key, such as `host-index`. Reuse saved IDs for existing modules.
- `modules[].name` is the English PascalCase card title. For a source module, convert the main filename stem to PascalCase, such as `architecture-tools.ts` to `ArchitectureTools`. Qualify common stems with the nearest distinguishing directory, such as `src/host/index.ts` to `HostIndex`. For a class or interface, derive the title from its declared identifier.
- `modules[].responsibility` is a concise description of what the module does. `sourcePaths` lists verified files relative to the session workspace, retaining their spelling, extensions, and case. Use `/` separators and an empty array for external or conceptual modules with no workspace source.
- For a module with multiple files, set `sourceDirectory` to the existing directory that contains every listed file. Use the closest meaningful shared directory and use `.` for the workspace root. Verify the directory and each file before saving. The directory appears as plain text in the module details. For a single-file module, omit `sourceDirectory` and list the source file in `sourcePaths` so double-click opens it.
- `modules[].uml.kind` is `module`, `class`, or `interface`, based on the source. Include meaningful, verified attributes and operations. Use empty arrays when there are no members to show.
- `uml.attributes` uses lowerCamelCase names, such as `- currentCount`. Omit field types and values.
- `uml.operations` uses lowerCamelCase method names with parameter names, such as `+ findOrder(orderId)`. Omit parameter types, default values, and return types. Use UML visibility markers (`+`, `-`, `#`, `~`) when known.
- `dependencies[].from` and `.to` use module IDs. Point from the dependent to the module it uses. For `generalization`, point from the subclass to the base class. For `realization`, point from the implementing class to the interface. Use `association` for a structural relationship and omit `kind` for an ordinary dependency.
