'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';

import { SyncNotice } from '@/components/common/SyncNoticeDock';
import { DataSyncStatus, type RecoveryChoice } from '@/data-engine/DataSyncStatus';
import { membershipStageErasable, useDataMembership, useRecoveryDiscovery } from '@/data-engine/react.client';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useTranslation } from '@locales/useTranslation';

const SeriesMembershipDialog = dynamic(() => import('./SeriesMembershipDialog').then(module => module.SeriesMembershipDialog), { ssr: false });

type ServerChecks = { identity: object; ids: Set<string> };

/** One recovery owner per workspace, including after the originating page unmounts. */
export function SeriesMembershipRecovery() {
  const { t } = useTranslation(), actions = useDataMembership();
  const online = useOnlineStatus();
  const [selected, setSelected] = useState<{ identity: object; id: string } | null>(null);
  const id = selected?.identity === actions.recoveryIdentity ? selected.id : null;
  const recovery = useRecoveryDiscovery({ identity: actions.recoveryIdentity, enabled: actions.ready,
    version: `${actions.recoveryVersion}:${id ?? ''}`,
    // A sermon a gone page left is settled when «Новая проповедь» opens next (EngineCreateSermonModal), not offered here.
    list: async () => (await actions.listRecoveryChoices())
      .filter(record => !record.creation).map(source => {
      const record = source;
      const action = record.action;
      const targetId = action?.kind === 'assign' ? action.targetId : action?.kind === 'reorder' ? action.seriesId : null;
      const target = targetId ? record.pins.find(pin => pin.baseline.resource.id === targetId) : null;
      return { id: record.scopeId, title: String(target?.predecessor?.value?.title ?? target?.baseline.value?.title ?? t('navigation.series')),
        preview: t(action?.kind === 'reorder' ? 'workspaces.series.actions.reorder'
          : action?.kind === 'remove' ? 'workspaces.series.actions.removeFromSeries' : 'workspaces.series.membershipAssignment'),
        // A sent action is cancelled from its window («Отменить это действие»); offering «Удалить» here
        // showed a press the store refuses (BUG-20261201-recovery-panel-hides-its-way-out).
        ...(membershipStageErasable(record) && { discard: () => actions.discardRecovery(source) }) };
    }),
    recover: async id => {
      const record = (await actions.listRecoveryChoices()).find(record => record.scopeId === id);
      if (!record) throw Object.assign(new Error('This draft is no longer available'), { code: 'draft-gone' });
      setSelected({ identity: actions.recoveryIdentity, id });
    } });
  // The ordinary choices are available immediately. Check the server once per leftover in each
  // connected period, so a panel opened offline can show the saved version when the server returns.
  const listed = recovery.choices.map(choice => choice.id).join('\n');
  const serverHolds = useRef(actions.serverHolds);
  useEffect(() => { serverHolds.current = actions.serverHolds; });
  const asked = useRef<ServerChecks | null>(null);
  useEffect(() => () => { asked.current = null; }, []);
  const [onServer, setOnServer] = useState<{ checks: ServerChecks; ids: ReadonlySet<string> } | null>(null);
  const identity = actions.recoveryIdentity, ready = actions.ready;
  useEffect(() => {
    if (!online) {
      asked.current = null;
      setOnServer(null);
      return;
    }
    if (!ready || !listed) return;
    if (asked.current?.identity !== identity) asked.current = { identity, ids: new Set() };
    const checks = asked.current;
    const checkServer = serverHolds.current;
    for (const scopeId of listed.split('\n').filter(scopeId => !checks.ids.has(scopeId))) {
      checks.ids.add(scopeId);
      void Promise.resolve().then(() => asked.current === checks && checkServer(scopeId)).then(holds => {
        if (holds && asked.current === checks) {
          setOnServer(previous => ({ checks, ids: new Set([...(previous?.checks === checks ? previous.ids : []), scopeId]) }));
        }
      }).catch(() => undefined);
    }
  }, [listed, ready, identity, online]);
  const proven = online && onServer?.checks.identity === identity ? onServer : null;
  const choices: RecoveryChoice[] = recovery.choices.map(choice => !proven?.ids.has(choice.id) ? choice : { ...choice, keepServer: async () => {
    if (!await actions.keepServer(choice.id)) {
      // An earlier press may finish after another connection has checked the same action.
      setOnServer(previous => previous?.checks === proven.checks
        ? { ...previous, ids: new Set([...previous.ids].filter(other => other !== choice.id)) } : previous);
    }
  } });
  return <>
    {!id && (recovery.choices.length > 0 || recovery.error) && <SyncNotice><section className="mb-4 space-y-2 rounded-lg border border-amber-200 p-3 dark:border-amber-700">
      <h2 className="font-semibold">{t(choices.length > 0 && choices.every(choice => choice.keepServer)
        ? 'workspaces.series.membershipRecoveryOnServer' : 'workspaces.series.membershipRecovery')}</h2>
      <DataSyncStatus subject={actions.recoveryIdentity} status={null} recoveryChoices={choices} recoveryLoading={recovery.loading}
        recoveryError={recovery.error} onRecover={recovery.recover} onDiscardRecovery={recovery.discard} selectSingleChoice />
    </section></SyncNotice>}
    {id && <SeriesMembershipDialog key={id} mode="recover" recoveryId={id} seriesId="" onClose={() => setSelected(null)} />}
  </>;
}
