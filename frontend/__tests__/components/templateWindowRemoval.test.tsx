import { act, fireEvent, render, screen } from '@testing-library/react';

import { outlineTitleDraftResource, OutlineTitleDraftScope } from '@/components/plan-editor/OutlineTitleDrafts';
import TemplateOutlineEditor from '@/components/settings/TemplateOutlineEditor';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'planTemplates', id: 'template-one' };
const createdAt = '2026-11-09T00:00:00.000Z';
const child = { id: 'child', text: 'Child opening', position: 4 };
const point = { id: 'point', text: 'Point opening', subPoints: [child] };
const neighbor = { id: 'neighbor', text: 'Independent text' };
const outline = { introduction: [], main: [point, neighbor], conclusion: [] };

beforeEach(() => localStorage.clear());

function TestTemplateOutlineEditor({ templateId, disabled }: { templateId: string; disabled: boolean }) {
  return <OutlineTitleDraftScope owner="u1" resource={outlineTitleDraftResource('planTemplates', templateId)}>
    <TemplateOutlineEditor templateId={templateId} disabled={disabled} />
  </OutlineTitleDraftScope>;
}


/**
 * The whole template is deleted on the other device while a point title is typed. The words never leave the screen: unsent they stand in
 * the notice of an unsubmitted title (to copy), submitted they stay on the board under the «deleted» status.
 */
it.each([['typed in the point, not left', false], ['typed and Enter', true]])('keeps the words on the screen when the template is deleted (%s)', async (name, submitted) => {
  const templateResource = { ...resource, id: `deleted-${name.length}` };
  const h = documentEngineHarness({ resource: templateResource, metadata: { protocol: 1, generation: 'template-generation', revision: 3, deleted: false },
    value: { userId: 'u1', name: 'Template', structure: outline, createdAt, updatedAt: createdAt } });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  const view = render(<DataEngineProvider><TestTemplateOutlineEditor templateId={templateResource.id} disabled={false} /></DataEngineProvider>);
  try {
    fireEvent.doubleClick(await screen.findByText(point.text));
    const input = screen.getByDisplayValue(point.text);
    fireEvent.change(input, { target: { value: 'Words typed B' } });
    if (submitted) await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); await settleEngine(); });
    h.silentRemoteDelete();
    await act(async () => { await h.engine.retry(templateResource); await settleEngine(); });
    expect(document.body.textContent).toContain('dataSync.phase.deleted');
    expect(document.body.textContent).toContain('Words typed B');
  } finally { view.unmount(); await act(settleEngine); }
});
