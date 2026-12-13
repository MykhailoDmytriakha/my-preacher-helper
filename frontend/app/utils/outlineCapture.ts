import { findPointSection, findSubPointParent } from '@/utils/outlineDnd';

import type { OutlinePointMove, StructureWriter } from '@/components/sermon/structureWriter';
import type { DocumentWriteReceipt } from '@/data-engine/react.client';
import type { Sermon, SermonOutline } from '@/models/models';
import type { OutlineAddition } from '@/utils/outlineAddition';
import type { OutlineTitleOpening } from '@/utils/sermonNoteText';

type OutlineSubPointMove = Omit<OutlinePointMove, 'version'> & {
  version?: OutlinePointMove['version'];
  onCaptured?: (receipt: DocumentWriteReceipt) => void;
  projectLive?: (current: Sermon) => SermonOutline | undefined;
};

/** Per-screen input ancestry, not a stored draft or evidence of durable capture. */
export interface OutlineInputSequence {
  titleOpening?: OutlineTitleOpening;
  titleChoice?: OutlineTitleOpening;
  storeTitleBeforeShowing?: boolean;
  /**
   * The input is a gesture on the plan: the document takes it only once this device has stored it. Refused by the
   * device, it lives nowhere — the view shows the document again, and no later save carries it.
   */
  storeBeforeShowing?: true;
  subPointMove?: OutlineSubPointMove;
  /** A level gesture rechecks its seam in the draft it actually changes. */
  projectLive?: (current: Sermon) => SermonOutline | undefined;
  apply<T>(base: SermonOutline | null, input: SermonOutline, edit: (base: SermonOutline | null) => T, live?: SermonOutline): T;
}

interface OutlineHandlers {
  rememberEarlierMove?: (stored: SermonOutline) => void;
  stored: (stored: SermonOutline, sameView: boolean) => void;
  failed: (error: unknown, mine: SermonOutline, base: SermonOutline | null) => void;
}
interface OutlineInput {
  outline: SermonOutline;
  base: SermonOutline | null;
  pointMove?: OutlinePointMove;
  pointAddition?: OutlineAddition;
  projectLive?: OutlineInputSequence['projectLive'];
  subPointMove?: OutlineSubPointMove;
  titleOpening?: OutlineTitleOpening;
  titleChoice?: OutlineTitleOpening;
  storeTitleBeforeShowing?: boolean;
  storeBeforeShowing?: true;
  begin: () => OutlineHandlers;
}

/** One input of this view and the input it was made on top of. */
interface InputStep {
  base: SermonOutline | null;
  input: SermonOutline;
  previous?: InputStep;
  subPointMove?: { pointId: string; openings: SermonOutline[] };
  /** The next input is made on top of this one: its words reached the draft, or it is a gesture the view showed. */
  continues: boolean;
}

/**
 * A removal confirmed under a just-chosen parent follows the sub-point even if its move fails.
 * Retain each opening in a run of moves of this sub-point. The live parent tells us which one
 * to compare with. Unseen changes to the sub-point's words still go through the ordinary merge.
 */
function removedAfterMove({ input: shown, subPointMove }: InputStep, next: SermonOutline) {
  if (!subPointMove) return;
  const { pointId } = subPointMove;
  const to = findSubPointParent(shown, pointId);
  if (!to || !findPointSection(next, to.point.id)
    || findPointSection(next, pointId) || findSubPointParent(next, pointId)) return;
  return (live?: SermonOutline) => {
    const parentId = live && findSubPointParent(live, pointId)?.point.id;
    if (!parentId || parentId === to.point.id) return shown;
    return subPointMove.openings.find(plan => findSubPointParent(plan, pointId)?.point.id === parentId) ?? shown;
  };
}

/** Hand each accepted input to the engine now; the engine owns persistence and delivery. */
export class OutlineCapture {
  private latest: OutlineInput | null = null;
  private readonly pending = new Set<Promise<void>>();
  /** The last input made on the plan this view shows now. */
  private lastStep: InputStep | undefined;
  private viewIdentity: unknown;
  private viewGeneration = 0;

  constructor(private readonly writer: Pick<StructureWriter, 'updateSermonOutline' | 'storeOutlineAddition'>,
    private readonly id: string, private readonly collision?: 'refuse' | 'preferMine') {}

  /**
   * What an input changes is the difference from the plan it was made on. Until the view adopts a returned base, that
   * is this view's own last input; the link is made here, when the input is made, and stays the same however many times
   * the engine applies it (a gesture is applied to a copy, stored, and then applied to the live draft).
   *
   * A refused input splits by its kind. Refused WORDS stay on the screen and are offered again by the next input, so
   * the next input does not continue from them. A refused GESTURE leaves the screen (`startFromDocument`); an input
   * made while it was still shown continues from it, so its own difference does not bring the refused gesture along.
   */
  private follow(input: OutlineInput): OutlineInputSequence['apply'] {
    const previous = this.lastStep?.base === input.base ? this.lastStep : undefined;
    const move = input.subPointMove;
    const prior = previous?.subPointMove;
    const step: InputStep = { base: input.base, input: input.outline, continues: Boolean(input.storeBeforeShowing), previous };
    if (move) {
      const openings = prior?.pointId === move.pointId ? prior.openings : [];
      step.subPointMove = { pointId: move.pointId, openings: [move.before, ...openings] };
    }
    this.lastStep = step;
    let origin: ((live?: SermonOutline) => SermonOutline | null) | undefined;
    return (base, _input, edit, live) => {
      if (!origin) {
        let earlier = step.previous;
        while (earlier && !earlier.continues) earlier = earlier.previous;
        const shown = earlier?.input ?? base;
        origin = (earlier && removedAfterMove(earlier, step.input)) ?? (() => shown);
      }
      const result = edit(origin(live));
      // A later input stops here, so the plans before this one are no longer held.
      step.continues = true;
      step.previous = undefined;
      return result;
    };
  }

  /** The view shows its document again: the next input is made on that plan, whatever inputs came before. */
  startFromDocument(): void { this.lastStep = undefined; }

  /** Track committed parent-view changes separately from captured write evidence. */
  observeView(identity: unknown): void {
    if (this.viewIdentity === identity) return;
    this.viewIdentity = identity;
    this.viewGeneration += 1;
  }

  private sequence(input: OutlineInput): OutlineInputSequence {
    // A direct edit would remove the sub-point before the second queued move even sees it.
    // Send its removal through the same queue, preserving the order and each move's own result.
    const prior = this.lastStep;
    const afterMove = prior?.base === input.base && prior.subPointMove && prior.subPointMove.openings.length > 1
      && removedAfterMove(prior, input.outline);
    return { apply: this.follow(input),
      ...(input.projectLive && { projectLive: input.projectLive }),
      ...((input.titleOpening || input.titleChoice || input.subPointMove) && { titleOpening: input.titleOpening, titleChoice: input.titleChoice }),
      ...(input.storeTitleBeforeShowing && input.titleOpening && { storeTitleBeforeShowing: true }),
      ...((input.storeBeforeShowing || afterMove) && { storeBeforeShowing: true }),
      ...(input.subPointMove && { subPointMove: input.subPointMove }) };
  }

  schedule(input: OutlineInput): Promise<SermonOutline | null> {
    this.latest = input;
    const handlers = input.begin();
    const viewAtRequest = this.viewGeneration;
    let writing: Promise<SermonOutline | null>;
    try {
      // An addition is not on the screen until it is stored: no input is made on top of it.
      writing = input.pointAddition && this.writer.storeOutlineAddition
        ? this.writer.storeOutlineAddition(input.pointAddition, input.base)
        : this.writer.updateSermonOutline(this.id, input.outline, input.base, this.collision, this.sequence(input),
          ...(input.pointMove ? [input.pointMove] as const : []));
    } catch (error) { writing = Promise.reject(error); }
    const settled = writing.then(stored => {
      const sameView = viewAtRequest === this.viewGeneration;
      if (this.latest === input) handlers.stored(stored ?? input.outline, sameView);
      else if (sameView && input.storeBeforeShowing && stored) handlers.rememberEarlierMove?.(stored);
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
