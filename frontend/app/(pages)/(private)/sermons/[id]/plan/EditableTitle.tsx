import { Pencil } from "lucide-react";
import React, { useState } from "react";
import TextareaAutosize from "react-textarea-autosize";

import hoverActions from "@/components/ui/HoverActions.module.css";

/**
 * A HEADING THAT CAN BE REWRITTEN IN PLACE.
 *
 * The wording of a point is refined while its text is being written — that is when you find
 * out what it is really about. Until now the only way to change it was to leave for the
 * structure editor and come back, so plans here carried headings their author had outgrown.
 *
 * Enter and leaving the field commit; Escape restores what was there. An empty name is never
 * committed: a nameless point is unreachable in every list, and clearing the field is never a
 * request for that.
 *
 * The heading is pressed itself; the pencil after its last word only says so: in sight on a touch screen, with a mouse
 * while the pointer is over the heading's row (`hoverActions.row`). A long name goes on to the next line, never cut.
 */
export function EditableTitle({ value, onRename, ariaLabel, disabled }: {
  value: string;
  onRename: (next: string) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  const commit = () => {
    setEditing(false);
    // The field grows over several lines, but a name is one: a pasted line break is a space.
    const next = draft.replace(/\s+/g, " ").trim();
    if (!next || next === value) {
      setDraft(value);
      return;
    }
    onRename(next);
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => { setDraft(value); setEditing(true); }}
        aria-label={ariaLabel}
        disabled={disabled}
        className="min-w-0 rounded px-1 text-left [overflow-wrap:anywhere] hover:bg-black/5 dark:hover:bg-white/10"
      >
        {value}
        <span className={hoverActions.actions}>
          <Pencil aria-hidden="true" className="ml-2 inline-block h-3.5 w-3.5 align-baseline opacity-60" />
        </span>
      </button>
    );
  }

  return (
    <TextareaAutosize
      autoFocus
      value={draft}
      aria-label={ariaLabel}
      disabled={disabled}
      onFocus={(event) => event.currentTarget.setSelectionRange(draft.length, draft.length)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={(event) => {
        // Disabling the enclosing fieldset can move focus to the comparison. Keep the unfinished title.
        if (!event.currentTarget.matches(':disabled')) commit();
      }}
      onKeyDown={(event) => {
        // Enter that ends a composed word (an input method) is not the end of the name.
        if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); commit(); }
        if (event.key === "Escape") { setDraft(value); setEditing(false); }
      }}
      className="min-w-0 flex-1 resize-none rounded border-0 bg-white px-1 py-0 text-inherit ring-1 ring-gray-300 focus:outline-none focus:ring-2 focus:ring-blue-400 dark:ring-gray-600 dark:bg-gray-900"
    />
  );
}
