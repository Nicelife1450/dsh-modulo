import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-session';
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import { ZodError } from 'zod';
import { umlClassifierKinds, umlRelationshipKinds } from '../contracts/session-architecture.ts';
import type { ArchitectureStore } from './architecture-store.ts';

const graphSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    modules: {
      type: 'array', required: true,
      description: 'All modules to show, including modules without dependencies.',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          id: { type: 'string', required: true, description: 'A unique module ID. Reuse the saved ID for the same module.' },
          name: { type: 'string', required: true, description: 'Short display name in the user’s language.' },
          responsibility: { type: 'string', required: true, description: 'What the module is responsible for.' },
          sourcePaths: {
            type: 'array', required: true, items: { type: 'string' },
            description: 'Files or directories relative to the current project, using forward slashes. Use [] if none are known.',
          },
          uml: {
            type: 'object', additionalProperties: false,
            description: 'Optional UML classifier. Include verified members when asked for a class diagram.',
            properties: {
              kind: { type: 'string', enum: umlClassifierKinds, required: true },
              attributes: { type: 'array', items: { type: 'string' }, required: true, description: 'Actual fields, e.g. - count: number. Use [] if absent.' },
              operations: { type: 'array', items: { type: 'string' }, required: true, description: 'Actual signatures, e.g. + get(id: string): Item. Use [] if absent.' },
            },
          },
        },
      },
    },
    dependencies: {
      type: 'array', required: true, description: 'Directed edges between the IDs of modules in this graph.',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          from: { type: 'string', required: true, description: 'ID of the module that depends on the other module.' },
          to: {
            type: 'string', required: true,
            description: 'ID of the module being used. {"from":"orders","to":"payments"} means orders depends on payments. Use the base class or implemented interface as the target for UML inheritance or realization.',
          },
          kind: { type: 'string', enum: umlRelationshipKinds, description: 'UML relationship. Omit for dependency. Use generalization for extends and realization for implements.' },
        },
      },
    },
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
            graph: { oneOf: [graphSchema, { type: 'null' }], required: true },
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
      description: 'Save the complete graph to the current session and update its modulo panel. Use when asked to draw or update the project architecture. Inspect the current project with DSH tools or use the user’s description to identify modules and relationships. For a UML class diagram, use the real class and interface names, record observed attributes and operations, and mark inheritance and realization when they appear in the source.',
      parameters: { graph: { ...graphSchema, required: true } },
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
        const saved = await store.save(sessionId, args.graph, execution.signal).catch((error: unknown) => {
          if (!(error instanceof ZodError)) throw error;
          throw new ToolArgsError(error.issues.map(issue => {
            const path = issue.path.reduce<string>((key, segment) => typeof segment === 'number'
              ? `${key}[${segment}]` : `${key}.${String(segment)}`, 'graph');
            return `${path}: ${issue.message}`;
          }));
        });
        return { revision: saved.revision, moduleCount: saved.graph.modules.length, dependencyCount: saved.graph.dependencies.length };
      },
    }));
  }, 'modulo: architecture tools');
}
