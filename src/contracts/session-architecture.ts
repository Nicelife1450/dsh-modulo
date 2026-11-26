import { z } from 'zod';

const nonblank = z.string().trim().min(1);
const sourcePath = z.string().refine(path => !/^[A-Za-z]:|[\\\0]/u.test(path) &&
  path.split('/').every(part => part !== '' && part !== '.' && part !== '..'),
'Use a path relative to the session workspace, with forward slashes and no dot segments.');

const directoryPath = z.union([sourcePath, z.literal('.')]);
const fileNodeId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

export const umlClassifierKinds = ['class', 'interface', 'module'] as const;
export const umlRelationshipKinds = ['dependency', 'association', 'generalization', 'realization'] as const;
export const architectureIdDescription = 'Stable, unique English kebab-case ID, e.g. host-index. Reuse the saved ID for the same file.';
export const architectureNameDescription = 'Use an English PascalCase title derived from the source filename stem (architecture-tools.ts → ArchitectureTools). Qualify common stems with a directory (src/host/index.ts → HostIndex). Derive class and interface titles from their declared identifiers. Record the actual file in sourcePaths.';
export const architectureAttributesDescription = 'Verified lowerCamelCase attribute names with optional UML visibility, e.g. - currentCount. Omit types and values. Use [] if absent.';
export const architectureOperationsDescription = 'Verified lowerCamelCase method names with parameter names and optional UML visibility, e.g. + findOrder(orderId). Omit parameter types, default values, and return types. Use [] if absent.';
export const architectureSourceRootDescription = 'The existing source directory to use as the graph root. Use a path relative to the session workspace with forward slashes, or . for the workspace root. A nonempty graph must include a file under this directory. Include referenced workspace files outside it when relevant.';
export const architectureSourcePathsDescription = 'Exactly one verified source file, given relative to the session workspace with forward slashes. Each file may appear only once in the graph.';
export const legacySourcePathsDescription = 'Workspace-relative source file paths. Legacy graphs may have zero or multiple paths per module.';
export const legacySourceDirectoryDescription = 'Workspace-relative directory for a multi-file module in a legacy graph. A dot denotes the workspace root.';

export function isUnderSourceRoot(sourceRoot: string, path: string): boolean {
  return sourceRoot === '.' || path.startsWith(`${sourceRoot}/`);
}

const umlClassifier = z.strictObject({
  kind: z.enum(umlClassifierKinds).describe('Kind of classifier identified in the source.'),
  attributes: z.array(nonblank).describe(architectureAttributesDescription),
  operations: z.array(nonblank).describe(architectureOperationsDescription),
});

const moduleSchema = z.strictObject({
  id: nonblank.describe(architectureIdDescription),
  name: nonblank.describe(architectureNameDescription),
  responsibility: nonblank.describe('What the module is responsible for.'),
  sourcePaths: z.array(sourcePath).describe(legacySourcePathsDescription),
  sourceDirectory: directoryPath.optional().describe(legacySourceDirectoryDescription),
  uml: umlClassifier.optional().describe('Optional classifier and observed members for a UML diagram.'),
});
const dependencySchema = z.strictObject({
  from: nonblank.describe('ID of the module that uses or depends on the other module.'),
  to: nonblank.describe('Target ID. For inheritance this is the superclass; for realization it is the implemented interface.'),
  kind: z.enum(umlRelationshipKinds).optional().describe('UML relationship. Omit for a dependency: orders → payments means orders depends on payments.'),
});

const sourceRootSchema = directoryPath.describe(architectureSourceRootDescription);

export const architectureGraphSchema = z.strictObject({
  sourceRoot: sourceRootSchema.optional(),
  modules: z.array(moduleSchema).describe('All modules in the graph, including modules without dependencies.'),
  dependencies: z.array(dependencySchema).describe('Directed edges. Every endpoint must be the ID of a module in this submission.'),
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
    const edge = JSON.stringify([from, to]);
    if (edges.has(edge)) context.addIssue({ code: 'custom', path, message: 'Duplicate directed dependency.' });
    edges.add(edge);
  });
});

export const authoredArchitectureGraphSchema = architectureGraphSchema.safeExtend({ sourceRoot: sourceRootSchema });

export const savedArchitectureSchema = z.strictObject({
  sessionId: nonblank,
  revision: z.int().positive(),
  graph: architectureGraphSchema,
});
export const sessionArchitectureSchema = z.union([
  savedArchitectureSchema,
  z.strictObject({ sessionId: nonblank, revision: z.literal(0), graph: z.null() }),
]);

export type ArchitectureGraph = z.infer<typeof architectureGraphSchema>;
export type AuthoredArchitectureGraph = z.infer<typeof authoredArchitectureGraphSchema>;
export type SavedArchitecture = z.infer<typeof savedArchitectureSchema>;
export type SessionArchitecture = z.infer<typeof sessionArchitectureSchema>;
