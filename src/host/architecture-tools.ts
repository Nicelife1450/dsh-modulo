import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-session';
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import { ZodError } from 'zod';
import {
  architectureAttributesDescription, architectureIdDescription, architectureNameDescription,
  architectureOperationsDescription, architectureRelationshipDescription, architectureSourcePathsDescription,
  architectureSourceRootDescription, authoredArchitectureGraphSchema, legacySourceDirectoryDescription,
  legacySourcePathsDescription, umlClassifierKinds, umlDeclarationKinds, umlRelationshipKinds,
} from '../contracts/session-architecture.ts';
import type {} from '@deepseek-ai/dsh-sandbox-policy';
import { verifyArchitectureSources } from './architecture-sources.ts';
import type { ArchitectureStore } from './architecture-store.ts';

const sourceRootProperty = { type: 'string', description: architectureSourceRootDescription } as const;
const memberProperties = {
  attributes: { type: 'array', items: { type: 'string' }, required: true, description: architectureAttributesDescription },
  operations: { type: 'array', items: { type: 'string' }, required: true, description: architectureOperationsDescription },
} as const;
const modulesProperty = {
  type: 'array', required: true,
  description: 'Submit one node per source file, including files without dependencies. The panel derives packages from directories, so omit package nodes.',
  items: {
    type: 'object', additionalProperties: false,
    properties: {
      id: { type: 'string', required: true, description: architectureIdDescription },
      name: { type: 'string', required: true, description: architectureNameDescription },
      responsibility: { type: 'string', required: true, description: 'What the file is responsible for.' },
      sourcePaths: { type: 'array', required: true, items: { type: 'string' }, description: architectureSourcePathsDescription },
      members: {
        type: 'object', additionalProperties: false,
        description: 'For every architecture diagram, inspect each file for declarations actually used by another source file. Put file-level members here.',
        properties: memberProperties,
      },
      declarations: {
        type: 'array',
        description: 'Each named class or interface in this file that has verified cross-file members or is an endpoint of a typed relationship. A file may have both file-level members and multiple declarations.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            name: { type: 'string', required: true, description: 'Exact declared name, qualified if needed to distinguish types in this file.' },
            kind: { type: 'string', enum: umlDeclarationKinds, required: true },
            ...memberProperties,
          },
        },
      },
    },
  },
} as const;

const dependenciesProperty = {
  type: 'array', required: true,
  description: 'Directed edges between submitted file nodes. Omit package edges. Submit separate edges when distinct declarations or relationships are supported by the source.',
  items: {
    type: 'object', additionalProperties: false,
    properties: {
      from: { type: 'string', required: true, description: 'ID of the node that depends on the other node.' },
      to: {
        type: 'string', required: true,
        description: 'ID of the node being used. {"from":"orders","to":"payments"} means orders depends on payments. For UML inheritance or realization, use the file containing the base class or implemented interface.',
      },
      kind: { type: 'string', enum: umlRelationshipKinds, description: architectureRelationshipDescription },
      fromDeclaration: { type: 'string', description: 'Exact name from the source file declarations. Required for inheritance, implementation, and association.' },
      toDeclaration: { type: 'string', description: 'Exact name from the target file declarations. Required for inheritance, implementation, and association.' },
      member: { type: 'string', description: 'For association, the exact source spelling of the field or property holding the reference.' },
      evidence: {
        type: 'object', additionalProperties: false,
        description: 'Required for inheritance, implementation, and association. Quote the source declaration or field assignment in the from file. For an ordinary dependency this citation is optional.',
        properties: {
          line: { type: 'integer', required: true, description: 'First line of the excerpt in the source file, counted from 1.' },
          text: { type: 'string', required: true, description: 'Exact source excerpt starting on that line. Include the named declaration or field and the reference to the target.' },
          targetReference: { type: 'string', description: 'Use when the target appears under a different name, e.g. an import alias. Quote the reference as spelled in the excerpt and resolve it to the target declaration.' },
        },
      },
    },
  },
} as const;

const authoredGraphSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    sourceRoot: { ...sourceRootProperty, required: true },
    modules: modulesProperty,
    dependencies: dependenciesProperty,
  },
} as const;

const storedGraphSchema = {
  ...authoredGraphSchema,
  properties: {
    sourceRoot: sourceRootProperty,
    modules: {
      ...modulesProperty,
      description: 'Nodes in the saved graph.',
      items: {
        ...modulesProperty.items,
        properties: {
          ...modulesProperty.items.properties,
          sourcePaths: { ...modulesProperty.items.properties.sourcePaths, description: legacySourcePathsDescription },
          sourceDirectory: { type: 'string', description: legacySourceDirectoryDescription },
          uml: {
            type: 'object', additionalProperties: false,
            description: 'Single member group in a legacy graph.',
            properties: { kind: { type: 'string', enum: umlClassifierKinds, required: true }, ...memberProperties },
          },
        },
      },
    },
    dependencies: { ...dependenciesProperty, description: 'Directed edges between nodes in the saved graph.' },
  },
} as const;

function renderJson(_args: unknown, value: unknown) {
  return [{ type: 'text' as const, text: JSON.stringify(value) }];
}

function rejectUnknownArguments(args: object, allowed: readonly string[]): void {
  // DSH's parameter root accepts extra keys even when nested objects are closed.
  const extras = Object.keys(args).filter(key => !allowed.includes(key));
  if (extras.length) throw new ToolArgsError(extras.map(key => `Unknown field ${JSON.stringify(key)}.`));
}

/** Register read and write tools in the Host's ordinary DSH tool registry. */
export function registerArchitectureTools(ctx: Context, store: ArchitectureStore) {
  function requireSession({ agent, signal }: ToolRunContext) {
    signal.throwIfAborted();
    if (!agent || ctx.agents.get(agent.id) !== agent || ctx.sessions.get(agent.id) !== agent.session) {
      throw new Error('Architecture tools require a live Agent session in the current DSH profile.');
    }
    return agent.session;
  }

  return ctx.effect(function* () {
    yield ctx.tools.register(defineTool({
      name: 'modulo_get_architecture',
      description: 'Read the architecture graph shared by sessions in the current project directory. Use this to answer questions about the graph or before changing it.',
      parameters: {},
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            sessionId: { type: 'string', required: true },
            revision: { type: 'integer', required: true },
            graph: { oneOf: [storedGraphSchema, { type: 'null' }], required: true },
          },
        },
        render: renderJson,
      },
      async execute(args, execution) {
        rejectUnknownArguments(args, []);
        const session = requireSession(execution);
        return store.get(session.header.cwd ?? ctx.sandboxPolicy.workspaceRoot, session.id, execution.signal);
      },
    }));
    yield ctx.tools.register(defineTool({
      name: 'modulo_set_architecture',
      description: 'Save the complete graph in the current project directory and update all modulo panels for that project. Use when asked to draw or update the project architecture. Inspect source files to verify nodes and direct relationships.',
      parameters: { graph: { ...authoredGraphSchema, required: true } },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            revision: { type: 'integer', required: true },
            moduleCount: { type: 'integer', required: true },
            dependencyCount: { type: 'integer', required: true },
          },
        },
        render: renderJson,
      },
      async execute(args, execution) {
        rejectUnknownArguments(args, ['graph']);
        const session = requireSession(execution);
        let graph;
        try {
          graph = authoredArchitectureGraphSchema.parse(args.graph);
        } catch (error: unknown) {
          if (!(error instanceof ZodError)) throw error;
          throw new ToolArgsError(error.issues.map(issue => {
            const path = issue.path.reduce<string>((key, segment) => typeof segment === 'number'
              ? `${key}[${segment}]` : `${key}.${String(segment)}`, 'graph');
            return `${path}: ${issue.message}`;
          }));
        }
        const policy = ctx.sandboxPolicy.resolve({ session });
        await verifyArchitectureSources(ctx.fs, policy.workspaceRoot, graph, execution.signal);
        const saved = await store.save(policy, graph, execution.signal);
        return { revision: saved.revision, moduleCount: saved.graph.modules.length, dependencyCount: saved.graph.dependencies.length };
      },
    }));
  }, 'modulo: architecture tools');
}
