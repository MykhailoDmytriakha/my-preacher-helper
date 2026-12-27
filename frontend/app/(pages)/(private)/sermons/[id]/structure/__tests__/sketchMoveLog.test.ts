import { createSketchMoveLog } from '../sketchMoveLog';

describe('sketches moved since a removal', () => {
  it('counts only what was moved after it, and for each removal from its own moment', () => {
    const log = createSketchMoveLog(), first = {}, second = {};
    log.moved('before');
    log.removalMade(first);
    log.moved('between');
    log.removalMade(second);
    log.removalMade(first);
    log.moved('after');
    expect([...log.movedSince(first)]).toEqual(['between', 'after']);
    expect([...log.movedSince(second)]).toEqual(['after']);
  });

  it('forgets a move that was not kept and one that was undone, but not an earlier move of the same sketch', () => {
    const log = createSketchMoveLog(), removal = {};
    log.removalMade(removal);
    log.moved('refused')();
    log.moved('undone');
    log.movedBack('undone');
    log.moved('twice');
    log.moved('twice');
    log.movedBack('twice');
    expect([...log.movedSince(removal)]).toEqual(['twice']);
    const declined = log.movedBack('twice');
    declined();
    expect([...log.movedSince(removal)]).toEqual(['twice']);
  });
});
