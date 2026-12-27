import { installLocalMirror, type LocalMirror, type MirrorCopy, type MirrorRecord } from '@/utils/localMirror.client';

/** The database as the browser keeps it, over the lives of the pages. */
function database(): MirrorCopy & { held: Map<string, MirrorRecord> } {
  const held = new Map<string, MirrorRecord>();
  return {
    held,
    read: async () => new Map(held),
    write: async (records) => records.forEach((record, key) => { if ((held.get(key)?.at ?? -1) < record.at) held.set(key, record); }),
  };
}
let mirror: LocalMirror | null = null;
const native = { set: Storage.prototype.setItem, get: Storage.prototype.getItem, remove: Storage.prototype.removeItem };
const open = async (copy: MirrorCopy) => {
  mirror?.uninstall();
  mirror = installLocalMirror(copy);
  const found = await mirror.settled;
  await mirror.flush();
  return found;
};
const leave = async () => {
  await mirror?.flush();
  mirror?.uninstall();
  mirror = null;
};
/** Everything the storage holds, as Safari may bring it back later. */
const snapshot = () => Object.fromEntries(Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at) as string).map((key) => [key, localStorage.getItem(key) as string]));
const rollBack = (to: Record<string, string>) => {
  localStorage.clear();
  Object.entries(to).forEach(([key, value]) => native.set.call(localStorage, key, value));
};

beforeEach(() => localStorage.clear());
afterEach(() => { mirror?.uninstall(); mirror = null; });

it('puts back what a rolled-back storage forgot: the later value, the new record, the removal', async () => {
  const copy = database();
  localStorage.setItem('trail', '["Gen 1:1"]');
  localStorage.setItem('draft', 'old words');
  expect(await open(copy)).toBe('first');
  await leave();
  const old = snapshot();
  expect(await open(copy)).toBe('whole');
  localStorage.setItem('trail', '["Gen 1:1","Luke 2:6"]');
  localStorage.setItem('side', 'left');
  localStorage.removeItem('draft');
  await leave();
  rollBack(old);
  expect(await open(copy)).toBe('rolled-back');
  expect(localStorage.getItem('trail')).toBe('["Gen 1:1","Luke 2:6"]');
  expect(localStorage.getItem('side')).toBe('left');
  expect(localStorage.getItem('draft')).toBeNull();
});

it('puts back everything an emptied storage held, and is whole the next time', async () => {
  const copy = database();
  await open(copy);
  localStorage.setItem('trail', 'long');
  localStorage.setItem('draft', 'words');
  await leave();
  rollBack({});
  expect(await open(copy)).toBe('lost');
  expect(localStorage.getItem('trail')).toBe('long');
  expect(localStorage.getItem('draft')).toBe('words');
  await leave();
  expect(await open(copy)).toBe('whole');
});

it('never puts an older copy over a storage that is not behind', async () => {
  const copy = database();
  await open(copy);
  localStorage.setItem('trail', 'one');
  await leave();
  // A page of an earlier version, and one killed before its copy was written.
  native.set.call(localStorage, 'trail', 'two');
  localStorage.removeItem('gone');
  expect(await open(copy)).toBe('whole');
  expect(localStorage.getItem('trail')).toBe('two');
  await leave();
  expect(copy.held.get('trail')?.text).toBe('two');
});

it('does not bring back a record removed by a page that kept no copy', async () => {
  const copy = database();
  localStorage.setItem('sent', 'write');
  await open(copy);
  await leave();
  localStorage.removeItem('sent');
  expect(await open(copy)).toBe('whole');
  expect(localStorage.getItem('sent')).toBeNull();
  expect(copy.held.get('sent')?.text).toBeNull();
});

it('keeps what the page itself wrote before the copy answered, and only that', async () => {
  const copy = database();
  await open(copy);
  localStorage.setItem('trail', 'before');
  localStorage.setItem('side', 'left');
  await leave();
  rollBack({});
  mirror = installLocalMirror(copy);
  mirror.draw();
  localStorage.setItem('trail', 'typed at once');
  expect(await mirror.settled).toBe('lost');
  expect(localStorage.getItem('trail')).toBe('typed at once');
  expect(localStorage.getItem('side')).toBe('left');
  await mirror.flush();
  expect(copy.held.get('trail')?.text).toBe('typed at once');
});

it('does not undo another tab that writes while this one opens', async () => {
  const copy = database();
  await open(copy);
  await leave();
  const read = copy.read;
  copy.read = async () => {
    // The other tab: its write is signed in the storage, its copy is one write behind.
    copy.held.set('trail', { text: 'first', at: 9_000_000_000_001 });
    native.set.call(localStorage, 'trail', 'second');
    native.set.call(localStorage, 'device:written', '9000000000002');
    return read();
  };
  expect(await open(copy)).toBe('whole');
  expect(localStorage.getItem('trail')).toBe('second');
});

it('a database that does not answer changes nothing, and the next opening does not take the storage for a lost one', async () => {
  const copy = database();
  await open(copy);
  localStorage.setItem('trail', 'one');
  await leave();
  expect(await open({ ...copy, read: () => Promise.reject(new Error('silent')) })).toBe('silent');
  localStorage.setItem('trail', 'two');
  await leave();
  expect(await open(copy)).toBe('whole');
  expect(localStorage.getItem('trail')).toBe('two');
});

it('leaves alone what the libraries keep for the open tabs, and tells the page what came back', async () => {
  const copy = database();
  await open(copy);
  localStorage.setItem('firestore_clients_x', 'tab');
  localStorage.setItem('side', 'left');
  await leave();
  expect(copy.held.has('firestore_clients_x')).toBe(false);
  rollBack({});
  const heard = jest.fn();
  window.addEventListener('storage', heard);
  await open(copy);
  window.removeEventListener('storage', heard);
  expect(heard).toHaveBeenCalledTimes(1);
  const [event] = heard.mock.calls[0] as [StorageEvent];
  expect([event.key, event.newValue]).toEqual(['side', 'left']);
  expect(event.storageArea).toBe(localStorage);
});

describe('a storage that takes a write back without a word', () => {
  /** Safari on the owner's iPad: `setItem` returns, the value reads back, and later the old record is there again. */
  const takeBack = (old: Record<string, string>) => {
    const storage = localStorage as unknown as Record<string, string>;
    Object.keys(localStorage).forEach((key) => { delete storage[key]; });
    Object.entries(old).forEach(([key, value]) => { storage[key] = value; });
  };
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

  it('is seen within moments, and from then on the page reads what it wrote', async () => {
    const copy = database();
    localStorage.setItem('trail', 'old');
    localStorage.setItem('sent', 'write');
    const old = snapshot();
    await open(copy);
    expect(mirror?.refusing()).toBe(false);
    localStorage.setItem('trail', 'new');
    localStorage.setItem('draft', 'words');
    localStorage.removeItem('sent');
    takeBack(old);
    await wait(1300);
    expect(mirror?.refusing()).toBe(true);
    expect([localStorage.getItem('trail'), localStorage.getItem('draft'), localStorage.getItem('sent')]).toEqual(['new', 'words', null]);
    const keys = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at));
    expect(keys.sort()).toEqual(expect.arrayContaining(['draft', 'trail']));
    expect(keys).not.toContain('sent');
    localStorage.setItem('trail', 'newer');
    takeBack(old);
    expect(localStorage.getItem('trail')).toBe('newer');
    await leave();
    // Every opening finds the same old storage.
    expect(await open(copy)).toBe('lost');
    takeBack(old);
    expect([localStorage.getItem('trail'), localStorage.getItem('draft'), localStorage.getItem('sent')]).toEqual(['newer', 'words', null]);
  });

  it('is whole again at the next opening once it holds', async () => {
    const copy = database();
    await open(copy);
    localStorage.setItem('trail', 'new');
    await leave();
    takeBack({});
    expect(await open(copy)).toBe('lost');
    localStorage.setItem('trail', 'newest');
    await leave();
    expect(await open(copy)).toBe('whole');
    expect(mirror?.refusing()).toBe(false);
    expect(localStorage.getItem('trail')).toBe('newest');
  });

  it('leaves the sign-in and the tab’s own storage alone', async () => {
    const copy = database();
    await open(copy);
    localStorage.setItem('side', 'left');
    await leave();
    takeBack({ 'firebase:authUser:x': 'me' });
    await open(copy);
    expect(localStorage.getItem('firebase:authUser:x')).toBe('me');
    localStorage.setItem('firebase:authUser:x', 'token');
    expect(localStorage.getItem('firebase:authUser:x')).toBe('token');
    sessionStorage.setItem('side', 'tab');
    expect(sessionStorage.getItem('side')).toBe('tab');
    expect(sessionStorage.length).toBe(1);
  });
});

it('gives back what the app’s own start wrote a default over', async () => {
  const copy = database();
  await open(copy);
  localStorage.setItem('scale', '1.4');
  await leave();
  rollBack({});
  mirror = installLocalMirror(copy);
  localStorage.setItem('scale', '1');
  expect(await mirror.settled).toBe('lost');
  expect(localStorage.getItem('scale')).toBe('1.4');
});

it('copies a removal at once: a sent write does not come back with an old storage', async () => {
  const copy = database();
  await open(copy);
  localStorage.setItem('outbox', 'write');
  await mirror?.flush();
  const old = snapshot();
  localStorage.removeItem('outbox');
  await Promise.resolve();
  expect(copy.held.get('outbox')?.text).toBeNull();
  mirror?.uninstall();
  mirror = null;
  rollBack(old);
  await open(copy);
  expect(localStorage.getItem('outbox')).toBeNull();
});

it('does not take a record it had no room to put back for one the person removed', async () => {
  const copy = database();
  await open(copy);
  localStorage.setItem('draft', 'long words');
  await leave();
  rollBack({});
  Storage.prototype.setItem = function full(this: Storage, key: string, value: string) {
    if (key === 'draft') throw new DOMException('full', 'QuotaExceededError');
    native.set.call(this, key, value);
  };
  try {
    expect(await open(copy)).toBe('lost');
    expect(localStorage.getItem('draft')).toBe('long words');
    localStorage.setItem('side', 'left');
    await leave();
  } finally {
    Storage.prototype.setItem = native.set;
  }
  expect(await open(copy)).toBe('lost');
  expect(localStorage.getItem('draft')).toBe('long words');
});

it('a write kept back while opening does not go over another window’s later one', async () => {
  const copy = database();
  await open(copy);
  await leave();
  const read = copy.read;
  copy.read = async () => {
    mirror?.draw();
    copy.held.set('side', { text: 'right', at: 9_000_000_000_001 });
    native.set.call(localStorage, 'side', 'right');
    native.set.call(localStorage, 'device:written', '9000000000001');
    return read();
  };
  mirror = installLocalMirror({ ...copy, read: async () => { await Promise.resolve(); return copy.read(); } });
  localStorage.setItem('side', 'left');
  await mirror.settled;
  await mirror.flush();
  expect(localStorage.getItem('side')).toBe('right');
  expect(copy.held.get('side')?.text).toBe('right');
});

describe('what a second reader found', () => {
  const raw = localStorage as unknown as Record<string, string>;
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

  it('a removal of a record the storage has already taken back reaches the copy', async () => {
    const copy = database();
    await open(copy);
    localStorage.setItem('outbox', 'write');
    await mirror?.flush();
    delete raw.outbox;
    localStorage.removeItem('outbox');
    await Promise.resolve();
    expect(copy.held.get('outbox')?.text).toBeNull();
  });

  it('a start-up write does not go over one another window made while the database was read', async () => {
    const copy = database();
    localStorage.setItem('side', 'centre');
    await open(copy);
    await leave();
    const seen = await copy.read();
    mirror = installLocalMirror({ ...copy, read: async () => {
      mirror?.draw();
      await Promise.resolve();
      const at = Date.now() + 5000;
      native.set.call(localStorage, 'side', 'right');
      native.set.call(localStorage, 'device:written', String(at));
      copy.held.set('side', { text: 'right', at });
      return seen;
    } });
    localStorage.setItem('side', 'left');
    await mirror.settled;
    await mirror.flush();
    expect(localStorage.getItem('side')).toBe('right');
    expect(copy.held.get('side')?.text).toBe('right');
  });

  it('a default written at start does not reach the copy as the page is hidden before the database answers', async () => {
    const copy = database();
    await open(copy);
    localStorage.setItem('scale', '1.4');
    await leave();
    rollBack({});
    mirror = installLocalMirror({ ...copy, read: () => new Promise(() => undefined) });
    localStorage.setItem('scale', '1');
    window.dispatchEvent(new Event('pagehide'));
    await wait(20);
    expect(copy.held.get('scale')?.text).toBe('1.4');
  });

  it('a write late in the watch is watched as long as any', async () => {
    const copy = database();
    await open(copy);
    localStorage.setItem('trail', 'one');
    await wait(1000);
    const before = snapshot();
    localStorage.setItem('trail', 'two');
    await wait(400);
    Object.keys(before).forEach((key) => { raw[key] = before[key]; });
    await wait(900);
    expect(mirror?.refusing()).toBe(true);
    expect(localStorage.getItem('trail')).toBe('two');
  });

  it('forgets a removal once nothing can bring the record back', async () => {
    const copy = database();
    const dropped: string[] = [];
    copy.held.set('sent', { text: null, at: Date.now() - 2 * 24 * 60 * 60 * 1000 });
    copy.held.set('fresh', { text: null, at: Date.now() - 1000 });
    await open({ ...copy, drop: async (keys) => { dropped.push(...keys); } });
    expect(dropped).toEqual(['sent']);
  });
});

describe('what the last reader found', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('a storage that holds again is read again: what a window of an earlier version sent does not come back', async () => {
    const copy = database();
    await open(copy);
    const old = snapshot();
    localStorage.setItem('queue', 'one letter');
    await leave();
    rollBack(old);
    expect(await open(copy)).toBe('rolled-back');
    expect(mirror?.refusing()).toBe(true);
    await jest.advanceTimersByTimeAsync(1300);
    expect(mirror?.refusing()).toBe(false);
    // The earlier version sends the letter, takes it out and tells nobody.
    native.remove.call(localStorage, 'queue');
    localStorage.setItem('side', 'left');
    expect(native.get.call(localStorage, 'queue')).toBeNull();
    expect(localStorage.getItem('queue')).toBeNull();
  });

  it('a storage that goes on losing is not read again', async () => {
    const copy = database();
    await open(copy);
    const old = snapshot();
    localStorage.setItem('trail', 'long');
    await leave();
    rollBack(old);
    await open(copy);
    // Safari takes it back again, past the page.
    native.remove.call(localStorage, 'trail');
    native.set.call(localStorage, 'device:written', old['device:written'] ?? '0');
    await jest.advanceTimersByTimeAsync(1300);
    expect(mirror?.refusing()).toBe(true);
    expect(localStorage.getItem('trail')).toBe('long');
  });

  it('what is written while the database is still silent goes there, once each, and only as the person’s', async () => {
    const copy = database();
    let answer = () => undefined as void;
    const slow: MirrorCopy = { read: () => new Promise((resolve) => { answer = () => resolve(new Map(copy.held)); }), write: jest.fn(copy.write) };
    mirror = installLocalMirror(slow);
    localStorage.setItem('default', 'made by the app');
    await jest.advanceTimersByTimeAsync(200);
    expect(slow.write).not.toHaveBeenCalled();
    mirror.draw();
    localStorage.setItem('draft', 'a word');
    await jest.advanceTimersByTimeAsync(200);
    expect(copy.held.get('draft')?.text).toBe('a word');
    localStorage.setItem('draft', 'a word more');
    await jest.advanceTimersByTimeAsync(200);
    expect(copy.held.get('draft')?.text).toBe('a word more');
    expect(jest.mocked(slow.write).mock.calls[1][0].size).toBe(1);
    answer();
    await mirror.settled;
    await mirror.flush();
    expect(localStorage.getItem('draft')).toBe('a word more');
    expect(copy.held.get('draft')?.text).toBe('a word more');
  });

  it('a default of the app’s own start is not sent as the person’s once the pages are drawn without the answer', async () => {
    const copy = database();
    await open(copy);
    const old = snapshot();
    localStorage.setItem('side', 'left');
    await leave();
    rollBack(old);
    let answer = () => undefined as void;
    const slow: MirrorCopy = { read: () => new Promise((resolve) => { const held = new Map(copy.held); answer = () => resolve(held); }), write: copy.write };
    mirror = installLocalMirror(slow);
    localStorage.setItem('side', 'right');
    mirror.draw();
    await mirror.flush();
    expect(copy.held.get('side')?.text).toBe('left');
    answer();
    await mirror.settled;
    await mirror.flush();
    expect(localStorage.getItem('side')).toBe('left');
    expect(copy.held.get('side')?.text).toBe('left');
  });

  it('a full storage says so, as it did', async () => {
    const copy = database();
    await open(copy);
    mirror?.uninstall();
    const proto = Storage.prototype;
    const set = proto.setItem;
    proto.setItem = function setItem() { throw new DOMException('full', 'QuotaExceededError'); };
    try {
      mirror = installLocalMirror(copy);
      await mirror.settled;
      expect(() => localStorage.setItem('draft', 'words')).toThrow();
      expect(localStorage.getItem('draft')).toBeNull();
    } finally {
      mirror?.uninstall();
      mirror = null;
      proto.setItem = set;
    }
  });

  it('a record there was no room to put back is not taken for a removed one after another window has signed', async () => {
    const copy = database();
    await open(copy);
    const old = snapshot();
    const words = 'a sermon draft longer than the room left';
    localStorage.setItem('draft', words);
    await leave();
    rollBack(old);
    const proto = Storage.prototype;
    const set = proto.setItem;
    let full = true;
    proto.setItem = function setItem(this: Storage, key: string, value: string) {
      if (full && value.length > 20) throw new DOMException('full', 'QuotaExceededError');
      set.call(this, key, value);
    };
    try {
      mirror = installLocalMirror(copy);
      await mirror.settled;
      expect(localStorage.getItem('draft')).toBe(words);
      mirror.uninstall();
      // Another window, open through all of it, writes a short record and signs it.
      set.call(localStorage, 'side', 'left');
      set.call(localStorage, 'device:written', String(Date.now() + 5000));
      full = false;
      mirror = installLocalMirror(copy);
      await mirror.settled;
      await mirror.flush();
      expect(native.get.call(localStorage, 'draft')).toBe(words);
      expect(copy.held.get('draft')?.text).toBe(words);
      expect(localStorage.getItem('side')).toBe('left');
      expect(native.get.call(localStorage, 'device:short')).toBeNull();
    } finally {
      mirror?.uninstall();
      mirror = null;
      proto.setItem = set;
    }
  });
});

// Codex review, 2026-12-27: the mark spoke only for a record that is missing, and the older draft in its place passed for the true one.
describe('a storage with no room for a record it had', () => {
  const words = 'the newest words of a sermon draft, longer than the room there is';
  /** Refuses what does not fit, as a browser does; `room` — for the value of one record. */
  const withRoom = async (room: { is: number }, work: (copy: ReturnType<typeof database>) => Promise<void>) => {
    const copy = database();
    await open(copy);
    localStorage.setItem('draft', 'old words');
    localStorage.setItem('note', 'as it was');
    await leave();
    const old = snapshot();
    await open(copy);
    localStorage.setItem('draft', words);
    await leave();
    rollBack(old);
    Storage.prototype.setItem = function setItem(this: Storage, key: string, value: string) {
      if (value.length > room.is) throw new DOMException('full', 'QuotaExceededError');
      native.set.call(this, key, value);
    };
    try {
      await work(copy);
    } finally {
      mirror?.uninstall();
      mirror = null;
      Storage.prototype.setItem = native.set;
    }
  };
  const otherWindowSigns = () => {
    native.set.call(localStorage, 'side', 'left');
    native.set.call(localStorage, 'device:written', String(Date.now() + 5000));
  };

  it('does not take the older one in its place for the true one after another window has signed', async () => {
    const room = { is: 30 };
    await withRoom(room, async (copy) => {
      await open(copy);
      expect(localStorage.getItem('draft')).toBe(words);
      expect(native.get.call(localStorage, 'draft')).toBeNull();
      expect(native.get.call(localStorage, 'device:short')).toBe('1');
      await leave();
      otherWindowSigns();
      room.is = Infinity;
      await open(copy);
      expect(native.get.call(localStorage, 'draft')).toBe(words);
      expect(copy.held.get('draft')?.text).toBe(words);
      expect(localStorage.getItem('side')).toBe('left');
      expect(native.get.call(localStorage, 'device:short')).toBeNull();
    });
  });

  it('while the mark stands, an edit made in the storage and not copied yet is not undone', async () => {
    const room = { is: 30 };
    await withRoom(room, async (copy) => {
      await open(copy);
      await leave();
      // Another window writes and is killed before its copy.
      native.set.call(localStorage, 'note', 'as it is');
      room.is = Infinity;
      await open(copy);
      expect(localStorage.getItem('note')).toBe('as it is');
      expect(localStorage.getItem('draft')).toBe(words);
    });
  });

  it('with room for nothing the number gives its place to the mark', async () => {
    const copy = database();
    await open(copy);
    localStorage.setItem('draft', 'old words');
    await leave();
    const old = snapshot();
    await open(copy);
    localStorage.setItem('draft', words);
    await leave();
    rollBack(old);
    // The whole storage has this many characters.
    let all = Object.entries(old).reduce((sum, [key, value]) => sum + key.length + value.length, 0);
    Storage.prototype.setItem = function setItem(this: Storage, key: string, value: string) {
      // Asked past the page, which now reads its own copy.
      const held = ['draft', 'note', 'side', 'device:written', 'device:short'].filter((name) => name !== key)
        .reduce((sum, name) => { const text = native.get.call(localStorage, name); return text === null ? sum : sum + name.length + text.length; }, 0);
      if (this === localStorage && held + key.length + value.length > all) throw new DOMException('full', 'QuotaExceededError');
      native.set.call(this, key, value);
    };
    try {
      native.remove.call(localStorage, 'draft');
      all -= 'draft'.length + 'old words'.length;
      await open(copy);
      expect(localStorage.getItem('draft')).toBe(words);
      expect(native.get.call(localStorage, 'device:short')).toBe('1');
      // It goes to the copy at once: another window opened now would go by it.
      all += 'note'.length;
      localStorage.setItem('note', '');
      expect(copy.held.get('note')?.text).toBe('');
      await leave();
      expect(copy.held.get('draft')?.text).toBe(words);
      Storage.prototype.setItem = native.set;
      otherWindowSigns();
      await open(copy);
      expect(native.get.call(localStorage, 'draft')).toBe(words);
      expect(copy.held.get('draft')?.text).toBe(words);
    } finally {
      mirror?.uninstall();
      mirror = null;
      Storage.prototype.setItem = native.set;
    }
  });

  it('what the person writes over it, or removes, meanwhile stands', async () => {
    let room = { is: 30 };
    await withRoom(room, async (copy) => {
      await open(copy);
      localStorage.setItem('draft', 'written anew');
      await leave();
      room.is = Infinity;
      await open(copy);
      expect(localStorage.getItem('draft')).toBe('written anew');
      expect(copy.held.get('draft')?.text).toBe('written anew');
    });
    await withRoom(room = { is: 30 }, async (copy) => {
      await open(copy);
      await leave();
      // A window that opened later reads the storage, where the record is missing, and discards it all the same.
      room.is = 30;
      await open(copy);
      localStorage.removeItem('draft');
      await leave();
      room.is = Infinity;
      await open(copy);
      expect(localStorage.getItem('draft')).toBeNull();
    });
  });
});

// The Bible beside a page is a second window of the app. Safari took back what one of them had written; the other, which had not noticed,
// signed the storage with a later number, and the record passed for one the person had removed (178 of 12 000 random stories, 2026-12-27).
it('remembers what another window wrote: taken back by Safari, it is not signed away by this one', async () => {
  let hear: (event: { data: unknown }) => void = () => undefined;
  class Channel {
    postMessage() { /* The other window is this test. */ }
    addEventListener(_type: string, listener: typeof hear) { hear = listener; }
    close() { /* Nothing is held. */ }
  }
  Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, value: Channel });
  try {
    const copy = database();
    await open(copy);
    localStorage.setItem('side', 'left');
    await mirror?.flush();
    const before = snapshot();
    // The other window writes, signs, copies and says so.
    const at = Date.now() + 1000;
    native.set.call(localStorage, 'draft', 'words');
    native.set.call(localStorage, 'device:written', String(at));
    copy.held.set('draft', { text: 'words', at });
    hear({ data: { key: 'draft', record: { text: 'words', at }, refusing: false, signed: at } });
    // Past the page, as Safari does it.
    native.remove.call(localStorage, 'draft');
    Object.entries(before).forEach(([key, value]) => native.set.call(localStorage, key, value));
    localStorage.setItem('side', 'right');
    expect(localStorage.getItem('draft')).toBe('words');
    await leave();
    await open(copy);
    expect(localStorage.getItem('draft')).toBe('words');
    expect(copy.held.get('draft')?.text).toBe('words');
    expect(localStorage.getItem('side')).toBe('right');
  } finally {
    Reflect.deleteProperty(globalThis, 'BroadcastChannel');
  }
});
