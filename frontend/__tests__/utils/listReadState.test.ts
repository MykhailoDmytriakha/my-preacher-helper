import { listReadState } from '@/utils/listReadState';

const failure = new Error('Store unavailable');
const flags = [false, true];

describe('what a screen may say about a list', () => {
  it('knows a list read whole whatever becomes of its recheck: running, failed, or both', () => {
    for (const loading of flags) for (const checking of flags) for (const error of [null, failure]) {
      expect([loading, checking, error, listReadState({ complete: true, loading, checking, error })])
        .toEqual([loading, checking, error, 'ready']);
    }
  });

  it.each([
    // complete, loading, checking, error, said
    [false, false, false, null, 'incomplete'],
    [false, false, true, null, 'loading'],
    [false, true, false, null, 'loading'],
    [false, true, true, null, 'loading'],
    [false, false, false, failure, 'failed'],
    [false, false, true, failure, 'failed'],
    [false, true, false, failure, 'failed'],
    [false, true, true, failure, 'failed'],
    [undefined, false, false, null, 'ready'],
    [undefined, false, true, null, 'ready'],
    [undefined, true, false, null, 'loading'],
    [undefined, true, true, null, 'loading'],
    [undefined, false, false, failure, 'failed'],
    [undefined, false, true, failure, 'failed'],
    [undefined, true, false, failure, 'failed'],
    [undefined, true, true, failure, 'failed'],
  ] as const)('judges a list not known whole by its read: complete %s, loading %s, checking %s, error %s → %s', (complete, loading, checking, error, said) => {
    expect(listReadState({ complete, loading, checking, error })).toBe(said);
  });

  it('answers for several lists by the ones not known whole', () => {
    const known = { complete: true, error: failure };
    expect(listReadState(known, { complete: true })).toBe('ready');
    expect(listReadState(known, { complete: false })).toBe('incomplete');
    expect(listReadState(known, { complete: false, checking: true })).toBe('loading');
    expect(listReadState(known, { complete: false, error: failure })).toBe('failed');
  });
});
