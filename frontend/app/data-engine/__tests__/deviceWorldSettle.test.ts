/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';

/**
 * `settle` is the stand's promise that nothing is on its way any more. It reads cheap counters every turn and the queues
 * every few turns, so a change of a queue that moves no counter must still keep the world waiting.
 */
describe('DeviceWorld.settle', () => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

  async function settleWithQueueChangeAt(turn: number) {
    world = new DeviceWorld();
    const mac = await world.device('mac');
    let turns = 0, changedAtTurn = -1;
    const tick = () => { turns++; if (turns < 2000) void Promise.resolve().then(tick); };
    void Promise.resolve().then(tick);
    // The queue changes once, at `turn`, and no storage or server counter moves with it.
    jest.spyOn(mac.engine, 'getPending').mockImplementation(() => {
      if (turns >= turn && changedAtTurn < 0) changedAtTurn = turns;
      return (changedAtTurn < 0 ? [] : [{ state: 'waiting' }]) as never;
    });
    await world.settle();
    return { changedAtTurn, returnedAtTurn: turns };
  }

  it('keeps waiting for a change of a queue that moves no counter', async () => {
    const { changedAtTurn, returnedAtTurn } = await settleWithQueueChangeAt(150);
    expect(changedAtTurn).toBeGreaterThanOrEqual(150);
    expect(returnedAtTurn - changedAtTurn).toBeGreaterThanOrEqual(300);
  });

  it('is quiet after 300 turns when nothing changes', async () => {
    const { changedAtTurn, returnedAtTurn } = await settleWithQueueChangeAt(5000);
    expect(changedAtTurn).toBe(-1);
    expect(returnedAtTurn).toBeLessThan(400);
  });
});
