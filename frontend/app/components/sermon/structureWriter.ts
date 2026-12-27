import { createContext, useContext } from 'react';

import type { DocumentWriteReceipt } from '@/data-engine/react.client';
import type { ScratchNote, Sermon, SermonOutline, Thought, ThoughtsBySection } from '@/models/models';
import type { OutlineAddition } from '@/utils/outlineAddition';
import type { OutlineInputSequence } from '@/utils/outlineCapture';
import type { OutlinePlanChange, RemovedOutlinePoint } from '@/utils/outlinePointRemoval';
import type { CaptureOutlineNote, OutlineNoteTarget, OutlineTitleOpening, OutlineTitleVersion, SaveSermonNoteText } from '@/utils/sermonNoteText';
import type { ThoughtBoardRepairCapture, ThoughtLane, ThoughtPlace } from '@/utils/thoughtPlace';

/**
 * EVERY WRITE THE STRUCTURE SCREEN MAKES, BEHIND ONE SEAM.
 *
 * The drag-and-drop, AI sorting and thought actions keep their own optimistic screen state;
 * only where a change goes is decided here. The engine writer (useEngineStructureWriter) lays
 * the change over the document's current copy and hands it to the engine, which owns delivery
 * and conflicts; outside its provider every write is refused.
 */
/** A placement action names its own thoughts; omitted scope means an explicit whole-board action. */
export interface StructureWriteOptions {
  thoughtIds?: readonly string[];
  /** A hand move of one thought names its neighbours in the destination lane. */
  thoughtPlace?: ThoughtPlace;
  thoughtBoardRepair?: ThoughtBoardRepairCapture;
  /** The drop always stores the card's placement fields. It may leave the section lists unchanged. */
  handMove?: { orderChanged: boolean; source?: ThoughtLane; onCaptured?: (document: Sermon) => void };
  /** An AI preview becomes a durable write only when its selected placement is captured. */
  captureReview?: true;
  /** Assignment and order are captured as one action through the same document update. */
  thoughtUpdates?: readonly { thought: Thought; baseThought: Thought | null }[];
}

export type OutlineVersionScope = 'subpoints' | { pointId: string };
export interface OutlinePlacementVersion { generation: string | null; observedRevision: number }
export interface OutlinePointMove {
  pointId: string;
  before: SermonOutline;
  version: OutlinePlacementVersion;
  onCaptured?: (receipt: DocumentWriteReceipt) => void;
}

export interface StructureWriter {
  captureNoteEdit?: CaptureOutlineNote;
  /**
   * Scratch notes («наброски») on a point or a sub-point: each one a piece of its own, never glued into
   * the node's old one-line `note`. Editing is bound to what the person saw through `captureSketchEdit`.
   */
  addSketch?(target: OutlineNoteTarget, text: string): Promise<unknown>;
  editSketch?(shown: Pick<ScratchNote, 'id' | 'createdAt' | 'text'>, text: string): Promise<unknown>;
  deleteSketch?(shown: Pick<ScratchNote, 'id' | 'createdAt' | 'text'>): Promise<unknown>;
  /**
   * Puts a removed point back with the thoughts and sketches it held; `false` when it is already in the plan.
   * `movedSince`: the sketches the person has put somewhere since the removal — they stay there.
   */
  restoreOutlinePoint?(removed: RemovedOutlinePoint, movedSince?: ReadonlySet<string>): Promise<boolean>;
  /**
   * A command of the whole plan as one edit of the sermon as it is when written: `plan` gives the new plan.
   * Answers with what the command took and brought, for «Отменить»; `undefined` when it changed nothing.
   */
  changeOutlinePlan?(plan: (current: Sermon) => SermonOutline): Promise<OutlinePlanChange | undefined>;
  /** «Отменить» after the whole plan was replaced, added to or cleared. `false`: nothing was left to undo, nothing was written. */
  restoreOutlinePlanChange?(change: OutlinePlanChange, movedSince?: ReadonlySet<string>): Promise<boolean>;
  captureSketchEdit?(note: ScratchNote): SaveSermonNoteText;
  outlineTitleVersion?(opening: OutlineTitleOpening): OutlineTitleVersion | undefined;
  outlinePlacementVersion?(shown?: SermonOutline, scope?: OutlineVersionScope): OutlinePlacementVersion | undefined;
  storeOutlineAddition?(addition: OutlineAddition, shown: SermonOutline | null): Promise<SermonOutline | null>;
  updateStructure(sermonId: string, structure: ThoughtsBySection, baseStructure?: ThoughtsBySection | null, options?: StructureWriteOptions): Promise<unknown>;
  updateThought(sermonId: string, thought: Thought, baseThought: Thought | null): Promise<Thought>;
  deleteThought(sermonId: string, thought: Thought): Promise<void>;
  updateSermonOutline(sermonId: string, outline: SermonOutline, baseOutline?: SermonOutline | null,
    onCollision?: 'refuse' | 'preferMine', inputSequence?: OutlineInputSequence, pointMove?: OutlinePointMove): Promise<SermonOutline | null>;
}

const noWriter = (): Promise<never> => Promise.reject(new Error('No structure writer: render inside the engine StructureWriterContext.Provider'));

/** Outside its provider a structure view can be drawn, but every write is refused out loud. */
export const StructureWriterContext = createContext<StructureWriter>({
  updateStructure: noWriter, updateThought: noWriter, deleteThought: noWriter, updateSermonOutline: noWriter,
});

export function useStructureWriter(): StructureWriter {
  return useContext(StructureWriterContext);
}
