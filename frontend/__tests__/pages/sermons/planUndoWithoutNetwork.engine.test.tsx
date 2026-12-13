import { startPageStand, type PageStand } from '@test-utils/keepMineWorldPage';
import { act, render } from '@testing-library/react';

import { useEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { DataDocumentProvider, DataEngineProvider } from '@/data-engine/react.client';
import { captureOutlinePointRemoval, type OutlinePlanChange } from '@/utils/outlinePointRemoval';
import { outlineWithoutPoint } from '@/utils/scratchPlacement';

import type { Sermon } from '@/models/models';

/**
 * «Undo» of a removal made without the network, on the writer of the structure page and its autosave. The words of the point stay, and the page goes on
 * saving: the empty cell the removal left on the screen used to stop every later Save, and the next opening of the page wrote it over the words.
 */
let mockBrowser: object;
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@/config/firebaseClientDb', () => ({ getClientDb: jest.fn() }));
jest.mock('@/services/storeAvailability.server', () => ({ storeRetryHeaders: () => ({}) }));

const day = '2026-11-12T12:00:00.000Z', resource = { collection: 'sermons', id: 'sermon-x' };
const outline = { introduction: [{ id: 'a', text: 'A' }], main: [{ id: 'b', text: 'B', subPoints: [{ id: 'b1', text: 'B1', position: 1000 }] }], conclusion: [] };
const planText = { a: 'A0', b: 'B0', b1: 'Under B' };
const value = { userId: 'owner', createdAt: day, updatedAt: day, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts: [], outline, planText };
let stand: PageStand, page: ReturnType<typeof useEngineStructureWriter>;
afterEach(() => { stand.dispose(); });
const Structure = () => {
  page = useEngineStructureWriter(resource.id, 'owner');
  return null;
};
const structure = () => <DataDocumentProvider resource={resource}><Structure /></DataDocumentProvider>;
const shown = () => page.document.data as unknown as Sermon;
const settle = async () => { for (const ms of [0, 2000, 65_000]) await stand.settle(ms); };
const does = async (action: () => Promise<unknown>) => { await act(async () => { await action(); }); await settle(); };
const renamesA = (words: string) => does(async () => {
  const opening = shown().outline!;
  await page.writer.updateSermonOutline(resource.id, { ...opening, introduction: opening.introduction.map(point => ({ ...point, text: words })) }, opening);
});

it.each(['one point', 'the whole plan'])('keeps the words and goes on saving after «Undo» of %s', async what => {
  stand = await startPageStand({ resource, value: value as never, setBrowser: browser => { mockBrowser = browser; }, page: structure });
  await settle();
  // An edit saved and accepted first: the device then holds a version of its own, and not the one it opened.
  await renamesA('One');
  stand.laptop.goOffline();
  const removed = captureOutlinePointRemoval(shown(), 'b')!;
  let change: OutlinePlanChange;
  await does(async () => { change = (await page.writer.changeOutlinePlan!(live => what === 'one point' ? outlineWithoutPoint(live.outline, 'b') : { introduction: [], main: [], conclusion: [] }))!; });
  await does(() => what === 'one point' ? page.writer.restoreOutlinePoint!(removed) : page.writer.restoreOutlinePlanChange!(change));
  await renamesA('Two');
  await does(async () => { await stand.laptop.goOnline(); await stand.laptop.refresh(resource); });
  expect(shown().planText).toEqual(planText);
  await renamesA('Three');
  const stored = async () => { const saved = (await stand.world.snapshot(resource)).value as unknown as Sermon; return { planText: saved.planText, name: saved.outline!.introduction[0].text }; };
  expect({ ...await stored(), phase: page.document.status?.phase }).toEqual({ planText, name: 'Three', phase: 'saved' });

  stand.unmount();
  await stand.laptop.reload();
  mockBrowser = { ...mockBrowser, engine: stand.laptop.engine };
  await act(async () => { stand.laptop.run(() => render(<DataEngineProvider>{structure()}</DataEngineProvider>)); await stand.world.settle(); });
  await settle();
  expect({ shown: shown().planText, ...await stored() }).toEqual({ shown: planText, planText, name: 'Three' });
});
