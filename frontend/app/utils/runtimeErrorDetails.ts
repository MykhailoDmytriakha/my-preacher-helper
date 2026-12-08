/** Public build coordinates and finite categories only. Never retain an error's text or stack. */
export interface RuntimeErrorMetadata {
  errorType?: string;
  asset?: string;
  line?: number;
  column?: number;
  /**
   * The call chain as build coordinates, innermost first: `asset:line:column`, with `app/` before a route's own
   * chunk. One coordinate names where an error was raised — for a React error that is inside React; the chain names
   * who asked for it.
   */
  frames?: string[];
  reactCode?: number;
  planView?: string;
  planSource?: string;
  version?: string;
}

const ERROR_TYPES = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'SecurityError', 'InvalidStateError', 'QuotaExceededError', 'AbortError', 'ChunkLoadError']);
const PLAN_VIEWS = new Set(['editor', 'preaching', 'immersive', 'overlay']);
const PLAN_SOURCES = new Set(['note', 'manual', 'thoughts']);
// Only generated public chunk names, not arbitrary filenames or document paths: a route file's chunk (`page-<hash>.js`),
// a shared one (`1234-<hash>.js`) and one loaded on demand (`1234.<hash>.js`) — the names a production build emits.
const CHUNK_ASSET = /^(?:(?:page|layout|loading|error|global-error|not-found|template|default|main|main-app|webpack|framework|polyfills|[a-f0-9]{1,24})[-.])?[a-f0-9]{6,64}\.js$/i;

const coordinate = (value: unknown): value is number => typeof value === 'number'
  && Number.isInteger(value) && value >= 0 && value <= 10_000_000;

/** How many frames of a chain are kept, and how many of the innermost ones whatever chunk they are in. */
const MAX_FRAMES = 16;
const INNER_FRAMES = 6;
const FRAME = /^(?:app\/)?([^:/]+):(\d{1,8}):(\d{1,8})$/;
const safeFrame = (value: unknown): value is string => {
  const parts = typeof value === 'string' ? FRAME.exec(value) : null;
  return Boolean(parts && CHUNK_ASSET.test(parts[1]) && coordinate(Number(parts[2])) && coordinate(Number(parts[3])));
};

/** Also used when reading stored events: persisted or caller-supplied fields are untrusted. */
export function safeRuntimeErrorMetadata(input: RuntimeErrorMetadata): RuntimeErrorMetadata {
  const result: RuntimeErrorMetadata = {};
  if (typeof input.errorType === 'string' && ERROR_TYPES.has(input.errorType)) result.errorType = input.errorType;
  if (typeof input.asset === 'string' && CHUNK_ASSET.test(input.asset)) result.asset = input.asset;
  if (coordinate(input.line)) result.line = input.line;
  if (coordinate(input.column)) result.column = input.column;
  if (Array.isArray(input.frames)) {
    const frames = input.frames.filter(safeFrame).slice(0, MAX_FRAMES);
    if (frames.length) result.frames = frames;
  }
  if (coordinate(input.reactCode) && input.reactCode > 0 && input.reactCode < 10000) result.reactCode = input.reactCode;
  if (typeof input.planView === 'string' && PLAN_VIEWS.has(input.planView)) result.planView = input.planView;
  if (typeof input.planSource === 'string' && PLAN_SOURCES.has(input.planSource)) result.planSource = input.planSource;
  if (typeof input.version === 'string' && /^(?:dev|[a-f0-9]{7,40})$/i.test(input.version)) result.version = input.version;
  return result;
}

interface ErrorInput {
  message?: string;
  error?: unknown;
  filename?: string;
  lineno?: number;
  colno?: number;
}

function publicLocation(filename: string, origin: string, line?: number, column?: number) {
  try {
    const url = new URL(filename, origin);
    const asset = url.pathname.split('/').pop() ?? '';
    if (url.origin !== origin || !url.pathname.startsWith('/_next/static/chunks/') || !CHUNK_ASSET.test(asset)) return null;
    return { asset, line, column, app: url.pathname.includes('/chunks/app/') };
  } catch {
    return null;
  }
}

/**
 * A stack is read line by line, each from its end: `…<address>:<line>:<column>`, in brackets or not. The address runs
 * back to its `http`, not to the first bracket — a route's own chunk lives under folders named `(pages)/(private)`,
 * and a reading that stopped at `)` lost every frame of the page itself (the owner's report of 2026-12-08 named
 * React alone).
 *
 * Only lines that are frames are read. Chrome writes the error's words first and then `at …` lines, so there only
 * `at` lines count; Safari and Firefox write frames alone, `name@address`. The words of an error never reach the
 * result either way, but a line of them must not pass for a frame. The reading is bounded per line and in frames,
 * never by where the stack begins: Chrome puts the error's words first, and long words must not cost the frames.
 */
const COORDINATES = /:(\d{1,8}):(\d{1,8})\)?$/;
const MAX_FRAME_LINES = 200;
const MAX_LINE_CHARS = 1_500;

type PublicFrame = NonNullable<ReturnType<typeof publicLocation>>;

function frameOf(line: string, origin: string): PublicFrame | null {
  const end = COORDINATES.exec(line);
  if (!end) return null;
  const head = line.slice(0, end.index);
  const start = Math.max(head.lastIndexOf('https://'), head.lastIndexOf('http://'));
  return start < 0 ? null : publicLocation(head.slice(start), origin, Number(end[1]), Number(end[2]));
}

function stackFrames(stack: string, origin: string): PublicFrame[] {
  const lines = stack.split('\n').filter(line => line.length <= MAX_LINE_CHARS).map(line => line.trim());
  const chrome = lines.some(line => line.startsWith('at '));
  return lines
    .filter(line => (chrome ? line.startsWith('at ') : line.includes('@') || /^https?:\/\//.test(line)))
    .slice(0, MAX_FRAME_LINES)
    .flatMap(line => {
      const found = frameOf(line, origin);
      return found ? [found] : [];
    });
}

/**
 * The frames worth keeping of a long chain: the innermost few, then only those outside the chunk the error was raised
 * in. React raises its own errors deep inside its chunk, and the caller is the first frame that is not React's.
 */
function callChain(frames: PublicFrame[]): string[] {
  const kept: string[] = [];
  const raisedIn = frames[0]?.asset;
  let previous = '';
  for (const [index, frame] of frames.entries()) {
    if (!coordinate(frame.line) || !coordinate(frame.column)) continue;
    const text = `${frame.app ? 'app/' : ''}${frame.asset}:${frame.line}:${frame.column}`;
    if (text === previous) continue;
    previous = text;
    if (index >= INNER_FRAMES && frame.asset === raisedIn) continue;
    kept.push(text);
    if (kept.length === MAX_FRAMES) break;
  }
  return kept;
}

/** Classify in memory, retaining only safe coordinates that can identify the deployed code. */
export function runtimeErrorDetails(
  input: ErrorInput,
  location: Pick<Location, 'origin' | 'pathname' | 'search'>,
  version: string,
): RuntimeErrorMetadata & { code: string; route: string } {
  const error = input.error && typeof input.error === 'object'
    ? input.error as { name?: unknown; message?: unknown; stack?: unknown } : null;
  const message = input.message ?? (typeof error?.message === 'string' ? error.message : '');
  const metadata: RuntimeErrorMetadata = { version };
  if (typeof error?.name === 'string') metadata.errorType = error.name;
  const reactCode = /Minified React error #(\d{1,4})\b/.exec(message);
  if (reactCode) metadata.reactCode = Number(reactCode[1]);

  const frames = typeof error?.stack === 'string' ? stackFrames(error.stack, location.origin) : [];
  const source = frames.find(frame => frame.app) ?? frames[0]
    ?? (input.filename ? publicLocation(input.filename, location.origin, input.lineno, input.colno) : null);
  if (source) Object.assign(metadata, { asset: source.asset, line: source.line, column: source.column });
  metadata.frames = callChain(frames);

  if (/\/plan(?:\/manual)?$/.test(location.pathname)) {
    const query = new URLSearchParams(location.search);
    metadata.planView = PLAN_VIEWS.has(query.get('planView') ?? '') ? query.get('planView')! : 'editor';
    metadata.planSource = query.get('source') === 'note' ? 'note' : location.pathname.endsWith('/manual') ? 'manual' : 'thoughts';
  }
  return {
    code: /chunk|dynamically imported module|importing a module script failed/i.test(message) ? 'chunk-load' : 'javascript',
    route: location.pathname,
    ...safeRuntimeErrorMetadata(metadata),
  };
}
