import { z } from 'zod';
import { architectureDiffSchema } from './architecture-diff.ts';

// A check describes one saved graph. File contents and hashes stay on the Host.
const fileState = z.strictObject({
  path: z.string(),
  status: z.enum(['unchanged', 'modified', 'missing', 'unknown']),
  reason: z.enum(['noBaseline', 'unreadable']).optional(),
});

export const architectureReviewSchema = z.strictObject({
  sessionId: z.string(),
  revision: z.int().nonnegative(),
  files: z.array(fileState),
  staleEvidence: z.array(z.int().nonnegative()),
  diff: architectureDiffSchema.optional(),
  discovery: z.strictObject({
    added: z.array(z.string()),
    unmapped: z.array(z.string()),
    skipped: z.array(z.string()),
  }).optional(),
});

export type FileState = z.infer<typeof fileState>;
export type ArchitectureReview = z.infer<typeof architectureReviewSchema>;
