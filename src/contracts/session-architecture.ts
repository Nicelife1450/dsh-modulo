import { z } from 'zod';

const nonblank = z.string().trim().min(1);
const sourcePath = z.string().refine(path => !/^[A-Za-z]:|[\\\0]/u.test(path) &&
  path.split('/').every(part => part !== '' && part !== '.' && part !== '..'),
'Use a path relative to the session workspace, with forward slashes and no dot segments.');

export const umlClassifierKinds = ['class', 'interface', 'module'] as const;
export const umlRelationshipKinds = ['dependency', 'association', 'generalization', 'realization'] as const;
export const architectureIdDescription = 'Stable, unique kebab-case module ID, e.g. host-index. Reuse the saved ID for the same module.';
export const architectureNameDescription = 'Use an English PascalCase title derived from the main source filename stem (architecture-tools.ts → ArchitectureTools). Qualify common stems with a directory (src/host/index.ts → HostIndex). Derive class and interface titles from their declared identifiers. Record the actual file in sourcePaths.';
export const architectureAttributesDescription = 'Verified lowerCamelCase attribute names with optional UML visibility, e.g. - currentCount. Omit types and values. Use [] if absent.';
export const architectureOperationsDescription = 'Verified lowerCamelCase method names with parameter names and optional UML visibility, e.g. + findOrder(orderId). Omit parameter types, default values, and return types. Use [] if absent.';
export const architectureSourcePathsDescription = 'Verified source files relative to the session workspace, using forward slashes. Set sourceDirectory when listing more than one file. Use [] when no source file is known.';
export const architectureSourceDirectoryDescription = 'The existing directory containing every source file of a multi-file module. Use a workspace-relative path, or . for the workspace root. Omit for single-file modules.';

const umlClassifier = z.strictObject({
  kind: z.enum(umlClassifierKinds).describe('Kind of classifier identified in the source.'),
  attributes: z.array(nonblank).describe(architectureAttributesDescription),
  operations: z.array(nonblank).describe(architectureOperationsDescription),
});

const moduleSchema = z.strictObject({
  id: nonblank.describe(architectureIdDescription),
  name: nonblank.describe(architectureNameDescription),
  responsibility: nonblank.describe('What the module is responsible for.'),
  sourcePaths: z.array(sourcePath).describe(architectureSourcePathsDescription),
  sourceDirectory: z.union([sourcePath, z.literal('.')]).optional().describe(architectureSourceDirectoryDescription),
  uml: umlClassifier.optional().describe('Optional classifier and observed members for a UML diagram.'),
});
const dependencySchema = z.strictObject({
  from: nonblank.describe('ID of the module that uses or depends on the other module.'),
  to: nonblank.describe('Target ID. For inheritance this is the superclass; for realization it is the implemented interface.'),
  kind: z.enum(umlRelationshipKinds).optional().describe('UML relationship. Omit for a dependency: orders → payments means orders depends on payments.'),
});

export const architectureGraphSchema = z.strictObject({
  modules: z.array(moduleSchema).describe('All modules in the graph, including modules without dependencies.'),
  dependencies: z.array(dependencySchema).describe('Directed edges. Every endpoint must be the ID of a module in this submission.'),
}).superRefine(({ modules, dependencies }, context) => {
  const ids = new Set<string>();
  modules.forEach(({ id }, index) => {
    if (ids.has(id)) context.addIssue({ code: 'custom', path: ['modules', index, 'id'], message: `Duplicate module ID ${JSON.stringify(id)}.` });
    ids.add(id);
  });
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
export type SavedArchitecture = z.infer<typeof savedArchitectureSchema>;
export type SessionArchitecture = z.infer<typeof sessionArchitectureSchema>;
