import { validateJsonSchemaValue, valueSchemaSpecToJsonSchema, type InferValue } from '@deepseek-ai/dsh-tools';
import { expect, expectTypeOf, test } from 'vitest';
import { z } from 'zod';
import {
  architectureGraphSchema, authoredArchitectureGraphSchema, authoredDependenciesSchema, authoredGraphFields,
  authoredModulesSchema, projectArchitectureSchema, umlClassifierKinds, umlDeclarationKinds, umlRelationshipKinds,
} from '../../src/contracts/architecture-model.ts';
import { MODULO_ARCHITECTURE_CLIENT } from '../../src/contracts/architecture-protocol.ts';
import { authoredGraphSchema, dependenciesProperty, modulesProperty, storedGraphSchema } from '../../src/host/architecture-tools.ts';

const write = valueSchemaSpecToJsonSchema(authoredGraphSchema);
const read = valueSchemaSpecToJsonSchema(storedGraphSchema);
const codecs = MODULO_ARCHITECTURE_CLIENT.descriptors
  .filter(({ method }) => method === 'getArchitecture' || method === 'watchArchitecture').map(({ result }) => result);
const members = { attributes: [], operations: ['+ save()'] };
const owner = { id: 'owner', name: 'Owner', responsibility: 'Owns the reference', sourcePaths: ['src/owner.ts'],
  members, declarations: [{ name: 'Owner', kind: 'class', ...members }] };
const target = { id: 'target', name: 'Target', responsibility: 'Stores data', sourcePaths: ['src/target.ts'],
  declarations: [{ name: 'Target', kind: 'interface', ...members }] };
const edge = { from: 'owner', to: 'target', kind: 'association', member: 'store', fromDeclaration: 'Owner',
  toDeclaration: 'Target', evidence: { line: 3, text: 'store: Alias', targetReference: 'Alias' } };
const graph = { sourceRoot: '.', modules: [owner, target], dependencies: [edge] };
const snapshot = (graph: unknown) => ({ sessionId: 'test', revision: 1, graph });

test('DSH retains nested required fields, enum values, descriptions and strict objects', () => {
  expectTypeOf<InferValue<typeof authoredGraphSchema>>().toEqualTypeOf<z.infer<typeof authoredGraphFields>>();
  expectTypeOf<InferValue<typeof storedGraphSchema>>().toEqualTypeOf<z.infer<typeof architectureGraphSchema>>();
  expectTypeOf<InferValue<typeof modulesProperty>>().toEqualTypeOf<z.infer<typeof authoredModulesSchema>>();
  expectTypeOf<InferValue<typeof dependenciesProperty>>().toEqualTypeOf<z.infer<typeof authoredDependenciesSchema>>();
  expect(write.required).toEqual(['sourceRoot', 'modules', 'dependencies']);
  expect(read.required).toEqual(['modules', 'dependencies']);
  for (const schema of [write, read]) {
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties?.modules?.items).toMatchObject({
      additionalProperties: false, required: ['id', 'name', 'responsibility', 'sourcePaths'], properties: {
        members: { additionalProperties: false, required: ['attributes', 'operations'] },
        declarations: { items: { additionalProperties: false, required: ['name', 'kind', 'attributes', 'operations'],
          properties: { name: { description: expect.stringContaining('Exact declared name') }, kind: { enum: umlDeclarationKinds } } } },
      },
    });
    expect(schema.properties?.dependencies?.items).toMatchObject({
      additionalProperties: false, required: ['from', 'to'], properties: {
        kind: { enum: umlRelationshipKinds }, evidence: { additionalProperties: false, required: ['line', 'text'],
          properties: { line: { type: 'integer' }, targetReference: { description: expect.stringContaining('import alias') } } },
      },
    });
  }
  expect(write.properties?.modules?.items?.properties).not.toHaveProperty('uml');
  expect(read.properties?.modules?.items?.properties?.uml).toMatchObject({
    additionalProperties: false, required: ['kind', 'attributes', 'operations'], properties: { kind: { enum: umlClassifierKinds } },
  });
});

test('a graph with named types, file members and evidence survives all boundaries', () => {
  expect(validateJsonSchemaValue(write, graph)).toEqual([]);
  expect(authoredArchitectureGraphSchema.parse(graph)).toEqual(graph);
  expect(projectArchitectureSchema.parse({ revision: 1, graph }).graph).toEqual(graph);
  expect(validateJsonSchemaValue(read, graph)).toEqual([]);
  expect(codecs).toHaveLength(2);
  for (const codec of codecs) expect(codec.decode(codec.encode(snapshot(graph)))).toEqual(snapshot(graph));
});

test.each([
  ['unknown graph metadata', { ...graph, fingerprints: {} }],
  ['missing member operations', { ...graph, modules: [{ ...owner, members: { attributes: [] } }, target] }],
  ['legacy classifier as a named type', { ...graph, modules: [{ ...owner, declarations: [{ ...members, kind: 'module', name: 'Owner' }] }, target] }],
  ['unsupported relationship', { ...graph, dependencies: [{ ...edge, kind: 'uses' }] }],
  ['fractional evidence line', { ...graph, dependencies: [{ ...edge, evidence: { ...edge.evidence, line: 1.5 } }] }],
  ['extra evidence property', { ...graph, dependencies: [{ ...edge, evidence: { ...edge.evidence, hash: 'extra' } }] }],
] as const)('all boundaries reject %s', (_, invalid) => {
  for (const schema of [write, read]) expect(validateJsonSchemaValue(schema, invalid)).not.toEqual([]);
  expect(authoredArchitectureGraphSchema.safeParse(invalid).success).toBe(false);
  expect(projectArchitectureSchema.safeParse({ revision: 1, graph: invalid }).success).toBe(false);
  for (const codec of codecs) expect(() => codec.decode(snapshot(invalid))).toThrow(z.ZodError);
});

test('the Host applies graph invariants beyond structural DSH validation', () => {
  const invalid = { ...graph, dependencies: [{ from: 'owner', to: 'missing' }] };
  expect(validateJsonSchemaValue(write, invalid)).toEqual([]);
  const result = authoredArchitectureGraphSchema.safeParse(invalid);
  expect(result.error?.issues).toMatchObject([{ path: ['dependencies', 0, 'to'], message: 'Unknown module "missing".' }]);
  for (const codec of codecs) expect(() => codec.decode(snapshot(invalid))).toThrow(z.ZodError);
});

test('grouped modules remain readable and direct Host writes preserve migration diagnostics', () => {
  const grouped = { ...owner, sourceDirectory: 'src', sourcePaths: ['src/owner.ts', 'src/other.ts'],
    uml: { kind: 'module', ...members } };
  const legacy = { modules: [grouped], dependencies: [] };
  expect(validateJsonSchemaValue(read, legacy)).toEqual([]);
  expect(projectArchitectureSchema.parse({ revision: 1, graph: legacy }).graph).toEqual(legacy);
  for (const codec of codecs) expect(codec.decode(codec.encode(snapshot(legacy)))).toEqual(snapshot(legacy));
  expect(validateJsonSchemaValue(write, legacy)).not.toEqual([]);
  expect(authoredArchitectureGraphSchema.safeParse(legacy).success).toBe(false);
  const migrated = { ...legacy, sourceRoot: '.', modules: [{ ...grouped, sourcePaths: owner.sourcePaths }] };
  expect(validateJsonSchemaValue(write, migrated)).not.toEqual([]);
  expect(authoredArchitectureGraphSchema.safeParse(migrated).error?.issues).toMatchObject([
    { path: ['modules', 0, 'sourceDirectory'], message: 'Omit sourceDirectory when the graph has a sourceRoot.' },
    { path: ['modules', 0, 'uml'], message: 'Use members for file-level members and declarations for named types.' },
  ]);
});
