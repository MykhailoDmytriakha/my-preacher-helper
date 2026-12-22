import { createHash } from 'node:crypto';
import { TextEncoder } from 'node:util';

import { laterPlanWords, savedPlanCellTimes } from '@/data-engine/planCellTimes.client';
import { readStoredDocument } from '@/data-engine/source.client';

jest.mock('@/data-engine/source.client', () => ({ readStoredDocument: jest.fn() }));

const at = (earliestMs: number, latestMs = earliestMs) => ({ earliestMs, latestMs });
const digest = (nodeId: string, text: string) => createHash('sha256').update(JSON.stringify([nodeId, text])).digest('base64url');
const stored = (text: unknown) => jest.mocked(readStoredDocument).mockResolvedValue({ _dataEngine: { planCellProofs: { text } } });
const subtle = Object.getOwnPropertyDescriptor(globalThis.crypto, 'subtle');
const withDigest = (value: unknown) => Object.defineProperty(globalThis.crypto, 'subtle', { configurable: true, value });

beforeAll(() => { globalThis.TextEncoder = TextEncoder as typeof globalThis.TextEncoder; });
beforeEach(() => withDigest({ digest: async (_name: string, bytes: Uint8Array) => new Uint8Array(createHash('sha256').update(bytes).digest()).buffer }));
afterAll(() => { if (subtle) Object.defineProperty(globalThis.crypto, 'subtle', subtle); else delete (globalThis.crypto as { subtle?: unknown }).subtle; });

describe('when the saved words of a cell were written', () => {
  it('is the moment the server kept for exactly these words', async () => {
    stored({ proofs: [
      { rowId: 'p', digest: digest('p', 'Earlier words'), time: at(10) },
      { rowId: 'other', digest: digest('other', 'Saved words'), time: at(20) },
      { rowId: 'p', digest: digest('p', 'Saved words'), time: at(30, 40) },
    ] });
    await expect(savedPlanCellTimes('s', { p: 'Saved words' })).resolves.toEqual({ p: at(30, 40) });
    expect(readStoredDocument).toHaveBeenCalledWith({ collection: 'sermons', id: 's' });
  });

  it('is also found among the proofs that made room for newer ones', async () => {
    stored({ proofs: [], evictions: { rows: [{ rowId: 'p', digest: digest('p', 'Saved words'), time: at(30) }] } });
    await expect(savedPlanCellTimes('s', { p: 'Saved words' })).resolves.toEqual({ p: at(30) });
  });

  it.each([
    ['the moment belongs to words replaced since', { proofs: [{ rowId: 'p', digest: digest('p', 'Earlier words'), time: at(10) }] }],
    ['the words came without a time', { proofs: [{ rowId: 'p', digest: digest('p', 'Saved words'), time: null }] }],
    ['the bookkeeping has another shape', { proofs: 'none', evictions: [] }],
    ['there is none', undefined],
  ])('is unknown when %s', async (_name, text) => {
    stored(text);
    await expect(savedPlanCellTimes('s', { p: 'Saved words' })).resolves.toEqual({ p: null });
  });

  it('is unknown where the browser cannot match the words to it', async () => {
    withDigest(undefined);
    stored({ proofs: [{ rowId: 'p', digest: digest('p', 'Saved words'), time: at(30) }] });
    await expect(savedPlanCellTimes('s', { p: 'Saved words' })).resolves.toEqual({ p: null });
  });
});

it('says which words are later only when the two moments cannot be confused', () => {
  expect(laterPlanWords(at(50), at(10))).toBe('written');
  expect(laterPlanWords(at(10), at(50))).toBe('saved');
  expect(laterPlanWords(at(10, 60), at(50))).toBeUndefined();
  // Taken from the device's own clock before the server's was heard: a guess, however far apart the two moments are.
  expect(laterPlanWords({ ...at(10), provisionalOffsetMs: 0 }, at(500))).toBeUndefined();
  expect(laterPlanWords(null, at(50))).toBeUndefined();
  expect(laterPlanWords(at(50), undefined)).toBeUndefined();
});
