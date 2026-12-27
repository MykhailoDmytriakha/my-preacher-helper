'use client';

import React, { createContext, useContext, useMemo, useState } from 'react';

import { SKETCH_KIND, sketchItemId, sketchListId } from '@/(pages)/(private)/sermons/[id]/structure/sketchMover';
import PointNote from '@/components/PointNote';
import { useStructureWriter } from '@/components/sermon/structureWriter';
import { MoverGap, moverContainerProps, moverEntryProps, useHasMoverBoard, useMoverCarried, useMoverItem, useMoverList } from '@/mover/react';
import { WORDS_IN_OUTER_FRAME } from '@/utils/phoneWidth';
import { outlineNoteSketchId, scratchByOutlineNode, scratchWithoutPoint } from '@/utils/scratchPlacement';
import { useTranslation } from '@locales/useTranslation';

import type { ScratchNote, SermonOutline } from '@/models/models';
import type { SectionKey } from '@/utils/outlineDnd';
import type { OutlineNoteTarget, SaveSermonNoteText } from '@/utils/sermonNoteText';

const NO_NOTES = new Map<string, ScratchNote[]>();
const NOTHING_LOOSE: Record<SectionKey, ScratchNote[]> = { introduction: [], main: [], conclusion: [] };
const PlacedSketchesContext = createContext<{
  byNode: Map<string, ScratchNote[]>;
  loose: Record<SectionKey, ScratchNote[]>;
  onMoveSketch?: (id: string) => void;
  holdWhileEditing?: () => () => void;
}>({ byNode: NO_NOTES, loose: NOTHING_LOOSE });

/**
 * Lets every part, point and sub-point below show the scratch notes filed there. The outline is the one the
 * screen shows, so a point renamed or moved there still finds its notes.
 */
export function PlacedSketchesProvider({ notes, outline, onMoveSketch, holdWhileEditing, children }: {
  notes: readonly ScratchNote[] | undefined; outline: SermonOutline | undefined; children: React.ReactNode;
  onMoveSketch?: (id: string) => void;
  holdWhileEditing?: () => () => void;
}) {
  const byNode = useMemo(() => (notes?.length ? scratchByOutlineNode(notes, outline) : NO_NOTES), [notes, outline]);
  const loose = useMemo(() => (notes?.length ? scratchWithoutPoint(notes, outline) : NOTHING_LOOSE), [notes, outline]);
  const value = useMemo(() => ({ byNode, loose, onMoveSketch, holdWhileEditing }), [byNode, loose, onMoveSketch, holdWhileEditing]);
  return <PlacedSketchesContext.Provider value={value}>{children}</PlacedSketchesContext.Provider>;
}

/** The node's old one-line reminder, still kept in the point itself, with its own guarded way of saving. */
interface OutlineNote {
  text?: string;
  onChange: (note: string | undefined) => void;
  captureSave?: () => SaveSermonNoteText;
}

/**
 * In the hand a sketch has its own ground: as bare text it lay over the words it passed and neither could be read. One
 * layer behind the words, 8 px wider than they are (they start 4 px down, by the note's own top margin).
 */
const CARRIED_SKETCH_CLASS = "before:absolute before:-inset-x-2 before:-top-1 before:-bottom-3 before:-z-10 before:rounded-lg before:border before:border-gray-300 before:bg-white before:shadow-lg before:content-[''] dark:before:border-gray-500 dark:before:bg-gray-700";

function SketchRow({ id, onBoard, ...noteProps }: React.ComponentProps<typeof PointNote> & { id: string; onBoard: boolean }) {
  const [editing, setEditing] = useState(false);
  const { props } = useMoverItem(sketchItemId(id), SKETCH_KIND, { disabled: editing || noteProps.isReadOnly, cardKinds: SKETCH_KIND });
  // The wrapper stays a plain block, so the page at rest stands exactly as without the mover: the note's top margin
  // passes through it as before. The gap carries the same margin (`gapBefore`), and lifting a row moves nothing.
  return (
    <div data-testid={`node-sketch-${id}`} {...(onBoard && props)} data-mover-copy-class={onBoard ? CARRIED_SKETCH_CLASS : undefined}
      data-gesture-ignore={onBoard && props.onPointerDown ? true : undefined}>
      <PointNote {...noteProps} onEditingChange={onBoard ? setEditing : undefined} />
    </div>
  );
}

/** What every sketch list says and may do: the words of its buttons, and whether this board can write sketches. */
function useSketchList(isReadOnly: boolean) {
  const { t } = useTranslation();
  const writer = useStructureWriter();
  const onBoard = useHasMoverBoard();
  const canWrite = !isReadOnly && Boolean(writer.addSketch && writer.editSketch && writer.deleteSketch);
  const labels = {
    label: t('scratch.node.label'), placeholder: t('planEditor.note.placeholder'), clear: t('scratch.node.delete'),
    add: t('scratch.node.add'), deleteConfirm: { key: 'scratch.node.deleteConfirm' },
  };
  return { t, writer, onBoard, canWrite, accepts: onBoard && canWrite, labels };
}

/** The ordinary sketches of one list, each with the open gap before it. */
function SketchRows({ notes, list, indentClass, addRevealClass, gapBefore }: {
  notes: readonly ScratchNote[]; list: ReturnType<typeof useSketchList>; indentClass?: string; addRevealClass?: string;
  gapBefore: (id: string | null) => React.ReactNode;
}) {
  const { onMoveSketch, holdWhileEditing } = useContext(PlacedSketchesContext);
  const { writer, onBoard, canWrite, labels } = list;
  return notes.map(note => (
    <React.Fragment key={note.id}>
      {gapBefore(sketchItemId(note.id))}
      <SketchRow id={note.id} onBoard={onBoard} note={note.text} isReadOnly={!canWrite} indentClass={indentClass}
        addRevealClass={addRevealClass} labels={labels} onMove={onMoveSketch && (() => onMoveSketch(note.id))} holdWhileEditing={holdWhileEditing}
        onChange={(text) => { void (text ? writer.editSketch?.(note, text) : writer.deleteSketch?.(note))?.catch(() => undefined); }}
        captureSave={writer.captureSketchEdit && (() => {
          const save = writer.captureSketchEdit!(note);
          // A cleared note is deleted, not left as an empty piece (the guarded text write keeps words only).
          return (text) => (text ? save(text) : writer.deleteSketch?.(note).then(() => undefined));
        })} />
    </React.Fragment>
  ));
}

/** The bulbs of a part's own sketches stand in from their heading, as a point's stand in from its title. */
const LOOSE_INDENT = 'ml-3';

/** How many sketches lie in this part without a point. */
export const useLooseSketchCount = (section: string): number =>
  useContext(PlacedSketchesContext).loose[section as SectionKey]?.length ?? 0;

/**
 * The sketches of a part that have no point yet, above its points as on the scratch board. They were filed in the
 * part, and the structure page used to leave them out without a word (owner, 2026-12-26: «разложенные должны тут
 * показываться»). They look like the sketches under a point — the same bulb, the same words — and are carried under
 * a point, and back, like any other sketch.
 */
export function SectionSketches({ section, isReadOnly = false }: { section: SectionKey; isReadOnly?: boolean }) {
  const notes = useContext(PlacedSketchesContext).loose[section] ?? NOTHING_LOOSE.main;
  const list = useSketchList(isReadOnly);
  const { t, onBoard, accepts } = list;
  const container = sketchListId({ kind: 'section', id: section });
  const { gap } = useMoverList(container, SKETCH_KIND, notes.map(note => sketchItemId(note.id)));
  const carryingSketch = useMoverCarried()?.kind === SKETCH_KIND;
  const gapBefore = (id: string | null) => accepts && gap?.before === id ? <MoverGap height={gap.height} className={`${LOOSE_INDENT} mt-1`} /> : null;
  const rows = <><SketchRows notes={notes} list={list} indentClass={LOOSE_INDENT} gapBefore={gapBefore} />{gapBefore(null)}</>;
  // With nothing in it the list takes no room; while a sketch is in the hand it is a strip above the points.
  if (!notes.length) {
    return onBoard && accepts
      ? <div {...moverContainerProps(container, SKETCH_KIND)} className={carryingSketch ? (gap ? 'min-h-6' : 'min-h-6 -mb-6') : undefined}>{rows}</div>
      : null;
  }
  return (
    <section aria-label={t('scratch.sort.loose')} data-testid={`section-sketches-${section}`}
      className="mb-6">
      <h4 className={`${WORDS_IN_OUTER_FRAME} text-sm font-medium text-gray-500 dark:text-gray-400`}>{t('scratch.sort.looseSketches')} ({notes.length})</h4>
      {onBoard ? <div {...moverContainerProps(container, accepts ? SKETCH_KIND : '')} className="min-h-6">{rows}</div> : rows}
    </section>
  );
}

/**
 * «О чём здесь сказать» — the scratch notes («наброски») of a point or a sub-point, as reminders with a
 * lightbulb (owner, 2026-11-19: a reminder and a filed scratch note are one thing, pieces, several to a
 * node). The node's old one-line reminder is the first of them; every note added here is a new piece,
 * never glued onto another. A click edits, the × asks and deletes, «+ набросок» adds — the same on the
 * structure page, using the same notes as the scratch board.
 */
export function NodeSketches({ node, outlineNote, isReadOnly = false, indentClass, addRevealClass }: {
  node: OutlineNoteTarget;
  outlineNote?: OutlineNote;
  isReadOnly?: boolean;
  indentClass?: string;
  addRevealClass?: string;
}) {
  const list = useSketchList(isReadOnly);
  const { writer, onBoard, canWrite, accepts, labels } = list;
  const { byNode, onMoveSketch, holdWhileEditing } = useContext(PlacedSketchesContext);
  const notes = byNode.get(node.id) ?? [];
  // The row itself offers no command on a read-only list (`PointNote`).
  const move = (id: string) => onMoveSketch ? () => onMoveSketch(id) : undefined;
  const container = sketchListId(node);
  const reminderId = outlineNote?.text?.trim() ? outlineNoteSketchId(node) : undefined;
  const reminderItem = reminderId && sketchItemId(reminderId);
  const [reminderEditing, setReminderEditing] = useState(false);
  const entries = [...(reminderItem ? [reminderItem] : []), ...notes.map(note => sketchItemId(note.id))];
  const { gap, empty } = useMoverList(container, SKETCH_KIND, entries);
  const carryingSketch = useMoverCarried()?.kind === SKETCH_KIND;
  // Inserting before a reminder turns it into an ordinary row. Wait while its own editor still holds words.
  const gapBefore = (id: string | null) => accepts && gap?.before === id && !(id === reminderItem && reminderEditing)
    ? <MoverGap height={gap.height} className={`${indentClass} mt-1`} /> : null;
  const reminder = reminderId && outlineNote && (
    <PointNote note={outlineNote.text} onChange={outlineNote.onChange} captureSave={outlineNote.captureSave}
      onMove={move(reminderId)} onEditingChange={onBoard ? setReminderEditing : undefined} holdWhileEditing={holdWhileEditing}
      isReadOnly={isReadOnly} indentClass={indentClass} addRevealClass={addRevealClass} labels={labels} />
  );
  const rows = (
    <>
      {reminderItem && onBoard ? (
        <>
          {gapBefore(reminderItem)}
          <div {...moverEntryProps(reminderItem, SKETCH_KIND)}>{reminder}</div>
        </>
      ) : reminder}
      <SketchRows notes={notes} list={list} indentClass={indentClass} addRevealClass={addRevealClass} gapBefore={gapBefore} />
      {gapBefore(null)}
    </>
  );
  // A list with no rows is a place only while a sketch is in the hand. Its room is taken back from below (`-mb-6`), so
  // lifting a sketch moves nothing on the page; once the gap stands in it, the gap makes the room as anywhere else.
  const emptyTarget = accepts && carryingSketch && empty ? (gap ? 'min-h-6' : 'min-h-6 -mb-6') : undefined;
  return (
    <>
      {onBoard ? (
        <div {...moverContainerProps(container, accepts ? SKETCH_KIND : '')} className={emptyTarget}>{rows}</div>
      ) : rows}
      {canWrite && (
        // A refused add keeps the field open with the typed words (the save is awaited, not fired and forgotten).
        <PointNote note={undefined} indentClass={indentClass} addRevealClass={addRevealClass} labels={labels}
          onChange={() => undefined} holdWhileEditing={holdWhileEditing}
          captureSave={() => (text) => (text ? writer.addSketch!(node, text).then(() => undefined) : undefined)} />
      )}
    </>
  );
}
