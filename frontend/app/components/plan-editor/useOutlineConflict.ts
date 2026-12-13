'use client';

import { useCallback, useRef, useState } from 'react';

import { usePersistedConflict } from '@/hooks/usePersistedConflict';
import { validOutlineConflict } from '@/utils/refusedDraftPayloads';

import type { PersistedConflict, PersistedConflictWriteOptions } from '@/hooks/usePersistedConflict';
import type { SermonOutline } from '@/models/models';
import type { OutlineTitleOpening } from '@/utils/sermonNoteText';

export interface OutlineConflictPayload {
  outline: SermonOutline;
  serverOutline: SermonOutline | null;
  /** Absence marks a legacy copy whose changed fields cannot be inferred. Null is a known absence. */
  baseOutline?: SermonOutline | null;
  resolution?: 'local';
  titleChoice?: OutlineTitleOpening;
  reviewWhole?: boolean;
}
export type OutlineConflictRecord = PersistedConflict<OutlineConflictPayload>;
export type OutlineConflictController = ReturnType<typeof useOutlineConflict>;

/** One durable question or selected pending value; storage and conditional clearing stay shared. */
export function useOutlineConflict(owner: string, id: string) {
  const identity=JSON.stringify([owner,id]), current=useRef(identity);
  current.current=identity;
  const holds=useRef(new Map<string,number>());
  const [editingIdentity,setEditingIdentity]=useState<string|null>(null);
  const editing=editingIdentity===identity;
  const preserveSelectionOnWake=useCallback(() => (holds.current.get(identity)??0)>0,[identity]);
  const [record, setRecord, ready, choices] = usePersistedConflict<OutlineConflictPayload>(owner,id,'outlineConflict',validOutlineConflict,preserveSelectionOnWake,'review');
  const capture=choices.capture;
  const get=useCallback(() => current.current===identity ? capture()?.value ?? null : null,[identity,capture]);
  const put=useCallback((next:OutlineConflictRecord | null, options?:PersistedConflictWriteOptions<OutlineConflictPayload>) => {
    const previous=get();
    setRecord(next,id,previous ?? undefined,options);
  },[id,setRecord,get]);
  const ask=useCallback((outline:SermonOutline,base:SermonOutline | null,serverOutline:SermonOutline | null,reviewWhole=false) => {
    const next={payload:{outline,baseOutline:base,serverOutline,...(reviewWhole && {reviewWhole})},actualRevision:0};
    setRecord(next,id);
  },[id,setRecord]);
  const retain=useCallback((outline:SermonOutline,base:SermonOutline | null,serverOutline:SermonOutline | null,reviewWhole=false) => {
    // Keep a departed refusal in its original owner/document namespace; the storage hook
    // guards view publication, so an old outcome cannot alter the new current editor.
    const next={payload:{outline,baseOutline:base,serverOutline,...(reviewWhole && {reviewWhole})},actualRevision:0};
    let durable = false;
    setRecord(next,id,undefined,{
      preserveSelection:(holds.current.get(identity)??0)>0,
      onDurablyStored: () => { durable = true; },
    });
    return durable;
  },[id,setRecord,identity]);
  // These are the copies at the time the answer STARTS. Never sweep up later decisions with the same words.
  const answerOptions = useCallback((answered: OutlineConflictRecord) => ({
    preserveSelection: (holds.current.get(identity) ?? 0) > 0,
    equivalents: choices.copies.map(copy => copy.value).filter(value => value.payload.resolution === 'local' && value !== answered),
  }), [choices.copies, identity]);
  /**
   * A choice whose write was refused again becomes a question again, in the place of that very copy: the store
   * keeps the answered copy until the new one is durable, and the selection stays where it was.
   */
  const reask=useCallback((answered:OutlineConflictRecord,outline:SermonOutline,base:SermonOutline | null,serverOutline:SermonOutline | null,reviewWhole=false) => {
    return setRecord({payload:{outline,baseOutline:base,serverOutline,...(reviewWhole && {reviewWhole})},actualRevision:0},id,answered,answerOptions(answered));
  },[id,setRecord,answerOptions]);
  const edit=useCallback((outline:SermonOutline) => {
    const previous=get();
    if (previous) put({...previous,payload:{...previous.payload,outline}});
  },[get,put]);
  const select=useCallback((outline:SermonOutline,serverOutline:SermonOutline | null,titleChoice?:OutlineTitleOpening) => {
    put({payload:{outline,baseOutline:serverOutline,serverOutline,resolution:'local',...(titleChoice && {titleChoice})},actualRevision:0});
  },[put]);
  const clear=useCallback(() => put(null,{preserveSelection:(holds.current.get(identity)??0)>0}),[put,identity]);
  const retire=useCallback((captured:OutlineConflictRecord | null): void | Promise<void> => {
    if (captured?.payload.resolution==='local') return setRecord(null,id,captured,answerOptions(captured));
  },[id,setRecord,answerOptions]);
  const reload=choices.reload;
  const holdSelection=useCallback(() => {
    const heldIdentity=identity;
    holds.current.set(heldIdentity,(holds.current.get(heldIdentity)??0)+1);
    if(current.current===heldIdentity)setEditingIdentity(heldIdentity);
    let released=false;
    return () => {
      if(released)return;
      released=true;
      const count=holds.current.get(heldIdentity)??0;
      if(count<=1)holds.current.delete(heldIdentity);
      else holds.current.set(heldIdentity,count-1);
      if(count<=1&&current.current===heldIdentity){
        setEditingIdentity(null);
        reload();
      }
    };
  },[identity,reload]);
  return {identity,record:ready ? record : null,ready,editing,get,ask,retain,reask,edit,select,clear,retire,holdSelection,choices};
}
