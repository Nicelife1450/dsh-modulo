#!/usr/bin/env node
/**
 * Dependency boundaries for production sources (no build or emitted files).
 * API: checkLayers({ rootDir?, tsconfigPath? }) -> { ok, diagnostics, edges }.
 * CLI: node scripts/check-layers.mjs [project-directory] [--project tsconfig.json]
 * Diagnostics contain a stable code, source file, line, column and message.
 */
import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';
import ts from 'typescript';

const codeFile = /\.(?:[cm]?[jt]sx?)$/u;
const builtins = new Set(builtinModules.map(name => name.replace(/^node:/u, '')));
const browserPackages = new Set(['@deepseek-ai/dsh-typert-protocol', '@deepseek-ai/dsh-util-workspace-path']);

function isInternalPath(relativePath) {
  const parts = relativePath.split('/');
  return !path.isAbsolute(relativePath) && parts[0] !== '..' && !parts.includes('node_modules');
}

function layer(file) {
  if (file.startsWith('src/client/')) return 'client';
  if (file.startsWith('src/host/')) return 'host';
  if (file.startsWith('src/contracts/')) return 'contracts';
  if (file.startsWith('src/persistence/')) return 'persistence';
  return undefined;
}

function allowed(from, to, target) {
  if (from === 'client') return to === 'client' || target === 'src/contracts/architecture-protocol.ts';
  if (from === 'host') return to === 'host' || to === 'contracts' || to === 'persistence';
  if (from === 'contracts') return to === 'contracts';
  if (from === 'persistence') return to === 'persistence';
  return false;
}

// Host has explicit responsibilities, rather than another generic three-layer hierarchy.
// New Host production files must be reviewed and registered here before they can pass.
const hostRoles = new Map([
  ['src/host/index.ts', { role: 'entry', host: ['architecture-skill.ts', 'architecture-tools.ts', 'architecture-service.ts', 'project-service.ts'], layers: ['contracts'] }],
  ['src/host/architecture-tools.ts', { role: 'adapter', host: ['project-service.ts', 'project-errors.ts'], layers: ['contracts'] }],
  ['src/host/architecture-service.ts', { role: 'adapter', host: ['project-service.ts', 'project-errors.ts'], layers: ['contracts'] }],
  ['src/host/project-service.ts', { role: 'business', host: ['architecture-sources.ts', 'project-errors.ts', 'session-access.ts',
    'source-discovery.ts', 'architecture-update.ts', 'architecture-diff.ts'], layers: ['contracts', 'persistence'] }],
  ['src/host/architecture-update.ts', { role: 'business', host: ['project-errors.ts'], layers: ['contracts'] }],
  ['src/host/architecture-diff.ts', { role: 'business', host: [], layers: ['contracts'] }],
  ['src/host/session-access.ts', { role: 'access', host: ['project-errors.ts'], layers: [] }],
  ['src/host/source-discovery.ts', { role: 'sources', host: [], layers: [] }],
  ['src/host/architecture-sources.ts', { role: 'sources', host: ['project-errors.ts'], layers: ['contracts'] }],
  ['src/host/project-errors.ts', { role: 'errors', host: [], layers: ['contracts'] }],
  ['src/host/architecture-skill.ts', { role: 'asset', host: [], layers: [] }],
]);

function roleAllows(from, to) {
  if (layer(from) === 'host') {
    const rule = hostRoles.get(from);
    return Boolean(rule && (rule.layers.includes(layer(to)) || rule.host.some(name => to === `src/host/${name}`)));
  }
  // The model is the independent definition; it cannot reach back into the protocol.
  if (from === 'src/contracts/architecture-model.ts' && layer(to) === 'contracts') return to === from;
  return true;
}

function forbiddenHostRuntime(from, specifier) {
  const role = hostRoles.get(from)?.role;
  if (role === 'errors') return true;
  if (role !== 'business' && role !== 'sources' && role !== 'access') return false;
  const packageName = specifier.split('/').slice(0, 2).join('/');
  return packageName === '@deepseek-ai/dsh-tools' || packageName === '@deepseek-ai/dsh-typert-protocol';
}

function hostDependency(specifier) {
  if (specifier.startsWith('node:') || builtins.has(specifier)) return true;
  if (!specifier.startsWith('@deepseek-ai/dsh-')) return false;
  const packageName = specifier.split('/').slice(0, 2).join('/');
  if (specifier.split('/').slice(2).includes('host')) return true;
  return !(packageName.startsWith('@deepseek-ai/dsh-client-') || browserPackages.has(packageName)
    || specifier === '@deepseek-ai/dsh-api-gateway/client'
    || specifier.startsWith('@deepseek-ai/dsh-api-gateway/client/'));
}

/** Check a real project or an isolated temporary fixture with its own tsconfig. */
export function checkLayers({ rootDir = process.cwd(), tsconfigPath = 'tsconfig.json' } = {}) {
  rootDir = fs.realpathSync(rootDir);
  const configPath = path.resolve(rootDir, tsconfigPath);
  const diagnostics = [];
  const edges = [];
  const relative = file => path.relative(rootDir, file).split(path.sep).join('/');
  const report = (code, file, node, message) => {
    const position = node?.getSourceFile().getLineAndCharacterOfPosition(node.getStart());
    diagnostics.push({ code, file: relative(file), line: (position?.line ?? 0) + 1,
      column: (position?.character ?? 0) + 1, message });
  };
  const loaded = ts.readConfigFile(configPath, ts.sys.readFile);
  if (loaded.error) {
    report('CONFIG', configPath, undefined, ts.flattenDiagnosticMessageText(loaded.error.messageText, '\n'));
    return { ok: false, diagnostics, edges };
  }
  const config = ts.parseJsonConfigFileContent(loaded.config, ts.sys, path.dirname(configPath), undefined, configPath);
  for (const error of config.errors) {
    report('CONFIG', configPath, undefined, ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  }
  const sources = [];
  function walk(directory) {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) sources.push(file);
      else report('UNVERIFIABLE', file, undefined, 'Production symlinks cannot be statically verified.');
    }
  }
  walk(path.join(rootDir, 'src'));
  const resolutionCache = ts.createModuleResolutionCache(rootDir, value => value, config.options);
  const sourceSet = new Set(sources.map(relative));
  for (const file of sources) {
    const from = relative(file);
    if (!layer(from)) report('UNCLASSIFIED', file, undefined, `Production file ${from} has no layer.`);
    if (layer(from) === 'host' && !hostRoles.has(from)) {
      report('UNREGISTERED_HOST', file, undefined, `Host file ${from} must register an explicit responsibility.`);
    }
    if (!codeFile.test(file)) continue;
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    for (const error of source.parseDiagnostics) {
      report('SYNTAX', file, undefined, ts.flattenDiagnosticMessageText(error.messageText, '\n'));
    }
    const add = (argument, typeOnly, node) => {
      if (!argument || !ts.isStringLiteralLike(argument)) {
        report('COMPUTED_IMPORT', file, node, 'Module specifier must be a static string literal.');
        return;
      }
      const specifier = argument.text;
      const resolved = ts.resolveModuleName(specifier, file, config.options, ts.sys, resolutionCache).resolvedModule;
      // CSS and other static assets still obey boundaries, although TS may not resolve them.
      const direct = specifier.startsWith('.') ? path.resolve(path.dirname(file), specifier) : undefined;
      const target = resolved?.resolvedFileName ?? (direct && fs.existsSync(direct) && fs.statSync(direct).isFile() ? direct : undefined);
      const to = target && relative(target);
      const alias = Object.keys(config.options.paths ?? {}).some(pattern => {
        const star = pattern.indexOf('*');
        return star < 0 ? specifier === pattern : specifier.startsWith(pattern.slice(0, star)) && specifier.endsWith(pattern.slice(star + 1));
      });
      if (to !== undefined && isInternalPath(to)) {
        edges.push({ from, to, specifier, typeOnly, external: false });
        if (!sourceSet.has(to) || !layer(to)) {
          report('UNCLASSIFIED_IMPORT', file, node, `Import ${specifier} resolves to unclassified internal file ${to}.`);
        } else if (!allowed(layer(from), layer(to), to)) {
          report('LAYER', file, node, `${from} may not depend on ${to}${typeOnly ? ' (type-only)' : ''}.`);
        } else if (!roleAllows(from, to)) {
          report('ROLE', file, node, `${from} responsibility forbids depending on ${to}${typeOnly ? ' (type-only)' : ''}.`);
        }
      } else if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('#') || alias || (target && !resolved?.isExternalLibraryImport)) {
        report('UNRESOLVED_INTERNAL', file, node, `Cannot classify internal import ${specifier}.`);
      } else {
        edges.push({ from, to: specifier, specifier, typeOnly, external: true });
        if (!typeOnly && forbiddenHostRuntime(from, specifier)) {
          report('HOST_RUNTIME', file, node, `${from} must not depend on runtime library ${specifier}; transport errors belong in adapters.`);
        }
      }
    };
    const namedTypeOnly = bindings => bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0 && bindings.elements.every(item => item.isTypeOnly);
    const visit = node => {
      if (from === 'src/host/project-service.ts' && ts.isClassDeclaration(node) && node.name?.text === 'ProjectService') {
        const publicMethods = new Set(['getForAgent', 'saveForAgent', 'updateForAgent', 'reviewForAgent',
          'getForBrowser', 'watchForBrowser', 'reviewForBrowser', 'close']);
        for (const member of node.members) {
          if (ts.isConstructorDeclaration(member)) {
            for (const parameter of member.parameters) {
              const flags = ts.getCombinedModifierFlags(parameter);
              const parameterProperty = flags & (ts.ModifierFlags.Public | ts.ModifierFlags.Private | ts.ModifierFlags.Protected | ts.ModifierFlags.Readonly);
              if (parameterProperty && !(flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected))) {
                report('PUBLIC_API', file, parameter, `ProjectService constructor parameter property ${parameter.name.getText(source)} exposes implementation state; keep it private.`);
              }
            }
            continue;
          }
          if (ts.isSemicolonClassElement(member)) continue;
          const flags = ts.getCombinedModifierFlags(member);
          if (flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected) || (member.name && ts.isPrivateIdentifier(member.name))) continue;
          const name = member.name && (ts.isIdentifier(member.name) || ts.isStringLiteralLike(member.name)) ? member.name.text : undefined;
          if (!name || !publicMethods.has(name)) {
            report('PUBLIC_API', file, member, `ProjectService public member ${name ?? '<computed>'} is not an authorized use case; keep intermediate operations private.`);
          }
        }
      }
      if (ts.isImportDeclaration(node)) {
        add(node.moduleSpecifier, Boolean(node.importClause?.isTypeOnly || (!node.importClause?.name && namedTypeOnly(node.importClause?.namedBindings))), node);
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
        const onlyTypes = node.exportClause && ts.isNamedExports(node.exportClause) && node.exportClause.elements.length > 0 && node.exportClause.elements.every(item => item.isTypeOnly);
        add(node.moduleSpecifier, Boolean(node.isTypeOnly || onlyTypes), node);
      } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
        add(node.moduleReference.expression, node.isTypeOnly, node);
      } else if (ts.isImportTypeNode(node)) {
        add(ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined, true, node);
      } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
        add(node.arguments[0], false, node);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  // Type-only cycles still couple the contract definitions, so include all contract edges.
  const contractEdges = new Map();
  for (const edge of edges) {
    if (!edge.external && layer(edge.from) === 'contracts' && layer(edge.to) === 'contracts') {
      if (!contractEdges.has(edge.from)) contractEdges.set(edge.from, []);
      contractEdges.get(edge.from).push(edge.to);
    }
  }
  const contractState = new Map();
  const contractStack = [];
  function visitContract(file) {
    if (contractState.get(file) === 'done') return;
    if (contractState.get(file) === 'active') {
      const cycle = [...contractStack.slice(contractStack.indexOf(file)), file];
      report('CONTRACT_CYCLE', path.resolve(rootDir, file), undefined, `Contract dependency cycle: ${cycle.join(' -> ')}.`);
      return;
    }
    contractState.set(file, 'active');
    contractStack.push(file);
    for (const target of contractEdges.get(file) ?? []) visitContract(target);
    contractStack.pop();
    contractState.set(file, 'done');
  }
  for (const file of contractEdges.keys()) visitContract(file);

  const runtime = new Map();
  for (const edge of edges) {
    if (edge.typeOnly) continue;
    if (!runtime.has(edge.from)) runtime.set(edge.from, []);
    runtime.get(edge.from).push(edge);
  }
  // Every contract must be independently browser-safe, even without a current client importer.
  const pending = [...sourceSet].filter(file => layer(file) === 'client' || layer(file) === 'contracts');
  const reached = new Set();
  while (pending.length) {
    const from = pending.pop();
    if (reached.has(from)) continue;
    reached.add(from);
    for (const edge of runtime.get(from) ?? []) {
      if (!edge.external) pending.push(edge.to);
      else if (hostDependency(edge.to)) {
        report('BROWSER_HOST', path.resolve(rootDir, from), undefined, `Browser runtime reaches Host dependency ${edge.to} from ${from}.`);
      }
    }
  }
  return { ok: diagnostics.length === 0, diagnostics, edges };
}

export function runCli(args = process.argv.slice(2)) {
  let rootDir = process.cwd();
  let tsconfigPath = 'tsconfig.json';
  let hasRoot = false;
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--project' && args[index + 1]) tsconfigPath = args[++index];
    else if (!args[index].startsWith('-') && !hasRoot) { rootDir = args[index]; hasRoot = true; }
    else { console.error('Usage: node scripts/check-layers.mjs [project-directory] [--project tsconfig.json]'); return 2; }
  }
  const result = checkLayers({ rootDir, tsconfigPath });
  for (const diagnostic of result.diagnostics) {
    console.error(`${diagnostic.file}:${diagnostic.line}:${diagnostic.column} [${diagnostic.code}] ${diagnostic.message}`);
  }
  if (result.ok) console.log(`Layer boundaries OK (${result.edges.length} dependencies checked).`);
  return result.ok ? 0 : 1;
}

if (import.meta.main) {
  try { process.exitCode = runCli(); }
  catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
