import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { NoteReceiptRefresh } from '../noteReceiptRefresh';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'studyNotes', id: 'reconnected' };

async function queueNote() {
  const h = documentEngineHarness({ resource,
    value: { userId: 'owner', content: 'First', title: 'Opening', tags: [], scriptureRefs: [] },
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  const tab = h.createBrowser();
  const { engine } = tab;
  engine.setOnline(false);
  engine.setOwner('owner');
  const editor = await engine.openEditor(resource, tab.editorId(resource));
  for (let i = 1; i <= 7; i++) {
    const shown = editor.getState().checkpoint;
    await editor.edit({ ...shown.draft!, content: 'Paragraph ' + i }, shown);
    await editor.save();
    await settleEngine();
  }
  tab.dispose();
  const next = h.createBrowser();
  next.engine.setOnline(false);
  next.engine.setOwner('owner');
  const reopened = await next.engine.openEditor(resource, next.editorId(resource));
  await settleEngine();
  return { h, next, reopened };
}

// BUG-20261219-long-note-queue-slow-after-reconnect. Each answer already carries
// its own accepted version. Only the later check for independent work can be shared.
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

it.each(['waiting', 'closed', 'account changed', 'offline'])('bounds the wait for a stalled second save when %s', async state => {
  const { h, next, reopened } = await queueNote();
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
    h.silentRemote({ title: 'From phone' });
    if (state === 'closed') reopened.close({ flush: false });
    if (state === 'account changed') next.engine.setOwner('another');
    if (state === 'offline') next.engine.setOnline(false);
    await jest.advanceTimersByTimeAsync(2000);
    expect(h.transport.read).toHaveBeenCalledTimes(state === 'waiting' ? 1 : 0);
    if (state === 'waiting') {
      const { checkpoint } = reopened.getState();
      expect(checkpoint.draft?.content).toBe('Paragraph 7');
      expect(checkpoint.remoteCandidate?.value?.title).toBe('From phone');
    }
  } finally {
    release.resolve();
    jest.useRealTimers();
    await delivery;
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
