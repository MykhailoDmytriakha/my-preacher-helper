'use client';

import React, { createContext, useContext, useMemo, useState } from 'react';

import { SKETCH_KIND, sketchItemId, sketchListId } from '@/(pages)/(private)/sermons/[id]/structure/sketchMover';
import PointNote from '@/components/PointNote';
import { useStructureWriter } from '@/components/sermon/structureWriter';
import { MoverGap, moverContainerProps, moverEntryProps, useHasMoverBoard, useMoverCarried, useMoverItem, useMoverList } from '@/mover/react';
import { outlineNoteSketchId, scratchByOutlineNode } from '@/utils/scratchPlacement';
import { useTranslation } from '@locales/useTranslation';

import type { ScratchNote, SermonOutline } from '@/models/models';
import type { OutlineNoteTarget, SaveSermonNoteText } from '@/utils/sermonNoteText';

const NO_NOTES = new Map<string, ScratchNote[]>();
const PlacedSketchesContext = createContext<{
  byNode: Map<string, ScratchNote[]>;
  onMoveSketch?: (id: string) => void;
  holdWhileEditing?: () => () => void;
}>({ byNode: NO_NOTES });

/**
 * Lets every point and sub-point below show the scratch notes filed under it. The outline is the one the
 * screen shows, so a point renamed or moved there still finds its notes.
 */
export function PlacedSketchesProvider({ notes, outline, onMoveSketch, holdWhileEditing, children }: {
  notes: readonly ScratchNote[] | undefined; outline: SermonOutline | undefined; children: React.ReactNode;
  onMoveSketch?: (id: string) => void;
  holdWhileEditing?: () => () => void;
}) {
  const byNode = useMemo(() => (notes?.length ? scratchByOutlineNode(notes, outline) : NO_NOTES), [notes, outline]);
  const value = useMemo(() => ({ byNode, onMoveSketch, holdWhileEditing }), [byNode, onMoveSketch, holdWhileEditing]);
  return <PlacedSketchesContext.Provider value={value}>{children}</PlacedSketchesContext.Provider>;
}

/** The node's old one-line reminder, still kept in the point itself, with its own guarded way of saving. */
interface OutlineNote {
  text?: string;
  onChange: (note: string | undefined) => void;
  captureSave?: () => SaveSermonNoteText;
}

function SketchRow({ id, onBoard, ...noteProps }: React.ComponentProps<typeof PointNote> & { id: string; onBoard: boolean }) {
  const [editing, setEditing] = useState(false);
  const { props } = useMoverItem(sketchItemId(id), SKETCH_KIND, { disabled: editing || noteProps.isReadOnly, cardKinds: SKETCH_KIND });
  // The wrapper stays a plain block, so the page at rest stands exactly as without the mover: the note's top margin
  // passes through it as before. The gap carries the same margin (`gapBefore`), and lifting a row moves nothing.
  return (
    <div data-testid={`node-sketch-${id}`} {...(onBoard && props)}
      data-gesture-ignore={onBoard && props.onPointerDown ? true : undefined}>
      <PointNote {...noteProps} onEditingChange={onBoard ? setEditing : undefined} />
    </div>
  );
}

/**
 * «О чём здесь сказать» — the scratch notes («наброски») of a point or a sub-point, as reminders with a
 * lightbulb (owner, 2026-11-19: a reminder and a filed scratch note are one thing, pieces, several to a
 * node). The node's old one-line reminder is the first of them; every note added here is a new piece,
 * never glued onto another. A click edits, the × asks and deletes, «+ набросок» adds — the same on the
 * structure page and in the structure editor, and the same notes as on the «Наброски» board.
 */
export function NodeSketches({ node, outlineNote, isReadOnly = false, indentClass, addRevealClass }: {
  node: OutlineNoteTarget;
  outlineNote?: OutlineNote;
  isReadOnly?: boolean;
  indentClass?: string;
  addRevealClass?: string;
}) {
  const { t } = useTranslation();
  const writer = useStructureWriter();
  const { byNode, onMoveSketch, holdWhileEditing } = useContext(PlacedSketchesContext);
  const notes = byNode.get(node.id) ?? [];
  // The row itself offers no command on a read-only list (`PointNote`).
  const move = (id: string) => onMoveSketch ? () => onMoveSketch(id) : undefined;
  const labels = {
    label: t('scratch.node.label'), placeholder: t('planEditor.note.placeholder'), clear: t('scratch.node.delete'),
    add: t('scratch.node.add'), deleteConfirm: { key: 'scratch.node.deleteConfirm' },
  };
  const canWrite = !isReadOnly && Boolean(writer.addSketch && writer.editSketch && writer.deleteSketch);
  const onBoard = useHasMoverBoard();
  const accepts = onBoard && canWrite;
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
      {notes.map(note => (
        <React.Fragment key={note.id}>
          {gapBefore(sketchItemId(note.id))}
          <SketchRow id={note.id} onBoard={onBoard} note={note.text} isReadOnly={!canWrite} indentClass={indentClass}
            addRevealClass={addRevealClass} labels={labels} onMove={move(note.id)} holdWhileEditing={holdWhileEditing}
            onChange={(text) => { void (text ? writer.editSketch?.(note, text) : writer.deleteSketch?.(note))?.catch(() => undefined); }}
            captureSave={writer.captureSketchEdit && (() => {
              const save = writer.captureSketchEdit!(note);
              // A cleared note is deleted, not left as an empty piece (the guarded text write keeps words only).
              return (text) => (text ? save(text) : writer.deleteSketch?.(note).then(() => undefined));
            })} />
        </React.Fragment>
      ))}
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
