import { CHUNK_RELOAD_KEY, CHUNK_RELOAD_SETTLE_MS, CHUNK_RELOAD_WINDOW_MS, chunkRecoveryEnvironment, isChunkLoadFailure, reloadOnceForChunkFailure, reloadOnceWhenWordsAreSafe, screenHoldsWords, type ChunkRecoveryEnvironment } from '@/utils/chunkLoadRecovery';
import { hasUnwrittenLocalWork, holdUnwrittenWork, releaseUnwrittenWork, resetDeviceStorageForTests, storageCallsInFlight, trackStorage } from '@/utils/deviceStorage';
import { clearDraft, draftKey, isDraftStorageRefusedFor, saveDraft } from '@/utils/durableDraft';

const chunkError = () => Object.assign(new Error('Loading chunk 1148 failed.\n(error: https://x.test/_next/static/chunks/app/(pages)/(private)/layout-b00409c8b75fc4fb.js)'), { name: 'ChunkLoadError' });
function environment(overrides: Partial<ChunkRecoveryEnvironment> = {}) {
  const rows = new Map<string, string>();
  const reload = jest.fn();
  const env: ChunkRecoveryEnvironment = { online: true, now: 1_000_000, holdsWords: false, wordsInFlight: false, reload,
    storage: { getItem: key => rows.get(key) ?? null, setItem: (key, value) => { rows.set(key, value); } }, ...overrides };
  return { env, rows, reload };
}

describe('which failures are a page whose code could not be loaded', () => {
  it.each([
    ['webpack name', Object.assign(new Error('x'), { name: 'ChunkLoadError' })],
    ['webpack message', new Error('Loading chunk 63 failed.\n(error: https://x.test/_next/static/chunks/63-1d6f.js)')],
    ['webpack stylesheet', new Error('Loading CSS chunk 12 failed.')],
    ['Chrome dynamic import', new TypeError('Failed to fetch dynamically imported module: https://x.test/a.js')],
    ['Safari module script', new TypeError('Importing a module script failed.')],
    ['Firefox dynamic import', new TypeError('error loading dynamically imported module: https://x.test/a.js')],
  ])('recognises %s', (_name, error) => { expect(isChunkLoadFailure(error)).toBe(true); });

  it.each([
    ['a render error', new Error('Minified React error #185; private words')],
    ['a failed network read', new TypeError('Failed to fetch')],
    ['an audio chunk of a recording', new Error('Audio chunk 3 could not be decoded')],
    ['a string', 'Loading chunk 1 failed.'],
    ['nothing', undefined],
  ])('does not take %s for one', (_name, error) => { expect(isChunkLoadFailure(error)).toBe(false); });
});

describe('the one automatic reload', () => {
  it('reloads once for a chunk failure with a network and nothing typed, and records the attempt', () => {
    const { env, rows, reload } = environment();
    expect(reloadOnceForChunkFailure(chunkError(), env)).toBe('reloaded');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(rows.get(CHUNK_RELOAD_KEY)).toBe('1000000');
  });

  it('does not reload for any other failure', () => {
    const { env, reload } = environment();
    expect(reloadOnceForChunkFailure(new Error('Minified React error #185'), env)).toBe('not-a-chunk-failure');
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not loop: a second failure within the minute leaves the screen to the person, a later one reloads again', () => {
    const { env, reload } = environment();
    expect(reloadOnceForChunkFailure(chunkError(), env)).toBe('reloaded');
    expect(reloadOnceForChunkFailure(chunkError(), { ...env, now: env.now + CHUNK_RELOAD_WINDOW_MS - 1 })).toBe('tried-recently');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadOnceForChunkFailure(chunkError(), { ...env, now: env.now + CHUNK_RELOAD_WINDOW_MS })).toBe('reloaded');
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('does not reload without a network: the same page would not load, and the calm screen explains', () => {
    const { env, reload, rows } = environment({ online: false });
    expect(reloadOnceForChunkFailure(chunkError(), env)).toBe('offline');
    expect(reload).not.toHaveBeenCalled();
    expect(rows.size).toBe(0);
  });

  it('does not reload while a field on the screen holds words, and says the words are being kept', () => {
    const { env, reload } = environment({ holdsWords: true });
    expect(reloadOnceForChunkFailure(chunkError(), env)).toBe('words-kept');
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload while words are still on their way to the device, and says so', () => {
    const { env, reload, rows } = environment({ wordsInFlight: true });
    expect(reloadOnceForChunkFailure(chunkError(), env)).toBe('words-kept');
    expect(reload).not.toHaveBeenCalled();
    expect(rows.size).toBe(0);
  });

  it('does not reload when the attempt cannot be recorded, since a loop could not be told from a first try', () => {
    const { env: base, reload } = environment();
    expect(reloadOnceForChunkFailure(chunkError(), { ...base, storage: null })).toBe('unrecorded');
    const failing = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
    expect(reloadOnceForChunkFailure(chunkError(), { ...base, storage: failing })).toBe('unrecorded');
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('words on the screen', () => {
  afterEach(() => { document.body.innerHTML = ''; });
  it('finds typed words in a textarea, a text input and an editable element', () => {
    for (const html of ['<textarea>my words</textarea>', '<input type="text" value="my words">', '<div contenteditable="true">my words</div>']) {
      document.body.innerHTML = html;
      expect(screenHoldsWords(document)).toBe(true);
    }
  });
  it('ignores empty fields, whitespace, checkboxes and buttons', () => {
    document.body.innerHTML = '<textarea>  </textarea><input type="text" value=""><input type="checkbox" checked><input type="submit" value="Go"><div contenteditable="true"></div>';
    expect(screenHoldsWords(document)).toBe(false);
  });
});

describe('words on their way to the device', () => {
  beforeEach(() => { resetDeviceStorageForTests(); sessionStorage.clear(); });
  afterEach(() => { resetDeviceStorageForTests(); jest.useRealTimers(); });

  it('is read from the app\'s own signals: a retained device write, a storage call that has not answered', async () => {
    const reload = jest.fn();
    expect(chunkRecoveryEnvironment(reload).wordsInFlight).toBe(false);

    const handoff = {};
    holdUnwrittenWork(handoff);
    expect(hasUnwrittenLocalWork()).toBe(true);
    expect(chunkRecoveryEnvironment(reload).wordsInFlight).toBe(true);
    releaseUnwrittenWork(handoff);
    expect(chunkRecoveryEnvironment(reload).wordsInFlight).toBe(false);

    let answer!: () => void;
    const call = trackStorage('records', new Promise<void>(resolve => { answer = resolve; }));
    expect(storageCallsInFlight()).toBe(1);
    expect(chunkRecoveryEnvironment(reload).wordsInFlight).toBe(true);
    answer();
    await call;
    expect(chunkRecoveryEnvironment(reload).wordsInFlight).toBe(false);
  });

  it('does not automatically reload after the last localStorage backup failed on unmount', () => {
    const key = draftKey('owner', 'study', 'note');
    const words = 'Only words on the old screen';
    const write = jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Full'); });
    const report = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(saveDraft(key, words)).toBe(false);
      expect(isDraftStorageRefusedFor('owner')).toBe(true);
      expect(isDraftStorageRefusedFor('someone else')).toBe(false);
      const reload = jest.fn();
      const state = chunkRecoveryEnvironment(reload);
      expect(state.holdsWords).toBe(false);
      expect(state.wordsInFlight).toBe(false);
      expect(reloadOnceForChunkFailure(chunkError(), state)).toBe('backup-refused');
      expect(reload).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
      expect(saveDraft(key, words)).toBe(true);
      expect(reloadOnceForChunkFailure(chunkError(), chunkRecoveryEnvironment(reload))).toBe('reloaded');
    } finally {
      write.mockRestore();
      report.mockRestore();
      clearDraft(key);
    }
  });

  it('asks after the failed page\'s editors had a moment, not at the instant of the crash', () => {
    jest.useFakeTimers();
    const reload = jest.fn();
    const outcome = jest.fn();
    reloadOnceWhenWordsAreSafe(chunkError(), reload, outcome);
    jest.advanceTimersByTime(CHUNK_RELOAD_SETTLE_MS - 1);
    expect(outcome).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(outcome).toHaveBeenCalledWith('reloaded');
  });

  it('keeps the screen when the editors are still writing at that moment', () => {
    jest.useFakeTimers();
    const reload = jest.fn();
    const outcome = jest.fn();
    reloadOnceWhenWordsAreSafe(chunkError(), reload, outcome);
    holdUnwrittenWork({});
    jest.advanceTimersByTime(CHUNK_RELOAD_SETTLE_MS);
    expect(reload).not.toHaveBeenCalled();
    expect(outcome).toHaveBeenCalledWith('words-kept');
  });

  it('asks nothing for another failure and nothing after the screen is left', () => {
    jest.useFakeTimers();
    const reload = jest.fn();
    const outcome = jest.fn();
    reloadOnceWhenWordsAreSafe(new Error('Minified React error #185'), reload, outcome)();
    reloadOnceWhenWordsAreSafe(chunkError(), reload, outcome)();
    jest.advanceTimersByTime(CHUNK_RELOAD_SETTLE_MS * 2);
    expect(reload).not.toHaveBeenCalled();
    expect(outcome).not.toHaveBeenCalled();
  });
});
