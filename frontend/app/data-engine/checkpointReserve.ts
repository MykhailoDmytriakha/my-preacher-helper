import { equalValues } from './fieldValues';

import type { EditorRecord } from './controller';

export const CHECKPOINT_RESERVE_SLOT = 'checkpoint-reserve';

/** A second, synchronous copy of an editor's words, for the time the device's database refuses the first. */
export interface CheckpointReserveCopy {
  editorId: string;
  token: string;
  record: EditorRecord;
  /** Gives the copy up; `false` when it was replaced by newer words meanwhile. */
  retire(): boolean;
}

export interface CheckpointReserveStorage {
  write(owner: string, resourceId: string, editorId: string, record: EditorRecord): CheckpointReserveCopy | undefined;
  list(owner: string, resourceId: string): CheckpointReserveCopy[];
  /** The documents that hold a copy of this owner's. */
  documents(owner: string): string[];
}

/**
 * THE WORDS THE DEVICE'S DATABASE REFUSED. An editor writes its checkpoint into IndexedDB; when that refuses, the words live only in
 * the open page, and a page that is closed, reloaded or killed takes them. Until the database answers, the same record is also kept
 * in the small synchronous store of the draft layer (`durableDraft`): written when the refusal shows and again when the page is hidden
 * or left, given up when the database has taken the words. If that store refuses too, the draft layer tells the person so itself
 * (`DraftStorageNotice`) before anything is lost.
 */
export class CheckpointReserve {
  private copy: CheckpointReserveCopy | undefined;

  constructor(private readonly owner: string, private readonly resourceId: string, private readonly editorId: string,
    private readonly storage: CheckpointReserveStorage,
    private readonly fields?: { coversDraft(checkpoint: EditorRecord['checkpoint']): boolean }) {}

  preserve(record: EditorRecord): void {
    // Existing field reserves have their own recovery paths. Defer only when those exact
    // captures account for the entire edit; an ordinary change beside them still needs us.
    if (this.fields?.coversDraft(record.checkpoint)) { this.retire(); return; }
    // A successful capture may already be in IndexedDB under its token, imported by another
    // tab without presence support. Hiding the writer does not constitute another edit.
    if (this.copy?.record.checkpoint.editGeneration === record.checkpoint.editGeneration
      && equalValues(this.copy.record, record)) return;
    this.copy = this.storage.write(this.owner, this.resourceId, this.editorId, record) ?? this.copy;
  }

  retire(): void {
    if (!this.copy) return;
    if (this.copy.retire()) this.copy = undefined;
  }
}
