import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-session';
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import type { ParameterSchemaSpec, ValueSchemaSpec } from '@deepseek-ai/dsh-tools';
import { z } from 'zod';
import { architectureGraphSchema, authoredGraphFields } from '../contracts/architecture-model.ts';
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
        try {
          return await projects.saveForAgent(args.graph, execution);
        } catch (error) {
          if (error instanceof ProjectValidationError) throw new ToolArgsError(error.issues);
          throw error;
        }
      },
    }));
  }, 'modulo: architecture tools');
}
