/** @jest-environment node */
import { acknowledge, record, request, snapshot } from '@test-utils/checkpointFixtures';

import { CommitQueue, createMemoryCommitStore, type CommitEvent, type CommitRequest } from '../commits';
import { EditorController, type EditorRecord } from '../controller';
import { DataEngineRuntime } from '../runtime';
import { submittedWorkCheckpoint } from '../submittedWork';

// BUG-20261219-long-note-queue-slow-after-reconnect. Every pause created a distinct Save
// before the tab closed. Restoring their editable copy is one operation on this device.
function setup() {
  const runtime = new DataEngineRuntime({
    journal: { list: async () => [], put: async () => undefined, remove: async () => undefined },
    transport: { read: async () => snapshot, send: jest.fn() },
  });
  const commits = new CommitQueue({ runtime, store: createMemoryCommitStore(), readConfirmed: async () => snapshot,
    operationId: () => 'unused', canDeliver: () => false });
  const requests: CommitRequest[] = Array.from({ length: 24 }, (_, i) => ({
    ...request('edit-' + i, 'writer', i + 1), predecessor: i ? 'edit-' + (i - 1) : null,
    studyNoteContentAction: {
      before: { exists: true, value: i ? 'edit-' + (i - 1) : 'base' },
      after: { exists: true, value: 'edit-' + i }, observedRevision: 1, time: null,
    },
  }));
  const submittedCheckpoint = submittedWorkCheckpoint('owner', snapshot.resource, requests)!;
  let notify: (event: CommitEvent) => void = () => undefined;
  jest.spyOn(commits, 'subscribe').mockImplementation(listener => { notify = listener; return () => undefined; });
  jest.spyOn(commits, 'list').mockResolvedValue(requests);
  const put = jest.fn(async (_record: EditorRecord) => undefined);
  const open = (saved?: EditorRecord) => EditorController.open({ owner: 'owner', editorId: 'reader', snapshot,
    runtime, commits, submittedCheckpoint, store: { read: async () => saved, put },
    operationId: () => 'unused', isCurrentOwner: () => true });
  const notifySave = (request: CommitRequest) => notify({ request });
  return { requests, put, open, notifySave, deliver: () => notifySave(acknowledge(requests[0])) };
}

it('keeps one durable copy through repeated feed and queue echoes, then persists changed action evidence', async () => {
  const { open, put, requests, notifySave, deliver } = setup();
  const editor = await open();
  try {
    const initial = put.mock.calls[0][0];
    for (const source of ['cache', 'server'] as const) await editor.observe(snapshot, source);
    notifySave({ ...requests[0], state: 'prepared', revision: 1 });
    await editor.settled();
    expect(editor.getState().checkpoint).toEqual(initial.checkpoint);
    expect(put).toHaveBeenCalledTimes(1);

    const changed = { ...requests[0], revision: 2, studyNoteContentAction: {
      ...requests[0].studyNoteContentAction!, observedRevision: 2,
    } };
    notifySave(changed);
    await editor.settled();
    expect(put.mock.calls.at(-1)?.[0].checkpoint.pending[changed.id].studyNoteContentAction?.observedRevision).toBe(2);
    expect(put).toHaveBeenCalledTimes(2);
    deliver();
    await editor.settled();
    expect(put.mock.calls.at(-1)?.[0].completedCommits).toContain(changed.id);
    expect(put).toHaveBeenCalledTimes(3);
  } finally { editor.dispose(); }
});

it('stores the changed server copy while earlier words are waiting for delivery', async () => {
  const { open, put } = setup();
  const editor = await open();
  try {
    const changed = { ...snapshot, value: { ...snapshot.value, title: 'On the phone' } };
    await editor.observe(changed, 'server');
    const { checkpoint } = editor.getState();
    expect(checkpoint.draft?.content).toBe('edit-23');
    expect(checkpoint.remoteCandidate).toEqual(changed);
    expect(put.mock.calls.at(-1)?.[0].checkpoint).toEqual(checkpoint);
    expect(put).toHaveBeenCalledTimes(2);
    await editor.observe(changed, 'server');
    expect(put).toHaveBeenCalledTimes(2);
  } finally { editor.dispose(); }
});

it('retries an unwritten note on the same observation, even when the text has not changed again', async () => {
  const { open, put } = setup();
  const editor = await open();
  try {
    put.mockRejectedValueOnce(new Error('Disk full'));
    const before = editor.getState().checkpoint;
    await expect(editor.edit({ ...before.draft!, content: 'Last private words' }, before)).rejects.toThrow('Disk full');
    expect(editor.getState().durable).toBe(false);
    await editor.observe(snapshot, 'cache');
    expect(put).toHaveBeenCalledTimes(3);
    expect(put.mock.calls.at(-1)?.[0].checkpoint.draft?.content).toBe('Last private words');
    expect(editor.getState().durable).toBe(true);
    await editor.observe(snapshot, 'cache');
    expect(put).toHaveBeenCalledTimes(3);
  } finally { editor.dispose(); }
});

it.each([false, true])('writes one complete copy on opening, including a private draft if present (%s)', async saved => {
  const { requests, put, open } = setup();
  const editor = await open(saved ? record('newer private words', 'reader', requests) : undefined);
  try {
    const { checkpoint } = editor.getState();
    expect(checkpoint.draft?.content).toBe(saved ? 'newer private words' : 'edit-23');
    expect(Object.keys(checkpoint.pending)).toEqual(requests.map(item => item.id));
    for (const item of requests) {
      expect(checkpoint.pending[item.id].studyNoteContentAction).toEqual(item.studyNoteContentAction);
    }
    expect(put.mock.calls.at(-1)?.[0].checkpoint).toEqual(checkpoint);
    expect(put).toHaveBeenCalledTimes(1);
  } finally { editor.dispose(); }
});

it('leaves the queue available to retry if the opening write fails', async () => {
  const { requests, put, open } = setup();
  put.mockRejectedValueOnce(new Error('Disk full'));
  await expect(open()).rejects.toThrow('Disk full');
  const editor = await open();
  try {
    expect(Object.keys(editor.getState().checkpoint.pending)).toEqual(requests.map(item => item.id));
    expect(editor.getState().checkpoint.draft?.content).toBe('edit-23');
  } finally { editor.dispose(); }
});

it('pins waiting edits before consuming a receipt listed between them', async () => {
  const { requests, put, open } = setup();
  // The store lists by key. The answer to the first Save need not come first.
  const first = requests.shift()!;
  requests.splice(8, 0, acknowledge(first));
  const editor = await open();
  try {
    const copies = put.mock.calls.map(([saved]) => saved);
    expect(copies).toHaveLength(3);
    expect(copies[0].checkpoint.pending[first.id]).toBeDefined();
    expect(copies[1].completedCommits).toContain(first.id);
    expect(copies[1].checkpoint.pending[first.id]).toBeUndefined();
    expect(copies[2].checkpoint).toEqual(editor.getState().checkpoint);
    expect(copies[2].checkpoint.draft?.content).toBe('edit-23');
    expect(Object.keys(copies[2].checkpoint.pending)).toHaveLength(23);
  } finally { editor.dispose(); }
});

it('keeps an acknowledgement arriving during the opening write and every later edit', async () => {
  const { requests, put, open, deliver } = setup();
  put.mockImplementationOnce(async () => { deliver(); });
  const editor = await open();
  try {
    await editor.settled();
    const { checkpoint } = editor.getState();
    expect(checkpoint.confirmed.value?.content).toBe('edit-0');
    expect(checkpoint.draft?.content).toBe('edit-23');
    expect(Object.keys(checkpoint.pending)).toEqual(requests.slice(1).map(item => item.id));
    expect(put.mock.calls.at(-1)?.[0].checkpoint).toEqual(checkpoint);
  } finally { editor.dispose(); }
});
