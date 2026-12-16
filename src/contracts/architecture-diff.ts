import { z } from 'zod';

const name = z.string().min(1);
const change = z.enum(['added', 'removed', 'modified']);
const node = z.strictObject({ name, paths: z.array(name) });
const edge = z.strictObject({
  kind: z.enum(['dependency', 'association', 'generalization', 'realization']),
  fromDeclaration: name.optional(),
  toDeclaration: name.optional(),
  member: name.optional(),
});

export const architectureDiffSchema = z.strictObject({
  fromRevision: z.int().positive(),
  nodes: z.array(z.strictObject({
    id: name, change, before: node.optional(), after: node.optional(), fields: z.array(name),
  })),
  edges: z.array(z.strictObject({
    from: name, to: name, change, before: edge.optional(), after: edge.optional(),
  })),
});

export type ArchitectureDiff = z.infer<typeof architectureDiffSchema>;
