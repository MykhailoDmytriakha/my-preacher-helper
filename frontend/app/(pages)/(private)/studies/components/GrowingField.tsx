'use client';

import React, { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * A ONE-LINE FIELD THAT WRAPS INSTEAD OF SCROLLING AWAY.
 *
 * A title and a verse are one line of text by nature, but not by length: a person who
 * pastes the whole verse into "Scripture" got a box scrolled to its tail — the beginning
 * of their own text was off-screen and there was no hint that anything was missing. So
 * the field is a textarea that grows to fit what is in it and stops at a few lines, while
 * behaving like an input in every way that matters: no newlines in the value, no resize
 * handle, and Enter submits the dialog rather than breaking the line.
 */
export interface GrowingFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  fieldRef?: React.MutableRefObject<HTMLTextAreaElement | null>;
}

export function GrowingField({ id, value, onChange, placeholder, disabled, className, fieldRef }: GrowingFieldProps) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const attach = useCallback(
    (node: HTMLTextAreaElement | null) => {
      localRef.current = node;
      if (fieldRef) fieldRef.current = node;
    },
    [fieldRef]
  );

  // Height follows the content on every change, including the value arriving from the
  // outside — the key passage the cutter found replaces the verse without anyone typing.
  useLayoutEffect(() => {
    const field = localRef.current;
    if (!field) return;
    field.style.height = 'auto';
    // `box-sizing: border-box` means the height set here INCLUDES the borders, while
    // scrollHeight does not: without adding them back the box is two pixels short and the
    // last line can still be scrolled a little, which is exactly the defect being fixed.
    const borders = field.offsetHeight - field.clientHeight;
    if (field.scrollHeight > 0) field.style.height = `${field.scrollHeight + borders}px`;
  }, [value]);

  return (
    <textarea
      ref={attach}
      id={id}
      rows={1}
      value={value}
      // A pasted line break would travel into the sermon's own title; it is folded into a
      // space here, where the person can still see what happened.
      onChange={(event) => onChange(event.target.value.replace(/[\r\n]+/g, ' '))}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        const form = event.currentTarget.form;
        if (form && typeof form.requestSubmit === 'function') form.requestSubmit();
      }}
      placeholder={placeholder}
      disabled={disabled}
      className={className}
    />
  );
}
