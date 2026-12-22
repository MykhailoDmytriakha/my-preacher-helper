import { entries, setMany } from 'idb-keyval';

import { catchUpOnReturn, catchUpSenses, keepSenses, loadSenses, readSenses, resetSenseStoreForTests } from '@/components/bible/wordPick/senseStore.client';
import { fetchSensesSince } from '@/services/bibleWordSense.service';

import type { WordSense } from '@/utils/wordSense';

const device = new Map<string, unknown>();
jest.mock('idb-keyval', () => ({ entries: jest.fn(), setMany: jest.fn(), createStore: jest.fn() }));
jest.mock('@/services/bibleWordSense.service', () => ({ fetchSensesSince: jest.fn() }));
const since = jest.mocked(fetchSensesSince);

const sense = (verse: string, at: number, term = 'ревностен'): WordSense => ({ bible: 'rst', verse, term, sense: 'усердный', same: [], other: [], close: [], asked: 78, at });
const MINUTE = 60_000;

beforeEach(() => {
  device.clear();
  resetSenseStoreForTests();
  jest.mocked(entries).mockReset().mockImplementation((async () => [...device]) as never);
  jest.mocked(setMany).mockReset().mockImplementation((async (rows: [string, unknown][]) => { rows.forEach(([key, value]) => device.set(key, value)); }) as never);
  since.mockReset().mockResolvedValue({ senses: [], next: null });
});

/** The same device opened again: the page's memory is gone, its store is not. */
const openAgain = () => resetSenseStoreForTests();
/** What is being written is written. */
const written = () => new Promise((done) => { setTimeout(done, 0); });

describe('the map of words on a device', () => {
  it('an answer is here at once and at the next visit, with no network asked', async () => {
    keepSenses([sense('Revelation 3:19', 1)]);
    expect(readSenses().map((one) => one.verse)).toEqual(['Revelation 3:19']);
    await written();
    openAgain();
    expect(readSenses()).toEqual([]);
    await loadSenses();
    expect(readSenses().map((one) => one.verse)).toEqual(['Revelation 3:19']);
    expect(since).not.toHaveBeenCalled();
  });

  // The owner, 2026-12-20: «я пользовался телефоном два года, купил новый, и всё слетело».
  it('a new device takes the whole map, the next visit only what is new', async () => {
    since.mockResolvedValueOnce({ senses: [sense('Revelation 3:19', 10 * MINUTE), sense('Titus 2:14', 20 * MINUTE)], next: null });
    await catchUpSenses('rst');
    expect(since).toHaveBeenCalledWith('rst', { at: 0 });
    expect(readSenses()).toHaveLength(2);
    await written();
    openAgain();
    since.mockResolvedValueOnce({ senses: [sense('John 2:17', 30 * MINUTE)], next: null });
    await catchUpSenses('rst');
    // The last minutes are read again: two servers' clocks may differ.
    expect(since).toHaveBeenLastCalledWith('rst', { at: 15 * MINUTE });
    expect(readSenses().map((one) => one.verse)).toEqual(['John 2:17', 'Titus 2:14', 'Revelation 3:19']);
  });

  it('goes on from the very row the last pass ended with: many rows of one moment do not hold it', async () => {
    since.mockResolvedValueOnce({ senses: [sense('Revelation 3:19', 10 * MINUTE)], next: { at: 10 * MINUTE, row: 'a' } })
      .mockResolvedValueOnce({ senses: [sense('Titus 2:14', 10 * MINUTE)], next: { at: 10 * MINUTE, row: 'b' } })
      .mockResolvedValueOnce({ senses: [sense('John 2:17', 10 * MINUTE)], next: null });
    await catchUpSenses('rst');
    expect(since.mock.calls.map(([, from]) => from)).toEqual([{ at: 0 }, { at: 10 * MINUTE, row: 'a' }, { at: 10 * MINUTE, row: 'b' }]);
    expect(readSenses()).toHaveLength(3);
  });

  // Codex review, 2026-12-20: after ten passes the place was kept as a moment less five minutes, and a new device read the same
  // rows at every visit.
  it('never reads without end; the next visit goes on from the very row, and only a map read whole is read again a little', async () => {
    since.mockImplementation(async (_, { row = '0' }) => ({ senses: [sense(`Titus 2:${Number(row) + 1}`, 20 * MINUTE)], next: { at: 20 * MINUTE, row: String(Number(row) + 1) } }));
    await catchUpSenses('rst');
    expect(since).toHaveBeenCalledTimes(10);
    await written();
    openAgain();
    since.mockClear();
    since.mockResolvedValueOnce({ senses: [sense('Titus 2:11', 21 * MINUTE)], next: null });
    await catchUpSenses('rst');
    expect(since.mock.calls).toEqual([['rst', { at: 20 * MINUTE, row: '10' }]]);
    expect(readSenses()).toHaveLength(11);
    await written();
    openAgain();
    since.mockResolvedValueOnce({ senses: [], next: null });
    await catchUpSenses('rst');
    expect(since).toHaveBeenLastCalledWith('rst', { at: 16 * MINUTE });
  });

  // The owner's iPad: a store that takes a request and never answers.
  it('a store that keeps silent holds nothing up: the answer is here, and the whole map is read', async () => {
    jest.mocked(setMany).mockReturnValue(new Promise(() => undefined));
    since.mockResolvedValueOnce({ senses: [sense('Revelation 3:19', 10 * MINUTE)], next: { at: 10 * MINUTE, row: 'a' } })
      .mockResolvedValueOnce({ senses: [sense('Titus 2:14', 20 * MINUTE)], next: null });
    await catchUpSenses('rst');
    expect(readSenses()).toHaveLength(2);
  });

  it('an older answer that comes late is put neither over the later one nor in its place on the device', async () => {
    keepSenses([{ ...sense('Revelation 3:19', 20 * MINUTE), sense: 'new' }]);
    since.mockResolvedValueOnce({ senses: [{ ...sense('Revelation 3:19', 10 * MINUTE), sense: 'old' }], next: null });
    await catchUpSenses('rst');
    await written();
    openAgain();
    await loadSenses();
    expect(readSenses()).toEqual([expect.objectContaining({ sense: 'new' })]);
  });

  // Codex review, 2026-12-20: the first page was refused by the store, the next one went in with its place, and the answers of the
  // first were never read again.
  it('a page the store did not keep is read again at the next visit', async () => {
    const quiet = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.mocked(setMany).mockRejectedValueOnce(new Error('full'));
    since.mockResolvedValueOnce({ senses: [sense('Revelation 3:19', 10 * MINUTE)], next: { at: 10 * MINUTE, row: 'a' } })
      .mockResolvedValueOnce({ senses: [sense('Titus 2:14', 20 * MINUTE)], next: null });
    await catchUpSenses('rst');
    await written();
    openAgain();
    await catchUpSenses('rst');
    expect(since).toHaveBeenLastCalledWith('rst', { at: 0 });
    quiet.mockRestore();
  });

  it('a page kept open for days catches up when the person comes back to it', async () => {
    const stop = catchUpOnReturn('rst');
    expect(since).not.toHaveBeenCalled();
    document.dispatchEvent(new Event('visibilitychange'));
    await written();
    expect(since).toHaveBeenCalledTimes(1);
    stop();
    openAgain();
    document.dispatchEvent(new Event('visibilitychange'));
    await written();
    expect(since).toHaveBeenCalledTimes(1);
  });

  it('the same answers read again change nothing: no list is worked out anew', async () => {
    keepSenses([sense('Revelation 3:19', 10 * MINUTE)]);
    const was = readSenses();
    since.mockResolvedValueOnce({ senses: [sense('Revelation 3:19', 10 * MINUTE)], next: null });
    await catchUpSenses('rst');
    expect(readSenses()).toBe(was);
  });

  it('each Bible is caught up by itself, when it is read', async () => {
    since.mockResolvedValueOnce({ senses: [sense('Revelation 3:19', 30 * MINUTE)], next: null });
    await catchUpSenses('rst');
    await catchUpSenses('kjv');
    expect(since).toHaveBeenLastCalledWith('kjv', { at: 0 });
    await written();
    openAgain();
    await catchUpSenses('rst');
    expect(since).toHaveBeenLastCalledWith('rst', { at: 25 * MINUTE });
  });

  it('asks at most once an hour, and again after a failure', async () => {
    await catchUpSenses('rst');
    await catchUpSenses('rst');
    expect(since).toHaveBeenCalledTimes(1);
    openAgain();
    since.mockRejectedValueOnce(new Error('no network'));
    await catchUpSenses('rst');
    await catchUpSenses('rst');
    expect(since).toHaveBeenCalledTimes(3);
  });

  it('of two answers to one question the later one stays', async () => {
    keepSenses([{ ...sense('Revelation 3:19', 2), sense: 'new' }]);
    keepSenses([{ ...sense('Revelation 3:19', 1), sense: 'old' }]);
    expect(readSenses()).toEqual([expect.objectContaining({ sense: 'new' })]);
  });

  it('a spoiled row is not an answer, and a store that refuses costs only the copy', async () => {
    const quiet = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    device.set('rst Revelation 3:19 ревностен', { bible: 'rst' });
    await loadSenses();
    expect(readSenses()).toEqual([]);
    jest.mocked(setMany).mockRejectedValueOnce(new Error('full'));
    keepSenses([sense('Titus 2:14', 1)]);
    expect(readSenses()).toHaveLength(1);
    quiet.mockRestore();
  });
});
