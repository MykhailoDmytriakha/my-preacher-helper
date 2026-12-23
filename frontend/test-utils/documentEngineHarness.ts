import { watchDraftReserves } from '@/data-engine/draftReserveLifecycle.client';
import { editorIdentity } from '@/data-engine/editorIdentity';
import { createIndexedDbCheckpoints } from '@/data-engine/checkpoint.client';
import { createIndexedDbCommitStore } from '@/data-engine/commits.client';
import { CollectionReader, type CollectionCursor } from '@/data-engine/collections';
import { DataEngine } from '@/data-engine/engine';
import { createIndexedDbManualScopes } from '@/data-engine/manualScopes.client';
import { ResourceObserver } from '@/data-engine/observer';
import { createOutlineTitleDraftStore } from '@/data-engine/outlineTitleDrafts.client';
import { localPlanCellEmergencyStorage } from '@/data-engine/planCellEmergency.client';
import { applyCommand } from '@/data-engine/protocol';
import { DataEngineRuntime } from '@/data-engine/runtime';
import { localCheckpointReserveStorage } from '@/data-engine/checkpointReserve.client';
import { localServiceOrderReserveStorage } from '@/data-engine/serviceOrderInputReserve.client';
import { installStorageHarness } from '@/data-engine/__tests__/storageHarness';

import type { BrowserDataEngine } from '@/data-engine/browser.client';
import type { OrdinaryEditorLeases } from '@/data-engine/ordinaryEditorLeases.client';
import type { RecoveryPresencePort } from '@/data-engine/recoveryPresence';
import type { ManualScopeStore } from '@/data-engine/manualScopes.client';
import type { CollectionTransport, CommandResult, DataCommand, DocumentData, EngineTransport, JournalEntry, ResourceRef, ResourceSnapshot } from '@/data-engine/types';

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export const settleEngine = async () => { for (let i = 0; i < 150; i++) await Promise.resolve(); };

/**
 * Actual editor/runtime/IndexedDB contracts, with only the server and browser transport replaced.
 * `cached: false` starts with no copy of the document on this device, as a link opened for the first time.
 */
export function documentEngineHarness(initial: ResourceSnapshot, { cached: onDevice = true, apply = applyCommand, editorLeases, readInitial, storageIndexes }: {
  cached?: boolean;
  editorLeases?: Pick<OrdinaryEditorLeases, 'acquire'>;
  readInitial?: (resource: ResourceRef) => ResourceSnapshot | undefined;
  storageIndexes?: Parameters<typeof installStorageHarness>[0];
  apply?: (command: DataCommand, current: ResourceSnapshot) => CommandResult | Promise<CommandResult>;
} = {}) {
  const storage = installStorageHarness(storageIndexes);
  let sequence = 0;
  // Old fixtures own one shared slot. Multi-document fixtures distinguish exact resource addresses.
  const address = (resource: ResourceRef) => readInitial ? JSON.stringify([resource.collection, resource.id]) : '';
  const root = address(initial.resource);
  const savedDocuments = new Map<string, ResourceSnapshot>([[root, copy(initial)]]);
  const cachedDocuments = new Map<string, ResourceSnapshot>(onDevice ? [[root, copy(initial)]] : []);
  const readServer = (resource: ResourceRef) => savedDocuments.get(address(resource))
    ?? readInitial?.(resource) ?? { resource, value: null, metadata: null };
  const storeServer = (snapshot: ResourceSnapshot) => savedDocuments.set(address(snapshot.resource), copy(snapshot));
  const journal = new Map<string, JournalEntry>(), receipts = new Map<string, CommandResult>();
  const transport: EngineTransport = {
    read: jest.fn(async (_owner, resource) => copy(readServer(resource))),
    send: jest.fn(async command => {
      const prior = receipts.get(command.operationId);
      if (prior) return copy(prior);
      const result = await apply(command, readServer(command.resource));
      receipts.set(command.operationId, copy(result));
      if (result.kind === 'acknowledged') storeServer(result.snapshot);
      return result;
    }),
  };
  const commits = createIndexedDbCommitStore(undefined, editorLeases), checkpoints = createIndexedDbCheckpoints();
  const outlineTitleDrafts = createOutlineTitleDraftStore();
  let engine!: DataEngine;
  let activeRuntime!: DataEngineRuntime;
  let activeObserver!: ResourceObserver;
  const createBrowser = (options?: {
    withCollections?: boolean | CollectionTransport;
    onError?: (error: unknown) => void;
    beforeSnapshotRead?: () => Promise<void>;
    beforeSnapshotWrite?: (snapshot: ResourceSnapshot) => Promise<void>;
    recoveryPresence?: RecoveryPresencePort;
    manualScopes?: ManualScopeStore;
  }): BrowserDataEngine => {
    const runtime = new DataEngineRuntime({ transport, journal: {
      list: async owner => [...journal.values()].filter(item => item.command.owner === owner).map(copy),
      put: async entry => { journal.set(entry.command.operationId, copy(entry)); },
      remove: async (_owner, id) => { journal.delete(id); },
    } });
    activeRuntime = runtime;
    const observer = new ResourceObserver({ transport, source: { listen: () => () => undefined } });
    activeObserver = observer;
    const snapshots = {
      read: async (_owner: string, resource: ResourceRef) => {
        if (options?.beforeSnapshotRead) await options.beforeSnapshotRead();
        const known = cachedDocuments.get(address(resource));
        return known ? copy(known) : undefined;
      },
      put: async (_owner: string, value: ResourceSnapshot) => {
        await options?.beforeSnapshotWrite?.(value);
        cachedDocuments.set(address(value.resource), copy(value));
      },
      list: async (owner: string, collection: string) => [...cachedDocuments.values()]
        .filter(value => value.resource.collection === collection && value.value?.userId === owner).map(copy),
    };
    let cursor: CollectionCursor | undefined;
    const collections = options?.withCollections ? new CollectionReader({ observer, snapshots, cursors: {
      read: async () => cursor,
      put: async (_owner, _collection, _expected, next) => (cursor = { ...next, revision: (cursor?.revision ?? 0) + 1 }),
    }, transport: typeof options.withCollections === 'object' ? options.withCollections : {
      list: async () => ({ snapshots: [copy(readServer(initial.resource))], nextCursor: null, version: 0 }),
      changes: async () => ({ snapshots: [copy(readServer(initial.resource))], cursor: 0, version: 0, hasMore: false }),
    } }) : undefined;
    const instance = new DataEngine({ runtime, observer, transport, commits, checkpoints,
      manualScopes: options?.manualScopes ?? createIndexedDbManualScopes(), snapshots, collections, onError: options?.onError,
      recoveryPresence: options?.recoveryPresence, operationId: () => `operation-${++sequence}`,
      planCellEmergencyStorage: localPlanCellEmergencyStorage, serviceOrderReserveStorage: localServiceOrderReserveStorage, checkpointReserveStorage: localCheckpointReserveStorage });
    const stopEmergency = watchDraftReserves(instance);
    engine = instance;
    return { engine: instance, outlineTitleDrafts, dispose: () => { stopEmergency(); instance.dispose(); },
      editorId: (resource, slot = 'default') => editorIdentity('test-tab', resource, slot, String(++sequence)) };
  };
  return { createBrowser, transport, commits, checkpoints, storage, get runtime() { return activeRuntime; }, get engine() { return engine; }, get server() { return copy(readServer(initial.resource)); },
    /** Another device's deletion the engine has not heard about yet. */
    silentRemoteDelete: () => {
      const server = readServer(initial.resource);
      storeServer({ ...server, metadata: { ...server.metadata!, revision: server.metadata!.revision + 1, deleted: true }, value: null });
    },
    /** Another device's save the engine has not heard about yet: the next command meets it as a conflict. */
    silentRemote: (patch: DocumentData) => {
      const server = readServer(initial.resource);
      storeServer({ ...server, metadata: { ...server.metadata!, revision: server.metadata!.revision + 1 }, value: { ...server.value, ...patch } });
    },
    /** Refresh subscriptions while a command is held, without awaiting the delivery queue. */
    refreshObservedResource: async () => { await activeObserver.refresh(initial.resource); await settleEngine(); },
    remote: async (patch: DocumentData) => {
      const server = readServer(initial.resource);
      storeServer({ ...server, metadata: { ...server.metadata!, revision: server.metadata!.revision + 1 }, value: { ...server.value, ...patch } });
      await engine.retry(initial.resource); await settleEngine();
    } };
}
