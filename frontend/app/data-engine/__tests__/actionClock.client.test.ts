import { createActionClock } from '../actionClock.client';

const serverMs = 1_800_000_000_000;

function fixture() {
  let elapsedMs = 0;
  let wallOffset = 5 * 60 * 60 * 1000;
  let originMs = 1;
  const clock = createActionClock(() => ({ elapsedMs, wallMs: elapsedMs + wallOffset, originMs }), () => 'probe',
    { getItem: () => null, setItem: () => {} });
  return {
    clock,
    advance: (ms: number) => { elapsedMs += ms; },
    jumpWall: (ms: number) => { wallOffset += ms; },
    resetOrigin: () => { originMs++; },
  };
}

it('bounds the action against the existing server read and ignores a fixed device clock offset', () => {
  const { clock, advance } = fixture();
  const probe = clock.begin();
  advance(120);
  probe.receive('owner', serverMs);
  advance(500);
  expect(clock.capture('owner')).toEqual({ earliestMs: serverMs + 497, latestMs: serverMs + 623 });
  expect(clock.capture('another-owner')).toBeUndefined();
});

it.each(['slow request', 'wall jump', 'elapsed origin reset', 'stale sample'])('abstains with a %s', condition => {
  const { clock, advance, jumpWall, resetOrigin } = fixture();
  const probe = clock.begin();
  advance(condition === 'slow request' ? 1600 : 100);
  probe.receive('owner', serverMs);
  if (condition === 'wall jump') jumpWall(-1000);
  if (condition === 'elapsed origin reset') resetOrigin();
  if (condition === 'stale sample') advance(25 * 60 * 60 * 1000);
  expect(clock.capture('owner')).toBeUndefined();
});

it('keeps a more recently sent probe when the first response arrives after it', () => {
  const { clock, advance } = fixture();
  const first = clock.begin();
  advance(200);
  const second = clock.begin();
  advance(100);
  second.receive('owner', serverMs + 200);
  advance(300);
  first.receive('owner', serverMs);
  expect(clock.capture('owner')).toEqual({ earliestMs: serverMs + 497, latestMs: serverMs + 603 });
});

// The page shares one clock: the change feed of a slow collection must not blur a tight estimate.
it('keeps a tight sample when a later, slower answer would widen the estimate', () => {
  const { clock, advance } = fixture();
  const fast = clock.begin();
  advance(100);
  fast.receive('owner', serverMs + 50);
  advance(1000);
  const slow = clock.begin();
  advance(1400);
  slow.receive('owner', serverMs + 1800);
  advance(100);
  const time = clock.capture('owner')!;
  expect(time.latestMs - time.earliestMs).toBeLessThan(200);
  expect(time.earliestMs).toBeLessThanOrEqual(serverMs + 2550);
  expect(time.latestMs).toBeGreaterThanOrEqual(serverMs + 2550);
});

it('takes the slower answer once the tight sample has aged past it', () => {
  const { clock, advance } = fixture();
  const hour = 60 * 60 * 1000;
  const fast = clock.begin();
  advance(100);
  fast.receive('owner', serverMs);
  advance(hour);
  const slow = clock.begin();
  advance(1400);
  slow.receive('owner', serverMs + hour + 800);
  advance(100);
  const time = clock.capture('owner')!;
  expect(time.latestMs - time.earliestMs).toBeLessThan(2000);
});

it('takes any accepted answer when the held sample no longer yields a time', () => {
  const { clock, advance, jumpWall } = fixture();
  const fast = clock.begin();
  advance(100);
  fast.receive('owner', serverMs);
  jumpWall(-60_000);
  const slow = clock.begin();
  advance(1400);
  slow.receive('owner', serverMs + 1500);
  expect(clock.capture('owner')).toEqual(expect.objectContaining({ earliestMs: expect.any(Number) }));
});

describe('cold offline action time', () => {
  const owner = 'owner';
  const ahead = 7 * 60_000;
  const hour = 60 * 60_000;
  const week = 7 * 24 * hour;

  function device() {
    let now = serverMs;
    let offset = ahead;
    let origin = 0;
    let blocked = false;
    let full = false;
    const rows = new Map<string, string>();
    const store = {
      getItem(key: string) {
        if (blocked) throw new Error('Storage is blocked');
        return rows.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        if (blocked || full) throw new Error('Storage is unavailable');
        rows.set(key, value);
      },
    };
    return {
      boot: () => {
        const started = now, boot = ++origin;
        return createActionClock(() => ({ wallMs: now + offset, elapsedMs: now - started, originMs: boot }), () => 'probe', store);
      },
      advance: (ms: number) => { now += ms; },
      moveWall: (ms: number) => { offset += ms; },
      fail: (mode: string) => {
        blocked = mode === 'blocked';
        full = mode === 'full';
        if (mode === 'cleared') rows.clear();
        if (mode === 'corrupted') for (const key of rows.keys()) rows.set(key, '{"offsetMs":');
      },
    };
  }

  it('keeps calibration across cold boots and corrects a device seven minutes ahead', () => {
    const ipad = device();
    const probe = ipad.boot().begin();
    ipad.advance(100);
    probe.receive(owner, serverMs + 50);
    ipad.advance(hour);
    const cold = ipad.boot();
    expect(cold.capture('different-owner')).toBeUndefined();
    const center = serverMs + 100 + hour;
    expect(cold.capture(owner)).toEqual({
      earliestMs: center - 30_052, latestMs: center + 30_052, provisionalOffsetMs: -ahead,
    });
    expect(ipad.boot().capture(owner)).toBeDefined();
  });

  it.each(['too old', 'backwards', 'blocked', 'full', 'corrupted', 'cleared'])(
    'falls back to no time when calibration is %s', condition => {
      const ipad = device();
      const online = ipad.boot();
      online.begin().receive(owner, serverMs);
      ipad.advance(condition === 'too old' ? week + 1 : hour);
      if (condition === 'backwards') {
        expect(ipad.boot().capture(owner)).toBeDefined();
        ipad.moveWall(-1_000);
      }
      ipad.fail(condition);
      expect(ipad.boot().capture(owner)).toBeUndefined();
    },
  );

  it('keeps using the live clock when storage is blocked', () => {
    const ipad = device();
    ipad.fail('blocked');
    const clock = ipad.boot();
    clock.begin().receive(owner, serverMs);
    expect(clock.capture(owner)).toEqual({ earliestMs: serverMs - 2, latestMs: serverMs + 2 });
  });
});
