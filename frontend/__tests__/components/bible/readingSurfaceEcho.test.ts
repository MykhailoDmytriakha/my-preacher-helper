import { carriedOn, echoedPosition, GLIDE_MS, readingSurface, SCROLL_ECHO_MS } from '@/components/bible/readingSurface';

// BUG-20261107-ipad-safari-arrival-drifts-under-late-text, traced in the iPad simulator's Safari: the reader set the pane to 5531,
// Safari reported 5407 — where the reader had put it before — 10 ms later and 5531 again 22 ms after; taken for the person's
// scroll, the report let the verse go, and the comments drawn above it later pushed it 80 px down.
describe('a reported position the browser echoes back', () => {
  const hold = { scrollY: 5531, earlier: [0, 5407], input: false, at: 1000 };
  const soon = 1010;

  it('is a position the reader set before, reported in the moment after it moved the page, with no input from the person', () => {
    expect(echoedPosition(5407, hold, soon)).toBe(true);
    expect(echoedPosition(0.4, hold, soon)).toBe(true);
  });

  it('is not the position the reader set last', () => {
    expect(echoedPosition(5531, hold, soon)).toBe(false);
  });

  it('is not a position the reader never set', () => {
    expect(echoedPosition(5300, hold, soon)).toBe(false);
  });

  it('is not one after the person touched, scrolled, pressed or typed — even back to where the page stood (Home)', () => {
    expect(echoedPosition(0, { ...hold, input: true }, soon)).toBe(false);
    expect(echoedPosition(5407, { ...hold, input: true }, soon)).toBe(false);
  });

  // Codex review: a move back long after — find in page, which scrolls with no input on the page — is no echo.
  it('is not one reported after the moment has passed', () => {
    expect(echoedPosition(5407, hold, hold.at + SCROLL_ECHO_MS)).toBe(false);
  });
});

// BUG-20261219-found-column-jumps, traced in Chrome: the text thrown up, a verse pressed while it glided — the jump put the pane
// at 3407, and the fling went on from there: 3355, 3304, 3256 … 2900, seven verses away.
describe('a jump carried on by the throw it was made in', () => {
  const hold = { scrollY: 3407, glidesUntil: 1000 + GLIDE_MS, input: false, at: 1000 };
  const soon = 1070;

  it('is a move off the place, right after a jump made while the text still glided, with no new input', () => {
    expect(carriedOn(3355, hold, soon)).toBe(true);
    expect(carriedOn(3407.4, hold, soon)).toBe(false);
  });

  it('is not a move after the person touched the text again', () => {
    expect(carriedOn(3355, { ...hold, input: true }, soon)).toBe(false);
  });

  it('is not a move after a jump from a text at rest, nor one that comes when the moment has passed', () => {
    expect(carriedOn(3355, { ...hold, glidesUntil: 0 }, soon)).toBe(false);
    expect(carriedOn(3355, hold, hold.at + SCROLL_ECHO_MS)).toBe(false);
  });

  // Codex review: put back again and again, a move that is nobody's glide would never win.
  it('is not one once no throw can still glide, however closely the moves follow each other', () => {
    const long = 1000 + GLIDE_MS;
    expect(carriedOn(3355, { ...hold, at: long - 20 }, long - 10)).toBe(true);
    expect(carriedOn(3355, { ...hold, at: long - 10 }, long)).toBe(false);
  });
});

describe('the pane\'s own glide ended', () => {
  const frames: FrameRequestCallback[] = [];
  const nextFrame = () => frames.splice(0).forEach((run) => run(0));
  beforeEach(() => {
    frames.length = 0;
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => frames.push(run));
  });
  afterEach(() => jest.restoreAllMocks());
  const paneOf = (offsetWidth: number, clientWidth: number) => {
    const pane = document.createElement('div');
    Object.defineProperties(pane, { offsetWidth: { value: offsetWidth }, clientWidth: { value: clientWidth } });
    return pane;
  };

  // Safari keeps a pane a scroller, and its glide, while either axis scrolls: both are hidden, until the pane was drawn once so.
  it('hides both axes until a frame was drawn without a scroller, and gives them back', () => {
    const pane = paneOf(680, 680);
    readingSurface(pane).stopGlide();
    expect(pane.style.overflow).toBe('hidden');
    nextFrame();
    expect(pane.style.overflow).toBe('hidden');
    nextFrame();
    expect(pane.style.overflow).toBe('');
  });

  // The window of an ordinary page ends its glide at the press; the Bible's, in its frame, is not the one pressed.
  it('holds the window itself only where the Bible stands beside a page', () => {
    const root = document.documentElement;
    Object.defineProperty(root, 'clientWidth', { configurable: true, value: window.innerWidth });
    readingSurface(null).stopGlide();
    expect(root.style.overflow).toBe('');
    root.setAttribute('data-inside-beside', '');
    readingSurface(null).stopGlide();
    expect(root.style.overflow).toBe('hidden');
    nextFrame();
    nextFrame();
    expect(root.style.overflow).toBe('');
    root.removeAttribute('data-inside-beside');
    Reflect.deleteProperty(root, 'clientWidth');
  });

  it('leaves a pane whose scrollbar takes room: without it the lines would wrap anew', () => {
    const pane = paneOf(680, 665);
    readingSurface(pane).stopGlide();
    expect(pane.style.overflow).toBe('');
    expect(frames).toHaveLength(0);
  });
});
