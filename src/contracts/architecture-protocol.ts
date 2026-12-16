import type { InvocationDescriptor, RemoteResult, RemoteStreamHandle, TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol';
import type { TypertContribution } from '@deepseek-ai/dsh-typert-registry/types';
import { z } from 'zod';
import { sessionArchitectureSchema } from './architecture-model.ts';
import type { SessionArchitecture } from './architecture-model.ts';
import { architectureReviewSchema } from './architecture-review.ts';

const packageName = '@hexperus/dsh-modulo';
const service = 'modulo';
export const architectureRequestSchema = z.strictObject({ sessionId: z.string().trim().min(1) });
// Only a browser subscription pairs snapshots and checks. The Agent has no use for the key.
const browserReviewSchema = architectureReviewSchema.extend({ reviewKey: z.string().min(1).optional() });
export type ArchitectureReview = z.infer<typeof browserReviewSchema>;
export type ArchitectureRequest = z.infer<typeof architectureRequestSchema>;
export interface ArchitectureRemote {
  getArchitecture(request: ArchitectureRequest): Promise<RemoteResult<SessionArchitecture>>;
  watchArchitecture(request: ArchitectureRequest): RemoteStreamHandle<SessionArchitecture, never>;
  reviewArchitecture(request: ArchitectureRequest): Promise<RemoteResult<ArchitectureReview>>;
}

function codec(name: string, schema: z.ZodType) {
  const parse = (value: unknown) => schema.parse(value);
  return { mode: 'strict' as const, typeSymbol: `${packageName}#${name}`, create: () => ({ parse }),
    decode: parse, encode: parse, jsonSchema: z.toJSONSchema(schema) };
}

const methods = ['getArchitecture', 'watchArchitecture', 'reviewArchitecture'] as const;
const descriptors = methods.map(method => ({
  id: `${packageName}#${service}/${method}`,
  service,
  namespace: service,
  method,
  invocation: { kind: 'direct' },
  ...(method === 'watchArchitecture' ? { mode: 'stream', cancellation: { parameter: 'signal' } } : {}),
  parameters: [{ name: 'request', wire: 'request', source: 'json', codec: codec('ArchitectureRequest', architectureRequestSchema) }],
  result: method === 'reviewArchitecture' ? codec('ArchitectureReview', browserReviewSchema)
    : codec('SessionArchitecture', sessionArchitectureSchema),
} as const satisfies InvocationDescriptor));

export const TYPERT = {
  package: packageName,
  face: 'host',
  schemas: [],
  invocations: descriptors,
  model: {
    services: [{ key: service, exportName: 'ModuloArchitectureService', tags: [],
      members: methods.map(name => ({ kind: 'method' as const, name, signature: `${name}(request: ArchitectureRequest)` })), types: [],
    }],
    events: [],
    objects: [],
  },
} as const satisfies TypertContribution;

export const MODULO_ARCHITECTURE_CLIENT = { package: packageName, descriptors } as const satisfies TypertRemoteContribution;

declare module '@deepseek-ai/dsh-typert-protocol/types' {
  interface TypertRemoteNamespaceMap { readonly modulo: ArchitectureRemote }
  interface RemoteErrorDetailsMap { 'modulo/forbidden': Record<string, never> }
}

// Public browser-safe graph types; Host implementations are never re-exported here.
export type { ArchitectureGraph, AuthoredArchitectureGraph, SavedArchitecture, SessionArchitecture } from './architecture-model.ts';
export type { FileState } from './architecture-review.ts';
export type { ArchitectureDiff } from './architecture-diff.ts';
export { umlRelationshipKinds } from './architecture-model.ts';
