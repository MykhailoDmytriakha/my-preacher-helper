import { listDraftKeys } from '@/utils/durableDraft';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { planCellOpening } from '../sermonPlanCellSession';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const general = () => listDraftKeys().filter(key => key.includes(':checkpoint-reserve:'));
const common = { userId: 'owner', title: 'Initial title', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };
const metadata = { protocol: 1 as const, generation: 'opening', revision: 2, deleted: false };

describe('a field with its own emergency copy', () => {
  beforeEach(() => localStorage.clear());

  it.each([false, true])('plan cells keep one copy without swallowing a separate title edit (title changed: %s)', async mixed => {
    const resource = { collection: 'sermons', id: 'sermon' };
    const value = { ...common, verse: '', date: '2026-12-01', thoughts: [], planText: { first: 'Original' },
      outline: { introduction: [{ id: 'first', text: 'First point' }], main: [], conclusion: [] } };
    const harness = documentEngineHarness({ resource, value, metadata });
    const browser = harness.createBrowser();
    browser.engine.setOwner('owner');
    const editor = await browser.engine.openEditor(resource, browser.editorId(resource));
    try {
      harness.storage.writeFailureFor = key => Array.isArray(key) && key[0] === 'checkpoint';
      if (mixed) await expect(editor.edit({ ...value, title: 'Unrelated title' })).rejects.toThrow('disk full');
      const opening = planCellOpening(editor.getState().checkpoint, 'first', 'Original')!;
      await expect(editor.editPlanCell(opening, 'Plan words')).rejects.toThrow('disk full');
      window.dispatchEvent(new Event('pagehide'));
      await settleEngine();
      expect(listDraftKeys().filter(key => !general().includes(key))).toHaveLength(1);
      expect(general()).toHaveLength(mixed ? 1 : 0);
      if (mixed) expect(localStorage.getItem(general()[0])).toContain('Unrelated title');
    } finally { browser.dispose(); await settleEngine(); }
  });

  it.each([false, true])('service input keeps one copy without swallowing a separate title edit (title changed: %s)', async mixed => {
    const resource = { collection: 'serviceOrders', id: 'service' };
    const step = { id: 'step', title: 'Opening', body: 'Original', scriptureRefs: [] };
    const value = { ...common, rank: 1, steps: [step] };
    const harness = documentEngineHarness({ resource, value, metadata });
    const browser = harness.createBrowser();
    browser.engine.setOwner('owner');
    const editor = await browser.engine.openEditor(resource, browser.editorId(resource, 'service-order-input'));
    try {
      harness.storage.writeFailureFor = key => Array.isArray(key) && key[0] === 'checkpoint';
      const data = mixed ? { ...value, title: 'Unrelated title' } : value;
      if (mixed) await expect(editor.edit(data)).rejects.toThrow('disk full');
      await expect(editor.edit({ ...data, steps: [{ ...step, body: 'Last words' }] }, undefined, { field: 'service-order-input',
        input: { field: 'body', stepId: 'step', before: 'Original', value: 'Last words', time: null } })).rejects.toThrow('disk full');
      window.dispatchEvent(new Event('pagehide'));
      await settleEngine();
      expect(listDraftKeys().filter(key => key.includes(':service-order-input:'))).toHaveLength(1);
      expect(general()).toHaveLength(mixed ? 1 : 0);
      if (mixed) expect(localStorage.getItem(general()[0])).toContain('Unrelated title');
    } finally { browser.dispose(); await settleEngine(); }
  });

  it('keeps the latest words when a service reserve still holds the previous action', async () => {
    const resource = { collection: 'serviceOrders', id: 'service' };
    const value = { ...common, rank: 1, steps: [] };
    const harness = documentEngineHarness({ resource, value, metadata });
    const browser = harness.createBrowser();
    browser.engine.setOwner('owner');
    const editor = await browser.engine.openEditor(resource, browser.editorId(resource, 'service-order-input'));
    const put = Storage.prototype.setItem;
    let blocked = false;
    const write = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, raw) {
      if (blocked && key.includes(':service-order-input:')) throw new DOMException('No room', 'QuotaExceededError');
      return put.call(this, key, raw);
    });
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const edit = (title: string) => editor.edit({ ...value, title }, undefined, { field: 'service-order-input',
      input: { field: 'orderTitle', before: value.title, value: title, time: null } });
    try {
      harness.storage.writeFailureFor = key => Array.isArray(key) && key[0] === 'checkpoint';
      await expect(edit('Before')).rejects.toThrow('disk full');
      expect(general()).toHaveLength(0);
      blocked = true;
      await expect(edit('After')).rejects.toThrow('disk full');
      expect(general()).toHaveLength(1);
      expect(localStorage.getItem(general()[0])).toContain('After');
      blocked = false;
      window.dispatchEvent(new Event('pagehide'));
      expect(general()).toHaveLength(0);
      const [key] = listDraftKeys().filter(key => key.includes(':service-order-input:'));
      expect(localStorage.getItem(key)).toContain('After');
    } finally {
      write.mockRestore(); log.mockRestore();
      browser.dispose(); await settleEngine();
    }
  });
});
