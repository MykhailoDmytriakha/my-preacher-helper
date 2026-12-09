import { DOCUMENT_PROOF_CEILING } from '@/utils/firestoreDocumentConstraints';

export function documentProofHeadroom(value: object, metadata: object | undefined): number {
  return DOCUMENT_PROOF_CEILING - Buffer.byteLength(JSON.stringify({ ...value, _dataEngine: metadata }));
}
