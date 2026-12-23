import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { NoteReceiptRefresh } from '../noteReceiptRefresh';
import { commitProjectionKey, commitSnapshotKey } from '../retention.client';

import type { DocumentData } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'studyNotes', id: 'reconnected' };

async function queueNote(count = 7, withList = false) {
  const h = documentEngineHarness({ resource,
    value: { userId: 'owner', content: 'First', title: 'Opening', tags: [], scriptureRefs: [] },
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  const tab = h.createBrowser();
  const { engine } = tab;
  engine.setOnline(false);
  engine.setOwner('owner');
  const editor = await engine.openEditor(resource, tab.editorId(resource));
  for (let i = 1; i <= count; i++) {
    const shown = editor.getState().checkpoint;
    await editor.edit({ ...shown.draft!, content: 'Paragraph ' + i }, shown);
    await editor.save();
    await settleEngine();
  }
  tab.dispose();
  const version = () => h.server.metadata!.revision - 1;
  const heads = jest.fn(version);
  const changes = jest.fn(async () => ({
    snapshots: [h.server], cursor: version(), version: version(), hasMore: false, legacyOpen: false,
  }));
  if (withList) jest.mocked(h.transport.read).mockImplementation(async (owner, ref) => {
    if (ref.collection !== '_dataEngineHeads') return h.server;
    return { resource: ref, value: { version: heads(), userId: owner, collection: resource.collection },
      metadata: { protocol: 1, generation: ref.id, revision: version() + 1, deleted: false } };
  });
  const next = h.createBrowser({ withCollections: withList && {
    list: async () => ({ snapshots: [h.server], nextCursor: null, version: version(), legacyOpen: false }),
    changes,
  } });
  next.engine.setOnline(false);
  next.engine.setOwner('owner');
  const reopened = await next.engine.openEditor(resource, next.editorId(resource));
  await settleEngine();
  return { h, next, reopened, heads, changes };
}

// BUG-20261219-long-note-queue-slow-after-reconnect. Each answer already carries
// its own accepted version. Only the later check for independent work can be shared.
it('checks analysis and series recovery once for a full delivery of ordinary note edits', async () => {
  const { h, next, reopened } = await queueNote(24);
  const { engine } = next;
  const analyses = jest.spyOn(engine, 'listAnalysisReshapes');
  const series = jest.spyOn(engine, 'listMembershipRecoveryChoices');
  const ordinary = jest.fn();
  const stopRegular = engine.subscribeSavedWork(ordinary);
  const stopAnalysis = engine.subscribeSavedWork(() => { void engine.listAnalysisReshapes(); }, { actionRecovery: true });
  const stopSeries = engine.subscribeMembership(() => { void engine.listMembershipRecoveryChoices(); });
  try {
    engine.setOnline(true);
    await engine.retry();
    await settleEngine();
    expect(h.transport.send).toHaveBeenCalledTimes(24);
    expect(h.server.value?.content).toBe('Paragraph 24');
    expect(reopened.getState().checkpoint.pending).toEqual({});
    expect(ordinary.mock.calls.length).toBeGreaterThanOrEqual(24);
    expect([analyses.mock.calls.length, series.mock.calls.length]).toEqual([1, 1]);
  } finally { stopRegular(); stopAnalysis(); stopSeries(); next.dispose(); }
});

it.each(['unsubscribe', 'switch owner'])('retires delayed recovery signals on %s', async action => {
  const { h, next } = await queueNote(3);
  const { engine } = next;
  const stopped = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const send = h.transport.send;
  let sent = 0;
  h.transport.send = async command => {
    if (++sent === 2) { stopped.resolve(); await release.promise; }
    return send(command);
  };
  const notify = jest.fn();
  const stopAnalysis = engine.subscribeSavedWork(notify, { actionRecovery: true });
  const stopSeries = engine.subscribeMembership(notify);
  engine.setOnline(true);
  const delivery = engine.retry().catch(() => undefined);
  try {
    await stopped.promise;
    await settleEngine();
    expect(notify).not.toHaveBeenCalled();
    if (action === 'unsubscribe') { stopAnalysis(); stopSeries(); }
    else engine.setOwner('another');
    release.resolve();
    await delivery;
    await settleEngine();
    expect(notify).not.toHaveBeenCalled();
  } finally {
    release.resolve();
    await delivery;
    stopAnalysis(); stopSeries(); next.dispose();
  }
});

it('checks the open list once after a burst and keeps the latest words through a phone rename', async () => {
  const { h, next, reopened, heads, changes } = await queueNote(24, true);
  const send = h.transport.send;
  let sent = 0;
  h.transport.send = async command => {
    const result = await send(command);
    if (++sent === 24) h.silentRemote({ title: 'From phone' });
    return result;
  };
  const rows: (DocumentData | null | undefined)[] = [];
  let version = 0;
  const stop = next.engine.watchCollection(resource.collection, state => {
    version = state.version;
    rows.push(state.documents?.[0]?.value);
  });
  try {
    await settleEngine();
    next.engine.setOnline(true);
    await next.engine.retry();
    await settleEngine();
    expect(sent).toBe(24);
    expect(reopened.getState().checkpoint.pending).toEqual({});
    expect(version).toBe(25);
    expect(rows.at(-1)).toMatchObject({ title: 'From phone', content: 'Paragraph 24' });
    const first = rows.findIndex(row => row?.content === 'Paragraph 24');
    expect(first).toBeGreaterThanOrEqual(0);
    for (const row of rows.slice(first)) expect(row?.content).toBe('Paragraph 24');
    expect(heads).toHaveBeenCalledTimes(1);
    expect(changes).toHaveBeenCalledTimes(2); // Opening and catch-up.
  } finally { stop(); next.dispose(); }
});

it.each(['waiting', 'unsubscribed', 'account changed', 'offline', 'hidden'])(
  'bounds a delayed list check and respects the current subscription when %s', async state => {
    const { h, next, heads } = await queueNote(3, true);
    const send = h.transport.send;
    const stopped = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    let sent = 0;
    h.transport.send = async command => {
      if (++sent === 2) { stopped.resolve(); await release.promise; }
      return send(command);
    };
    let version = 0, content: unknown;
    const stop = next.engine.watchCollection(resource.collection, view => {
      version = view.version;
      content = view.documents?.[0]?.value?.content;
    });
    await settleEngine();
    jest.useFakeTimers();
    next.engine.setOnline(true);
    const delivery = next.engine.retry().catch(() => undefined);
    try {
      await stopped.promise;
      await settleEngine();
      expect(heads).not.toHaveBeenCalled();
      // Returning online schedules a separate observer check immediately.
      await jest.advanceTimersByTimeAsync(1999);
      expect(heads).toHaveBeenCalledTimes(1);
      // The list still shows all three local paragraphs before the feed catches up.
      expect(version).toBe(0);
      expect(content).toBe('Paragraph 3');
      heads.mockClear();
      h.silentRemote({ title: 'From phone' });
      if (state === 'unsubscribed') stop();
      if (state === 'account changed') next.engine.setOwner('another');
      if (state === 'offline') next.engine.setOnline(false);
      if (state === 'hidden') next.engine.setVisible(false);
      await jest.advanceTimersByTimeAsync(1);
      expect(heads).toHaveBeenCalledTimes(state === 'waiting' ? 1 : 0);
      if (state === 'waiting') expect(version).toBe(2);
    } finally {
      release.resolve();
      jest.useRealTimers();
      await delivery;
      stop();
      next.dispose();
    }
  });

it('reads the recovery copy in groups while releasing individually cached replies', async () => {
  const { h, next, reopened } = await queueNote(25);
  const { engine } = next;
  let copies = 0;
  h.storage.onGet = (key, keyOnly) => {
    if (!keyOnly && Array.isArray(key) && key[0] === 'checkpoint') copies++;
  };
  try {
    engine.setOnline(true);
    await engine.retry();
    await settleEngine();
    expect(h.transport.send).toHaveBeenCalledTimes(25);
    expect(h.server.value?.content).toBe('Paragraph 25');
    expect(await engine.peekCached(resource)).toEqual(h.server);
    expect(reopened.getState().checkpoint.pending).toEqual({});
    expect(copies).toBeLessThan(12);
  } finally { next.dispose(); }
});

it('reports one failed cleanup once and recovers all its holds without resending any words', async () => {
  const { h, next, reopened } = await queueNote(19);
  const { engine } = next;
  const report = jest.spyOn(engine, 'reportFailure');
  const release = jest.spyOn(h.commits, 'releaseProjection').mockRejectedValueOnce(new Error('cleanup failed'));
  try {
    engine.setOnline(true);
    await engine.retry();
    await settleEngine();
    expect(release.mock.calls[0][1]).toHaveLength(8);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0][0]).toMatchObject({ message: 'cleanup failed' });
    expect(report.mock.calls[0][1]).toEqual(resource);
    expect(h.transport.send).toHaveBeenCalledTimes(19);
    expect(h.server.value?.content).toBe('Paragraph 19');
    expect(reopened.getState().checkpoint.pending).toEqual({});
    // A closed editor can still retain the request. Neither of the failed
    // transaction's own holds should survive the repair.
    for (const id of release.mock.calls[0][1]) {
      expect(h.storage.rows.has(JSON.stringify(commitProjectionKey('owner', id)))).toBe(false);
      expect(h.storage.rows.has(JSON.stringify(commitSnapshotKey('owner', id)))).toBe(false);
    }
  } finally { release.mockRestore(); report.mockRestore(); next.dispose(); }
});

it('checks for newer words once after delivering a burst, without skipping any individual save', async () => {
  const { h, next, reopened } = await queueNote();
  try {
    const send = h.transport.send;
    let sent = 0;
    h.transport.send = async command => {
      const answer = await send(command);
      if (++sent === 7) h.silentRemote({ title: 'From phone' });
      return answer;
    };
    next.engine.setOnline(true);
    await next.engine.retry();
    await settleEngine();
    expect(sent).toBe(7);
    expect(h.server.value?.content).toBe('Paragraph 7');
    expect(reopened.getState().checkpoint.draft).toMatchObject({ content: 'Paragraph 7', title: 'From phone' });
    expect(reopened.getState().checkpoint.pending).toEqual({});
    expect(h.transport.read).toHaveBeenCalledTimes(1);
  } finally { next.dispose(); }
});

it('writes one recovery copy per answer when the live feed delivers those same words just before it', async () => {
  const { h, next, reopened } = await queueNote();
  const put = jest.spyOn(h.checkpoints, 'put');
  const send = h.transport.send;
  try {
    h.transport.send = async command => {
      const answer = await send(command);
      await h.refreshObservedResource();
      return answer;
    };
    next.engine.setOnline(true);
    await next.engine.retry();
    await settleEngine();
    const copies = put.mock.calls.map(([record]) => record.checkpoint);
    expect(reopened.getState().checkpoint.pending).toEqual({});
    expect(h.server.value?.content).toBe('Paragraph 7');
    expect(copies.map(copy => Object.keys(copy.pending).length)).toEqual([6, 5, 4, 3, 2, 1, 0]);
    expect(copies.every(copy => copy.draft?.content === 'Paragraph 7')).toBe(true);
  } finally { put.mockRestore(); next.dispose(); }
});

it.each(['delay', 'typing', 'phone', 'close'])('keeps a feed update separate from a delayed answer on %s', async interruption => {
  const { h, next, reopened } = await queueNote();
  const put = jest.spyOn(h.checkpoints, 'put');
  const send = h.transport.send;
  const observed = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let first = true;
  h.transport.send = async command => {
    const result = await send(command);
    if (first) {
      first = false;
      await h.refreshObservedResource();
      observed.resolve();
      await release.promise;
    }
    return result;
  };
  jest.useFakeTimers();
  next.engine.setOnline(true);
  const delivery = next.engine.retry();
  try {
    await observed.promise;
    expect(put).not.toHaveBeenCalled();
    if (interruption === 'delay') {
      await jest.advanceTimersByTimeAsync(40);
    } else if (interruption === 'typing') {
      const shown = reopened.getState().checkpoint;
      await reopened.edit({ ...shown.draft!, content: 'Private continuation' }, shown);
    } else if (interruption === 'close') {
      reopened.close({ flush: false });
      await settleEngine();
    } else {
      h.silentRemote({ title: 'Phone title' });
      await h.refreshObservedResource();
      await settleEngine();
    }
    expect(put).toHaveBeenCalled();
    const latest = put.mock.calls.at(-1)![0].checkpoint;
    expect(Object.keys(latest.pending)).toHaveLength(7);
    expect(latest.draft?.content).toBe(interruption === 'typing' ? 'Private continuation' : 'Paragraph 7');
    expect(latest.remoteCandidate?.value).toMatchObject({
      content: 'Paragraph 1', title: interruption === 'phone' ? 'Phone title' : 'Opening',
    });
    release.resolve();
    await delivery;
    await settleEngine();
    const editor = interruption === 'close'
      ? await next.engine.openEditor(resource, next.editorId(resource)) : reopened;
    const { checkpoint } = editor.getState();
    expect(checkpoint.draft?.content).toBe(latest.draft?.content);
    expect(checkpoint.pending).toEqual({});
    if (interruption === 'phone') expect(checkpoint.draft?.title).toBe('Phone title');
  } finally {
    release.resolve();
    jest.useRealTimers();
    await delivery.catch(() => undefined);
    put.mockRestore();
    next.dispose();
  }
});

it.each(['waiting', 'closed', 'account changed', 'offline'])('bounds the wait for a stalled second save when %s', async state => {
  const { h, next, reopened } = await queueNote();
  const releases = jest.spyOn(h.commits, 'releaseProjection');
  const send = h.transport.send;
  const stopped = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let sent = 0;
  h.transport.send = async command => {
    if (++sent === 2) {
      stopped.resolve();
      await release.promise;
    }
    return send(command);
  };
  jest.useFakeTimers();
  next.engine.setOnline(true);
  const delivery = next.engine.retry().catch(() => undefined);
  try {
    await stopped.promise;
    await settleEngine();
    expect(h.transport.read).not.toHaveBeenCalled();
    expect((await next.engine.peekCached(resource))?.value?.content).toBe('Paragraph 1');
    expect(releases).not.toHaveBeenCalled();
    h.silentRemote({ title: 'From phone' });
    if (state === 'closed') reopened.close({ flush: false });
    if (state === 'account changed') next.engine.setOwner('another');
    if (state === 'offline') next.engine.setOnline(false);
    await jest.advanceTimersByTimeAsync(2000);
    expect(h.transport.read).toHaveBeenCalledTimes(state === 'waiting' ? 1 : 0);
    expect(releases).toHaveBeenCalledTimes(state === 'account changed' ? 0 : 1);
    if (state === 'waiting') {
      const { checkpoint } = reopened.getState();
      expect(checkpoint.draft?.content).toBe('Paragraph 7');
      expect(checkpoint.remoteCandidate?.value?.title).toBe('From phone');
    }
  } finally {
    release.resolve();
    jest.useRealTimers();
    await delivery;
    releases.mockRestore();
    next.dispose();
  }
});

it('keeps follow-up reads independent per note and releases the latest check even on delivery failure', async () => {
  const checks = new NoteReceiptRefresh();
  const pass = Promise.withResolvers<void>();
  const first = checks.afterBurst('one', pass.promise, true);
  const other = checks.afterBurst('two', pass.promise, true);
  const latest = checks.afterBurst('one', pass.promise, false);
  pass.reject(new Error('offline'));
  await expect(Promise.all([first, other, latest])).resolves.toEqual([false, true, true]);
});
