import { z } from 'zod';

const nonblank = z.string().trim().min(1);
const sourcePath = z.string().refine(path => !/^[A-Za-z]:|[\\\0]/u.test(path) &&
  path.split('/').every(part => part !== '' && part !== '.' && part !== '..'),
'Use a path relative to the session workspace, with forward slashes and no dot segments.');

const directoryPath = z.union([sourcePath, z.literal('.')]);
const fileNodeId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

export const umlDeclarationKinds = ['class', 'interface'] as const;
export const umlClassifierKinds = [...umlDeclarationKinds, 'module'] as const;
export const umlRelationshipKinds = ['dependency', 'association', 'generalization', 'realization'] as const;
export const architectureIdDescription = 'Stable, unique English kebab-case ID, e.g. host-index. Reuse the saved ID for the same file.';
export const architectureNameDescription = 'Use an English PascalCase title derived from the source filename stem (architecture-tools.ts → ArchitectureTools). Qualify common stems with a directory (src/host/index.ts → HostIndex). Record the actual file in sourcePaths.';
export const architectureRelationshipDescription = 'Use dependency for a verified import, call, parameter, local variable, or other direct use. Use generalization only for an explicit base declaration of the same kind. Use realization only for an explicit class-to-interface implementation. Use association only for a class field or property storing a reference to the target class or interface. A parameter or a temporary variable alone is a dependency.';
export const architectureAttributesDescription = 'Verified lowerCamelCase attribute names actually used by another source file in scope, with optional UML visibility, e.g. + currentCount. Omit types and values. Use [] if none qualify.';
export const architectureOperationsDescription = 'Verified lowerCamelCase method names actually used by another source file in scope, with parameter names and optional UML visibility, e.g. + findOrder(orderId). Omit parameter types, default values, and return types. Use [] if none qualify.';
export const architectureSourceRootDescription = 'The existing source directory to use as the graph root. Use a path relative to the session workspace with forward slashes, or . for the workspace root. A nonempty graph must include a file under this directory. Include referenced workspace files outside it when relevant.';
export const architectureSourcePathsDescription = 'Exactly one verified source file, given relative to the session workspace with forward slashes. Each file may appear only once in the graph.';
export const legacySourcePathsDescription = 'Workspace-relative source file paths. Legacy graphs may have zero or multiple paths per module.';
export const legacySourceDirectoryDescription = 'Workspace-relative directory for a multi-file module in a legacy graph. A dot denotes the workspace root.';

export function isUnderSourceRoot(sourceRoot: string, path: string): boolean {
  return sourceRoot === '.' || path.startsWith(`${sourceRoot}/`);
}

const members = z.strictObject({
  attributes: z.array(nonblank).describe(architectureAttributesDescription),
  operations: z.array(nonblank).describe(architectureOperationsDescription),
});
const declaration = z.strictObject({
  name: nonblank.describe('Exact declared name, qualified if needed to distinguish types in this file.'),
  kind: z.enum(umlDeclarationKinds),
  ...members.shape,
});

const fileModule = z.strictObject({
  id: nonblank.describe(architectureIdDescription),
  name: nonblank.describe(architectureNameDescription),
  responsibility: nonblank.describe('What the file is responsible for.'),
  sourcePaths: z.array(sourcePath).describe(architectureSourcePathsDescription),
  members: members.optional().describe('For every architecture diagram, inspect each file for declarations actually used by another source file. Put file-level members here.'),
  declarations: z.array(declaration).optional().describe('Each named class or interface in this file that has verified cross-file members or is an endpoint of a typed relationship. A file may have both file-level members and multiple declarations.'),
});
const evidence = z.strictObject({
  line: z.int().positive().describe('First line of the excerpt in the source file, counted from 1.'),
  text: nonblank.describe('Exact source excerpt starting on that line. Include the named declaration or field and the reference to the target.'),
  targetReference: nonblank.optional().describe('Use when the target appears under a different name, e.g. an import alias. Quote the reference as spelled in the excerpt and resolve it to the target declaration.'),
});
const dependencySchema = z.strictObject({
  from: nonblank.describe('ID of the node that depends on the other node.'),
  to: nonblank.describe('ID of the node being used. {"from":"orders","to":"payments"} means orders depends on payments. For UML inheritance or realization, use the file containing the base class or implemented interface.'),
  kind: z.enum(umlRelationshipKinds).optional().describe(architectureRelationshipDescription),
  fromDeclaration: nonblank.optional().describe('Exact name from the source file declarations. Required for inheritance, implementation, and association.'),
  toDeclaration: nonblank.optional().describe('Exact name from the target file declarations. Required for inheritance, implementation, and association.'),
  member: nonblank.optional().describe('For association, the exact source spelling of the field or property holding the reference.'),
  evidence: evidence.optional().describe('Required for inheritance, implementation, and association. Quote the source declaration or field assignment in the from file. For an ordinary dependency this citation is optional.'),
});

const sourceRootSchema = directoryPath.describe(architectureSourceRootDescription);
export const authoredModulesSchema = z.array(fileModule).describe('Submit one node per source file, including files without dependencies. The panel derives packages from directories, so omit package nodes.');
export const authoredDependenciesSchema = z.array(dependencySchema).describe('Directed edges between submitted file nodes. Omit package edges. Submit separate edges when distinct declarations or relationships are supported by the source.');

// Structural fields shared by tool inputs. A complete graph also needs the cross-file checks below.
export const authoredGraphFields = z.strictObject({
  sourceRoot: sourceRootSchema,
  modules: authoredModulesSchema,
  dependencies: authoredDependenciesSchema,
});

const storedModule = fileModule.extend({
  sourcePaths: fileModule.shape.sourcePaths.describe(legacySourcePathsDescription),
  sourceDirectory: directoryPath.optional().describe(legacySourceDirectoryDescription),
  uml: z.strictObject({ kind: z.enum(umlClassifierKinds), ...members.shape }).optional().describe('Single member group in a legacy graph.'),
});
export const architectureGraphSchema = authoredGraphFields.extend({
  sourceRoot: sourceRootSchema.optional(),
  modules: z.array(storedModule).describe('Nodes in the saved graph.'),
  dependencies: authoredDependenciesSchema.describe('Directed edges between nodes in the saved graph.'),
}).superRefine(({ sourceRoot, modules, dependencies }, context) => {
  const ids = new Set<string>();
  const files = new Set<string>();
  let hasFileUnderSourceRoot = false;
  modules.forEach(({ id, sourcePaths, sourceDirectory }, index) => {
    const path = ['modules', index];
    if (ids.has(id)) context.addIssue({ code: 'custom', path: [...path, 'id'], message: `Duplicate module ID ${JSON.stringify(id)}.` });
    ids.add(id);
    if (sourceRoot === undefined) return;
    if (!fileNodeId.test(id)) {
      context.addIssue({ code: 'custom', path: [...path, 'id'], message: 'Use a lowercase English kebab-case file ID.' });
    }
    if (sourceDirectory !== undefined) {
      context.addIssue({ code: 'custom', path: [...path, 'sourceDirectory'], message: 'Omit sourceDirectory when the graph has a sourceRoot.' });
    }
    const [file] = sourcePaths;
    if (sourcePaths.length !== 1 || file === undefined) {
      context.addIssue({ code: 'custom', path: [...path, 'sourcePaths'], message: 'Specify exactly one source file for this node.' });
      return;
    }
    if (files.has(file)) {
      context.addIssue({ code: 'custom', path: [...path, 'sourcePaths', 0], message: `Duplicate source file ${JSON.stringify(file)}.` });
    }
    files.add(file);
    if (isUnderSourceRoot(sourceRoot, file)) hasFileUnderSourceRoot = true;
  });
  if (sourceRoot !== undefined && modules.length > 0 && !hasFileUnderSourceRoot) {
    context.addIssue({ code: 'custom', path: ['sourceRoot'], message: 'A nonempty graph must include a source file under sourceRoot.' });
  }
  const edges = new Set<string>();
  dependencies.forEach(({ from, to }, index) => {
    const path = ['dependencies', index];
    if (!ids.has(from)) context.addIssue({ code: 'custom', path: [...path, 'from'], message: `Unknown module ${JSON.stringify(from)}.` });
    if (!ids.has(to)) context.addIssue({ code: 'custom', path: [...path, 'to'], message: `Unknown module ${JSON.stringify(to)}.` });
    if (from === to) context.addIssue({ code: 'custom', path: [...path, 'to'], message: 'A module cannot depend on itself.' });
    const { kind, fromDeclaration, toDeclaration, member } = dependencies[index]!;
    const edge = JSON.stringify([from, to, kind ?? 'dependency', fromDeclaration, toDeclaration, member]);
    if (edges.has(edge)) context.addIssue({ code: 'custom', path, message: 'Duplicate directed dependency.' });
    edges.add(edge);
  });
});

// Recognize legacy keys here to preserve the field-specific migration errors on direct Host writes.
export const authoredArchitectureGraphSchema = architectureGraphSchema.safeExtend({ sourceRoot: sourceRootSchema })
  .superRefine(({ modules, dependencies }, context) => {
    const declarations = new Map<string, Map<string, typeof umlDeclarationKinds[number]>>();
    const issue = (path: (string | number)[], message: string) => context.addIssue({ code: 'custom', path, message });
    for (const [index, module] of modules.entries()) {
      if (module.uml) issue(['modules', index, 'uml'], 'Use members for file-level members and declarations for named types.');
      const names = new Map<string, typeof umlDeclarationKinds[number]>();
      for (const [position, item] of (module.declarations ?? []).entries()) {
        if (names.has(item.name)) issue(['modules', index, 'declarations', position, 'name'], 'Duplicate declaration name in this file.');
        names.set(item.name, item.kind);
      }
      declarations.set(module.id, names);
    }
    for (const [index, edge] of dependencies.entries()) {
      const { from, to, kind = 'dependency', fromDeclaration, toDeclaration, member, evidence } = edge;
      const path = ['dependencies', index];
      const sourceKind = fromDeclaration && declarations.get(from)?.get(fromDeclaration);
      const targetKind = toDeclaration && declarations.get(to)?.get(toDeclaration);
      if ((fromDeclaration || kind !== 'dependency') && !sourceKind) issue([...path, 'fromDeclaration'], 'Name a declaration in the source file.');
      if ((toDeclaration || kind !== 'dependency') && !targetKind) issue([...path, 'toDeclaration'], 'Name a declaration in the target file.');
      if (kind !== 'dependency' && !evidence) issue([...path, 'evidence'], 'Provide the exact source excerpt and starting line that establish this relationship.');
      if (kind === 'generalization' && sourceKind && targetKind && sourceKind !== targetKind) {
        issue([...path, 'kind'], 'Inheritance joins declarations of the same kind.');
      }
      if (kind === 'realization' && sourceKind && targetKind && (sourceKind !== 'class' || targetKind !== 'interface')) {
        issue([...path, 'kind'], 'Implementation must point from a class to an interface.');
      }
      if (kind === 'association') {
        if (sourceKind && sourceKind !== 'class') issue([...path, 'fromDeclaration'], 'An association must start at the class holding the reference.');
        if (!member) issue([...path, 'member'], 'Name the field or property that stores the reference.');
      } else if (member !== undefined) {
        issue([...path, 'member'], 'Only an association names a field or property that stores a reference.');
      }
    }
  });

export const projectArchitectureSchema = z.strictObject({
  revision: z.int().positive(),
  graph: architectureGraphSchema,
});
export const savedArchitectureSchema = projectArchitectureSchema.extend({ sessionId: nonblank, reviewKey: nonblank.optional() });
export const sessionArchitectureSchema = z.union([
  savedArchitectureSchema,
  z.strictObject({ sessionId: nonblank, revision: z.literal(0), graph: z.null() }),
]);

export type ArchitectureGraph = z.infer<typeof architectureGraphSchema>;
export type AuthoredArchitectureGraph = z.infer<typeof authoredArchitectureGraphSchema>;
export type SavedArchitecture = z.infer<typeof savedArchitectureSchema>;
export type SessionArchitecture = z.infer<typeof sessionArchitectureSchema>;
