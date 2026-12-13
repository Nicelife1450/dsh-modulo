import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-skill';

export async function registerArchitectureSkill(ctx: Context): Promise<void> {
  // Resolve the package export so source and bundled modules use the same asset location.
  const path = fileURLToPath(import.meta.resolve('@hexperus/dsh-modulo/skills/modulo-architecture/SKILL.md'));
  const markdown = await readFile(path, 'utf8');
  const [, name, description, body] = /^---\r?\nname: ([a-z0-9-]+)\r?\ndescription: ([^\r\n]+)\r?\n---\r?\n([\s\S]+)$/u.exec(markdown) ?? [];
  const content = body?.trim();
  if (!name || !description || !content) throw new Error('Invalid bundled modulo architecture skill.');
  ctx.skills.register({ name, description, content, path, source: 'bundled' });
}
