import { acceptedNoteSnapshot } from './acceptedNoteBatch';

import type { CommitRequest } from './commits';

type Release = (revisions: ReadonlyMap<string, number>) => Promise<void>;

/** Each member must become retryable. Only the first one reports the shared
 * failure. The same storage error may also belong to a different transaction. */
export class NoteProjectionFailure extends Error {
  constructor(readonly reportFor: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Note cleanup failed', { cause });
  }
}

interface Group {
  pass: Promise<void>;
  key: string;
  revisions: Map<string, number>;
  released: Promise<void>;
  finish: () => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Only group the removal of holds after the cache has accepted each individual
 * answer. Interruption leaves the durable holds for ordinary startup repair. */
export class NoteProjectionReleases {
  private waiting?: Group;

  add(owner: string, request: CommitRequest, pass: Promise<void>, release: Release): Promise<void> {
    const snapshot = acceptedNoteSnapshot(owner, request);
    if (!snapshot) return release(new Map([[request.id, request.revision]]));
    const key = JSON.stringify([owner, request.editorId, snapshot.resource.id, snapshot.metadata?.generation]);
    if (this.waiting && (this.waiting.pass !== pass || this.waiting.key !== key || this.waiting.revisions.has(request.id))) {
      this.flush();
    }
    const group = this.waiting ??= this.start(key, pass, request.id, release);
    group.revisions.set(request.id, request.revision);
    if (group.revisions.size >= 8) this.flush();
    return group.released;
  }

  flush(): void {
    const group = this.waiting;
    if (!group) return;
    this.waiting = undefined;
    clearTimeout(group.timer);
    group.finish();
  }

  private start(key: string, pass: Promise<void>, first: string, release: Release): Group {
    const revisions = new Map<string, number>();
    let finish!: () => void;
    const ready = new Promise<void>(resolve => { finish = resolve; });
    const end = () => { if (this.waiting?.revisions === revisions) this.flush(); };
    // A stalled send cannot hold earlier receipts indefinitely. Neither a later
    // receipt nor a new pass can extend this deadline or wake the next group.
    const timer = setTimeout(end, 2000);
    void pass.then(end, end);
    const released = ready.then(() => release(revisions)).catch(error => { throw new NoteProjectionFailure(first, error); });
    return { pass, key, revisions, released, finish, timer };
  }
}
