import { expect, test } from 'vitest';
import { memberLabel } from '../../src/client/session-graph/member-label.ts';

test('keeps visibility, static markers and optional names on attributes', () => {
  expect(memberLabel('# {static} readonly URL_Cache?: Map<string, number>', false)).toBe('# {static} urlCache?');
  expect(memberLabel('− Current_Count: number', false)).toBe('− currentCount');
});

test.each([
  ['+ Merge<T extends (a: string, b: number) => void>(fn: T, data?: Map<string, [T, T]>, ...ids: string[])',
    '+ merge(fn, data?, ...ids)'],
  ['send({ a, nested: { b, c } }: Options, [first, last]: Pair, retry = pick(1, 2))', 'send({…}, […], retry)'],
  ['load(ready = count < 3, filter = /x,y/, fallback = () => [2, 3])', 'load(ready, filter, fallback)'],
  ['print(a = "a,b", b = \'left,right\', c = `x,y`, next: boolean)', 'print(a, b, c, next)'],
  ['[Symbol.iterator](prefix = "\\\",)", count: number)', '[Symbol.iterator](prefix, count)'],
])('reduces the saved operation %s to its parameter names', (signature, expected) => {
  expect(memberLabel(signature, true)).toBe(expected);
});
