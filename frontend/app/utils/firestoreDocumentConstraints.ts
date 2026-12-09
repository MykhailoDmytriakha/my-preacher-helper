import { getUtf8ByteLength } from './feedbackPayload';

/** Leave room for Firestore's representation and the engine metadata. */
export const DOCUMENT_PROOF_CEILING = 960 * 1024;

export function isFirestoreFieldName(key: string): boolean {
  return !['__proto__', 'constructor', 'prototype'].includes(key) && !/^__.*__$/.test(key) && getUtf8ByteLength(key) <= 1500;
}
