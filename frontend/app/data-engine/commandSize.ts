/** Bound the uncompressed UTF-8 request body at the data engine route. */
export const MAX_COMMAND_BYTES = 1024 * 1024;

/** Leave room for Firestore's representation and the engine metadata. */
export const DOCUMENT_PROOF_CEILING = 960 * 1024;
