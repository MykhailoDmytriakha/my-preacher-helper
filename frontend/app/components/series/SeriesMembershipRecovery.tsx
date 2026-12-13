'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState } from 'react';

import { SyncNotice } from '@/components/common/SyncNoticeDock';
import { DataSyncStatus, type RecoveryChoice } from '@/data-engine/DataSyncStatus';
import { memberKey, membershipItems, membershipStageErasable, useDataMembership, useRecoveryDiscovery } from '@/data-engine/react.client';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useTranslation } from '@locales/useTranslation';

import { usePublishSeriesMembershipCoverage } from './SeriesMembershipCoverage';
import { useMembershipRecoveryTitles } from './useMembershipRecoveryTitles';

import type { MembershipRef } from '@/data-engine/membershipIntent';
import type { MembershipScopeRecord } from '@/data-engine/membershipScope';

const SeriesMembershipDialog = dynamic(() => import('./SeriesMembershipDialog').then(module => module.SeriesMembershipDialog), { ssr: false });

type ServerChecks = { identity: object; keys: Map<string, object> };

const MAX_SHOWN_MEMBERS = 2;

function describeAction(record: MembershipScopeRecord) {
  const { action, pins } = record;
  const targetId = action?.kind === 'assign' ? action.targetId : action?.kind === 'reorder' ? action.seriesId : null;
  const refs = action?.kind === 'assign' || action?.kind === 'remove' ? action.refs : [];
  const removed = new Set(action?.kind === 'remove' ? refs.map(memberKey) : []);
  const target = targetId ? pins.find(pin => pin.baseline.resource.id === targetId) : undefined;
  const affected = (target ? [target] : removed.size ? pins : []).flatMap(pin => {
    const value = pin.predecessor?.value ?? pin.baseline.value;
    return value && (target || membershipItems(value).some(item => removed.has(memberKey(item)))) ? [value] : [];
  });
  const series = affected.flatMap(({ title }) => typeof title === 'string' && title.trim() ? [title.trim()] : []);
  const moved = action?.kind === 'reorder' ? new Set(action.reorder?.map(step => step.itemId)) : undefined;
  const members: readonly MembershipRef[] = moved?.size
    ? affected.flatMap(value => membershipItems(value).filter(item => moved.has(item.id))) : refs;
  return { series, members: members.slice(0, MAX_SHOWN_MEMBERS), remaining: Math.max(0, members.length - MAX_SHOWN_MEMBERS) };
}

function distinguishChoices(choices: RecoveryChoice[]): RecoveryChoice[] {
  const counts = new Map<string, number>();
  for (const { title } of choices) counts.set(title, (counts.get(title) ?? 0) + 1);
  const positions = new Map<string, number>();
  return choices.map(choice => {
    if (counts.get(choice.title) === 1) return choice;
    const position = (positions.get(choice.title) ?? 0) + 1;
    positions.set(choice.title, position);
    return { ...choice, title: choice.title + ` (${position}/${counts.get(choice.title)})` };
  });
}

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
      const action = source.action;
      return { id: source.scopeId, requestIds: source.requestIds, ...describeAction(source),
        serverCheckKey: actions.serverCheckKey(source),
        actionLabel: action?.kind === 'reorder' ? 'workspaces.series.actions.reorder'
          : action?.kind === 'remove' ? 'workspaces.series.actions.removeFromSeries' : 'workspaces.series.membershipAssignment',
        // A sent action can be cancelled from its window (BUG-20261201-recovery-panel-hides-its-way-out).
        ...(membershipStageErasable(source) && { discard: () => actions.discardRecovery(source) }) };
    }),
    recover: async id => {
      const record = (await actions.listRecoveryChoices()).find(record => record.scopeId === id);
      if (!record) throw Object.assign(new Error('This draft is no longer available'), { code: 'draft-gone' });
      setSelected({ identity: actions.recoveryIdentity, id });
    } });
  // The ordinary choices are available immediately. A pending Save can become checkable
  // after its refusal lands, so the optional read follows the exact refused request revision.
  const recoveryChoices = recovery.choices;
  const serverHolds = useRef(actions.serverHolds);
  useEffect(() => { serverHolds.current = actions.serverHolds; });
  const asked = useRef<ServerChecks | null>(null);
  useEffect(() => () => { asked.current = null; }, []);
  const [onServer, setOnServer] = useState<{ checks: ServerChecks; keys: ReadonlyMap<string, object> } | null>(null);
  const identity = actions.recoveryIdentity, ready = actions.ready;
  useEffect(() => {
    if (!online) {
      asked.current = null;
      setOnServer(null);
      return;
    }
    if (!ready) return;
    if (asked.current?.identity !== identity) asked.current = { identity, keys: new Map() };
    const checks = asked.current;
    const eligible = new Set(recoveryChoices.map(choice => choice.serverCheckKey));
    const withdrawn = [...checks.keys.keys()].filter(key => !eligible.has(key));
    for (const key of withdrawn) checks.keys.delete(key);
    if (withdrawn.length) setOnServer(previous => previous?.checks === checks
      ? { checks, keys: new Map([...previous.keys].filter(([key]) => eligible.has(key))) } : previous);
    const checkServer = serverHolds.current;
    for (const { id: scopeId, serverCheckKey: key } of recoveryChoices) {
      if (!key || checks.keys.has(key)) continue;
      const attempt = {};
      checks.keys.set(key, attempt);
      const current = () => asked.current === checks && checks.keys.get(key) === attempt;
      void Promise.resolve().then(() => current() && checkServer(scopeId)).then(holds => {
        if (holds && current()) {
          setOnServer(previous => ({ checks, keys: new Map([...(previous?.checks === checks ? previous.keys : []), [key, attempt]]) }));
        }
      }).catch(() => undefined);
    }
  }, [recoveryChoices, ready, identity, online]);
  const proven = online && onServer?.checks.identity === identity ? onServer : null;
  const titles = useMembershipRecoveryTitles(recoveryChoices.flatMap(choice => choice.members));
  const choices = distinguishChoices(recoveryChoices.map(({ id, series, members, remaining, actionLabel, discard, serverCheckKey: key }) => {
    const itemNames = members.map(ref => titles?.get(memberKey(ref))).filter(Boolean);
    const subject = series.length ? series.join(', ') : t('navigation.series');
    const preview = t(actionLabel);
    const unlisted = members.length - itemNames.length + remaining;
    const title = itemNames.length
      ? [itemNames.join(', ') + (unlisted ? ` +${unlisted}` : ''), subject].join(' · ')
      : subject;
    const choice = { id, title, preview, discard };
    const attempt = key && proven?.keys.get(key);
    if (!key || !proven || !attempt || proven.checks.keys.get(key) !== attempt) return choice;
    return { ...choice, pickerLabel: t('workspaces.series.membershipChangeLabel'), keepServer: async () => {
      if (!await actions.keepServer(id)) {
        // An earlier press may finish after a new proof for this action.
        setOnServer(previous => previous?.checks === proven.checks && previous.keys.get(key) === attempt
          ? { ...previous, keys: new Map([...previous.keys].filter(([other]) => other !== key)) } : previous);
      }
    } };
  }));
  const coveredRequests = useMemo(() => new Set(id ? [] : recoveryChoices.flatMap(choice => choice.requestIds)), [id, recoveryChoices]);
  usePublishSeriesMembershipCoverage(coveredRequests);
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
