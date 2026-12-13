import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import TextareaAutosize from 'react-textarea-autosize';

import '@testing-library/jest-dom';
import PrivatePageError from '@/(pages)/(private)/error';
import { LocalWriteback } from '@/data-engine/localWriteback';
import GlobalError from '@/global-error';
import { diagnosticEvents } from '@/utils/appDiagnostics';
import { CHUNK_RELOAD_KEY, CHUNK_RELOAD_SETTLE_MS, screenHoldsWords } from '@/utils/chunkLoadRecovery';
import { holdUnwrittenWork, resetDeviceStorageForTests } from '@/utils/deviceStorage';
import { clearDraft, draftKey, saveDraft } from '@/utils/durableDraft';

const mockBack = jest.fn();
const mockPush = jest.fn();
let mockHasPreviousPage = true;
let mockPathname = '/sermons/sermon-alpha/structure';
let mockSearch = '';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ back: mockBack, push: mockPush }),
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(mockSearch),
}));
jest.mock('@/utils/modalHistory.client', () => ({
  ...jest.requireActual('@/utils/modalHistory.client'),
  canGoBackToPage: () => mockHasPreviousPage,
}));
jest.mock('@/globals.css', () => ({}), { virtual: true });
const mockReloadPage = jest.fn();
jest.mock('@/utils/reloadPage', () => ({ reloadPage: () => mockReloadPage() }));

const CHUNKS = `${window.location.origin}/_next/static/chunks`;
const failure = () => Object.assign(new Error('Minified React error #185; private words'), {
  stack: `t7@${CHUNKS}/4bd1b696-182b6b13.js:1:30831\nset@${CHUNKS}/app/(pages)/(private)/sermons/%5Bid%5D/structure/page-0123abcd.js:1:5120`,
});
const lastRuntimeError = () => diagnosticEvents().filter(event => event.name === 'runtime-error').at(-1)?.data;

beforeEach(() => {
  jest.clearAllMocks();
  mockHasPreviousPage = true;
  mockPathname = '/sermons/sermon-alpha/structure';
  mockSearch = '';
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = '';
  resetDeviceStorageForTests();
});

describe('the measuring textarea left behind by an autosizing editor', () => {
  it('protects the original long text but never treats its measuring copy as another draft', () => {
    const words = 'A long sentence from a sermon that needs several lines. '.repeat(8);
    const editor = render(<TextareaAutosize defaultValue={words} style={{ boxSizing: 'border-box' }} />);
    const measure = document.body.querySelector<HTMLTextAreaElement>(':scope > textarea[aria-hidden="true"]')!;
    expect(measure.value).toBe('x');
    expect(screenHoldsWords(document)).toBe(true);
    editor.unmount();
    expect(measure).toBeInTheDocument();
    expect(screenHoldsWords(document)).toBe(false);
    measure.value = words;
    expect(screenHoldsWords(document)).toBe(false);
  });

  it('protects a hidden author field, even one containing only the measuring letter', () => {
    document.body.innerHTML = '<textarea tabindex="-1" aria-hidden="true" style="visibility:hidden;position:absolute;height:0">x</textarea>';
    expect(screenHoldsWords(document)).toBe(true);
  });
});

describe('the screen of a private page that failed to draw', () => {
  it('goes one page back, and offers the page again', () => {
    const reset = jest.fn();
    render(<PrivatePageError error={failure()} reset={reset} />);

    expect(screen.getByRole('alert')).toHaveTextContent('pageError.title');
    fireEvent.click(screen.getByRole('button', { name: 'pageError.back' }));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'pageError.retry' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('leads to the dashboard when the failed page was opened directly', () => {
    mockHasPreviousPage = false;
    render(<PrivatePageError error={failure()} reset={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'pageError.back' }));
    expect(mockPush).toHaveBeenCalledWith('/dashboard');
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('lets go of the failed page when a step back changes only what follows the question mark', () => {
    mockPathname = '/sermons';
    mockSearch = 'tab=series';
    const reset = jest.fn();
    const failed = failure();
    const view = render(<PrivatePageError error={failed} reset={reset} />);
    view.rerender(<PrivatePageError error={failed} reset={reset} />);
    expect(reset).not.toHaveBeenCalled();

    mockSearch = 'tab=all';
    view.rerender(<PrivatePageError error={failed} reset={reset} />);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('draws a dashboard that failed again when there is no page to go back to', () => {
    mockHasPreviousPage = false;
    mockPathname = '/dashboard';
    const reset = jest.fn();
    render(<PrivatePageError error={failure()} reset={reset} />);
    fireEvent.click(screen.getByRole('button', { name: 'pageError.back' }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('writes the failure into the technical report with its call chain and without its words', () => {
    render(<PrivatePageError error={failure()} reset={jest.fn()} />);
    const recorded = lastRuntimeError();
    expect(recorded).toEqual(expect.objectContaining({
      source: 'page-boundary', reactCode: 185, asset: 'page-0123abcd.js',
      frames: ['4bd1b696-182b6b13.js:1:30831', 'app/page-0123abcd.js:1:5120'],
    }));
    expect(JSON.stringify(recorded)).not.toMatch(/private words|https?:/);
  });
});

const chunkFailure = () => Object.assign(new Error('Loading chunk 1148 failed.'), { name: 'ChunkLoadError' });
function setOnline(value: boolean) { Object.defineProperty(window.navigator, 'onLine', { configurable: true, value }); }
afterEach(() => setOnline(true));

const settleEditors = () => act(() => { jest.advanceTimersByTime(CHUNK_RELOAD_SETTLE_MS); });

describe('a private page whose code could not be loaded', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('reloads the document once by itself, after the editors had their moment, with a network and no words on the way', () => {
    render(<PrivatePageError error={chunkFailure()} reset={jest.fn()} />);
    expect(mockReloadPage).not.toHaveBeenCalled();
    settleEditors();
    expect(mockReloadPage).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).not.toBeNull();
    expect(screen.queryByText('pageError.wordsKept')).not.toBeInTheDocument();
  });

  it('does not reload a second time within the minute, and the screen stays with its two ways out', () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    render(<PrivatePageError error={chunkFailure()} reset={jest.fn()} />);
    settleEditors();
    expect(mockReloadPage).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('pageError.title');
    expect(screen.getByRole('button', { name: 'pageError.back' })).toBeInTheDocument();
  });

  it('without a network shows the screen and does not reload', () => {
    setOnline(false);
    render(<PrivatePageError error={chunkFailure()} reset={jest.fn()} />);
    settleEditors();
    expect(mockReloadPage).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('keeps the screen and says the words are being kept while a failed editor\'s last words are still being written', () => {
    render(<PrivatePageError error={chunkFailure()} reset={jest.fn()} />);
    holdUnwrittenWork({});
    settleEditors();
    expect(mockReloadPage).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('pageError.wordsKept');
    expect(screen.getByRole('button', { name: 'pageError.retry' })).toBeEnabled();
  });

  it('keeps the screen when a field of the page around it holds words', () => {
    document.body.innerHTML = '<textarea>words not yet stored</textarea>';
    render(<PrivatePageError error={chunkFailure()} reset={jest.fn()} />);
    settleEditors();
    expect(mockReloadPage).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('pageError.wordsKept');
  });

  it('«try again» loads the document anew, because `reset` would meet the same failed request', () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    const reset = jest.fn();
    render(<PrivatePageError error={chunkFailure()} reset={reset} />);
    fireEvent.click(screen.getByRole('button', { name: 'pageError.retry' }));
    expect(mockReloadPage).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
  });

  it('leaves every other failure as it was: nothing reloads by itself and «try again» is `reset`', () => {
    const reset = jest.fn();
    render(<PrivatePageError error={failure()} reset={reset} />);
    settleEditors();
    fireEvent.click(screen.getByRole('button', { name: 'pageError.retry' }));
    expect(mockReloadPage).not.toHaveBeenCalled();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('pageError.wordsKept')).not.toBeInTheDocument();
  });
});

describe('the screen of an app that failed to draw as a whole', () => {
  // The screen draws its own <html>; React warns about one inside the test's container.
  let consoleError: jest.SpyInstance;
  beforeEach(() => { consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
  afterEach(() => consoleError.mockRestore());

  it('offers a step back, a fresh load of the dashboard and the same address again, and reloads nothing by itself', () => {
    jest.useFakeTimers();
    const historyBack = jest.spyOn(window.history, 'back').mockImplementation(() => undefined);
    const reload = jest.fn();
    const location = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { origin: location.origin, pathname: '/sermons/x/structure', search: '', reload } });
    try {
      render(<GlobalError error={failure()} />);
      fireEvent.click(screen.getByRole('button', { name: /pageError.back/ }));
      expect(historyBack).toHaveBeenCalledTimes(1);
      act(() => { jest.advanceTimersByTime(5000); });
      expect(reload).not.toHaveBeenCalled();

      expect(screen.getByRole('link', { name: 'pageError.home' })).toHaveAttribute('href', '/dashboard');
      fireEvent.click(screen.getByRole('button', { name: 'pageError.retry' }));
      expect(reload).toHaveBeenCalledTimes(1);
      expect(lastRuntimeError()).toEqual(expect.objectContaining({ source: 'app-boundary', reactCode: 185 }));
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: location });
      historyBack.mockRestore();
      jest.useRealTimers();
    }
  });

  it('reloads once by itself when the code of the app could not be loaded, not twice in a minute, and not while words are on the way', () => {
    jest.useFakeTimers();
    const reload = jest.fn();
    const location = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { origin: location.origin, pathname: '/dashboard', search: '', reload } });
    try {
      const first = render(<GlobalError error={chunkFailure()} />);
      settleEditors();
      expect(reload).toHaveBeenCalledTimes(1);
      first.unmount();
      render(<GlobalError error={chunkFailure()} />);
      settleEditors();
      expect(reload).toHaveBeenCalledTimes(1);

      sessionStorage.clear();
      holdUnwrittenWork({});
      render(<GlobalError error={chunkFailure()} />);
      settleEditors();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(screen.getAllByRole('status').at(-1)).toHaveTextContent('pageError.wordsKept');
      const attempts = reload.mock.calls.length;
      fireEvent.click(screen.getAllByRole('button', { name: 'pageError.retry' }).at(-1)!);
      expect(reload).toHaveBeenCalledTimes(attempts);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: location });
      jest.useRealTimers();
    }
  });
});

describe('retry after a chunk failed to load', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it.each(['pending', 'failed'])('protects the vanished field on Retry while the device write is %s', async condition => {
    const writes = new LocalWriteback();
    let allowWrite!: () => void;
    const wait = new Promise<void>(resolve => { allowWrite = resolve; });
    let attempt: Promise<void> | undefined;
    let persisted: string | undefined;
    let fail = condition === 'failed';
    function Field() {
      const text = React.useRef('');
      React.useEffect(() => () => {
        const words = text.current;
        attempt = writes.write({ owner: 'preacher', kind: 'manual', id: 'title' }, async () => {
          if (fail) {
            fail = false;
            throw new Error('Could not write');
          }
          await wait;
          persisted = words;
        }).catch(() => undefined);
      }, []);
      return <textarea onChange={event => { text.current = event.target.value; }} />;
    }
    const view = render(<Field />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'words at the last moment' } });
    view.rerender(<PrivatePageError error={chunkFailure()} reset={jest.fn()} />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    if (condition === 'failed') await attempt;
    const retry = () => fireEvent.click(screen.getByRole('button', { name: 'pageError.retry' }));
    retry();
    settleEditors();
    retry();
    expect(mockReloadPage).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('pageError.wordsKept');
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
    allowWrite();
    await writes.retry('preacher');
    expect(persisted).toBe('words at the last moment');
    retry();
    expect(mockReloadPage).toHaveBeenCalledTimes(1);
  });

  it('does not let manual Retry lose the surviving editor, but a read-only copy does not trap the page', () => {
    document.body.innerHTML = '<textarea>Only words still in the header</textarea>';
    render(<PrivatePageError error={chunkFailure()} reset={jest.fn()} />);
    const retry = () => fireEvent.click(screen.getByRole('button', { name: 'pageError.retry' }));
    retry();
    expect(mockReloadPage).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('pageError.wordsKept');
    document.querySelector('textarea')!.readOnly = true;
    retry();
    expect(mockReloadPage).toHaveBeenCalledTimes(1);
  });

  it.each(['private', 'global'])('protects an unmounted draft on %s Retry until the browser accepts its backup', boundary => {
    const previous = window.location;
    const reload = jest.fn();
    const key = draftKey('preacher', 'sermon', 'title');
    if (boundary === 'global') Object.defineProperty(window, 'location', { configurable: true, value: { origin: location.origin, pathname: '/dashboard', search: '', reload } });
    const report = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const write = jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Full'); });
    try {
      expect(saveDraft(key, 'Only remaining words')).toBe(false);
      render(boundary === 'global' ? <GlobalError error={chunkFailure()} /> : <PrivatePageError error={chunkFailure()} reset={jest.fn()} />);
      const attempt = boundary === 'global' ? reload : mockReloadPage;
      const retry = () => fireEvent.click(screen.getByRole('button', { name: 'pageError.retry' }));
      retry();
      settleEditors();
      expect(attempt).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
      expect(screen.getByRole('status')).toHaveTextContent('pageError.wordsKept');
      expect(saveDraft(key, 'Only remaining words')).toBe(true);
      retry();
      expect(attempt).toHaveBeenCalledTimes(1);
    } finally {
      write.mockRestore();
      report.mockRestore();
      clearDraft(key);
      if (boundary === 'global') Object.defineProperty(window, 'location', { configurable: true, value: previous });
    }
  });

  it('counts Retry during the first second so another failure cannot reload the same tab again', () => {
    const view = render(<PrivatePageError error={chunkFailure()} reset={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'pageError.retry' }));
    expect(mockReloadPage).toHaveBeenCalledTimes(1);
    settleEditors();
    view.unmount();
    render(<PrivatePageError error={chunkFailure()} reset={jest.fn()} />);
    settleEditors();
    expect(mockReloadPage).toHaveBeenCalledTimes(1);
  });
});
