import { afterEach, describe, expect, test, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// The checker is deliberately a directly executable JS module, outside the TS build.
const checkerModule = '../../scripts/check-layers.mjs';
const { checkLayers, runCli } = await import(checkerModule) as {
  checkLayers(options: { rootDir: string; tsconfigPath?: string }): {
    ok: boolean;
    diagnostics: Array<{ code: string; file: string; line: number; message: string }>;
    edges: Array<{ from: string; to: string; typeOnly: boolean; external: boolean }>;
  };
  runCli(args: string[]): number;
};

const fixtures: string[] = [];
function fixture(files: Record<string, string>, compilerOptions: Record<string, unknown> = {}) {
  const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'modulo-layer-boundaries-')));
  fixtures.push(directory);
  const contents = {
    'tsconfig.json': JSON.stringify({ compilerOptions: {
      module: 'ESNext', moduleResolution: 'Bundler', allowImportingTsExtensions: true,
      ...compilerOptions,
    }, include: ['src/**/*'] }),
    ...files,
  };
  for (const [name, content] of Object.entries(contents)) {
    const file = path.join(directory, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return directory;
}
const codes = (result: ReturnType<typeof checkLayers>) => result.diagnostics.map(item => item.code);
afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of fixtures.splice(0)) {
    // Only delete directories created and retained by this fixture helper.
    if (path.dirname(directory) !== realpathSync(tmpdir()) || !path.basename(directory).startsWith('modulo-layer-boundaries-')) {
      throw new Error(`Unexpected fixture cleanup path: ${directory}`);
    }
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('production dependency boundaries', () => {
  test('accepts a complete layered graph, arbitrary filenames and static skill entry', () => {
    const rootDir = fixture({
      'src/client/Display.tsx': `import React from 'react';
        import { schema } from '../contracts/architecture-protocol.ts';
        import type { Shape } from '../contracts/architecture-protocol.ts';
        import './display.css'; import './modulo.css.d.ts'; export const display = schema;`,
      'src/client/display.css': '.display {}',
      'src/client/modulo.css.d.ts': 'declare const styles: Record<string, string>; export default styles;',
      'src/contracts/architecture-protocol.ts': `import { z } from 'zod';
        import { model } from './architecture-model.ts';
        import type { HostType } from '@deepseek-ai/dsh-typert-registry/types';
        import type {} from '@deepseek-ai/dsh-typert-protocol';
        export type Shape = typeof model; export const schema = z.object({});`,
      'src/contracts/architecture-model.ts': 'export const model = {};',
      'src/host/project-service.ts': `import { read } from '../persistence/raw.ts'; export { model } from '../contracts/architecture-model.ts';
        import './architecture-sources.ts'; import './project-errors.ts'; import './session-access.ts';`,
      'src/host/session-access.ts': `import './project-errors.ts';`,
      'src/host/architecture-sources.ts': `import './project-errors.ts'; import '../contracts/architecture-model.ts';`,
      'src/host/project-errors.ts': 'export class ProjectError extends Error {}',
      'src/host/architecture-tools.ts': `import './project-service.ts'; import './project-errors.ts'; import '../contracts/architecture-protocol.ts';`,
      'src/host/architecture-service.ts': `import './project-service.ts'; import './project-errors.ts'; import '../contracts/architecture-protocol.ts';`,
      'src/persistence/raw.ts': `import { readFile } from 'node:fs/promises'; export const read = readFile;`,
      'src/host/index.ts': `import './project-service.ts'; import './architecture-skill.ts';`,
      'src/host/architecture-skill.ts': `import { readFile } from 'node:fs/promises'; import type {} from '@deepseek-ai/dsh-skill';`,
    });
    expect(checkLayers({ rootDir })).toMatchObject({ ok: true, diagnostics: [] });
  });

  test.each([
    ['client', 'host'], ['client', 'persistence'], ['host', 'client'],
    ['contracts', 'host'], ['contracts', 'client'], ['contracts', 'persistence'],
    ['persistence', 'host'], ['persistence', 'client'], ['persistence', 'contracts'],
  ])('rejects %s -> %s', (from, to) => {
    const source = from === 'host' ? 'src/host/project-service.ts' : `src/${from}/source.ts`;
    const target = to === 'host' ? 'src/host/project-service.ts' : `src/${to}/target.ts`;
    const rootDir = fixture({ [source]: `import '${path.posix.relative(path.posix.dirname(source), target)}';`, [target]: 'export {};' });
    expect(codes(checkLayers({ rootDir }))).toEqual(['LAYER']);
  });

  test.each([
    `import type { Secret } from '../contracts/private.ts';`,
    `import { type Secret } from '../contracts/private.ts';`,
    `export type { Secret } from '../contracts/private.ts';`,
    `export { type Secret } from '../contracts/private.ts';`,
    `export * from '../contracts/private.ts';`,
    `export * as privateService from '../contracts/private.ts';`,
    `const task = import('../contracts/private.ts');`,
    `import privateService = require('../contracts/private.ts');`,
    `import type privateService = require('../contracts/private.ts');`,
    `const privateService = require('../contracts/private.ts');`,
    `type Secret = import('../contracts/private.ts').Secret;`,
  ])('checks every import/export syntax: %s', statement => {
    const rootDir = fixture({ 'src/client/index.ts': statement, 'src/contracts/private.ts': 'export type Secret = string;' });
    const result = checkLayers({ rootDir });
    expect(codes(result)).toEqual(['LAYER']);
    expect(result.diagnostics[0]).toMatchObject({ file: 'src/client/index.ts', line: 1 });
  });

  test('resolves tsconfig paths and inherited aliases without permitting entry bypass', () => {
    const rootDir = fixture({
      'base.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@internal/*': ['src/*'] } } }),
      'tsconfig.json': JSON.stringify({ extends: './base.json', compilerOptions: { moduleResolution: 'Bundler', module: 'ESNext' }, include: ['src/**/*'] }),
      'src/client/index.ts': `import '@internal/contracts/private'; import '@internal/contracts/architecture-protocol';`,
      'src/contracts/private.ts': 'export {};',
      'src/contracts/architecture-protocol.ts': 'export {};',
    });
    const result = checkLayers({ rootDir });
    expect(codes(result)).toEqual(['LAYER']);
    expect(result.edges.map(edge => edge.to)).toEqual(['src/contracts/private.ts', 'src/contracts/architecture-protocol.ts']);
  });

  test('blocks a same-named protocol in a nested directory and barrels outside the public entry', () => {
    const rootDir = fixture({
      'src/client/index.ts': `import '../contracts/nested/architecture-protocol.ts'; import '../contracts/index.ts';`,
      'src/contracts/nested/architecture-protocol.ts': 'export {};',
      'src/contracts/index.ts': `export * from './architecture-protocol.ts';`,
      'src/contracts/architecture-protocol.ts': 'export {};',
    });
    expect(codes(checkLayers({ rootDir }))).toEqual(['LAYER', 'LAYER']);
  });

  test.each(['view', 'service', 'misc'])('rejects unclassified production directory %s', directory => {
    const rootDir = fixture({ [`src/${directory}/index.ts`]: 'export {};' });
    expect(codes(checkLayers({ rootDir }))).toEqual(['UNCLASSIFIED']);
  });

  test('rejects unclassified internal assets, sources outside src and unresolved aliases', () => {
    const rootDir = fixture({
      'outside.ts': 'export {};', 'src/unknown.json': '{}',
      'src/client/index.ts': `import '../../outside.ts'; import '../unknown.json'; import '@missing/file'; import './missing.ts';`,
    }, { baseUrl: '.', paths: { '@missing/*': ['src/not-there/*'] } });
    expect(codes(checkLayers({ rootDir }))).toEqual(expect.arrayContaining(['UNCLASSIFIED', 'UNCLASSIFIED_IMPORT', 'UNRESOLVED_INTERNAL']));
    expect(checkLayers({ rootDir }).ok).toBe(false);
  });

  test('distinguishes a project file from a sibling project with the same path prefix', () => {
    const directory = fixture({
      'app/tsconfig.json': JSON.stringify({ extends: '../tsconfig.json', include: ['src/**/*'] }),
      'app/src/client/index.ts': `import './nested/view.ts'; import '../../../app-extra/src/client/view.ts';`,
      'app/src/client/nested/view.ts': 'export {};',
      'app-extra/src/client/view.ts': 'export {};',
    });
    const result = checkLayers({ rootDir: path.join(directory, 'app') });
    expect(result.edges.map(edge => edge.to)).toEqual(['src/client/nested/view.ts']);
    expect(codes(result)).toEqual(['UNRESOLVED_INTERNAL']);
  });

  test.each([`import(name);`, `require('./' + name);`, 'import(`./${name}.ts`);'])('rejects computed module loads: %s', statement => {
    const rootDir = fixture({ 'src/client/index.ts': statement });
    expect(codes(checkLayers({ rootDir }))).toEqual(['COMPUTED_IMPORT']);
  });

  test.each(['node:fs', 'fs/promises', '@deepseek-ai/dsh-session', '@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-api-gateway/host', '@deepseek-ai/dsh-client-ui-slots/host', '@deepseek-ai/dsh-api-gateway/client-secret'])('blocks browser runtime Host dependency %s', dependency => {
    const rootDir = fixture({
      'src/client/index.ts': `import { model } from '../contracts/architecture-protocol.ts';`,
      'src/contracts/architecture-protocol.ts': `export { model } from './architecture-model.ts';`,
      'src/contracts/architecture-model.ts': `import '${dependency}'; export const model = {};`,
    });
    expect(codes(checkLayers({ rootDir }))).toEqual(['BROWSER_HOST']);
  });

  test('distinguishes type-only edges from executable empty and mixed imports', () => {
    const rootDir = fixture({
      'src/client/index.ts': `import type {} from '@deepseek-ai/dsh-tools';
        import { type A } from '@deepseek-ai/dsh-session';
        export { type B } from '@deepseek-ai/dsh-agent';
        type C = import('@deepseek-ai/dsh-fs').C;
        import {} from '@deepseek-ai/dsh-tools';
        import { type D, value } from '@deepseek-ai/dsh-session';`,
    });
    const result = checkLayers({ rootDir });
    expect(codes(result)).toEqual(['BROWSER_HOST', 'BROWSER_HOST']);
    expect(result.edges.filter(edge => edge.typeOnly)).toHaveLength(4);
  });

  test('allows browser-safe DSH utilities and type-only Host dependencies in contracts', () => {
    const rootDir = fixture({
      'src/client/index.ts': `import '@deepseek-ai/dsh-util-workspace-path'; import '@deepseek-ai/dsh-client-ui-slots';
        import '@deepseek-ai/dsh-api-gateway/client'; import type { Data } from '../contracts/architecture-protocol.ts';`,
      'src/contracts/architecture-protocol.ts': `export type { Data } from './model.ts';`,
      'src/contracts/model.ts': `import type { HostType } from '@deepseek-ai/dsh-tools'; export type Data = string;`,
      'src/host/project-service.ts': `import 'node:fs'; export type Data = string;`,
    });
    expect(checkLayers({ rootDir }).ok).toBe(true);
  });

  test('checks every contract for browser safety without a client importer', () => {
    const rootDir = fixture({
      'src/contracts/unused.ts': `import 'node:fs';`,
      'src/contracts/nested/standalone.ts': `export { tool } from '@deepseek-ai/dsh-tools';`,
    });
    expect(codes(checkLayers({ rootDir }))).toEqual(['BROWSER_HOST', 'BROWSER_HOST']);
  });

  test.each(['src/host-entry.ts', 'src/architecture-skill.ts', 'src/index.ts'])('rejects former root exceptions and other root sources: %s', file => {
    const rootDir = fixture({
      [file]: `import './host/project-service.ts';`,
      'src/host/project-service.ts': 'export {};',
    });
    expect(codes(checkLayers({ rootDir }))).toEqual(['UNCLASSIFIED', 'LAYER']);
  });

  test.each([
    ['index.ts', '../persistence/architecture-store.ts'],
    ['index.ts', './architecture-sources.ts'],
    ['architecture-tools.ts', './architecture-sources.ts'],
    ['architecture-tools.ts', './session-access.ts'],
    ['architecture-tools.ts', '../persistence/architecture-store.ts'],
    ['architecture-service.ts', './architecture-sources.ts'],
    ['architecture-service.ts', './session-access.ts'],
    ['architecture-service.ts', '../persistence/architecture-store.ts'],
    ['project-service.ts', './index.ts'],
    ['project-service.ts', './architecture-tools.ts'],
    ['project-service.ts', './architecture-service.ts'],
    ['session-access.ts', './project-service.ts'],
    ['session-access.ts', './architecture-sources.ts'],
    ['session-access.ts', '../contracts/architecture-model.ts'],
    ['session-access.ts', '../persistence/architecture-store.ts'],
    ['architecture-sources.ts', './project-service.ts'],
    ['architecture-sources.ts', '../persistence/architecture-store.ts'],
    ['project-errors.ts', './project-service.ts'],
    ['project-errors.ts', './architecture-tools.ts'],
    ['architecture-skill.ts', './project-service.ts'],
    ['architecture-skill.ts', '../contracts/architecture-model.ts'],
  ])('enforces Host responsibility: %s cannot import %s', (source, specifier) => {
    const from = `src/host/${source}`;
    const target = path.posix.normalize(path.posix.join('src/host', specifier));
    const rootDir = fixture({ [from]: `import '${specifier}';`, [target]: 'export {};' });
    expect(codes(checkLayers({ rootDir }))).toEqual(['ROLE']);
  });

  test.each([
    `import type { Store } from '../persistence/architecture-store.ts';`,
    `export { Store } from '../persistence/architecture-store.ts';`,
    `const store = import('../persistence/architecture-store.ts');`,
    `import store = require('../persistence/architecture-store.ts');`,
    `const store = require('../persistence/architecture-store.ts');`,
    `import '@storage/architecture-store';`,
  ])('applies AST and aliases to Host responsibility checks: %s', statement => {
    const rootDir = fixture({
      'src/host/architecture-tools.ts': statement,
      'src/persistence/architecture-store.ts': 'export class Store {}',
    }, { baseUrl: '.', paths: { '@storage/*': ['src/persistence/*'] } });
    expect(codes(checkLayers({ rootDir }))).toEqual(['ROLE']);
  });

  test('requires registration for new Host files even if they import nothing', () => {
    const rootDir = fixture({ 'src/host/new-helper.ts': 'export const helper = 1;' });
    expect(codes(checkLayers({ rootDir }))).toEqual(['UNREGISTERED_HOST']);
  });

  test.each(['project-service.ts', 'architecture-sources.ts', 'session-access.ts'])('keeps transport errors out of %s while allowing trusted types', source => {
    const rootDir = fixture({
      [`src/host/${source}`]: `import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
        import type { RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol';
        import type { Context } from '@deepseek-ai/cordis';
        import { ToolArgsError } from '@deepseek-ai/dsh-tools';
        export { RemoteError } from '@deepseek-ai/dsh-typert-protocol';`,
    });
    const result = checkLayers({ rootDir });
    expect(codes(result)).toEqual(['HOST_RUNTIME', 'HOST_RUNTIME']);
    expect(result.edges.filter(edge => edge.typeOnly)).toHaveLength(3);
  });

  test('accepts trusted type-only Host context without a transport runtime dependency', () => {
    const rootDir = fixture({
      'src/host/project-service.ts': `import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
        import { type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol';
        import type { Context } from '@deepseek-ai/cordis';`,
      'src/host/architecture-sources.ts': `import type { Context } from '@deepseek-ai/cordis';`,
    });
    expect(checkLayers({ rootDir }).ok).toBe(true);
  });

  test.each(['node:fs', 'zod', '@deepseek-ai/dsh-tools'])('keeps neutral errors free of external runtime dependency %s', dependency => {
    const rootDir = fixture({ 'src/host/project-errors.ts': `import '${dependency}';` });
    expect(codes(checkLayers({ rootDir }))).toEqual(['HOST_RUNTIME']);
  });

  test('forbids a model dependency on the public protocol including type-only references', () => {
    const rootDir = fixture({
      'src/contracts/architecture-model.ts': `import type { Request } from './architecture-protocol.ts';`,
      'src/contracts/architecture-protocol.ts': `import type { Model } from './architecture-model.ts';`,
    });
    expect(codes(checkLayers({ rootDir }))).toEqual(['ROLE', 'CONTRACT_CYCLE']);
  });

  test('rejects contract cycles through other files and aliases', () => {
    const rootDir = fixture({
      'src/contracts/one.ts': `export type { Two } from '@contracts/two';`,
      'src/contracts/two.ts': `type One = import('./one.ts').One;`,
    }, { baseUrl: '.', paths: { '@contracts/*': ['src/contracts/*'] } });
    expect(codes(checkLayers({ rootDir }))).toEqual(['CONTRACT_CYCLE']);
  });

  test('accepts the authorized ProjectService public use cases and private intermediates', () => {
    const rootDir = fixture({
      'src/host/project-service.ts': `export class ProjectService {
        constructor(private readonly context: unknown) {}
        getForAgent() {} saveForAgent() {} updateForAgent() {} reviewForAgent() {}
        getForBrowser() {} watchForBrowser() {} reviewForBrowser() {} close() {}
        private read() {} private save() {} protected watch() {} #state = 0;
      }
      class UnrelatedClass { read() {} }`,
    });
    expect(checkLayers({ rootDir }).ok).toBe(true);
  });

  test.each(['public readonly store: unknown', 'readonly context: unknown'])('rejects public constructor parameter property %s', parameter => {
    const rootDir = fixture({ 'src/host/project-service.ts': `export class ProjectService { constructor(${parameter}, ordinaryParameter: unknown) {} }` });
    expect(codes(checkLayers({ rootDir }))).toEqual(['PUBLIC_API']);
  });

  test.each(['read() {}', 'public save() {}', 'watch = () => {}', 'get state() { return 0; }'])('rejects public ProjectService intermediate %s', member => {
    const rootDir = fixture({ 'src/host/project-service.ts': `export class ProjectService { ${member} }` });
    expect(codes(checkLayers({ rootDir }))).toEqual(['PUBLIC_API']);
  });

  test('checks dependencies when the CLI is launched through a directory link', () => {
    const directory = fixture({ 'src/legacy.ts': 'export {};' });
    const link = path.join(directory, 'linked scripts');
    symlinkSync(path.resolve(import.meta.dirname, '../../scripts'), link, 'junction');
    const result = spawnSync(process.execPath, [path.join(link, 'check-layers.mjs'), directory], { encoding: 'utf8' });
    if (result.error) throw result.error;
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('[UNCLASSIFIED]');
  });

  test('supports CLI success, failure, explicit tsconfig and usage errors', () => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const legal = fixture({ 'src/client/index.ts': 'export {};' });
    const illegal = fixture({ 'src/legacy.ts': 'export {};' });
    expect(runCli([legal, '--project', 'tsconfig.json'])).toBe(0);
    expect(output).toHaveBeenCalledWith(expect.stringContaining('Layer boundaries OK'));
    expect(runCli([illegal])).toBe(1);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('[UNCLASSIFIED]'));
    expect(runCli([legal, '--project'])).toBe(2);
  });
});
