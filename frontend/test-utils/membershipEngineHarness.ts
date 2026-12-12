import { inMemoryRelationReader } from './inMemoryRelationReader';
import { editorIdentity } from '@/data-engine/editorIdentity';
import { createIndexedDbCheckpoints } from '@/data-engine/checkpoint.client';
import { createIndexedDbCommitStore } from '@/data-engine/commits.client';
import { CollectionReader, type CollectionCursor } from '@/data-engine/collections';
import { DataEngine, type DataEngineOptions } from '@/data-engine/engine';
import { createIndexedDbManualScopes } from '@/data-engine/manualScopes.client';
import { createIndexedDbMembershipScopes } from '@/data-engine/membershipScopes.client';
import { ResourceObserver } from '@/data-engine/observer';
import { metadataAfterOutlinePointPlacement } from '@/data-engine/outlinePointPlacement.server';
import { DataEngineRuntime } from '@/data-engine/runtime';
import { metadataAfterSeriesItemPlacement } from '@/data-engine/seriesItemPlacement.server';
import { planDataCommand } from '@/data-engine/serverRelations';
import { installStorageHarness } from '@/data-engine/__tests__/storageHarness';

import type { BrowserDataEngine } from '@/data-engine/browser.client';
import type { ManualScopeStore } from '@/data-engine/manualScopes.client';
import type { RecoveryPresencePort } from '@/data-engine/recoveryPresence';
import type { CommandResult, EngineTransport, JournalEntry, ResourceRef, ResourceSnapshot } from '@/data-engine/types';

const copy = <T,>(value: T): T => value === undefined ? value : JSON.parse(JSON.stringify(value)) as T;
const key = (resource: ResourceRef) => JSON.stringify([resource.collection, resource.id]);

/** Real collection, stage, queue and transaction planner; only I/O is replaced. */
export function membershipEngineHarness(initial: ResourceSnapshot[]) {
  const disk = installStorageHarness();
  const server = new Map(initial.map(snapshot => [key(snapshot.resource), copy(snapshot)]));
  const owners = new Map(initial.map(snapshot => [key(snapshot.resource), snapshot.value?.userId]));
  const cached = new Map(initial.map(snapshot => [key(snapshot.resource), copy(snapshot)]));
  const journal = new Map<string, JournalEntry>(), receipts = new Map<string, CommandResult>();
  const cursors = new Map<string, CollectionCursor>();
  let sequence = 0, version = 1, engine!: DataEngine, activeRuntime!: DataEngineRuntime;
  const read = (resource: ResourceRef) => copy(server.get(key(resource)) ?? { resource, value: null, metadata: null });
  const seriesMetadata = new Map<string, unknown>();
  // The transaction planner needs the same placement history as processCommand. A preceding
  // text-only save increments the revision without breaking the continuity of a point.
  const outlineMetadata = new Map<string, unknown>();
  const rememberOutline = (snapshot: ResourceSnapshot, write?: Parameters<typeof metadataAfterOutlinePointPlacement>[2]) => {
    if (snapshot.resource.collection !== 'sermons') return;
    const id = key(snapshot.resource);
    const previous = server.get(id);
    const stored = previous && { ...previous.value, _dataEngine: outlineMetadata.get(id) };
    outlineMetadata.set(id, metadataAfterOutlinePointPlacement(snapshot, stored, write));
  };
  const rememberSeries = (snapshot: ResourceSnapshot, writes?: Parameters<typeof metadataAfterSeriesItemPlacement>[2]) => {
    if (snapshot.resource.collection !== 'series') return;
    const previous = server.get(key(snapshot.resource));
    const stored = previous && { ...previous.value, _dataEngine: seriesMetadata.get(key(snapshot.resource)) };
    seriesMetadata.set(key(snapshot.resource), metadataAfterSeriesItemPlacement(snapshot, stored, writes));
  };
  for (const snapshot of initial) { rememberSeries(snapshot); rememberOutline(snapshot); }
  const transport: EngineTransport = {
    read: jest.fn(async (_owner, resource) => read(resource)),
    send: jest.fn(async command => {
      if (receipts.has(command.operationId)) return copy(receipts.get(command.operationId)!);
      const plan = await planDataCommand(command, read(command.resource), {
        ...inMemoryRelationReader(command.owner, read, () => server.values()),
        ...(command.resource.collection === 'sermons' && {
          serviceOrderPlacement: { rawMetadata: outlineMetadata.get(key(command.resource)), serverMs: Date.now() },
        }),
        seriesPlacementMetadata: resource => seriesMetadata.get(key(resource)),
      });
      for (const snapshot of plan.writes) {
        rememberOutline(snapshot, key(snapshot.resource) === key(command.resource) ? plan.outlinePointPlacement : undefined);
        rememberSeries(snapshot, key(snapshot.resource) === key(command.resource) ? plan.seriesItemPlacement : undefined);
        server.set(key(snapshot.resource), copy(snapshot)); owners.set(key(snapshot.resource), command.owner); }
      if (plan.writes.length) version += 1;
      const result = plan.result.kind === 'acknowledged' ? { ...plan.result,
        relatedSnapshots: plan.writes.filter(snapshot => key(snapshot.resource) !== key(command.resource)) } : plan.result;
      receipts.set(command.operationId, copy(result)); return result;
    }),
  };
  const commits = createIndexedDbCommitStore(), scopes = createIndexedDbMembershipScopes();
  const collectionTransport = {
    list: jest.fn(async (owner: string, collection: string) => ({ snapshots: copy([...server.values()].filter(snapshot => snapshot.resource.collection === collection && owners.get(key(snapshot.resource)) === owner)), nextCursor: null, version, legacyOpen: true })),
    changes: jest.fn(async () => ({ snapshots: [], cursor: version, version, hasMore: false, legacyOpen: true })),
  };
  const createBrowser = (options?: {
    onError?: DataEngineOptions['onError'];
    recoveryPresence?: RecoveryPresencePort;
    manualScopes?: ManualScopeStore;
    beforeSnapshotRead?: () => Promise<void>;
  }): BrowserDataEngine => {
    const runtime = new DataEngineRuntime({ transport, journal: {
      list: async owner => copy([...journal.values()].filter(entry => entry.command.owner === owner)),
      put: async entry => { journal.set(entry.command.operationId, copy(entry)); },
      remove: async (_owner, id) => { journal.delete(id); },
    } });
    activeRuntime = runtime;
    const snapshots = {
      read: async (_owner: string, resource: ResourceRef) => {
        if (options?.beforeSnapshotRead) await options.beforeSnapshotRead();
        return copy(cached.get(key(resource)));
      },
      readMany: async (_owner: string, resources: readonly ResourceRef[]) => copy(resources.map(resource => cached.get(key(resource)))),
      put: async (_owner: string, snapshot: ResourceSnapshot) => { cached.set(key(snapshot.resource), copy(snapshot)); },
      withSeriesChoiceFence: async <T,>(owner: string, seriesId: string | null,
        decide: (rows: ResourceSnapshot[], signal: AbortSignal) => Promise<T>) => {
        const rows = [...cached.values()].filter(snapshot => snapshot.resource.collection === 'series'
          && owners.get(key(snapshot.resource)) === owner && (seriesId === null || snapshot.resource.id === seriesId));
        return decide(copy(rows), new AbortController().signal);
      },
      list: async (owner: string, collection: string) => copy([...cached.values()].filter(snapshot => snapshot.resource.collection === collection && owners.get(key(snapshot.resource)) === owner)),
    };
    const observer = new ResourceObserver({ transport, source: { listen: () => () => undefined } });
    const collections = new CollectionReader({ observer, snapshots, cursors: {
      read: async (owner, collection) => copy(cursors.get(`${owner}:${collection}`)),
      put: async (owner, collection, expected, next) => {
        const value = { ...next, revision: (expected?.revision ?? 0) + 1 }; cursors.set(`${owner}:${collection}`, value); return copy(value);
      },
    }, transport: collectionTransport });
    engine = new DataEngine({ transport, runtime, snapshots, observer, collections, commits, checkpoints: createIndexedDbCheckpoints(),
      membershipScopes: scopes, manualScopes: options?.manualScopes ?? createIndexedDbManualScopes(),
      recoveryPresence: options?.recoveryPresence, onError: options?.onError, operationId: () => `operation-${++sequence}` });
    const instance = engine;
    return { engine: instance, dispose: () => instance.dispose(), editorId: (resource, slot = 'default') => editorIdentity('test-tab', resource, slot, String(++sequence)) };
  };
  return { createBrowser, transport, collectionTransport, commits, scopes, disk, read, get engine() { return engine; }, get runtime() { return activeRuntime; },
    replace: (snapshot: ResourceSnapshot) => { rememberSeries(snapshot); rememberOutline(snapshot); server.set(key(snapshot.resource), copy(snapshot)); if (snapshot.value) owners.set(key(snapshot.resource), snapshot.value.userId); version += 1; } };
}
