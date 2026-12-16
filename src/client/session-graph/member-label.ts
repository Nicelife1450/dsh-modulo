import { pascalCase } from './architecture-scope.ts';

const parameterDelimiters = new Map([['(', ')'], ['[', ']'], ['{', '}'], ['<', '>']]);

function parameterName(parameter: string): string {
  const trimmed = parameter.trim();
  const match = /^(\.\.\.)?\s*([\p{ID_Start}$_][\p{ID_Continue}$]*\??|\{|\[)/u.exec(trimmed);
  if (!match) return trimmed ? '…' : '';
  const [, rest = '', name = ''] = match;
  if (name === '{' || name === '[') return `${rest}${name}…${parameterDelimiters.get(name)}`;
  return rest + name;
}

function operationParameters(signature: string): string {
  const nested: string[] = [];
  const parameters: string[] = [];
  let start: number | undefined;
  let inDefault = false;
  // Skip quoted text and regex literals so their punctuation cannot split parameters.
  const tokens = /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|(?<=[=([,:!?&|]\s*)\/(?:\\.|\[(?:\\.|[^\]\\\r\n])*\]|[^/\\[\r\n])+\/[a-z]*|=>|[()[\]{}<>,=]/gu;
  for (const { 0: token, index } of signature.matchAll(tokens)) {
    if (nested.length === 0) {
      if (start === undefined && token === '(') {
        start = index + 1;
        continue;
      }
      if (start !== undefined && (token === ',' || token === ')')) {
        const name = parameterName(signature.slice(start, index));
        if (name) parameters.push(name);
        if (token === ')') return parameters.join(', ');
        start = index + 1;
        inDefault = false;
        continue;
      }
      if (start !== undefined && token === '=') inDefault = true;
    }
    // In a default expression a less-than operator does not open a type argument list.
    if (inDefault && token === '<') continue;
    const closing = parameterDelimiters.get(token);
    if (closing) nested.push(closing);
    else if (token === nested.at(-1)) nested.pop();
  }
  return '';
}

export function memberLabel(member: string, operation: boolean): string {
  const match = /^([+−#~-]\s*)?(\{static\}\s*)?(?:readonly\s+)?([\p{L}$_][\p{L}\p{N}$_-]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\[[^\]\r\n]+\])(\??)/u.exec(member);
  if (!match) return operation ? '…()' : member;
  const [prefix, visibility = '', staticMarker = '', identifier = '', optional = ''] = match;
  const name = /^['"\[]/u.test(identifier) ? identifier :
    pascalCase(identifier).replace(/^[A-Z]+(?=[A-Z][a-z]|[^A-Za-z]|$)|^\p{Lu}/u, first => first.toLowerCase());
  const label = `${visibility}${staticMarker}${name}${optional}`;
  return operation ? `${label}(${operationParameters(member.slice(prefix.length))})` : label;
}
