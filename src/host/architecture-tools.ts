import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-session';
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import { ZodError } from 'zod';
import {
  architectureAttributesDescription, architectureIdDescription, architectureNameDescription,
  architectureOperationsDescription, architectureSourcePathsDescription, architectureSourceRootDescription,
  authoredArchitectureGraphSchema, legacySourceDirectoryDescription, legacySourcePathsDescription,
  umlClassifierKinds, umlRelationshipKinds,
} from '../contracts/session-architecture.ts';
import type {} from '@deepseek-ai/dsh-sandbox-policy';
import { verifyArchitectureSources } from './architecture-sources.ts';
import type { ArchitectureStore } from './architecture-store.ts';

const sourceRootProperty = { type: 'string', description: architectureSourceRootDescription } as const;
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
      uml: {
        type: 'object', additionalProperties: false,
        description: 'Optional UML classifier. Include verified members when asked for a class diagram.',
        properties: {
          kind: { type: 'string', enum: umlClassifierKinds, required: true },
          attributes: { type: 'array', items: { type: 'string' }, required: true, description: architectureAttributesDescription },
          operations: { type: 'array', items: { type: 'string' }, required: true, description: architectureOperationsDescription },
        },
      },
    },
  },
} as const;

const dependenciesProperty = {
  type: 'array', required: true,
  description: 'Directed edges between submitted file nodes. Omit package edges.',
  items: {
    type: 'object', additionalProperties: false,
    properties: {
      from: { type: 'string', required: true, description: 'ID of the node that depends on the other node.' },
      to: {
        type: 'string', required: true,
        description: 'ID of the node being used. {"from":"orders","to":"payments"} means orders depends on payments. For UML inheritance or realization, use the file containing the base class or implemented interface.',
      },
      kind: { type: 'string', enum: umlRelationshipKinds, description: 'UML relationship. Omit for dependency. Use generalization for extends and realization for implements.' },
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
  function requireSession({ agent, signal }: ToolRunContext): string {
    signal.throwIfAborted();
    if (!agent || ctx.agents.get(agent.id) !== agent || ctx.sessions.get(agent.id) !== agent.session) {
      throw new Error('Architecture tools require a live Agent session in the current DSH profile.');
    }
    return agent.id;
  }

  return ctx.effect(function* () {
    yield ctx.tools.register(defineTool({
      name: 'modulo_get_architecture',
      description: 'Read the architecture graph saved in the current session. Use this to answer questions about that graph or before changing part of it.',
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
        return store.get(requireSession(execution));
      },
    }));
    yield ctx.tools.register(defineTool({
      name: 'modulo_set_architecture',
      description: 'Save the complete graph to the current session and update its modulo panel. Use when asked to draw or update the project architecture. Inspect source files to verify nodes and direct relationships. For a UML class diagram, record verified attributes, operations, and relationships.',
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
        const sessionId = requireSession(execution);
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
        const workspace = execution.agent?.session.header.cwd ?? ctx.sandboxPolicy.workspaceRoot;
        await verifyArchitectureSources(ctx.fs, workspace, graph, execution.signal);
        const saved = await store.save(sessionId, graph, execution.signal);
        return { revision: saved.revision, moduleCount: saved.graph.modules.length, dependencyCount: saved.graph.dependencies.length };
      },
    }));
  }, 'modulo: architecture tools');
}
