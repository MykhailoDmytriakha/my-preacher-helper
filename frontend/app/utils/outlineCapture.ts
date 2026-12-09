import type { OutlinePointMove, StructureWriter } from '@/components/sermon/structureWriter';
import type { DocumentWriteReceipt } from '@/data-engine/react.client';
import type { Sermon, SermonOutline } from '@/models/models';
import type { OutlineAddition } from '@/utils/outlineAddition';
import type { OutlineTitleOpening } from '@/utils/sermonNoteText';

type OutlineSubPointMove = Omit<OutlinePointMove, 'version'> & {
  version?: OutlinePointMove['version'];
  onCaptured?: (receipt: DocumentWriteReceipt) => void;
};

/** Per-screen input ancestry, not a stored draft or evidence of durable capture. */
export interface OutlineInputSequence {
  titleOpening?: OutlineTitleOpening;
  titleChoice?: OutlineTitleOpening;
  storeTitleBeforeShowing?: boolean;
  subPointMove?: OutlineSubPointMove;
  /** A level gesture rechecks its seam in the draft it actually changes. */
  projectLive?: (current: Sermon) => SermonOutline | undefined;
  apply<T>(base: SermonOutline | null, input: SermonOutline, edit: (base: SermonOutline | null) => T): T;
}

interface OutlineHandlers {
  stored: (stored: SermonOutline, sameView: boolean) => void;
  failed: (error: unknown, mine: SermonOutline, base: SermonOutline | null) => void;
}
interface OutlineInput {
  outline: SermonOutline;
  base: SermonOutline | null;
  pointMove?: OutlinePointMove;
  pointAddition?: OutlineAddition;
  subPointMove?: OutlineSubPointMove;
  titleOpening?: OutlineTitleOpening;
  titleChoice?: OutlineTitleOpening;
  storeTitleBeforeShowing?: boolean;
  begin: () => OutlineHandlers;
}

/** Hand each accepted input to the engine now; the engine owns persistence and delivery. */
export class OutlineCapture {
  private latest: OutlineInput | null = null;
  private readonly pending = new Set<Promise<void>>();
  private readonly sequence: OutlineInputSequence;
  private viewIdentity: unknown;
  private viewGeneration = 0;

  constructor(private readonly writer: Pick<StructureWriter, 'updateSermonOutline' | 'storeOutlineAddition'>,
    private readonly id: string, private readonly collision?: 'refuse' | 'preferMine') {
    let previous: { base: SermonOutline | null; input: SermonOutline } | undefined;
    this.sequence = { apply: (base, input, edit) => {
      // Until the screen adopts a returned base, its next edit continues its own last input.
      // Advance only when the canonical updater accepted the merge, never on a refusal.
      const result = edit(previous && previous.base === base ? previous.input : base);
      previous = { base, input };
      return result;
    } };
  }

  /** Track committed parent-view changes separately from captured write evidence. */
  observeView(identity: unknown): void {
    if (this.viewIdentity === identity) return;
    this.viewIdentity = identity;
    this.viewGeneration += 1;
  }

  schedule(input: OutlineInput): Promise<SermonOutline | null> {
    this.latest = input;
    const handlers = input.begin();
    const viewAtRequest = this.viewGeneration;
    let writing: Promise<SermonOutline | null>;
    const sequence = input.titleOpening || input.titleChoice || input.subPointMove
      ? { ...this.sequence, titleOpening: input.titleOpening, titleChoice: input.titleChoice,
        ...(input.storeTitleBeforeShowing && { storeTitleBeforeShowing: true }), ...(input.subPointMove && { subPointMove: input.subPointMove }) }
      : this.sequence;
    try {
      writing = input.pointAddition && this.writer.storeOutlineAddition
        ? this.writer.storeOutlineAddition(input.pointAddition, input.base)
        : this.writer.updateSermonOutline(this.id, input.outline, input.base, this.collision, sequence,
          ...(input.pointMove ? [input.pointMove] as const : []));
    } catch (error) { writing = Promise.reject(error); }
    const settled = writing.then(stored => {
      if (this.latest === input) handlers.stored(stored ?? input.outline, viewAtRequest === this.viewGeneration);
    }, error => {
      if (this.latest === input) handlers.failed(error, input.outline, input.base);
    });
    this.pending.add(settled);
    void settled.then(() => this.pending.delete(settled), () => this.pending.delete(settled));
    return writing;
  }

  /** Wait for already-started attempts; settlement alone does not mean that they saved. */
  async flush(): Promise<void> { await Promise.allSettled([...this.pending]); }
}
