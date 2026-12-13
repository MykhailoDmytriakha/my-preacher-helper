import { hasUnwrittenLocalWork, resetDeviceStorageForTests } from '@/utils/deviceStorage';

import { LocalWriteback } from '../localWriteback';

const address = { owner: 'owner', kind: 'checkpoint' as const, id: 'editor-1' };
beforeEach(() => resetDeviceStorageForTests());
const turn = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** A reload may only start when no editor's last words wait in the page's memory (`utils/chunkLoadRecovery.ts`). */
describe('LocalWriteback reports words that are not yet on the device', () => {
  it('holds from the hand-over until the device answers, then lets go', async () => {
    const writeback = new LocalWriteback();
    let answer!: () => void;
    const writing = writeback.write(address, () => new Promise<void>(resolve => { answer = resolve; }));
    expect(hasUnwrittenLocalWork()).toBe(true);
    await turn();
    answer();
    await writing;
    await turn();
    expect(hasUnwrittenLocalWork()).toBe(false);
  });

  it('keeps holding when the write fails, because the words are then only in memory', async () => {
    const writeback = new LocalWriteback();
    await writeback.write(address, async () => { throw new Error('quota'); }).catch(() => undefined);
    await turn();
    expect(hasUnwrittenLocalWork()).toBe(true);
    await writeback.retry('owner')?.catch(() => undefined);
    expect(hasUnwrittenLocalWork()).toBe(true);
  });

  it('lets go once a repeated attempt succeeds', async () => {
    const writeback = new LocalWriteback();
    let fail = true;
    const operation = async () => { if (fail) throw new Error('closed'); };
    await writeback.write(address, operation).catch(() => undefined);
    fail = false;
    await writeback.retry('owner');
    await turn();
    expect(hasUnwrittenLocalWork()).toBe(false);
  });

  it('counts a newer hand-over for the same editor once, not twice', async () => {
    const writeback = new LocalWriteback();
    await writeback.write(address, async () => { throw new Error('x'); }).catch(() => undefined);
    await writeback.write(address, async () => undefined);
    await turn();
    expect(hasUnwrittenLocalWork()).toBe(false);
  });
});
