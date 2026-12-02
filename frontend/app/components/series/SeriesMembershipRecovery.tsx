'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';

import { SyncNotice } from '@/components/common/SyncNoticeDock';
import { DataSyncStatus, type RecoveryChoice } from '@/data-engine/DataSyncStatus';
import { membershipStageErasable, useDataMembership, useRecoveryDiscovery } from '@/data-engine/react.client';
import { useTranslation } from '@locales/useTranslation';

const SeriesMembershipDialog = dynamic(() => import('./SeriesMembershipDialog').then(module => module.SeriesMembershipDialog), { ssr: false });

/** One recovery owner per workspace, including after the originating page unmounts. */
export function SeriesMembershipRecovery() {
  const { t } = useTranslation(), actions = useDataMembership();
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
  // The owner, 02.12: «если у нас есть правильная версия на сервере, почему iPad не предлагает выбрать
  // правильную версию сервера». Each leftover is asked of the server once while the panel lives; the
  // choices show at once and the answer joins them when it comes (BUG-20261202-settled-series-action-still-offered).
  const listed = recovery.choices.map(choice => choice.id).join('\n');
  const serverHolds = useRef(actions.serverHolds);
  useEffect(() => { serverHolds.current = actions.serverHolds; });
  const asked = useRef<{ identity: object; ids: Set<string> } | null>(null);
  const [onServer, setOnServer] = useState<{ identity: object; ids: ReadonlySet<string> } | null>(null);
  const identity = actions.recoveryIdentity, ready = actions.ready;
  useEffect(() => {
    if (!ready || !listed) return;
    if (asked.current?.identity !== identity) asked.current = { identity, ids: new Set() };
    const ask = asked.current;
    for (const scopeId of listed.split('\n').filter(scopeId => !ask.ids.has(scopeId))) {
      ask.ids.add(scopeId);
      void Promise.resolve().then(() => serverHolds.current(scopeId)).then(holds => {
        if (holds) setOnServer(previous => ({ identity, ids: new Set([...(previous?.identity === identity ? previous.ids : []), scopeId]) }));
      }).catch(() => undefined);
    }
  }, [listed, ready, identity]);
  const proven = onServer?.identity === identity ? onServer.ids : null;
  const choices: RecoveryChoice[] = recovery.choices.map(choice => !proven?.has(choice.id) ? choice : { ...choice, keepServer: async () => {
    // No longer so on the server: the button goes, the ordinary choice stays.
    if (!await actions.keepServer(choice.id)) setOnServer(previous => previous && { ...previous, ids: new Set([...previous.ids].filter(other => other !== choice.id)) });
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
