import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-skill';

export async function registerArchitectureSkill(ctx: Context): Promise<void> {
  // This source module and the bundled Host entry are both directly below the package root.
  const path = fileURLToPath(new URL('../skills/modulo-architecture/SKILL.md', import.meta.url));
  const markdown = await readFile(path, 'utf8');
  const [, name, description, body] = /^---\r?\nname: ([a-z0-9-]+)\r?\ndescription: ([^\r\n]+)\r?\n---\r?\n([\s\S]+)$/u.exec(markdown) ?? [];
  const content = body?.trim();
  if (!name || !description || !content) throw new Error('Invalid bundled modulo architecture skill.');
  ctx.skills.register({ name, description, content, path, source: 'bundled' });
}