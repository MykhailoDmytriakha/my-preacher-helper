/** @jest-environment node */
import path from 'node:path';

import ts from 'typescript';

import { prepareCommandActionTimes, restoreCommandActionTimes } from '../commandActionTimes';

import type { DataCommand } from '../types';

type ClockPath = { kind: string; relation?: string; keys: string[] };

/** Walk the command types independently of the runtime registry. Authored JSON is opaque. */
function declaredClockPaths(): ClockPath[] {
  const frontend = path.resolve(__dirname, '../../..');
  const filename = path.join(frontend, 'app/data-engine/types.ts');
  const config = ts.readConfigFile(path.join(frontend, 'tsconfig.json'), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, frontend);
  const program = ts.createProgram([filename], options);
  const checker = program.getTypeChecker();
  const declaration = program.getSourceFile(filename)!.statements.find((node): node is ts.TypeAliasDeclaration =>
    ts.isTypeAliasDeclaration(node) && node.name.text === 'DataCommand')!;
  const opaque = new Set(['DocumentData', 'FieldChange', 'FieldValue', 'Json', 'ProvisionalCommandActionTime']);
  function walk(type: ts.Type, keys: string[], seen: ts.Type[]): string[][] {
    const name = type.aliasSymbol?.name;
    if (name === 'ActionTime') return [keys];
    if ((name && opaque.has(name)) || seen.includes(type)) return [];
    const next = [...seen, type];
    if (type.isUnionOrIntersection()) return type.types.flatMap(item => walk(item, keys, next));
    if (checker.isArrayType(type)) return walk(checker.getTypeArguments(type as ts.TypeReference)[0], [...keys, '0'], next);
    if (!(type.flags & ts.TypeFlags.Object)) return [];
    const fields = checker.getPropertiesOfType(type).flatMap(field =>
      walk(checker.getTypeOfSymbolAtLocation(field, declaration), [...keys, field.name], next));
    const record = checker.getIndexTypeOfType(type, ts.IndexKind.String);
    return record ? [...fields, ...walk(record, [...keys, 'a-row'], next)] : fields;
  }
  const command = checker.getTypeAtLocation(declaration);
  if (!command.isUnion()) throw new Error('Expected a command union');
  return command.types.flatMap(variant => {
    const literal = (name: string) => {
      const field = checker.getPropertyOfType(variant, name);
      const type = field && checker.getTypeOfSymbolAtLocation(field, declaration);
      return type?.isStringLiteral() ? type.value : undefined;
    };
    return walk(variant, [], []).map(keys => ({ kind: literal('kind')!, relation: literal('relation'), keys }));
  });
}

const stamp = { earliestMs: 1_800_000_000_000, latestMs: 1_800_000_060_004, provisionalOffsetMs: 0 };
const ordinary = { earliestMs: stamp.earliestMs, latestMs: stamp.latestMs };
const readPath = (value: unknown, keys: string[]) => keys.reduce<unknown>(
  (current, key) => (current as Record<string, unknown> | undefined)?.[key], value);

it('moves and restores provisional time at every declared command clock path', () => {
  const paths = declaredClockPaths();
  expect(new Set(paths.map(({ kind, relation }) => relation ?? kind))).toEqual(
    new Set(['create', 'update', 'series-membership', 'series-member-create']),
  );
  const failures: string[] = [];
  for (const { kind, relation, keys } of paths) {
    const tree = keys.reduceRight<unknown>((node, key) => key === '0' ? [node] : { [key]: node }, { ...stamp });
    const draft = { protocol: 1, kind, ...(relation && { relation }), ...(tree as object) } as DataCommand;
    const prepared = prepareCommandActionTimes(draft);
    const command = JSON.parse(JSON.stringify(prepared)) as DataCommand;
    const noTime = ['bibleMarkStroke', 'studyNoteReferenceTimes'].includes(keys[0]) ? undefined : null;
    const [entry] = command.provisionalActionTimes ?? [];
    const restored = restoreCommandActionTimes(command, () => ordinary);
    if (command.protocol !== 1 || JSON.stringify(entry?.path) !== JSON.stringify(keys)
      || JSON.stringify(entry?.stamp) !== JSON.stringify(stamp) || readPath(command, keys) !== noTime
      || readPath(restoreCommandActionTimes(command, () => undefined), keys) !== noTime
      || readPath(draft, keys) === noTime || readPath(restored, keys) !== ordinary) {
      failures.push([kind, relation, ...keys].filter(Boolean).join('.'));
    }
  }
  expect(failures).toEqual([]);
});

const owner = 'owner';
const base = { protocol: 1, owner, operationId: 'pending', dependsOn: [] } as const;
const changes = [{ path: ['title'], before: { exists: true, value: 'First' }, after: { exists: true, value: 'Later' } }];
const sermon = { collection: 'sermons', id: 'new-sermon' };
const series = { collection: 'series', id: 'series' };
const membership = {
  observedRevision: 1, time: stamp, added: [{ type: 'sermon' as const, refId: sermon.id }], removed: [],
};
const edit = {
  resource: series, generation: 'series-seed', beforeItems: [],
  afterItems: [{ type: 'sermon', refId: sermon.id, position: 0 }], membership,
};
const commandCases: [string, DataCommand, string[], null | undefined][] = [
  ['create', { ...base, dependsOn: [], kind: 'create', generation: null,
    resource: { collection: 'bibleMarks', id: 'owner_kjv_philemon' }, value: { userId: owner, verses: {} },
    bibleMarkStroke: { observedRevision: 0, time: stamp } }, ['bibleMarkStroke', 'time'], undefined],
  ['update', { ...base, dependsOn: [], kind: 'update', resource: sermon, generation: 'sermon-seed', changes,
    sermonTitleAction: { before: 'First', after: 'Later', observedRevision: 1, time: stamp } }, ['sermonTitleAction', 'time'], null],
  ['series-membership', { ...base, dependsOn: [], kind: 'relation', relation: 'series-membership',
    resource: series, generation: edit.generation, edits: [edit] }, ['edits', '0', 'membership', 'time'], null],
  ['series-member-create', { ...base, dependsOn: [], kind: 'relation', relation: 'series-member-create',
    resource: sermon, generation: null, value: { title: 'First', userId: owner }, edit }, ['edit', 'membership', 'time'], null],
];

// Protocol 1 accepts null on required time fields and omission on optional ones.
function previousClocklessRule(value: unknown, required: boolean): boolean {
  return required ? value === null : value === undefined;
}

it.each(commandCases)('prepares a %s command that the previous time rules read as clockless', (_kind, draft, path, noTime) => {
  const wire = JSON.parse(JSON.stringify(prepareCommandActionTimes(draft)));
  expect(wire.protocol).toBe(1);
  expect(previousClocklessRule(readPath(wire, path), noTime === null)).toBe(true);
  expect(wire.provisionalActionTimes).toEqual([{ path, stamp }]);
});

it('never restores time into document data or over an ordinary clock', () => {
  const draft = commandCases[1][1];
  const wire = prepareCommandActionTimes(draft);
  const { provisionalActionTimes: _entries, ...clockless } = wire;
  const path = ['changes', '0', 'after', 'value'];
  expect(restoreCommandActionTimes({ ...clockless, provisionalActionTimes: [{ path, stamp }] }, () => ordinary)).toEqual(clockless);
  expect(restoreCommandActionTimes({ ...draft, provisionalActionTimes: wire.provisionalActionTimes }, () => ordinary)).toEqual(draft);
});
