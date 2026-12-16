import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-session';
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import type { ParameterSchemaSpec, ValueSchemaSpec } from '@deepseek-ai/dsh-tools';
import { z } from 'zod';
import { architectureGraphSchema, authoredGraphFields } from '../contracts/architecture-model.ts';
import { architectureReviewSchema } from '../contracts/architecture-review.ts';
import type { ProjectService } from './project-service.ts';
import { ProjectValidationError } from './project-errors.ts';

// DSH marks each required property individually. Zod retains ownership of value
// constraints (nonblank strings, positive lines), path checks and graph invariants.
function graphField(node: z.core.JSONSchema.JSONSchema | boolean): ValueSchemaSpec {
  if (typeof node === 'boolean') throw new Error('Expected a typed architecture field.');
  const description = node.description === undefined ? {} : { description: node.description };
  if (node.type === 'object' && node.properties && node.additionalProperties === false) {
    const properties: ParameterSchemaSpec = {};
    for (const [name, child] of Object.entries(node.properties)) {
      const field = graphField(child);
      properties[name] = node.required?.includes(name) ? { ...field, required: true } : field;
    }
    return { type: 'object', additionalProperties: false, properties, ...description };
  }
  if (node.type === 'array' && node.items && !Array.isArray(node.items)) {
    return { type: 'array', items: graphField(node.items), ...description };
  }
  if (node.type === 'integer') return { type: 'integer', ...description };
  // The directory union accepts a relative path or the literal workspace root ".".
  if (node.anyOf?.every(branch => branch.type === 'string') &&
    node.anyOf.some(branch => !branch.enum && branch.const === undefined)) {
    return { type: 'string', ...description };
  }
  if (node.type === 'string' && !node.enum && node.const === undefined) return { type: 'string', ...description };
  if (node.type === 'string' && node.enum?.every(value => typeof value === 'string')) {
    return { type: 'string', enum: node.enum, ...description };
  }
  throw new Error(`Unsupported architecture tool field: ${JSON.stringify(node)}`);
}

// Preserve defineTool's argument and result inference across the JSON Schema boundary.
type GraphField<T> =
  [T] extends [string] ? { type: 'string' } & (string extends T ? {} : { enum: readonly T[] }) :
  T extends number ? { type: 'integer' } :
  T extends (infer Item)[] ? { type: 'array'; items: GraphField<Item> } :
  { type: 'object'; additionalProperties: false; properties: {
    [K in keyof T]-?: GraphField<Exclude<T[K], undefined>> & (undefined extends T[K] ? {} : { required: true })
  } };

function graphToolSchema<T extends z.ZodObject>(model: T) {
  return graphField(z.toJSONSchema(model)) as GraphField<z.infer<T>>;
}

export const authoredGraphSchema = graphToolSchema(authoredGraphFields);
export const { modules: modulesProperty, dependencies: dependenciesProperty } = authoredGraphSchema.properties;
export const storedGraphSchema = graphToolSchema(architectureGraphSchema);

function renderJson(_args: unknown, value: unknown) {
  return [{ type: 'text' as const, text: JSON.stringify(value) }];
}

function rejectUnknownArguments(args: object, allowed: readonly string[]): void {
  // DSH's parameter root accepts extra keys even when nested objects are closed.
  const extras = Object.keys(args).filter(key => !allowed.includes(key));
  if (extras.length) throw new ToolArgsError(extras.map(key => `Unknown field ${JSON.stringify(key)}.`));
}

const saveOutput = {
  schema: {
    type: 'object', additionalProperties: false,
    properties: {
      revision: { type: 'integer', required: true },
      moduleCount: { type: 'integer', required: true },
      dependencyCount: { type: 'integer', required: true },
    },
  },
  render: renderJson,
} as const;

function toolFailure(error: unknown): never {
  if (error instanceof ProjectValidationError) throw new ToolArgsError(error.issues);
  throw error;
}

/** Register read and write tools in the Host's ordinary DSH tool registry. */
export function registerArchitectureTools(ctx: Context, projects: ProjectService) {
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
        return projects.getForAgent(execution);
      },
    }));
    yield ctx.tools.register(defineTool({
      name: 'modulo_set_architecture',
      description: 'Save a complete graph after inspecting all included source files and direct relationships. Replaces the shared project graph and all source baselines. For a partial review use modulo_update_architecture.',
      parameters: { graph: { ...authoredGraphSchema, required: true } },
      output: saveOutput,
      async execute(args, execution) {
        rejectUnknownArguments(args, ['graph']);
        return projects.saveForAgent(args.graph, execution).catch(toolFailure);
      },
    }));
    yield ctx.tools.register(defineTool({
      name: 'modulo_review_architecture',
      description: 'Check the saved graph against current source files without writing. Returns only changed, missing or unknown files, zero-based staleEvidence indices in the saved dependencies, and source discovery results.',
      parameters: { includeChanges: { type: 'boolean', description: 'Include the node and relationship changes from the most recent save if available.' } },
      output: { schema: graphToolSchema(architectureReviewSchema), render: renderJson },
      async execute(args, execution) {
        rejectUnknownArguments(args, ['includeChanges']);
        const { files, diff, ...result } = await projects.reviewForAgent(execution);
        return { ...result, files: files.filter(file => file.status !== 'unchanged'), ...(args.includeChanges && diff ? { diff } : {}) };
      },
    }));
    yield ctx.tools.register(defineTool({
      name: 'modulo_update_architecture',
      description: 'Incrementally update a saved graph on request. Read and review it first. Submit complete nodes and ALL outgoing edges for every reviewed file. Include callers to change incoming edges. Retain stable IDs when files move.',
      parameters: {
        graph: { ...authoredGraphSchema, required: true, properties: {
          sourceRoot: { ...authoredGraphSchema.properties.sourceRoot, description: 'Keep the current graph’s sourceRoot.' },
          modules: { ...modulesProperty, description: 'Only new and reanalyzed files, one complete node per file. Use [] for removals only.' },
          dependencies: { ...dependenciesProperty, description: 'Replace all outgoing edges of submitted nodes. Targets can be unchanged files. Use [] if none remain.' },
        } },
        removeIds: { type: 'array', items: { type: 'string' }, description: 'Delete these node IDs and all their incoming and outgoing edges.' },
      },
      output: saveOutput,
      async execute(args, execution) {
        rejectUnknownArguments(args, ['graph', 'removeIds']);
        return projects.updateForAgent(args.graph, args.removeIds ?? [], execution).catch(toolFailure);
      },
    }));
  }, 'modulo: architecture tools');
}
