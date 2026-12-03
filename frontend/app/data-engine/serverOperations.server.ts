import 'server-only';

import { z } from 'zod';

import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { normalizeAiModelDefaults } from '@/services/aiModelDefaults.server';
import { withStore } from '@/services/storeAvailability.server';
import { normalizeEntitlementWithModelPreferences } from '@/services/userEntitlement.server';
import { formatAccountReadVersion } from '@/utils/accountReadVersion';

import { acknowledgeAudioExport as acknowledge, beginAudioExportBatch as begin } from './audioExport.server';
import { MAX_SERIES_TRANSFER_MEMBERS } from './protocol';
import { rowHistoryResponse } from './rowHistoryHttp.server';
import { assertDataEngineEnabled, createAudioExportStore, readAccountEntitlementSnapshot, readCommandBody, readSeriesCatalogProof, readSeriesRemovalProof as readRemovalProof, recordSharedNoteView as recordView, serverErrorResponse } from './server';

import type { BeginAudioExportInput } from './audioExport.server';
import type { RowHistory, RowHistoryContext } from './rowHistoryHttp.server';

export { AudioExportError, audioExportFingerprint } from './audioExport.server';

/** Public server operations expose outcomes, never persistence handles or injection seams. */
export function beginAudioExportBatch(input: BeginAudioExportInput) {
  return begin(input, { store: createAudioExportStore(input.userId, input.sermonId) });
}

export function acknowledgeAudioExport(userId: string, sermonId: string, exportId: string): Promise<void> {
  return acknowledge(userId, sermonId, exportId, { store: createAudioExportStore(userId, sermonId) });
}

/** Count only the still-live exact capability and publish its owner feed atomically. */
export function recordSharedNoteView(linkId: string, token: string): Promise<void> {
  return recordView(linkId, token);
}

/** The same source instant anchors both data inputs and time-dependent entitlement rules. */
export async function readAccountEntitlement(uid: string) {
  const { userData, defaultsData, readTime } = await readAccountEntitlementSnapshot(uid);
  const now = readTime.toDate();
  return {
    entitlement: normalizeEntitlementWithModelPreferences(userData, now),
    configuredDefaults: normalizeAiModelDefaults(defaultsData).effective,
    now,
    readVersion: formatAccountReadVersion(readTime),
  };
}


/** Read one specific owner-scoped row history through its existing HTTP contract. */
export function readDocumentRowHistory(request: Request, context: RowHistoryContext, history: RowHistory): Promise<Response> {
  return rowHistoryResponse(request, context, history);
}

const seriesCatalogInput = z.object({
  destination: z.string().optional(),
  otherSources: z.array(z.string()).max(MAX_SERIES_TRANSFER_MEMBERS).default([]),
  members: z.array(z.object({ collection: z.enum(['sermons', 'groups']), id: z.string() })).min(1).max(MAX_SERIES_TRANSFER_MEMBERS),
}).refine(({ destination, otherSources, members }) => destination === undefined ? !otherSources.length : members.length >= 2);

export async function readSeriesRemovalProof(request: Request, context: { params: Promise<{ collection: string; id: string }> }): Promise<Response> {
  const startedAt = performance.now();
  const owner = await getRequiredAuthenticatedUid(request);
  if (!owner) return Response.json({ code: 'unauthenticated' }, { status: 401 });
  try {
    const member = await context.params;
    assertDataEngineEnabled('series');
    if (request.method === 'POST') {
      if (member.collection !== 'series') return Response.json({ code: 'invalid-argument' }, { status: 400 });
      const payload = seriesCatalogInput.safeParse(await readCommandBody(request));
      if (!payload.success) return Response.json({ code: 'invalid-argument' }, { status: 400 });
      const { members, destination, otherSources } = payload.data;
      new Set(members.map(item => item.collection)).forEach(assertDataEngineEnabled);
      // With no source IDs, the route itself identifies the destination.
      const sources = destination === undefined ? [] : [member, ...otherSources.map(id => ({ collection: 'series', id }))];
      const target = { collection: 'series', id: destination ?? member.id };
      const proof = await withStore(() => readSeriesCatalogProof(owner, sources, members, target), { startedAt });
      return Response.json(proof, { headers: { 'Cache-Control': 'no-store' } });
    }
    assertDataEngineEnabled(member.collection);
    const query = new URL(request.url).searchParams;
    const source = { collection: 'series', id: query.get('source') ?? '' };
    const destination = query.get('destination');
    const proof = await withStore(() => readRemovalProof(owner, source, member,
      destination === null ? undefined : { collection: 'series', id: destination }), { startedAt });
    return Response.json(proof, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return serverErrorResponse(error);
  }
}
