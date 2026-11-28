/**
 * COLLECTIONS CLOSED TO BROWSER WRITES — the last step of the rollout, shipped 2026-09-28.
 *
 * `closedToBrowserWrites` in firestore.rules lists every collection production serves through the
 * engine, deployed together with the server's DATA_ENGINE_CLOSED_COLLECTIONS. This script tests the
 * shipped rules as they are: the list must match the declared closed collections, and each one must be closed. Separate from rules-test.cjs because one process can start only
 * one rules environment.
 */
const fs = require('fs');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc } = require('firebase/firestore');

let pass = 0, fail = 0;
async function check(name, promise) {
  try { await promise; pass += 1; console.log(`  ✓ ${name}`); }
  catch (error) { fail += 1; console.log(`  ✗ ${name}\n    ${error.message}`); }
}

(async () => {
  // Collections served and closed through the engine (activation.ts, Vercel
  // DATA_ENGINE_CLOSED_COLLECTIONS). The shipped rules are tested as they ship: the list must be exactly these.
  const closed = ['councils', 'groups', 'series', 'sermons', 'tags', 'prayerRequests', 'serviceOrders', 'studyNotes', 'studyMaterials', 'planTemplates', 'bibleMarks', 'studyNoteShareLinks', 'users', 'occasionPlaces', 'occasionWords', 'occasionTopics', 'hardQuestionThemes', 'hardQuestions'];
  const closedRules = fs.readFileSync('firestore.rules', 'utf8');
  const lists = [...closedRules.matchAll(/return name in \[([^\]]*)\];/g)];
  if (lists.length !== 1) throw new Error('closedToBrowserWrites list not found exactly once in firestore.rules');
  const shipped = lists[0][1].split(',').map(entry => entry.trim().replace(/^'|'$/g, '')).filter(Boolean);
  if (JSON.stringify([...shipped].sort()) !== JSON.stringify([...closed].sort())) {
    throw new Error(`closedToBrowserWrites ships [${shipped.join(', ')}], expected exactly [${closed.join(', ')}]`);
  }
  const testEnv = await initializeTestEnvironment({ projectId: process.env.RULES_TEST_PROJECT || 'demo-preacher', firestore: { rules: closedRules } });
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore(); // once: a second call would try to configure a started instance
    for (const name of closed) await setDoc(doc(db, name, name === 'users' ? 'userA' : 'legacy'), name === 'studyNoteShareLinks'
      ? { ownerId: 'userA', noteId: 'note', token: 'raw-token', createdAt: '2026-11-02T00:00:00.000Z', viewCount: 0 }
      : { userId: 'userA', title: 'never touched by the engine' });
    await setDoc(doc(db, 'prayerCategories', 'other'), { userId: 'userA', name: 'x' });
  });
  const a = testEnv.authenticatedContext('userA').firestore();
  for (const name of closed) {
    console.log(`\n=== ${name} closed to browser writes ===`);
    const existingId = name === 'users' ? 'userA' : 'legacy';
    await check(`owner still reads ${name}`, assertSucceeds(getDoc(doc(a, name, existingId))));
    await check(`update of an unmarked ${name} document denied`, assertFails(updateDoc(doc(a, name, existingId), { title: 'old bundle' })));
    await check(`delete of an unmarked ${name} document denied`, assertFails(deleteDoc(doc(a, name, existingId))));
    if (name === 'users') {
      // Match auth UID and document ID: a mismatch would pass this negative test even with closure removed.
      const freshOwner = testEnv.authenticatedContext('fresh-settings-owner').firestore();
      await check('creating own unmarked settings from a browser denied', assertFails(setDoc(doc(freshOwner, name, 'fresh-settings-owner'), { language: 'en' })));
      await check('another user cannot read settings', assertFails(getDoc(doc(testEnv.authenticatedContext('other-settings-owner').firestore(), name, existingId))));
    } else {
      await check(`creating ${name} from a browser denied`, assertFails(setDoc(doc(a, name, 'fresh'), { [name === 'studyNoteShareLinks' ? 'ownerId' : 'userId']: 'userA', title: 'invisible to the feed' })));
    }
    if (name === 'studyNoteShareLinks') {
      await check('raw capability token replacement denied', assertFails(updateDoc(doc(a, name, existingId), { token: 'replacement' })));
      await check('raw capability note retargeting denied', assertFails(updateDoc(doc(a, name, existingId), { noteId: 'another-note' })));
    }
  }
  console.log('\n=== a collection outside the list ===');
  await check('prayer categories stay writable', assertSucceeds(updateDoc(doc(a, 'prayerCategories', 'other'), { name: 'y' })));
  // Marks in the Bible are the person's own: another reader never sees them.
  const b = testEnv.authenticatedContext('userB').firestore();
  await check('another user cannot read bibleMarks', assertFails(getDoc(doc(b, 'bibleMarks', 'legacy'))));
  // The pastor's own places in a topic of the word for the occasion are his alone too.
  await check('another user cannot read occasionPlaces', assertFails(getDoc(doc(b, 'occasionPlaces', 'legacy'))));
  await check('another user cannot read occasionWords', assertFails(getDoc(doc(b, 'occasionWords', 'legacy'))));
  await check('another user cannot read occasionTopics', assertFails(getDoc(doc(b, 'occasionTopics', 'legacy'))));
  // Hard questions are the pastor's own as well.
  await check('another user cannot read hardQuestionThemes', assertFails(getDoc(doc(b, 'hardQuestionThemes', 'legacy'))));
  await check('another user cannot read hardQuestions', assertFails(getDoc(doc(b, 'hardQuestions', 'legacy'))));
  await testEnv.cleanup();
  console.log(`\nRESULT (closed): ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
