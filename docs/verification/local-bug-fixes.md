# Local bug-fix acceptance

This file keeps the checks cited by [the bug tracker](../../BUGS.md) and [the project notes](../../MEMORY.md). Each check describes the version and environment tested at the time. See the tracker for current status.

## Find a check

- [Collection reads and cached work](#bug-20261112-collection-open-rescans-whole-cache--batch-confirmed-list-pages)
- [Editor cleanup and storage receipts](#bug-20261113-generation-watermarks-never-collected--retire-a-finished-screen-editors-replay-guard)
- [Merging independent subpoint edits](#unit268--preserve-independently-edited-subpoints-and-retain-real-outline-questions)
- [Keeping the cursor in place while editing](#bug-20261114-caret-jumps-to-end-on-arrival--protect-the-editing-place-in-notes-and-shared-editors)
- [Public note views](#bug-20261126-shared-note-counts-guest-twice--count-one-opening-of-a-public-note-as-one-view)
- [Command timeouts and list reads](#bug-20261125-bulk-create-contends-on-collection-head--keep-lists-readable-while-one-command-times-out)
- [A browser reload during a background request](#bug-20261030-worker-background-get-failures--match-cancelled-prefetches-to-the-previous-page)
- [Composition while saving a new note](#bug-20261013-note-editor-update-loop--recheck-composition-across-the-first-note-save)
- [Offline edits of a new document](#offline-edits-of-a-new-document)
- [Deleting a service after the text changes](#checking-the-service-the-user-chose-to-delete)
- [Saving a new row and its first words together](#saving-a-new-row-and-its-first-words-together)

For the full journal, including older checks, run this command from the repository root.

```sh
git show 9ad5cfb094418ac8cb14d98e1270ef2cb27fded5:docs/verification/local-bug-fixes.md
```

## BUG-20261002-live-text-field-drops-letter-at-machine-speed

Stage: locally verified and independently reviewed; production acceptance pending.

The shared text buffer now reconciles document echoes in a layout effect rather than leaving that mirror in passive state work between native input events. Pending-echo and refusal guards remain: unacknowledged words stay visible, and a clean focused field still follows the document. The change is confined to this hook; there is no new persistence path or queue. The browser A/B supports the scheduling intervention for the reproduced workload. The exact React-internal sequence behind error185 remains unproved; its depth guard alone does not establish an application loop or an engine publication interval.

The committed browser regression is `frontend/test-utils/assertLiveTextRetained.ts`: compare the complete expected string after real native input. Before the production edit,350input events retained349characters and the assertion failed at index339, with React185. A temporary plain textarea retained350/350 at the same cadence. The rollback A/B build `u-DdTlzqHiPOY2F3SSlJK` restored the passive mirror: six attempts passed before a4ms paced sequence retained347/350 and produced three fresh185errors. This is intermittent, so passing attempts are retained alongside failures. The first layout build passed eight350-character runs at4/6ms without page errors. React effect tags were checked to identify the served mirror phase; they are not performance counters.

Final actual-browser acceptance used production build `KvDxMdgl5jd97bfEu-2QV` on localhost3047, the existing test account and one disposable group. Twelve350-character native sequences at alternating4/6ms all matched exactly; measured mean input gaps were4.31-6.52ms. The one-line step title retained200/200; ordinary rich block text also persisted. ACK13 plus a separate authenticated read and reload retained the exact native string and rich text. Offline typing remained after a cached-route reload through the service worker in1897ms; reconnect produced ACK14, a matching independent read and matching online reload. A sequential second tab produced ACK15; the first clean field adopted its text while focused. No fresh page exception was captured in this final run. Expected offline request errors occurred; this is not a clean-console claim.

The primary personally inspected390x844,834x1112 and1280x1000 screenshots. The leader notes and controls remain readable, with no horizontal page overflow; the textarea retains all four lines after resizing. These are Chromium viewport checks, not physical-device/IME or PWA fresh-launch acceptance. The owner's earlier human-speed pass remains valid as an observation without a recorded device/revision. Only the own group was deleted through the normal confirmation with exact route/title/generation guards: ACK16 and an independent read show a tombstone/value null, with no card remaining. Network is restored, the second tab is closed and temporary authorization capture is removed. Historical own recovery copies were not purged through storage internals.

One earlier local build omitted the build-time `NEXT_PUBLIC_API_BASE=''` override, so health probes targeted3000 while engine commands used relative3047 URLs. Its reconnect observation is excluded as a harness error; the final same-origin build and network checks supersede it. A cleanup guard also initially used a Testing Library method unavailable in Playwright; no deletion ran on that failed call, and the corrected guard passed. These attempts remain in the case evidence.

Gates on the final source: six focused suites/42tests passed, covering delayed echoes, blur, refused words, older refusals, creation fields, rich-editor synchronization, tree titles and council integration. Full Jest passed807suites/8456tests (3suites/17tests skipped,398.243s); full lint passed0errors/29inherited warnings. Full TypeScript and the final production build passed. Bounded independent source review found no high-confidence defect; fresh acceptance verifies the evidence and repeats focused tests before local commit.

| Mechanism consumer | Coverage and boundary |
| --- | --- |
| LiveTextInput / LiveTextArea in groups, group preflight and councils | All use the corrected mirror; original leader-note and one-line browser regression plus shared echo/refusal and council tests. Existing screens do not add a second buffer. |
| CreateGroupView title/description and exegetical TreeNode title | Same hook; existing component tests passed. Their exact routes were not replayed live in this unit. |
| RichMarkdownEditor | Same corrected buffer; existing external-sync/refusal tests and own group rich-text save/reload passed. The distinct new-note route transition reported in BUG-20261013-note-editor-update-loop remains open. |
| Server, engine and offline storage | Existing public engine hooks remain. Exact native-string persistence, offline/reconnect and sequential-tab adoption were checked; no writer changed. |

Evidence remains in the ignored case: `live-typing-verification.json`, original report, red/rollback/layout/final browser JSON, runner/assertion source, focused/full gate logs, source review and personally inspected screenshots. This committed assertion, implementation, recipe, manifest and bug-ID commit preserve the durable trace after local tracker removal.

### Production acceptance after authorized merge

1. Confirm the deployed revision contains this hook change. Create only an authorized disposable group, open its first block and the Leader notes field.
2. Repeat the exact native350-character sequences at4/6ms and normal human typing; compare complete strings and record fresh exceptions. Keep the plain-textarea control and failed attempts. Check the one-line title, rich content and ordinary paste/IME on available physical devices.
3. Wait for accepted saves; verify exact content after reload. Repeat loaded offline editing, cached reload/reconnect and a sequential device/tab; a clean focused field must adopt the later acknowledged text.
4. Check390/834/1280widths and textarea resizing. Record physical-device/PWA evidence separately from browser viewport checks. Do not infer closure of the separate new-note update-loop report.
5. Delete only the owned fixture through confirmation, verify its tombstone, restore network/tabs and record deployed revision/results/screenshots. Production acceptance remains pending until executed.

## BUG-20261013-note-editor-update-loop - bounded recheck

Stage: unresolved intermittent report; moved to Requires recheck, not fixed or removed. No application source changed.

On unchanged HEAD eaa1185b/build bqrqFxkFGCLohb1uMWH1c, five creation/input variants produced0 update-depth exceptions and retained exact words through permanent-ID adoption: rapid keyboard and native insertText before/after creation, plus paste-before-create. In three controlled-server variants one create and needed updates retained text after reload. Mutations were intercepted and receipts synthetic; actual server acceptance is not claimed. The initial unready attempt never adopted an ID and is excluded. Five variants give bounded coverage, not proof of absence.

Primary inspected390/820/1280px readback images with no overflow. Existing editor/buffer/autosave tests passed3 suites/33 tests. Phase27 full/type/lint/build logs describe unchanged app source and were not repeated. Historical Oct13/14 failures remain in BUGS.md. No cause or new RED-to-GREEN fix is claimed. Extension reconfiguration is a hypothesis only. The local case report `artifacts/note-typing-verification.json` lists 15 files with checksums under `artifactHashes`, including the scripts, results and screenshots. Next reproduction should capture exact input, readiness/ID phase, full stack/build, dev with/without SW, IME and owner device. Production/physical acceptance remain unverified.

Fresh acceptance verified manifest SHA `416508abaf1eb2fc16f9d277138df329143a0764cf4aab8bab7f851cb9652350`, all15 artifact/8 source hashes, original report preservation, all three PNGs and repeated3 suites/33 tests. This accepts the bounded investigation only; the bug remains unresolved.

## BUG-20261003-audio-continuation-skips-limit

Stage: locally verified and independently accepted; production verification pending a separately
authorized merge, push and deployment.

A positive audio batch offset no longer grants work by itself. The server binds a complete admitted
export to its owner, sermon, saved speech, model/voice and batch shape. The browser sends one stable
export ID before its first response. An exact retained export can finish after reaching the cap;
a new export still needs ordinary admission. Repeating a completed batch returns its cached bytes
and immutable output identity without another paid call or duplicate logical usage.

The server-only semantic facade exposes begin/continue and delivery acknowledgement, never native
storage handles. Native IO stays in the existing DataEngine adapter through a scoped internal store;
profile fields and person-edit semantics are preserved. Successful output settlements, admission and
usage move in one transaction. Two application attempt slots persist across lease recovery; cached
siblings survive. Known successful superseded work settles without publishing over a newer request.
Fragment writes and fenced cleanup use four records per transaction. Accepted download ACK retires
only that final export and clears its bytes; stale/foreign ACKs are harmless and exact cleanup retries
are idempotent. An explicit terminal restart clears transport state while keeping saved speech.

RED proof before product edits: forged continuation, repeated paid generation and missing pre-response
identity gave three failures/34 positive controls; wizard identity/capped-resume gave two failures/50
positive controls. The historical route test sources were recovered exactly from Jest source maps,
matching the SHAs recorded before editing. Recovery is source identity, not a new historical run.
Current route test IO was adapted to canonical receipts while retaining the behavioral assertions;
the hook regression bytes still match their RED version. Further review regressions caught lease
publication fencing, cache-IO output loss, cross-sermon settlement keys and oversized cleanup before
those corrections were accepted. The last four review failures became green in the same scenarios.

Final local gates: nine targeted suites/158 tests; full888 suites/9740 tests passed, with3 suites/17
inherited skips; TypeScript passed; lint0 errors/24 inherited warnings; translation coverage8 tests;
final architecture6 tests. The canonical production compiler/typegen/external TypeScript passed on
build `t-JLHII4dNhJ78NRzMWtp`; the full serial Jest gate was executed separately. Frozen legacy SDK
debt and caller lists were not expanded.

Root acceptance used four real compiled Chromium cases/60 assertions at390 and1280px with24 original
screenshots personally inspected. Actual Next routes ran against native demo Auth/Firestore emulators
and a synthetic silent MP3 provider. Lost first/final completion responses, replay offsets[0,0,3],
cap crossing, native offline/reconnect retention, explicit terminal restart, decoded complete8.3445s
file and actual final cache cleanup passed. Saved speech and profile stayed unchanged. Independent
source review reran158 tests plus6 final guard tests, nine scoped-store probes and a12.288MB cleanup
probe whose peak fragment payload was2.048MB. A fresh separate reviewer reran158 tests and three
native emulator/browser cases: replay at1024px, fresh start429/forged continuation400 with zero TTS,
and operational Firestore REST denial for both anonymous/owner callers. It captured88 observed JS
responses and hashed four actually served assets.

Root proof: `audio-continuation-verification-v1.json`, SHA-256
`cbd3e7b3c6c1b1a8148c248c610b01569bdc37815eb4d00b544194f207de7e78`.
Fresh companion: `audio-continuation-fresh-independent-acceptance-v1.json`, SHA-256
`ce042b19c9fe52022dce1419eee25e68d3dddb1b24da975e9e54dc31c3bde256`.
The fresh reviewer rehashed186 root artifacts,2268 source files,892 compiled files and both recipe
updates. Source/review archives, exact recovered RED tests, raw logs, native emulator fixture and
individual original images remain in the local case. Harness/path/console-classification diagnostics
are preserved as diagnostics and are not substituted for RED or acceptance.

Only this expanded tracker record is removed; the other36 whole tracker blocks and preface remain
byte-identical to the parent. Local removal does not mean deployment. Abandoned unfinished binary
cache has no timed expiry; compact replay/accounting receipts remain. Known output accounting is
idempotent, but unknown provider outcomes, failed-batch charging policy, real provider invoices,
production latency/contention, platform deadlines, PWA and physical devices are outside this proof.
Production recipe `audio-continuation-production-recipe.md` is unexecuted. Canonical recipes:
`.howto/generate-sermon-audio.md` and `.howto/gate-and-meter-an-ai-call.md`.


## 2026-10-20 — Search navigation (Unit150)

Stage: the confirmed delayed-search navigation class is locally verified in `codex/bugs-local-fixes`. `BUG-20261020-sermon-list-late-search-navigation` remains under recheck for the two original Unit148 misses, whose cause has not been established. No push, deploy, owner or physical-device acceptance is included; shared startup defaults remain owner-deferred.

Sermons no longer schedules an unconditional300ms `router.replace` on mount/search changes. Existing Nuqs shallow state owns `q` and pushed `tab` updates, preserving the authored query through a later tab choice. `hooks/useSearchInputQuery.ts` extracts the accepted Studies local input mirror for both search fields; Nuqs continues to own history, batching and queue resets. No second URL queue or data writer was added. The canonical module pointer and recipe are saved in project MEMORY and `.howto/keep-search-in-the-url.md`.

The unchanged compiled baseline reproduced4/4 early All-tab reversions at100/260ms and1280/390px, with2settled controls passing, without history/timer instrumentation. A separate strict card probe reproduced3misses among8cases with passive native wrappers and held real local RSC responses. Original two semantic Jest regressions failed with23existing controls passing and no runtime errors; the same regressions pass after the change. Earlier exploratory URL/generic-heading checks are retained but are not strict detail readiness proof.

Final gates:4focused suites35tests;941full suites10329tests, with3suites17previous skips; lint0errors32inherited warnings, TypeScript, unused checks and production build pass. Full-v1 had one shell-policy suite fail at import because its Jest boundary did not handle the new ESM Nuqs dependency; only that policy test's static URL mock was added, preserving all shell assertions. Full-v2 is the clean complete run. Build `GAUVFb-_FbwNd0illZV5q` pins2363frontend inputs,904compiled files and2worker files. Independent source review-v3 pins final source/tests and result summaries; it ran no tests or browser.

Actual Chrome/Auth9199/Firestore8189 final probes pass all6tab cases and8card cases; the old search timer is absent. Neighbor-v3 passes query clear/Escape, reload, card→Back, warmed offline list/detail content, Studies typing/Escape and layout at1280/en/light,390/ru/dark and820/uk/light, with no page errors or forbidden requests. Its functional DOM checks do not establish a correct offline landing viewport. Neighbor-v1 remains failed because its own initialization touched `documentElement` too early; v2 correctly failed the requested dark-theme assertion after seeding the wrong storage key. Both attempts and corrections are preserved, not counted as product RED.

ROOT opened21original final/diagnostic images:17accepted for their stated layout/state or manual-recovery observation,2limited offline frames and2finding frames. Original ru offline detail showed a blank viewport, and uk showed lower blocks. A separate unchanged-build geometry probe confirmed390px scrollY1903 with h1top−1669px and820px scrollY715 with h1top−485px; manual scroll-to-top reveals the document at234/230px. This is OPEN as `BUG-20261020-offline-sermon-scroll-landing`; whether it predates this candidate is unproved. Manual viewport recovery is diagnostic, not a source fix. The inherited focused-Back mirror concern is separately retained as `BUG-20261020-focused-search-history` for live recheck.

All6final/diagnostic browser and local Auth runs,13contexts, and the separate7baseline runs/11contexts closed. PID-verified exports and final visual teardown leave8QAports free. The owner's primary3000server is separate and remains on. The first teardown attempt exported stores but stopped before process signals because it expected the wrong receipt filename; the corrected run validates every owned wrapper before new exports and cleanup. The local report `artifacts/sermon-navigation-150-verification-v1.json` lists 112 files with checksums under `proofPins`. See `artifacts/sermon-navigation-150-verify-committed-v1.log` for the verification result.

After separately authorized merge/push, confirm deployed revision in one existing prepared browser context, using at most one/two tabs and already approved QA sermons. Type a distinguishing search and promptly select All, then open a matching card; require the actual detail heading and final address after responses settle. Return and reload, preserving query/tab; exercise clear/Escape and Studies search. Brief warm-offline checks must measure viewport geometry as well as DOM content, with the open landing issue reported separately until fixed. Close tabs and restore connectivity; do not create a new profile per scenario, generate an outage, modify real sermon content or retry RESOURCE_EXHAUSTED. Source of original148misses, focused Back and offline landing remain open; production verification is a later authorized stage.


## Unit239 — keep saved work with its account

Locally verified from parent ba2e6cd0 with 148 accepted local work units (not 148 distinct bugs). No push, merge into main, deployment, production or physical-device acceptance. The raw-browser-profile access facet of BUG-20261030-cross-account-device-cache remains under recheck pending owner context; account partitioning is not encryption or removal of offline files.

The defect used a device-wide QueryClient and global persisted queue before Firebase restoration. The unchanged native A→B→A contract failed four targets in both 1280 and 390 windows on archived build c5vT3oFLxp8Diq4uHmC6_: a valid synthetic paused A share action went out without authentication (401), then with B credentials (403), and did not automatically continue on A's return. Server authorization held; that control does not prove a current foreign-text disclosure. Four original provider regressions were RED before source changes.

The shared correction scopes client/persister lifetimes to resolved identity, atomically adopts provably owned legacy input, retains unknown originals and preserves admitted in-flight work for manual recovery. Canonical Engine archival reads the global and captured-owner copies, commits first and selectively retires exact archived inputs; changed inputs keep the writer blocked until retry. It does not create a second queue or new guessed document ancestry. Literal GET/POST/DELETE share calls use the existing owner HTTP transport without adding architecture-ledger exceptions. Shared auth headers bind identity before waiting, closing both queued and direct A→B→A credential races; two genuine RED cases pass with unchanged bodies. Codex source reviews v3 and v5 cover the final mechanisms.

BUG-20261030-query-cache-read-failure-discards-copy was independently reproduced with the actual TanStack restore path and one real IndexedDB transaction abort in native Chrome. The old compiled app deleted the queue and persisted an empty client. The same frozen callback on current build FJohzmAtPjioGs57_nXsv retains the original byte-equivalent object and records zero delete and zero write operations after the same AbortError. The original regression is unchanged and GREEN. An I/O failure cannot mean that stored work was empty.

The official full build passes: 1041 suites and 12069 tests, with 3 suites and 17 tests skipped. Focused groups pass 135 and 146 tests; compile, unused-code and lint pass. All 2601 frontend source, 915 compiled and 2 worker hashes match the candidate build. Seven original regression callback bodies remain exact. Native wide and narrow runs now pass all eight controls and all four targets, including a successful A-owned queued POST only after A returns. A separate current-build compatibility control shows the original council text in canonical recovery, accepts it through the actual confirmation UI, reloads without resurrection, and preserves unknown rows/queries exactly; it is not claimed as another production RED.

The primary agent directly viewed eight current screenshots: both account views at both widths, the failed-storage page, and three archive/confirmation/reload views. The earlier narrow Settings error is absent in these current frames. All owned browser profiles close and are removed; the two nonempty emulator exports are retained and all nine owned ports are free. Next memory measured by macOS top is 241M. `artifacts/account-cache-239-verify-v1.py` in the local all-bugs case verifies source/build identity, frozen before/after controls, immutable regression bodies, selected visual receipts and cleanup. Fresh Codex replay and the exact local commit are recorded in the case acceptance; the main goal remains active.

Production acceptance after separate merge/push authorization: verify the deployed build and reload the client; use at most one owned test tab with a warm account copy. Check resolved-auth startup, sign-out, second synthetic identity and original-owner return without exposing or replaying foreign work. Do not inject storage faults or create arbitrary data in production; the actual abort and unknown-source migration matrix stays on the isolated emulator. Verify ordinary existing-account data/offline recovery separately, close the tab promptly, and keep the browser-profile file-access question explicit.

## Unit241 — clarify the unproven analysis-write interleaving

This is a QA disposition of BUG-20261030-analysis-write-over-newer, not an application fix. The original report was a Codex code hypothesis rather than an owner-observed loss. It said a remote observer could replace the form draft while the screen still awaited its own capture. The real controller serializes observation and commit events behind edit/save; a dirty or pending DataSession retains a remoteCandidate rather than replacing that draft. Independent Codex review confirms this scoped contradiction while leaving a separate post-ACK, pre-effect window open.

The unchanged source is commit4715f442 and compiled build PsVO40pmV1TZoNARSjdQC, with 2,617 source, 914 compiled and 2 worker pins. The compiled baseline is archived before QA. Three new hook tests fail when their mock directly replaces the draft during unresolved capture, but that model does not establish a reachable engine transition. Their exact bodies, failure logs and hashes are retained as excluded QA artifacts; the untracked test is removed. No red-to-green product regression or code correction is claimed.

Two actual native Chrome runs on the isolated emulators preserve a new remote relation6–9 and both local cuts5/12. Each holds the real first HTTP request after durable capture, accepts the independent remote relation through the canonical command API, lets the actual backend merge the first cut, then holds the real source checkpoint transaction during ACK application. The normal-timing run passes10controls; the fast run passes11, including a trusted click on word12 at36ms after the transaction hold. Its second command's before-analysis contains the complete preceding canonical ACK. The real final read retains both changes. Neither result rules out every shorter event schedule or other lifecycle.

Three setup attempts are excluded: a clean observation performs no checkpoint I/O; one premeasurement caught changing coordinates; a later precomputed point missed after the pending-status banner disappeared and shifted the word82px. The final fast observer reads the actual post-gate rectangle/topmost element once, clicks natively without a100ms delay, and records the actual trusted target. Every attempt retains its own frozen callback, receipt and cleanup. Primary Codex views both accepted after-captures and the setup-failure frames. All owned profiles and synthetic note generations are cleaned; the two local stores are exported, all9owned ports are free, and Next measured264MB before shutdown. No production data or credentials are used.

The tracker keeps this ID under Requires recheck, with corrected scope and a class map. Undo, pre-form waiting and flush are explicitly outside the proven paths. The separate ordinary cross-frame merge bug remains open. No source/test changes enter the QA commit. `analysis-edit-241-before-verify-v1.py` checks the unchanged source/build/archive, excluded mock model, independent review, both native traces and cleanup; `analysis-edit-241-verify-v1.py` also checks this tracker disposition. A fresh independent acceptance replays those checks; local readiness is not production or physical-device acceptance.

After separate merge/push authorization, use one safely owned disposable analysis to verify the ordinary two-device sequence and preserve diagnostic evidence if a real loss occurs. Do not inject persistence failures or race windows into production. A future losing trace must identify the actual acknowledged ancestry, exact UI actions, resulting canonical fields and device lifecycle before this hypothesis becomes an open confirmed bug again.


## Unit268 — Preserve independently edited subpoints and retain real outline questions

Locally resolves BUG-20261011-outline-point-skeleton-both-sides under the owner's local-only pipeline. One preacher can finish edits on a delayed device copy. Previously a changed subpoint membership/order prevented field merging, and background `preferMine` could silently replace the whole point. Native BEFORE Classic on accepted build LOE6vvRnIKhcH2jhmCCnr reproduces the actual loss: begin local A, acknowledge independent B through the canonical local endpoint, observe the new remote title while A remains open, then Enter. The outgoing UI command already omits B; its ACK, canonical readback and reload retain only A. Adjacent content and unique IDs remain controls.

The pure `utils/outlinePointMerge.ts` module canonicalizes subpoint order, delegates field/identity-order decisions to the established merger, and restores consistent positions. Independent additions and compatible order/word edits merge; genuine deletion/edit, incompatible homes/order and malformed historical input remain explicit questions. The structure writer refuses every collision before a data write and retains the exact pending copy against its effective ancestor. Shared `OutlineConflictScope` and `OutlineWriteRecovery` reuse the existing comparison editor across Classic, structure and manual plan. An already open editor holds its selection through passive storage/focus changes; an unselected retained copy requires explicit Review. Keep remains deliberate and preserves independently merged words and one home per ID.

The actual public data facade now accepts an optional `handlesRefusal` predicate for an expected updater refusal. Only updater computation is covered: no no-op write is captured, an earlier autosave is preserved, and real storage errors remain visible. A post-await owner change cannot replace an already established feature question; its backup stays in the original owner/sermon namespace. Both production structure and plan hook adapters forward the options. Source review and live Chrome expose this adapter gap after factory tests were green; two new real-hook regressions prove it before the two-line forwarding fix. A discarded no-op-write workaround is excluded from final evidence.

Seven causal RED receipts cover six merge failures, retained-copy recovery, open-editor selection, passive wake, quiet expected refusal, departure of the original owner and the two real-hook adapters. Setup failures and the first structuredClone fixture error are preserved but not counted as causal RED. Final focused tests pass 17 suites / 266 assertions. Same-source final gates pass 1,086 full suites / 12,550 tests in 319.368 seconds, TypeScript, eight translations, lint and production build. Three skipped suites and 17 pending test identities exactly match accepted Unit267; lint has zero errors and the same 54 pre-existing warnings. Build W2x43kvqh4Gtpw2FOiEX8 pins 2,677 frontend source files, 915 compiled files and two workers. Actual build parent b611a32a12d961a51bd78918e15f4b175df36ecd and the then-uncommitted source overlay are recorded separately; later closing documentation/commit does not change built bytes. Manifest SHA256: 3b502038f5c97c3b39878368e84b19c5855fe53335454ce45fe27a75845714a2.

Six final native Chrome cases pass on that exact build: independent additions in Classic, structure and manual plan; genuine conflict with explicit Keep at wide and 430x932 widths; and offline additions followed by reconnect. Each uses actual native input, a real local endpoint command for the delayed device edit, actual UI ACK, canonical readback and reload. Offline confirms no UI command before reconnect and unchanged server state, then both subpoints persist. Conflict confirms zero UI command before explicit Keep, a distinct acknowledged Keep command and clean readable recovery UI. Root personally inspects nine selected final frames across all six cases, including both conflict choices and offline before/after reconnect. All 29 captured frame hashes are checked. Expected collision diagnostics and exact offline read/probe request failures are retained and narrowly correlated; unexpected console/page errors and forbidden requests fail the scenarios. Earlier locator/calibration failures remain separate, not application defects or final passes.

Only synthetic local Auth9199/Firestore8189/Next3047 run, with fake credentials, an explicitly empty API base and production-denial guards. Every exact fixture is deleted with ACK/tombstone, all browser profiles close and are removed, both emulators export nonempty data, and stop/Next/Auth/Firestore actual zero completions are consumed. All nine owned ports are free. Owner localhost3000 and production remain untouched. Read-only Codex review covers the final source and adapter forwarding. Reproducible local acceptance is `python3 .cases/2026-10-15-lokalnoe-ispravlenie-vseh-bagov/artifacts/outline-skeleton-268-verify-final-v1.py`; it validates source/build/archive pins, actual gates, seven RED receipts, six native cases, root's selected visual frames, exports and current port cleanup. A fresh isolated Codex agent repeats acceptance after the local commit. No push, PR, feature-to-main merge or deploy is included.

After separately authorized integration and rollout, confirm the deployed revision in a bounded designated test-account session. On an approved disposable sermon, add two independent subpoints through delayed device copies and check both words, one identity/home, order and reload. Verify a genuine incompatible edit requires explicit Review/Keep and preserves independent words. Keep timing faults, forced offline/races and exhaustive probes on the emulator. Reuse one or two tabs, close promptly and stop on quota exhaustion. Production, physical-device and owner acceptance remain separate.


## Unit272 — atomic offline page storage and one navigation-cache owner (2026-11-02, locally verified)

**Status and scope.** Local implementation, technical gates, native/browser/visual verification and independent Codex acceptance are complete. Reproduction acceptance272.1 and final verification acceptance272.2 are recorded through Elephant. This entry accompanies the local fix commit carrying both bug IDs; production and physical-device acceptance remain pending. No push or deploy is authorized. Parent `5e7dab2f` includes the reviewed main intake through `9bf32813`; the build uses its captured uncommitted frontend overlay. The separately committed neutral transaction extraction is `de9dc827`.

**Mechanism and regressions.** `offlinePageStorage.ts` owns catalog, separate payload keys, claims/generations, retry state, recency and eviction in one native IndexedDB transaction. The shared `storageTransaction.ts` acknowledges native completion, with optional cache-only cancellation; document writes retain their existing API. `offlineRscNavigation.ts` retains the established navigation deadline while owning bounded warming and legacy address import. `offlineWarmRetry.ts` owns persisted background refusal pauses. The injected manifest identifies one immutable build across restarts. Source review rejects per-worker serialization, unconditional snapshot writes and a second payload/catalog store as fixes for the demonstrated late-write edges.

The original five CacheStorage regressions execute five intended reds on the untouched old module and reproduce with real CacheStorage in ordinary Chrome. New-backend adapters verify the same five invariants; they are not presented as byte-identical old storage scripts. A later expired-claim/50permanent503 starvation probe fails1/passes its no-claim control before the fairness fix. Native IndexedDB then passes the five invariants, both fairness cases and a binary/header control; all eight temporary databases are deleted. An independent Codex agent repeats112 cache tests and the same native harness, with all input pins stable. The shared transaction primitive also has real native abort/late-callback/committed-before-completion evidence, kept separate from application UI proof.

**Auxiliary HTML-cache defect.** Native v3 captures `TypeError: Failed to fetch` from the installed Serwist `swe-worker-*.js` history-cache helper while the saved page still renders. `cacheOnNavigation:false` removes this optional extra HTML writer; main-worker registration, explicit private RSC/shell handling and default routing remain. A real webpack-config/installed-client-entry regression is2red/17controls before and19green after. Optional HTML copies for SPA-only visits outside the supported shell routes, such as admin, are no longer added. This is a deliberate scoped behavior delta; offline admin is not promised. The old Unit229 online nine-GET observation is not attributed to this offline exception and remains `BUG-20261030-worker-background-get-failures` in Requires recheck.

**Final same-source gates.** Candidate build `UNMsBbDsr_qZtlyTyFjyC` pins2702source files,915compiled files and one emitted main worker. Focused17suites/320tests, full1100suites/12733tests, TypeScript, lint0errors/56warnings and production build all pass with stable source hashes. The existing three skipped suites/17pending test identities are retained. V1 build `eVYIGv4HAk_muhbslMLrI` and all917compiled/worker members are preserved in a hash-verified archive before the config fix; its earlier gates and raw failures are historical evidence.

**Compiled native app.** Root v4 completes all12 controls on synthetic Auth9199/Firestore8189/Next3047. Old payload/index-only addresses migrate to current-build Flight bodies. After an exact app-worker restart, a new random query receives HTTP200 from the installed worker; document bytes equal the compiled offline-shell SHA `89324d8172dea53016341a3bfa9392a917d944885066ad0187423461bc07b344`. Address generations and warm bodies survive the same-build restart. A separate actual browser RSC fetch receives the kept build's Flight via the worker; the trusted Groups menu transition remains in the same document after settling. Phone width390fits, reconnection renders, and the synthetic nonempty sermon's authored value stays exact before scoped deletion. Root directly views five online/cold/offline/recovery wide/phone frames. Fresh independent v1 repeats all12controls and inspects three frames; its missing pre-run READY/log is retained as a provenance gap. The prospective v2 repeat again passes all12controls, with pre-run READY, full stdout/log, exact pre/post runner hashes and a separate actual exit1 receipt.

**Raw envelope and QA limits.** V4 actual exit remains1:33console errors record deliberate offline local API/Firestore/background RSC refusals. Page errors, unhandled rejections, reporter failures and forbidden requests are zero; five anonymous SDK probes are explicitly denied. Do not rewrite that result into a zero-error run. The final read-only v4 adjudicator correlates all33root/34fresh console messages and50root/52fresh failed requests with the actual trace. Three exact ERR_ABORTED rows per run are separately classified as cancellations, with warm-fixture/navigation or local-emulator evidence; their precise initiating action is not proven. Both qualified assessments pass while both raw outcomes stay false. Root independently replays both positives, the real v3 failure, and three synthetic invalid-envelope controls; all raw inputs remain unchanged. Unknown console failures, missing app assets and unknown-host cancellations are rejected. V1 stops before activation completes, v2 expects a new RSC after a click although prefetch already answered, and v3 uses a mutable script-DOM inventory as shell proof; these QA oracles are excluded, with originals and cleanup retained. V2 required an exact owned Chrome SIGTERM after browser.close stalled; v3/v4 use bounded native-first cleanup.

**Remaining boundaries and production plan.** All current fixtures/profiles are removed. Both v2 emulator exports are acknowledged/nonempty, all three service wrappers exit0, and all nine owned QA ports are free; Next last measures220M in macOS top. `worker-cache-272-production-recipe-v1.md` in the local case prepares the separately authorized deploy check: designated existing account, bounded tabs, actual installed-worker upgrade across deployed commits, saved-page offline/reconnect, close task tabs and stop on quota errors. Cross-build generation fencing is proven with native storage, legacy migration and same-build compiled restart; an actual two-compiled-build installed-worker swap is not claimed locally. Owner localhost3000 remains untouched. Local source/log/visual/cleanup acceptance and both closure results are recorded through Elephant after the owner explicitly permitted local journal writes. Exactly the two verified cards are removed with this local fix change set; the unproven online observation remains in the tracker.

## BUG-20261108-new-note-first-autosave-loses-editor-focus · Preserve focus through the first note autosave

Before the fix, Chrome at 390 and 1280 px typed 35 characters in Studies under the new-note URL. The first autosave assigned the real address. The previous list did not yet contain that ID, so the page briefly displayed its unavailable screen and unmounted the editor. The remaining keys never reached the new editor. Both the stored note and the re-opened page had the prefix alone. The React update-depth error did not occur in this reproduction and remains a separate open report.

The note editor now stays mounted when its own reserved create address is missing from the previous collection with no snapshot metadata. This exception affects rendering only. The same presence still blocks writes until the note is available, and a tombstone or actual deletion still shows the unavailable state. Preserving the node retains focus and the insertion point without taking focus from a field the user chose.

The page regression was red on the unexpected not-found screen. On final local build VqTfnlsgOdWpEf0L_fRln, installed Chrome passed the original typing path at 390 and 1280 px, the deliberate title-focus control at both widths, and a disconnected-first-autosave run at 1280 px that persisted all words on reconnect. Every accepted result survived reload. The 183 related tests, TypeScript, the production-mode local build and independent review passed. Scoped ESLint reported two warnings and no errors. The reports and snapshots are in the local case under first-autosave-focus-351.

For authorized production acceptance, confirm the deployed revision. On one disposable note, type a title and a body prefix, wait for the address to change, then continue typing without clicking again. Confirm the insertion point, saved content and re-opened text. On a second opening click the title before first autosave and confirm it keeps focus. Use a disposable note and authorized test account for any offline and reconnect repeat. Clean up only those notes and close the QA tabs.

## BUG-20261016-engine-asks-instead-of-chronology · Manual preaching date edits

In a sermon, open Preaching dates and edit an existing row. The same account can make two changes to that date in separate browser profiles. Before the fix, both delivery orders showed a conflict. In one order, a later offline edit also failed to become the saved date.

An existing authenticated sermon collection query calibrates the browser clock. The interval is captured when the person presses Save, travels with the original queued operation, and is compared only for that exact date when the intervals are disjoint. The transaction keeps the later date and saves the other date with both action intervals and a separate acceptance time. Open Date history to load the retained version. Use this date opens the ordinary edit form, and Save applies it. Unknown order keeps the existing conflict behavior. This entry covers existing preaching dates. The umbrella bug remains open for Bible strokes and other writers.

Both ordered server regressions failed before the change and passed after it. The related suite passed 364 tests across 16 suites. TypeScript, scoped lint with existing warnings, and the local production-mode build passed. Real Chrome at 390 and 1280 pixels verified both orders, the adjacent audience edit, the on-demand history, explicit restore and reload. In each order December 27 stayed after reconnect, and December 20 remained recoverable. The test account and both backends were local emulators. The case evidence is in `artifacts/action-chronology-356/verified-preach-dates`.

For authorized production acceptance, confirm the deployed revision and the active worker. In two tabs or profiles with the same disposable account, create a test sermon and a planned date. Repeat the two orders with one offline save, then check the winner, the retained date, and restoration after reload. In a control, edit the date in one tab and the audience in the other. Open the archive only for inspection, close both tabs after the run, and use no owner content.

## BUG-20261016-engine-asks-instead-of-chronology · Same-word Bible marks

In the Bible reader, the same account can draw two marks on one word from two profiles. Before the fix both delivery orders asked the person to choose, and the later offline mark could fail to become the saved color. The two ordered regressions failed before the change. The independent-word and overlapping-time controls passed.

The shared Bible marks writer captures the time of the gesture and carries it with the exact saved intent through the offline queue. The server compares known action intervals only for the same Bible, verse, layer, and word range. Per-verse evidence survives unrelated edits in the rest of a book. The transaction retains a displaced color or erasure and keeps the choice when the order is unknown. Mark history loads on demand and restores only that range. Existing reads calibrate the clock. Saving an already-tracked book reads proof only for its changed verses.

The 375 related tests, TypeScript, scoped lint and local build passed. Installed Chrome at 390 and 1280 pixels passed both action orders, the first mark in both orders, independent words, erasure, and an unstamped return to the same color. Recovery persisted after reload. Firestore and Auth were emulated. The standalone analysis writer shares the same mark capture and is covered by related tests. Evidence is in `artifacts/action-chronology-356/verified-bible-marks`. Other writers in the umbrella issue still require inspection.

For authorized production acceptance, confirm the revision and active worker. Use at most two profiles of a disposable account. In the same previously opened verse, make sequential marks on the same word and reconnect the offline profile last. Run both orders and one different-word control. Open Mark history, restore the displaced word, reload and verify the neighboring marks. Close both profiles after inspection.

## BUG-20261016-engine-asks-instead-of-chronology · Service order titles

From Heart matters, open Conducting services, select an order, then press Edit. Before the fix both orders of a rename on two devices produced a conflict. In one order the computer's earlier title stayed after a later offline rename arrived.

The title input captures a calibrated time interval before autosave. The durable request preserves the title the person saw, including when they continue from another queued local title. For the same short title and document generation, disjoint intervals choose the later action. The transaction retains the displaced title. Title history loads on demand and restores through the same writer. Unknown order and competing paragraphs retain the explicit choice.

The original ordered regressions and the regression for continuing from an already queued title went from red to green. Related tests, architecture checks, TypeScript, scoped lint and the local build passed. Installed Chrome at 390 and 1280 pixels verified both action orders, two consecutive offline titles with a computer edit in between, a title and a separate paragraph, and competing paragraphs. The archive restored a title and survived reload. The account and data were synthetic and both backends were emulated. Evidence is in `artifacts/action-chronology-356/service-order-title-verified`. The umbrella entry stays open for other writers.

For authorized production acceptance, confirm the revision and active worker. Use one disposable order in at most two profiles. Repeat both action orders and two offline title edits around a connected edit. Open Title history, restore the displaced name and verify after reload that the step words are intact. Close the QA profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Group meeting date

Open Groups and select an existing group. Before the fix, an offline date delivered after an online date edit prompted a choice even when the action order was clear. A later clear could leave the earlier date.

The shared dated-row mechanism uses the time a finished date is entered or cleared. The authenticated group read calibrates the clock. The exact action and row identity stay with the durable request. A proved later date wins. An empty date keeps the meeting and its other fields. Date history loads on demand and restores a day or the undated state through the same form. The explicit choice remains when the order cannot be proved, including after a return to a previous date with evicted timing evidence.

The original date regressions and additional bounds and queue checks went from red to green. The 351 related tests, TypeScript, scoped lint and local build passed. Installed Chrome at 390 and 1280 pixels verified seven scenarios on local emulators. These include both action orders, a legacy date, two offline edits, independent date and location, and explicit choice for description edits. Restore survived reload while meeting identity and neighboring fields remained intact. Evidence is in `artifacts/action-chronology-356/group-meeting-date-verified`. The group title remains part of the umbrella issue.

For authorized production acceptance, confirm the deployed revision and active worker. Open the same disposable group in two profiles and repeat the earlier and later clear. Check date history, restore the undated state, and reload. Verify the meeting and location remain. Close the QA profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Group title

Open Groups and select an existing group. Before the fix, renaming the same group in two profiles produced a conflict in both action orders. If the phone entered a later title offline, the earlier computer title remained after the phone reconnected.

The group title's ordinary autosave captures the time on input and retains the exact shown title and generation through the durable draft and queue. The server compares only this short title when time intervals establish the action order. Title history loads on request and restores through the same writer. Uncertain order and competing descriptions keep the explicit choice.

The original two tests went from red to green. 396 related tests passed, including closing the editor before autosave and delivering after restart. TypeScript, lint and the local build passed. Six group scenarios and a service-order compatibility scenario passed in installed Chrome at 390 and 1280 pixels on local Auth and Firestore emulators. History and restore were inspected before and after reload. Evidence is in `artifacts/action-chronology-356/group-title-verified`. The umbrella bug remains open for other fields and writers.

For authorized production acceptance, verify the revision and active worker. Open one disposable group in two profiles, repeat both action orders and two offline edits around an online edit, and restore from Title history. After reloading, check the title, description and meeting, then close the profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Group status

Open Groups and select an existing group. Changing its status from two profiles used to produce a conflict in both action orders. A later offline change could leave the computer's earlier value in effect.

The ordinary group autosave now keeps independent action times and ancestors for title and status. A proven later status wins, and Status history restores the displaced value through the same writer. Ambiguous order remains an explicit choice.

Two original server regressions went from red to green. 385 related tests passed, including a shared save with opposite title and status winners and closing before autosave with delivery after restart. TypeScript, scoped lint and the local build passed. Four status scenarios and a title compatibility check passed in installed Chrome on local Auth and Firestore emulators. I inspected history and restoration at 390 and 1280 pixels. Evidence is in `artifacts/action-chronology-356/group-status-verified`. The remaining short fields stay in the umbrella issue.

For authorized production acceptance, verify the revision and active worker. Change the same disposable group's status in both orders across two profiles, with the offline profile always delivering last. Restore from Status history, reload and verify status, title and meeting data. Close the profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Group meeting location and audience

In Groups, select an existing group with a meeting. Both orders of editing the same location or audience used to conflict when the offline profile reconnected. Clearing the location later could leave the earlier computer value.

The durable meeting form now captures each short field's action time and exact row identity. Independent devices use proven action order. A preceding local Save is recognized only by the current exact field proof. Unclear timing and replaced meeting rows retain a choice. History restores the displaced value through the same form.

Four original behavior regressions and four review regressions went red to green. 449 related tests, TypeScript, scoped lint and the production-mode local build passed. Six scenarios passed in Chrome at 390 and 1280 pixels with guarded local Auth and Firestore. Both original orders, independent fields, restore after reload, and a stored blank from a previously omitted value were verified. Visual evidence is in `artifacts/action-chronology-356/group-meeting-fields-verified`. The broader chronology audit remains open.

For authorized production acceptance, verify the deployed revision and worker. Use two profiles of one account and one disposable group. Repeat both action orders for each field, with the phone delivering last. Restore through Location and audience history, reload, verify the date and second meeting, and close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Preaching date audience, city and church

Open Sermons, select an existing sermon, and edit an existing row in Preaching dates. The same short detail used to conflict in both action orders, and the first delivered change stayed canonical.

The pinned form now records which details the person edited and gives them the explicit Save time. Independent changes still merge. A city belongs to the shown church. A selected church is one value, including its own optional city. Ordinary conflict handling also protects row and church identity without an action clock. History restores through the normal form and preserves the date, status, notes and the second row.

Eight original regressions went from red to green. 463 related tests, TypeScript, scoped lint, independent code review and the local production-mode build passed. Twelve Chrome scenarios on local Auth and Firestore covered both orders, explicit selection, omitted city, separate fields, retained choices and restore after reload. Visual evidence is in `artifacts/action-chronology-356/preach-short-fields-verified`. The rest of the chronology audit remains open.

For authorized production acceptance, verify the revision and worker. Repeat both orders in two profiles on a disposable sermon, with the offline phone delivering last. Check explicit selection without a city, history restore, reload, and the other fields and rows. Close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Preaching status

Open a sermon and choose Mark as Preached or Mark as Not Preached in Options. An older offline status could undo a later Save after the computer changed the same date and returned it to its original status. An unmark could also clear the sermon flag while a newly added date remained preached.

Save records the action time and exact date row. A later action wins when its order is known. An offline successor can follow its confirmed local predecessor without a clock. Unclear order still asks for a choice. History opens the ordinary date form and restores the displaced status on Save. The sermon flag follows the resulting dates. Keeping a status preserves a deletion and leaves edited notes or other details in the draft.

Four server regressions went red to green. 470 tests in 15 suites, TypeScript, scoped lint with no errors, and local production-mode build `YYcW_gmxIhKirJn4i6oai` passed. Two Chrome profiles on isolated emulators verified both orders in both directions, history and restoration after reload, and access to a retained note after the date was deleted. The conflict banner's missing note is tracked separately in BUG-20261108-preach-date-conflict-hides-values. Evidence is in `artifacts/action-chronology-356/preach-status-verified`. The remaining chronology writers are still under audit.

For authorized production acceptance, verify the deployed revision and worker. On one disposable sermon, repeat both action orders with the phone delivering last. Restore through Preaching status history, reload, and check the selected row and its neighbor. Close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Planned preaching date in Edit Sermon

Open a sermon, then Options and Edit. The planned-day field now gives the existing date action the time of Save. Clearing the day retains the same planned entry, including its church and notes. The list shows Date not set and supports assigning the day again. Displaced days and the empty state can be restored through Date history and explicit Save. The exact order also works from a historical ISO timestamp. Mark as Preached reuses a sole undated planned row and requires a day. If recording and clearing cross, the server returns the exact day conflict. A local clear cannot recreate a deleted row.

Four original regressions went red to green. 483 tests in 16 suites, TypeScript, scoped lint and local production-mode build `l5yCo5sVZkLpppHJhgoaZ` passed. Seven native Chrome scenarios on local Auth and Firestore confirmed both action orders, clearing, legacy day, history restore after reload, rescheduling and recording the same row. The conflict between clearing and recording was verified separately by server tests in both arrival orders. Visual evidence is in `artifacts/action-chronology-356/planned-date-verified`. Sermon title chronology remains open.

For authorized production acceptance, verify the deployed revision and worker. On one disposable sermon repeat both action orders and check clearing, history and rescheduling on the same row. Verify the notes and church after reload. Close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Sermon title

Open Sermons, select a sermon, then Options and Edit. Earlier and later offline renames both used to ask for a decision after the device reconnected. The manual Save now captures the title against its pinned ancestor with the same action clock as the planned day. The established title policy orders known actions and archives the displaced title. Unknown order retains the choice. A confirmed local predecessor still proves a sequence without a clock, including when a verse-only Save sits between renames. A secondary legacy series update leaves an unchanged title at its observed revision.

Three original and two review regressions went red to green. 513 tests across 21 suites, TypeScript, scoped lint and production-mode local build `a5rGwP2d6jiw5O9hWk11t` passed. Four native Chrome scenarios on guarded local emulators covered both orders, return to the original title, and independent title and day edits. Title history restores into the form and sends after Save. Reload preserved the restored title and adjacent fields. The local evidence is in `artifacts/action-chronology-356/sermon-title-verified`. Other writers remain under audit.

For authorized production acceptance, verify the deployed revision and worker. On one disposable sermon use two profiles to repeat both orders with the offline profile delivering last. Open Title history, restore a title with Save, reload, and verify the planned day and verse. Close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Sermon header title

The pencil beside the title on a sermon page now captures the same explicit Save time as Options and Edit. It previously fell back to conflict in both action orders against the other editor. Both entrances use the same pinned manual form contract and the existing title history. The server and the history component are shared with the previous fix.

One regression went red to green. 449 tests in 11 suites, TypeScript, scoped lint and production-mode local build `UthVXeJmiGu0XT8ATxm7B` passed. Three native Chrome scenarios on guarded emulators covered both action orders between entrances and two pencil edits, plus history restore and reload. Visual evidence is in `artifacts/action-chronology-356/header-title-verified`.

For authorized production acceptance, repeat the two orders on a disposable sermon with a pencil and the menu form, reopen history, restore, and reload. Close both profiles after checking the adjacent verse and dates.

## BUG-20261016-engine-asks-instead-of-chronology · Sermon scripture reference

Open a sermon and edit Scripture Verse using the pencil or Options and Edit. Explicit Save records the observed version and action time in either entrance. Known ordering can replace one valid standalone scripture reference and archive the displaced reference. Free text, quotes, lists, invalid ranges and uncertain order keep the conflict. The shared history stages a prior reference in the ordinary form until Save.

Five original regressions went red to green. 662 tests in 21 suites, TypeScript, scoped lint and local production-mode build `rhvQOGGZ3GUHdy-penNnb` passed. Four Chrome scenarios on isolated emulators covered both action orders across the two entrances, history, restoration and reload. Two more showed that a prose draft survived reload and that an explicit choice before reload saved the full text. On the tested reload path neither the card nor the reopened form offered the choice, though the draft remained visible. Visual evidence is in `artifacts/action-chronology-356/sermon-verse-verified`. The general conflict display remains open under BUG-20261108-preach-date-conflict-hides-values.

For authorized production acceptance, verify the deployed revision and worker. Repeat both orders on one disposable sermon using a single reference, open Scripture history, restore with Save and reload. Check the title and date and close the two profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Church on the sermon

Open a sermon and choose Options and Edit. The church selection or clear uses the exact Save time, and the complete name, city and identity are handled together. The person can restore a displaced choice or clear from Church history and save it in the ordinary form.

The planned date retains an independently selected church. An automatic fill is tied to the exact date identity and the accepted sermon church. An older fill cannot block a date move. When a new date is saved after another device changes the sermon church, the transaction uses the current selection.

Twelve behavior regressions went red to green. 456 tests in nine suites, TypeScript, ESLint with zero errors, and guarded production-mode build 7GBfr-Z9F9aFjWc31qVaL passed. Six Chrome scenarios on isolated emulators covered both action orders for selection and clear, history and reload, competing automatic fills, and a date move alongside a separately authored calendar church. Independent review confirmed the causal and row-identity boundaries. Evidence is in artifacts/action-chronology-356/sermon-church-order-verified.

For authorized production acceptance, verify the deployed revision and worker. Use one disposable sermon to choose and clear its church, then restore a displaced choice and reload. Check that the date and its own explicitly named church remain. Close both profiles after the check.

## BUG-20261016-engine-asks-instead-of-chronology · Series metadata

Open a series and choose Edit Series. The exact Save time orders a title, book or topic, status, and color independently. A proven rename updates the compatible title and theme together. A separate legacy theme edit retains its conflict. A series with only a theme can save a status without creating a title. Competing prose remains a manual choice.

Series history opens on demand for the owner and generation. Restoring one field stages that field until Save. The previous color can be a custom value or an absent value. The saved series continues to use the existing membership and ordering commands.

Four regressions went red to green. 495 tests in 12 suites, TypeScript, ESLint with zero errors, and guarded local build Ry0L0T5GRv07T-s_AeQpb passed. Eight Chrome scenarios on emulators covered both delivery orders, single-field and grouped restoration, independent fields, prose, the legacy title mirror, custom color, missing color, and a series with only a theme. Independent review covered the command proof and queue. Evidence is in artifacts/action-chronology-356/series-chronology-verified.

For authorized production acceptance, verify the deployed revision and worker. On one disposable series, save a status offline, change the status on the other device, and reconnect. Open the history, restore a displaced status and reload. Check the description and series items and close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Council name and date

Open Heart matters, Brothers' council, then a council. The name and planned date now use the time of each edit. Clearing the date keeps the council and its sections. When the order is known, Council history shows the displaced name or date, including an absent date. Restoring a value saves only that field. If the device has no calibrated time and the order cannot be proven, the two versions remain available for a choice.

Three ordering regressions and one queue regression went red to green. 528 tests in 12 suites, TypeScript, scoped ESLint with zero errors, and guarded local build hXr2TZvh2alaWxbfioc_l passed. Seven Chrome scenarios on isolated emulators covered both orders, both orders of clearing the date, independent fields, a delayed date edit after completing the council, and the choice when a device without a calibrated clock reconnects. The mobile history, restored desktop screen after reload, completed council and uncalibrated choice were visually inspected. Independent review checked the observation, route authorization and single-field restore. Evidence is in artifacts/action-chronology-356/council-metadata-verified. Competing Finish and Undo actions remain under audit.

For authorized production acceptance, verify the deployed revision and use one disposable council with one section. On the phone clear the planned date offline, then set a different date on the computer. Reconnect the phone, open Council history, restore the absent date and reload. Check the name and section and close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Finish or reopen a council

Open Heart matters, Brothers' council, then a council with a section. Finish is available on the detail and conduct screens. The queue stores the Finish and Undo action times independently. The status and held time follow the winning action together. The existing Council history can restore a displaced held time or the preparing state. When the order is unknown, the manual choice applies the whole state and keeps other edited fields.

Three server regressions and one manual-choice regression went red to green. 563 tests in 14 suites, six read-only council tests, TypeScript, scoped ESLint with zero errors, and guarded build 8UIzY2mfrifogrcDGPuuL passed. Six Chrome scenarios on isolated emulators covered both action orders, an offline Finish followed by an online Undo, a Finish from the conduct screen, a queued offline Finish and Undo, history restore and reload, and the manual choice on an uncalibrated phone. Visual acceptance and independent review covered the pair and the unchanged section. Evidence is in artifacts/action-chronology-356/council-lifecycle-verified.

For authorized production acceptance, verify the deployed revision and use a disposable council with one section. Open it on two devices. Finish it offline on the first device. On the second, finish from Conduct and click Undo after returning to the detail screen. Reconnect the first device and verify Preparing, the date, and the section. Open Council history and restore the displaced completion, then reload and close both browser profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Prayer request title

Edit a prayer request from the journal menu or its detail page. Save uses the title seen when the form opened and the time of the click. When the order is known, the later rename wins. Title history shows the displaced name and restores it without touching the description, tags, status, or updates. A second offline rename keeps the exact queued predecessor. The form sends authored fields, and explicit description and tag clears survive a refused save and reload.

Two initial regressions and three review regressions went red to green. 507 tests in 11 suites, 19 service-order tests, TypeScript, scoped ESLint with zero errors, and guarded build NqWqYuqsceAjy31tZ4LAj passed. Seven scenarios in Chrome on isolated emulators covered both edit entrances and action orders, two queued renames, an online form kept open, history and reload, a description clear after conflict, independent status, and manual conflict for distinct answer text. Evidence is in artifacts/action-chronology-356/prayer-title-verified. Competing status-only actions remain in the tracker.

For authorized production acceptance, verify the deployed revision and open one disposable prayer request in two profiles. Rename it offline on the phone, then rename it from the journal on the other device. Reconnect and check the later name. Restore the earlier name in Title history, reload, and verify the same description, tags, and update. Close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Prayer status and answer date

Change the mark from the prayer journal or detail. The status follows the later known action. The answer date follows the later known answer and remains historical when the status changes back. The calendar shows it only for an answered prayer. Status history restores either field. Editing an existing answer sends the text alone, even if the prayer was reactivated while its editor was open. Distinct answer texts still require a choice.

Four initial regressions, three review regressions, and a browser check for duplicate history links went red to green. 554 tests in 13 suites, TypeScript, scoped ESLint with zero errors, and guarded build nK5qLHZFfmiyyDJSlxwrb passed. Eight Chrome scenarios on isolated emulators covered both entrances, opposite and equal marks in both orders, a queued reactivation, an open modal after acknowledgment, historical restoration and reload, and answer text. Visual acceptance checked one history control per panel. Independent review verified the two corrected edge cases. The translation coverage test still reports the same two pre-existing keys observed on the clean starting commit. Evidence is in artifacts/action-chronology-356/prayer-status-verified.

For authorized production acceptance, use one disposable prayer with a retained answer note. Mark it answered without a note on the phone offline, then mark it not answered on the computer. Reconnect the phone and verify the later status, the historical date, and the retained note. Restore the earlier status from history, reload, and verify the exact date. Close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Service step flag

In Heart matters → Conducting services → a service → Edit, Do not forget follows the later known click and archives the displaced flag. The history restores the exact value for the same step. If the timing is unknown, the comparison shows both values. A removed step stays removed. The choice is fenced to the exact visible conflict and preserves a later edit that the comparison did not show.

The baseline Chrome run reproduced the earlier phone mark returning after a later desktop clear. Five final Chrome scenarios on isolated emulators covered both action orders, history and reload, an uncalibrated phone, a legacy step without the flag, and a deleted step. The body and adjacent step stayed unchanged. 606 tests in nine suites, eight translation tests, scoped ESLint with zero errors, TypeScript, and guarded build H6jYGMv3UPSb53IQTImzk passed. Independent review verified the corrections. Evidence is in artifacts/action-chronology-356/service-order-step-flag-verified.

For authorized production acceptance, open one disposable service in two profiles under the same account. Mark a step offline on the phone, later mark and clear it on the other device, and reconnect. Confirm the flag stays clear, restore the former mark from history, reload, and check the step text and the neighboring step. Close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Service step title

In Heart matters → Conducting services → a service → Edit, a step title follows the later known typing action. The edit carries the step's original displayed title and version with the last input time in that typing burst. Step title history restores the displaced title on the same step, including an empty title. If timing is unknown, the editor shows both titles. Separate changes to the step body can still merge.

The clean baseline produced two conflicts in Chrome and kept the desktop's earlier title when the phone edit was actually later. Three server assertions and a separate legacy-title assertion went red to green. A 520-character displaced title originally overflowed the 390px viewport's history panel. It now wraps inside the card. Seven final native Chrome scenarios on isolated emulators covered the two action orders, independent text, exact stored selection, explicit clear, two queued edits, a legacy title, history and reload. 538 tests in six suites, eight translation checks, scoped ESLint with zero errors, TypeScript, and guarded build l1wbOn3dNPf3JF-c76w9I passed. Independent review verified the legacy-title correction. Evidence is in artifacts/action-chronology-356/service-order-step-title-verified.

For authorized production acceptance, open one disposable service in two profiles for the same account. Rename one step offline on the phone. On the computer, later rename that step and change its words. Reconnect, verify the later title and separate words, restore the earlier title from Step title history, and reload. Verify both the words and the neighboring step. Close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Council section title

In Heart matters → Brothers' council → a council → edit a section, the later known rename applies to that section. The ordinary autosave retains the displayed title, action time and exact saved predecessor. An independently edited explanation is preserved. Section title history restores the earlier value, including an empty title. Unknown timing offers both titles. If the section has been removed, keeping the title retains the draft for reference and cannot bring the section back.

Two server regressions and the removed-section choice went red to green. The restarted queue test verified the second title's timing and preserved the unrelated server explanation. 474 tests in 11 suites, eight translation tests, scoped ESLint with zero errors, TypeScript, and guarded production build h54BlEG0f4a8pZZl4xvOF passed. Two separate council deletion page tests also failed on the clean base fc724621 because their mock omits the DataEngine provider. Independent review found and rechecked the removed-section guard.

Seven Chrome scenarios on isolated Auth and Firestore emulators covered both action orders, independent explanation, known-time clear, uncalibrated choice, two queued titles, deletion, history and reload. Visual acceptance covered phone and desktop widths. Evidence is in artifacts/action-chronology-356/council-topic-title-verified.

For authorized production acceptance, open one disposable preparing council with two sections in two profiles for the same account. Rename a section offline on the phone, later rename it from the computer and edit its explanation. Reconnect and verify the later title, both sections and the independent explanation. Restore the earlier title from Section title history and reload. Close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Council members’ meeting mark

In Heart matters → Brothers' council → a council → edit a section, the later known Bring to the members' meeting click determines that section's mark. Each click is captured before queueing. The history restores the earlier value on the same section. Unknown timing shows both marks. A removed section stays removed, and its refused local draft remains available. The title, explanation, and other sections are separate.

The baseline brought back an earlier offline mark after the computer had marked and cleared the same section. The reverse order passed. Three server assertions went red to green, and a restarted queue test verifies both rapid opposite clicks and preserves independent words. 560 tests in 13 suites, eight translation tests, scoped ESLint with zero errors, TypeScript, and guarded production build DCuP0DFFlcbd4CXMkgyZw passed. Independent review covered capture, the shared optional flag handling, choice fencing, and history.

Seven native Chrome scenarios on isolated emulators verified both orders, independent explanation, unknown timing, a legacy section without the mark, two rapid offline clicks, and a removed section. History restoration survived reload. Evidence is in artifacts/action-chronology-356/council-assembly-verified.

For authorized production acceptance, open one disposable preparing council in two profiles for the same account. Mark a section for the members' meeting offline on the phone. On the computer, later mark and clear the same section. Reconnect and check that it stays clear. Restore the earlier mark in Members’ meeting history, reload, and check the explanation and neighboring section. Close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Council section type

In Heart matters → Brothers' council → a preparing council → edit a section, Decision and Announcement follow the later known click. Section type history restores the displaced choice on the same section. When timing is unknown, the comparison shows both types. A recorded outcome still protects the section until the user explicitly clears it. A queued type change can follow that exact offline clear even without calibrated time.

The baseline reverted a later computer choice after an earlier phone choice arrived. Six server regressions went red to green, and a queue test verified the clear's operation identity. 632 related tests in 14 suites, eight translation checks, TypeScript, scoped ESLint with zero errors, and guarded build aIIeLm3ZN4Urx6Qcr1Het passed. Independent review rechecked the outcome clearance and immediate opposite clicks.

Nine native Chrome scenarios on isolated emulators covered both orders, restoration and reload, unknown timing, a legacy section without a type, independent explanation, two rapid clicks, deliberate offline clearing with and without a calibrated clock, and stale retyping after a recorded outcome. Visual acceptance covered phone and desktop widths. Evidence is in artifacts/action-chronology-356/council-topic-kind-verified.

For authorized production acceptance, use one disposable preparing council in two profiles. Choose Announcement offline on the phone, later change the same section to Announcement and back to Decision on the computer, and reconnect. Confirm Decision, restore Announcement through Section type history, reload, and verify the explanation and neighboring section. Check that a recorded outcome protects the type in a separate section. Close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Study note title baseline

In Studies, edit an ordinary note in two profiles of the same account. With a calibrated clock on both, make the computer's title change first and the phone's title change later while offline. On reconnect the phone's durable request still conflicts and the earlier computer title stays stored. Reversing action order also shows the choice. A separate paragraph edit on the computer and title edit on the phone are both accepted. The original text remains visible in the conflict and the independent edits survive together in the control.

Chrome at 390 and 1280 px on guarded build OKqwk1rtx87d_COERs5_v exercised the regular editor and isolated emulators. Two transactional regressions fail on the conflict, while the three unknown-time and independent-prose controls pass. The frozen patch, observed input and queue order, screenshots and capture boundaries are in artifacts/note-title-chronology-baseline. This entry records the baseline. The implementation and accepted history restore remain open.

## BUG-20261016-engine-asks-instead-of-chronology · Study note title ordering

In Studies → ordinary note → Edit, a manual title records the action time and the exact version shown. The later known title wins, with the displaced title in Title history. Unknown timing keeps the existing comparison. An independent paragraph still saves alongside the title. Two offline title edits carry the exact local predecessor, including an explicit return to the opening text. The editor follows the acknowledged canonical title without turning a queued paragraph into another rename.

The baseline reproduced both conflicts. Two transactional tests and the editor test for returning to the opening title went red to green. A further editor regression verifies that a later server title is visible after a body acknowledgement already supplied the manually typed title. All 1141 related tests in 55 suites passed. Scoped ESLint reported zero errors and 17 warnings. TypeScript, guarded build aznVkKJX4UfBkSuP4Q9Bd, and independent review passed.

Seven native Chrome scenarios used isolated emulators at 390 and 1280 px. They covered both action orders, history restoration and reload, independent text, two local titles, a paragraph queued during delivery, unknown timing and the explicit return. The desktop editor, narrow history and restored views were inspected visually. Evidence is in artifacts/note-title-chronology-verified. The broader chronology audit remains open in BUGS.md.

After authorized deployment, confirm the deployed revision. Use one disposable ordinary note in two owned profiles to try both title orders with one profile offline. Confirm the last title after delivery, restore a prior title through history, reload, and verify the exact paragraph. Close both profiles. Keep controlled delivery and clock faults on the local stand.

## BUG-20261030-worker-background-get-failures · Match the old document's streams to the proxy

On guarded build aznVkKJX4UfBkSuP4Q9Bd, Chrome at 390 and 1024 px and a local streaming proxy joined response IDs to worker and document events. Three ordinary warm requests failed after HTTP 200 as the previous document was replaced. The proxy sent all 4313 bytes of one response. Chrome disconnected early from the other two. The new document's loader and successful response were separate. The fresh-profile run had no background errors.

Holding only the body for 800 ms yielded 4 early disconnects among 5 held requests on immediate reload. Waiting an extra second let all five first-wave responses finish, but three in the second wave stopped on reload. With both waves settled before reload, all 9 held requests completed and no worker fetch failed. The analysis, exact saved line cut, revision and control note passed on all five runs. Visual review covered the old and new widths. 110 focused tests passed. The original nine historical requests lack this identity and remain open. Evidence is in artifacts/worker-background-proxy-nov08.

After authorized deployment, use one disposable analysis tab to resize, reload once, verify the saved cut and open the next section. Keep forced timing local.

## BUG-20261016-engine-asks-instead-of-chronology · Structure template name

In Settings → Structure templates, the pencil pins the name and version shown. Save uses the action clock and the engine's shared field ordering. The later known name wins. Title history restores the earlier name. An uncertain name-only conflict shows both exact names. Choosing from that comparison preserves a dependent structure save that appeared after the review.

Both original device orders conflicted. Two server timing cases, the missing exact comparison and the unsafe cancellation of a later structure save went red to green. A settings test verifies that the revision at pencil open survives changes in the background. 811 tests in 23 related suites, eight translation checks, TypeScript, guarded build sSgxOZ8PM5ziFgDyva8uw and independent review passed. Scoped ESLint reported zero errors and 23 warnings.

Six native Chrome scenarios on isolated emulators at 390 and 1280 px covered both action orders, history restore and reload, independent structure edits, successive offline renames, return to the original name and the actual saved-version choice when timing was unknown. The screens were visually checked. Evidence is in artifacts/plan-template-name-verified. Other short fields remain in the chronology audit.

After authorized deployment, confirm the revision. Open Settings → Structure templates and use a disposable template in two owned profiles. Test both name orders with the phone offline, then restore an older name and reload. Confirm the existing outline. Close both profiles and keep forced timing and cancellation on the local stand.

## BUG-20261016-engine-asks-instead-of-chronology · Custom tag color

In Settings → Tag Management, the color picker pins the shown color and Save uses the shared action clock. The later known color remains even when an earlier change arrives last. Color history restores the previous value. An uncertain comparison shows both colors and labels an empty value. The writer preserves the current tag name. Deletion remains separate.

Both original device orders conflicted. The timing, stale-name, missing comparison and blank-value regressions went red to green. 849 tests in 25 related suites, eight translation checks, TypeScript, guarded build 7n8QlssKO9PkbZh6ZMC2D, and independent review passed. Scoped ESLint reported zero errors and 23 warnings.

Seven Chrome scenarios on isolated emulators at 390 and 1280 px covered both action orders, history restore and reload, two successive offline changes, return to the original, unknown timing, an empty value and a deleted tag with an explicit discard of the rejected local color. The phone and desktop screens were visually checked. Evidence is in artifacts/tag-color-chronology-verified. Other short fields remain in the chronology audit.

After authorized deployment, confirm the revision. Test both color orders for one disposable tag in two owned profiles with one offline. Restore a color from history, reload and verify the tag name and its uses. Close both profiles and keep forced faults on the emulator.

## BUG-20261016-engine-asks-instead-of-chronology · Independent group-block title and content

In Groups → selected group → block in the meeting plan, an offline title change collided with an online content change through the block's automatic updatedAt. The shared merge now retains the accepted metadata when both stamps changed. The rule is scoped to an existing group block. Authored title conflicts and a deleted block retain their normal protection.

The regression failed on the metadata path and passed after the fix. 185 related tests, TypeScript and the production build passed. ESLint reported two existing warnings and no errors. In native Chrome against local Auth and Firestore emulators, the two edits merged and both appeared after reload. The other block and the flow order were unchanged. A second Chrome run confirmed that two names for the same block still require a choice. Evidence is in artifacts/action-chronology-356/group-block-metadata-verified.

For authorized production acceptance, verify the deployed revision and active worker. Use a disposable group with two blocks. Rename the first block from the offline profile and edit only its content from the online profile. Reconnect the offline profile, reload, and verify that both changes survived and the second block and flow order stayed intact.

## BUG-20261016-engine-asks-instead-of-chronology · Group block name and step title

In Groups → selected group → block in the meeting plan, the block name and the optional step title follow the time the person typed, including a phone edit delivered last from IndexedDB. The existing row-action path keeps each title tied to its own row and preserves unrelated text and duration. Clearing the optional title restores the block name in the meeting plan. History can restore the displaced name. If the order is unknown, the group page shows both current versions and binds the choice to the version displayed. An earlier offline rename cannot recreate a deleted block.

Six failing server scenarios now pass. Targeted tests cover the queue after an intervening acknowledgement, deletion and current comparison. Eight native Chrome scenarios on local Auth and Firestore emulators checked both delivery orders, history and reload for both fields, a separate content edit, step clear, unknown chronology, and a legacy block with an empty creation date. The final build passed TypeScript and lint reported no errors. Evidence is in artifacts/action-chronology-356/group-flow-title-verified.

For authorized production acceptance, verify the deployed revision and active worker. Open the same disposable group in two profiles and rename one block in both action orders while delivering the offline profile last. Repeat for the separate step title, including a clear. Verify the neighboring block and text remain unchanged. Restore one archived name, reload, and verify that the restored name persisted.

## BUG-20261016-engine-asks-instead-of-chronology · Group block status

In Groups → selected group → block in the meeting plan, the status dot and the editor buttons now record the user's action through the same durable row field. The dot chooses from the status shown at the time of the click. A quick return to the opening status is still a deliberate selection. Proven later actions win, previous statuses can be restored from history, and an unknown order preserves both choices. An explicit choice of the local status affects only the same block.

Six native Chrome scenarios on isolated Auth and Firestore emulators covered the two controls, both orders, a separate text edit, two rapid clicks, both manual choices, history and reload. The server, queue and manual selection regressions went from red to green. The final TypeScript and production build passed. Evidence is in artifacts/action-chronology-356/group-block-status-verified.

For authorized production acceptance, verify the deployed revision and active worker. In a disposable group select a status from the block editor while offline, then cycle the dot on the second profile. Test both action orders while delivering the offline action last. Include two quick clicks returning to the opening status. Restore a previous status from history and reload. Verify the block's name, words, duration and neighboring blocks.

## BUG-20261016-engine-asks-instead-of-chronology · Group step duration

In Groups → selected group, a step duration now uses one row policy whether it is edited in the block panel or submitted with Start Meeting. The block panel captures the input, while the meeting setup captures the explicit Start for the changed rows and sends nothing for an untouched setup. A late clear and a fast return to the opening value are retained. Missing and explicit null both display an unset duration, while zero remains a number. Later proven edits change the saved plan, and a meeting already in progress keeps the timer with which it started.

Ten native Chrome scenarios on isolated Auth and Firestore emulators covered both writers and action orders, offline Start, the Start boundary, an already running timer, both manual choices, a rapid clear, history and reload. The server, editor queue, manual form and recovery regressions went red to green. The final 560 related tests, TypeScript and production build passed. Lint reported no errors. Evidence is in artifacts/action-chronology-356/group-step-duration-verified.

For authorized production acceptance, verify the deployed revision and active worker. Use a disposable group with two steps. Edit one duration from the block editor and from meeting preparation with the phone offline and delivering last. Repeat with Start before and after the phone action. Clear the duration and restore a prior value from history. Reload and verify that the other step and its duration remained unchanged. When the offline profile already started the meeting, verify that its timer keeps counting while the group plan shows the later saved duration.

## BUG-20261108-first-offline-marks-book-label-mismatch · First offline marks and the book key

In Bible → 2 Corinthians 4:6, a device without a marks copy kept two pen strokes offline. The stored book used the same fixed key but a slug as its label. The first save refused locally before sending either stroke. The first-book path now checks the exact owner, Bible and canonical marks document ID, and retains the stored label while merging words.

Two regressions went red to green, and 510 related tests, TypeScript, production build and lint passed. Six native Chrome cases on isolated Auth and Firestore emulators checked both label forms, the different-book refusal, the current and stale copies, and a first-book queue of 16 pen strokes. Existing marker and pencil marks survived the reload. Evidence is in artifacts/action-chronology-356/first-offline-book-label-verified. The physical iPad check for BUG-20261107-marks-same-verse-offline-conflict remains open.

For authorized production acceptance, verify the deployed revision and active worker. Use one disposable account and one open tab. Open 2 Corinthians 4:6 on the iPad or a second profile with an already downloaded Bible, record known marks on separate words, then exercise the offline handoff. Reconnect, confirm the new words and the earlier marker and pencil marks, reload, and close the profile. Keep altered-label and intentionally inconsistent records on the isolated emulator.

## BUG-20261016-engine-asks-instead-of-chronology · Thought locks on the structure board

In Sermons → selected sermon → Structure, both the card padlock and the point header capture the action time on the existing row autosave path. The point header saves the shown thought identities in one operation. A later proven state remains when an earlier offline action arrives, and the displaced state is available in Thought lock history. With uncertain order, the board offers both states. A choice cannot restore a deleted or replaced thought. A queued later lock stays available as a separate saved draft on the board. Text and placement remain independently editable.

Three original server failures now pass. The later-action control, 682 related tests, TypeScript, the production build and scoped ESLint passed. Seven native Chrome scenarios covered 820 and 1280 px on isolated Auth and Firestore emulators. They exercised both delivery orders, both controls, reload, history restore, both comparison choices, and recovery of a later offline lock. The screenshots, test logs and independent review are recorded in the local case.

For authorized production acceptance, verify the deployed revision and the active worker. In a disposable sermon place two thoughts in one structure point and another thought in a separate point. Toggle a card while offline, then make and reverse the same change online. Reconnect the offline device and verify that the later action remains after reload. Repeat on the point header, then restore one lock from history. Confirm that the other card and the separate point retain their states and that all authored text and placement remain unchanged.


## BUG-20261016-engine-asks-instead-of-chronology · Thought placement

In Sermons → selected sermon, the associated point picker in Edit Thought, the Classic card selector and a drop onto a subpoint capture placement through the shared action clock. The point and subpoint stay together. The later known assignment remains after delayed delivery, including a return to the original location. Move-related board fields follow that assignment and independent edits still merge. The Structure board shows displaced values in Thought placement history and restores a location while its point and subpoint still exist. Unknown order shows both complete locations for an explicit choice.

Four original regressions failed before the fix. 576 tests, TypeScript, guarded build AWdPUdmc4dVrVRLoiwgm5, scoped ESLint and independent review passed. Seven native Chrome scenarios at 820 and 1280 px covered both action orders, return to the opening location, dragging, both manual choices, history restoration and reload. The rendered screens were visually checked. Evidence is in the local case under artifacts/action-chronology-356/thought-placement-verified. The related AI acceptance and outline transformations remain in the chronology audit.

For authorized production acceptance, verify the deployed revision and active service worker. Use a disposable sermon with two thoughts and at least two subpoints. From one offline profile, save an assignment in Structure. On the other profile, use the Classic card to choose a later assignment, then reconnect the offline profile. Reload, check the selected location and the neighboring thought, and restore an earlier location from history. Repeat the opposite action order and one drag if needed, keeping at most two tabs open and closing both afterwards. Keep forced clock and legacy-record scenarios on the local emulator.


## BUG-20261016-engine-asks-instead-of-chronology · AI placement review

In Sermons → selected sermon → Structure, rejecting a suggestion on one card or in the whole review dismisses the preview. It leaves saved placements untouched. Accepting a suggestion captures the selected placements through the existing private form and queue. Accept All captures the selected cards as one operation. A failed capture remains outside the ordinary sermon draft. Once the queue has accepted a command, a later failure refreshing the form does not offer a duplicate retry. A preview whose opening location has changed in the editor must be refreshed before it can be accepted.

Two original regressions failed on the unexpected write and passed with the fix. 950 tests in 28 suites, TypeScript, scoped ESLint, guarded build r03lECcA2KOXZFUWSgXEn, and independent review passed. Seven native Chrome scenarios at 820 and 1280 px on isolated emulators covered both rejection controls, both action orders for individual and grouped acceptance, reload, and an aborted IndexedDB request followed by rejection and an independent text save. The rendered screens were visually checked. The AI suggestion response was controlled. Evidence is in the local case under artifacts/action-chronology-356/ai-placement-verified.

After authorized deployment, verify the deployed revision and active worker. In a disposable sermon, generate a suggestion for a point with at least two thoughts. Take the review profile offline, choose a different subpoint in Classic from a second owned profile, and dismiss the proposal from the first. Reconnect and reload to verify the manually chosen subpoint. Repeat with Reject All and confirm that Accept All still saves the intended assignments. Close both profiles after acceptance. Keep simulated storage failures on the emulator.


## BUG-20261016-engine-asks-instead-of-chronology · Deleting an outline node with linked thoughts

The Structure board captures deletion through its outline writer. The board and the separate Structure editor keep the text when a point or subpoint is removed. The queue and the server apply structural repairs against the current linked thoughts, preserving a separate move to an existing destination. The repair retains the last deliberate action proof. A legacy command whose opening link is missing leaves an ambiguous assignment for review.

Six original regressions went red to green. 817 tests in 20 suites, TypeScript, scoped ESLint, guarded build RVlwEL8b8S-ccQMdjDbox, and independent review passed. Eleven native Chrome scenarios at 820 and 1280 px covered standalone deletion, both delivery orders for both node types on both screens, reload, and the refusal to restore a deleted destination. The rendered thought cards and placements were visually checked. Evidence is under artifacts/action-chronology-356/outline-deletion-verified. Moving the outline nodes themselves and the editor from Scratch remain in the chronology audit.

After authorized deployment, verify the deployed revision and active service worker. In a disposable sermon, attach two thoughts to an outline point and one of its subpoints. In Structure, delete the subpoint and confirm both texts survive. Repeat in the Structure editor with a separate offline move to another existing point. Reconnect, reload, and verify the removed node stays gone and the moved thought shows its chosen location. Repeat with delivery reversed, using at most two tabs and closing both afterwards.


## BUG-20261016-engine-asks-instead-of-chronology · Moving an outline node during a thought assignment

The outline writer moves linked thoughts to the new section even when their point and subpoint IDs stay the same. A separate choice of a surviving destination keeps its own section and tag in both delivery orders. A choice follows a reparented subpoint when the accepted outline history proves its original parent and continuous identity. The predecessor acknowledgement preserves the entire selected pair for delivery. Other thoughts, independently edited words and custom tags retain their normal merge behavior. If the earlier destination cannot be proved, the existing validation continues to protect the saved document.

Four original and two additional regressions went red to green. The invalid-parent control passed. The related run passed 554 tests in seven suites, TypeScript and guarded build `LK6Uy2YtlwXV-LJD9-qodz`. Scoped ESLint reported zero errors and nine warnings. Independent re-review confirmed the fixes for destination evidence, legacy board fields and the offline queue. Ten native Chrome scenarios at 820 and 1280 px covered Classic, Scratch, both delivery orders, reparenting, durable capture and reload. The Chrome screenshots, commands and accepted snapshots are in the local case at `artifacts/action-chronology-356/outline-move-verified`. Only the isolated Auth and Firestore emulators were used.

After authorized deployment, verify the deployed revision and active service worker. In a disposable sermon, link two thoughts to a point and one of its subpoints. Move the point from Main Part to Introduction in Classic while choosing another Main Part subpoint on a second owned device. Verify both delivery orders, then select a subpoint offline and move that exact subpoint under another point through Scratch. After reconnection and reload, check both labels, the saved section and parent, and the untouched neighboring text. Close the two test profiles and remove only the disposable fixtures.


## BUG-20261016-engine-asks-instead-of-chronology · Preparation goal type and scripture passage

In the selected sermon under Preparation, the goal type and Scripture passage record the time of the explicit Save. The same document chronology now handles a selected leaf inside the preparation root. It preserves the separate goal sentence and its ordinary merge, including a sentence Save between two type selections. The scripture field in Text & Context reuses the existing single-reference rule and verse history. When the action order cannot be proved, the field keeps its existing comparison. The goal type history restores a previous value through a new explicit Save.

Two goal-type server regressions and the Context passage capture regression went red to green. The related run passed 642 tests in six suites, including the architecture boundary. A separate existing sermon-detail thought-placement test reproduced on the exact starting revision and on the candidate and was excluded by name. Scoped ESLint reported zero errors and eight warnings. TypeScript, independent review and guarded build `sWhXRCYQP80MMTWCEFekl` passed. Eight native Chrome scenarios on Auth and Firestore emulators covered both action orders on both screens, a separate goal sentence, two offline saves, an unknown order and history restoration. The local case contains the baseline and final traces under `artifacts/action-chronology-356/prep-goal-baseline`, `prep-verse-baseline` and `prep-goal-verified`. Visual acceptance included the history and Scripture passage at 390 px.

After authorized deployment, confirm the deployed revision and active service worker. In a disposable sermon, save different goal types from two owned devices in both action orders with one offline. Reconnect and reload, verify the later choice and the exact goal sentence, then restore the earlier type from history. In Text & Context, repeat with two single Scripture references and verify that the sermon header shows the same saved reference. Close the test profiles and remove only the disposable sermon.


## BUG-20261016-engine-asks-instead-of-chronology · Preparation checkboxes

In Sermons → selected sermon → Preparation, the prayer and whole-book checkboxes use the existing action clock and capture their exact fields. The later proven click survives either order of delivery, including a delayed check and uncheck. Separate checkboxes and the goal sentence remain independent. With insufficient clock evidence, the sermon header shows both states for the affected checkbox. The owner can restore a displaced state from the checkbox history.

Three original regressions went red to green. The related suites passed 615 tests, including the page and core hook. TypeScript and guarded production build `PWrvHmpKGtg0oIh9UF_Ru` passed. Scoped ESLint had zero errors and 13 warnings. Independent review found an empty history message that could appear before the last page. The message now waits for the final page. Ten native Chrome scenarios at 390, 820 and 1280 px passed on isolated Auth and Firestore emulators. Both handoff orders for both fields, independent flags, both unknown-time choices, restoration and reload were exercised. The comparison, history and checked states were visually inspected. Local evidence is in `artifacts/action-chronology-356/prep-confirmations-verified` in the Elephant case. The wider chronology audit remains open.

After authorized deployment, verify the deployed revision and active worker. In a disposable sermon, open Preparation on two owned devices. Check and uncheck the prayer checkbox without a connection. Check it later on the connected device, reconnect the first device and reload to verify it stays checked. Restore the displaced unchecked value from history. Reverse the order with the whole-book checkbox and confirm the later unchecked state stays. Check separate boxes on the two devices and verify both values and the existing goal sentence. Run one scenario at a time.

## BUG-20261016-engine-asks-instead-of-chronology · Exegetical plan point removal and text

In Sermons → selected sermon → Preparation → Exegetical Plan, typing and confirming removal capture the action for the affected point. The durable queue keeps the time and exact point across delivery and the acknowledgement of earlier independent edits. The server uses the later proven action and stores displaced words or removal. A confirmed local predecessor also establishes order when the clock is unavailable. Point identity, surviving sibling order, nested content and the author’s intent remain protected by the identity-tree merge.

When order cannot be established, the sermon shows the point text and the removal side with explicit actions. When a request also contains other conflicts, the interface says that the overall choice applies to all of them. Text from the comparison stays in point history. Keeping a point or restoring it from history uses its surviving sibling anchors. A change to the branch or an ambiguous tree retains the existing structural safeguards.

The original five red regressions are green. Further regressions cover return to the starting words, a preceding independent acknowledgement, exact causal order without a clock, mixed conflicts and the original sibling position after manual choice. The related run passed 608 tests. TypeScript and guarded production build `qnTZ6UcrnidmVKM0bertu` passed. Scoped ESLint reported zero errors and 26 warnings. Independent review found issues in the queue, proof and history boundaries, then verified the corrections. Native Chrome on isolated Auth and Firestore passed thirteen scenarios on the preceding build at 820 and 1280 px. Seven scenarios on the final build at 390 and 1280 px repeated both action orders, an independent preceding command, exact choices, mixed conflicts and recovery. The comparison, preserved sibling position and history were visually inspected. Evidence is in the local Elephant case at `artifacts/action-chronology-356/exegetical-point-order-verified`.

After an authorized deployment, verify the deployed revision and active worker. In a disposable sermon, add two plan points. Change the first offline, then remove it from the connected device and reconnect. Verify that the second point stays put and restore the first point’s words from history. Repeat with offline removal followed by online typing, then reload. Verify the separate sibling and author’s intent. Run each scenario in at most two tabs and close them when finished.


## BUG-20261016-engine-asks-instead-of-chronology · Ordinary thought tags

In Sermons → Classic → Thought options → Edit, Save carries the changed membership of each ordinary tag and its action time through the durable queue. Another acknowledgement with the same visible membership cannot erase newer evidence. The later proved action sets that tag alone. The server retains a displaced action for restoration in Tag history. With an unproved order, the comparison shows the tag and its two states. Either choice retains independent words. Structural tags and assignments keep their existing writer.

Three original regressions went red to green. Nine related suites passed with 698 tests. TypeScript, guarded build `1c6qHM8sBfTkpPENWgL8V`, scoped ESLint with zero errors and 28 warnings, and independent re-review passed. Nine native Chrome scenarios at 390, 820 and 1280 px on local Auth and Firestore emulators covered both directions and action orders, independent tags and thoughts, each explicit choice, history restoration, and real reload. The comparison, history, and rendered tag states were visually checked. Evidence is in the local case under `artifacts/action-chronology-356/thought-tag-membership-verified`. Study-note and prayer tags use separate writers and remain in the audit.

After authorized deployment, confirm the deployed revision and active worker. In a disposable sermon, make two opposite Saves of the same ordinary tag offline, then repeat the first state later from a connected profile. Reconnect and reload. Check the tag, the thought text, and its linked outline point. Restore the displaced state from Tag history and reload. Repeat with the opposite opening state, and verify an independent tag remains. Close the QA profiles and remove only the disposable fixtures.


## BUG-20261016-engine-asks-instead-of-chronology · Study note tags

In Studies → note → Edit → Tags, a reversal of a queued membership remains an explicit second action even when it restores the opening list or matches an earlier acknowledgement. The queue carries the shown membership, the click time and the known predecessor. The shared membership rule keeps the later proven change for that tag. A late acknowledgement preserves independent server tags and later local edits. Older notes with an omitted tag list merge independent additions. With an unproved order, choosing either tag state keeps independent note text. Tag history restores a displaced decision through the same editor.

Two original editor and three original server regressions went red to green. Further regressions covered late answers, missing lists, and the same-state action across acknowledgement and request collection. Sixteen targeted suites passed with 924 tests. TypeScript, guarded build `CH6ABbNXzVpEZHOscZdnG`, scoped ESLint with zero errors and 33 warnings, and independent re-review passed. Thirteen Chrome cases at 390 and 1280 px on isolated Auth and Firestore covered both starting states and action orders, both explicit choices, history, delayed acknowledgements and real reload. The exact comparison, history, and final tags were visually checked. Evidence is in the local case under `artifacts/action-chronology-356/study-note-tags-verified`. The prayer writer and behavior beyond the bounded tag evidence remain in the audit.

After authorized deployment, confirm the deployed revision and active worker. In a disposable note, add a tag offline, wait for the local queue, and remove it. Reconnect, reload, and re-open Edit to verify the tag and the exact paragraph. Repeat with a present tag, two owned profiles, and the latest action on the other device. Restore the displaced state under Tag history. Check a separate tag or paragraph, close both QA profiles, and remove only the disposable note.

## BUG-20261016-engine-asks-instead-of-chronology · Prayer tags

In Heart matters → Prayer Journal, both the card action and the prayer detail editor use the tag membership visible when the form opened. Save carries only the changed tags, the action time and any exact pending predecessor. Clearing the last tag leaves the prayer intact and still omits the empty field. A late acknowledgement and a manual choice both preserve independently changed tags. The later proven action determines the membership of the same tag. When order cannot be established, the comparison offers both states of that tag. A displaced state is available in Tag history on the prayer detail page.

Seven original regressions went red to green, with two passing controls. The related run passed 1,045 tests in 28 suites. TypeScript, guarded build `RTB-7jx_HoTjz7CUexX5L` and scoped ESLint with zero errors and 27 warnings passed. Independent review caught a lost unrelated tag when choosing the local removal of the final opening tag. The revised merge passed re-review. Eleven native Chrome cases at 390 and 1280 px on isolated Auth and Firestore emulators exercised the first tag on a prayer without tags, both action orders and opening states, the Journal card, independent text and tags, both exact choices, history restoration and reload. The editor, rendered tags, comparison and history were visually checked. Local evidence is in `artifacts/action-chronology-356/prayer-tags-verified`. The wider chronology audit and the limits on tag evidence remain open.

After authorized deployment, confirm the deployed revision and active worker. Create a disposable prayer without tags and add the first tag from the Journal card. Open it on two owned profiles. On one profile, remove and restore the tag offline. Remove it later from the connected profile, then reconnect and reload the first profile. Verify the tag stays removed, the prayer and its description remain, and the displaced addition can be restored from Tag history. Keep a form open while the other profile adds a different tag and check that both tags survive. Run one scenario at a time and close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Long tag names

A long tag in Prayer Journal, Studies or a sermon thought now keeps its exact membership and action time across offline delivery. The queue refers to the full name in the original submitted change instead of duplicating it in the evidence. The server validates that membership after any placement repair. It keeps a compact identity in retained proofs and the whole name in the tag, comparison and history. Older literal proofs remain readable.

Seven red assertions went green, including the three surface regressions, a 550 KiB transport case, and a thought whose structural tag array changes during a section repair. The related run passed 1,139 tests in 35 suites. TypeScript, guarded build `4MVonVqhB85d44axJ6ECN`, scoped ESLint with zero errors and 14 warnings, and independent review passed. Six native Chrome scenarios on isolated emulators at 390, 820 and 1280 px exercised offline delivery in each surface, both action orders, unknown-order choice, exact history restoration, and reload. The full label in the editor, comparison and history was visually checked. Evidence is in the local Elephant case at `artifacts/action-chronology-356/long-tag-proof-verified`. The large batch boundary remains open.

After authorized deployment, confirm the deployed revision and active worker. In a disposable prayer, note or thought, use a tag of at least 257 characters. Add and remove it offline, then add it later on a connected device. Reconnect and reload. Verify the later tag and independent words remain. Open Tag history and restore the displaced removal. Close the owned profiles after one case at a time.

## BUG-20261016-engine-asks-instead-of-chronology · Large tag batches

A Save in Prayer Journal, Studies or a sermon thought carries the action time for every changed tag within the command byte limit. The server keeps recent evidence in groups with a bounded metadata size. When proof is genuinely unavailable, an explicit choice remains. Oversized tag comparisons preserve the original snapshot and exact choices across replay. Large displaced history is stored in bounded records. Old small receipts and proofs remain readable.

Ten regression cases went red to green. The related run passed 1,152 tests across 35 suites. TypeScript, guarded build `yfDFg-NVVaQQWetxYrhNh`, scoped ESLint with zero errors and nine warnings, and independent review passed. Five native Chrome scenarios on isolated emulators exercised 65 changed tags on all three surfaces, both action orders, unknown-order choice and real reload at 390, 820 and 1280 px. The rendered tags and comparison were visually checked. Calls through the local API and Firestore also verified exact replay of 6,000 comparisons and retention of three long displaced names across two history entries. Evidence is in the Elephant case at `artifacts/action-chronology-356/large-tag-batch-verified`.

After authorized deployment, confirm the deployed revision and active worker. In a disposable prayer, use one Save for 65 changes and put the contested tag last. Make an earlier addition and removal offline from the other owned profile. Reconnect and reload. Verify the late addition, all independent tags and the original prayer text. Repeat in a disposable note and Classic thought as appropriate. Keep at most two owned profiles open and close them after each case.

## BUG-20261016-engine-asks-instead-of-chronology · First day of week audit

Two native Chrome runs on the isolated emulators covered Settings → User Settings → First day of week at 390 and 1280 px. Both offline clicks reached the durable queue and the later delivery set Sunday in both cases. In the desktop-last case it displaced Monday, the later click. All three writes received an acknowledgement and the settings screen showed no comparison. The unrelated audio preference stayed off. The four settings and calendar control suites passed with 52 tests.

The audited preference follows the recorded exception for simple settings. Evidence from build `yfDFg-NVVaQQWetxYrhNh` is in the local Elephant case at `artifacts/action-chronology-356/first-day-of-week-audit`. This audit records the behavior without changing the preference policy or the application.

## BUG-20261016-engine-asks-instead-of-chronology · Series assignment

In Edit Sermon and the series chooser for a group, a Save assigns the member to at most one series. The latest provable action wins even if its request is delivered later or earlier. The displaced choice is available in Series assignment history. Restore opens that choice in the ordinary editor for Save. When the order is unknown, the person sees both series and can keep the saved assignment or review the pending choice before saving it. Two saves from the same offline device can also prove their own sequence through an exact predecessor.

The original server regressions turned green, with additional red-to-green cases for capture, returned snapshots, legacy and untimed actions, history, wire comparisons and exact predecessors. The related run passed 718 tests in 15 suites. TypeScript, guarded build `C_R0w8CNcYZyl7qMiXOVX`, scoped ESLint with zero errors and 36 warnings, and independent review passed. Six native Chrome scenarios on the isolated emulators covered both action orders, a group, history restoration, both unknown-order choices and a causal clear followed by a new assignment. The comparison, review draft, history and saved badges were visually checked. Evidence is in the local Elephant case at `artifacts/action-chronology-356/series-assignment-verified`.

After authorized deployment, confirm the deployed revision and active worker. Create one disposable sermon and two disposable series. Open Edit Sermon in two owned profiles. Save one choice while offline, then save a different choice later on the connected profile. Reconnect and reload. Verify the sermon appears only in the later series, and restore the displaced choice with Series assignment history and Save. Confirm both lists after reload. Repeat with a disposable group if the group entry point needs production coverage. Close the profiles after each case.

## BUG-20261016-engine-asks-instead-of-chronology · Council topic outcomes

The council card, Conduct, and Edit outcome in a held council now keep one outcome per topic. The latest provable competing outcome wins. Its displaced alternative is available in Outcome history. Without a provable order, the person can see both outcomes and choose. A choice of option can merge with independently written words. Different written decisions remain a choice, and deleting an option prevents a stale selection from pointing at it. The held council log reports the actual transition, with the displaced alternative in Outcome history.

The original server regressions and follow-up regressions turned green. The related run passed 806 tests in 15 suites. TypeScript, guarded build `YmaCFcrluEqBM6HfvS9rZ`, scoped ESLint with zero errors and 23 warnings, and independent review passed. Ten native Chrome scenarios on isolated emulators at 390 and 1280 px covered the preparing card, Conduct, held outcome form, announcement controls, both manual choices, history restoration and reload. The latest independent text survived an earlier option clear and remained a decided outcome. The comparison, history and held log were visually checked. Evidence is in the local Elephant case at `artifacts/action-chronology-356/council-outcome-verified`. The follow-up moved outcome reading and comparison to a shared domain utility. The architecture boundary, council utilities and server suite passed with 484 tests.

After authorized deployment, confirm the deployed revision and active worker. Open the same disposable council in two owned profiles. In a decision topic, choose an option offline, then choose Deferred later on the connected profile. Reconnect and reload to verify one outcome and the unchanged neighboring topic. Open Outcome history, restore the earlier option, and verify it after reload. Repeat in a held disposable council if the manual form needs production coverage. Close both profiles after each case.

## BUG-20261016-engine-asks-instead-of-chronology · Ordinary study note type

In Studies → note → Edit, choosing Note or Question now captures the exact type and action time. The most recent provable choice survives offline delivery, with the earlier type available in Type history. A missing legacy type still displays as Note. A second click can follow an unacknowledged choice. When the order is unknown, the comparison shows both types. Choosing the stored type still submits independently written local words.

Three original regressions went red to green. The related run passed 933 tests in 16 suites, including the architecture boundary. TypeScript, guarded build `72z2WfyZHvfsUhgwUony5`, scoped ESLint with zero errors and 36 warnings, and independent review passed. Six native Chrome scenarios on isolated emulators covered both action orders, a legacy note, a delayed response, both manual choices, history restoration and reload. The choice, history and independent text were visually checked. Evidence is in the local Elephant case at `artifacts/action-chronology-356/study-note-type-verified`.

After authorized deployment, confirm the deployed revision and active worker. Open the same disposable ordinary note in two owned profiles. Choose Question on the offline profile. On the connected profile choose Question and then Note, letting each choice save, and write an independent paragraph. Reconnect and reload the offline profile. Verify Note, the paragraph and any original tags. Restore Question from Type history and reload again. Close both profiles.

## BUG-20261016-engine-asks-instead-of-chronology · Bible comment and paragraph

In Bible → comment → Edit, Done captures the chosen kind, time and reviewed passage. The most recent provable choice survives offline delivery, and the displaced kind can be selected in history and saved through the same passage check. Older comments without an explicit kind still use the reader's inference. When timing is inconclusive, choosing the saved kind retains separately written local words. If another device has moved the comment, the old action cannot change its kind at the new place and the local words remain available for copying. A change of kind and an authored move stay together.

The original server cases and browser repros turned green. Nine related suites passed 829 tests, TypeScript passed, scoped ESLint reported zero errors and 42 warnings, and the 51 conflict-banner tests passed again after the final label change. Five installed Chrome scenarios on isolated Auth and Firestore emulators at 390 and 1280 px covered both action orders, a legacy record, reload, history restoration, the stored choice with independent words and a move through an emulator fixture. The window, history, comparison and retained draft were inspected. Evidence for build `onMPXK5RANBhEFIThwlMo0` is in the local Elephant case at `artifacts/action-chronology-356/comment-kind-verified`.

After authorized deployment, confirm the deployed revision and active worker. Open one disposable comment in the same verse on two owned profiles. Change it to Paragraph offline. On the connected profile, save Paragraph, then Comment with different words. Reconnect and reload the offline profile. Verify Comment, the same verse and the added words. Open the history, select Paragraph, save with Done and reload. Close the two profiles.

## BUG-20261110-sermon-heading-hidden-after-card-navigation · Open a sermon at its visible beginning

On `0cfe0af2`, in the installed Chrome browser at 390×900, open Sermons, find two similarly named records, open the first and go Back, then open the second. The second record's address and title were correct in all four trials, but the heading started at 52 px behind the sticky navigation, whose lower edge was 73 px. The window had retained an 85 px offset. A direct opening started at zero with the heading at 137 px. The 390×844 and 820×900 controls had visible headings.

Next's route focus check treats a page root within the viewport as visible. It does not account for the sticky navigation over that root. The shared window-history controller now saves the outgoing visit and starts a fresh push to a different plain sermon address at zero after router focus and full-page loading settle. Leaving during loading remembers the intended start for Forward. Back and Forward restore a position already reached during reading. Same-path mode changes, explicit views and fragments keep their own behavior, as do native full-document openings and Bible and note-pane scrolling. The server has no role in window positioning. On the original browser build, the tested series, group, prayer, service order, council and study openings were all visible. The final build repeated four openings in each of those six sections from source offsets of 75–160 px. All 24 landed at zero with visible content.

One behavioral test failed at 101 px on the original code and passed after the first change. The independent review exposed an early Back case that failed at 500 px on that candidate and passed after preserving the intended destination. The 57 focused tests include the old history behavior, same-address and explicit destinations, local shell behavior and user input cancellation. Final Jest passed 1,182 suites and 14,468 tests, with 3 suites and 17 tests skipped. TypeScript and the production build passed. ESLint over application sources reported zero errors and 174 warnings. The changed files passed without warnings. The broad lint run excluded previously generated `.next-*` snapshot directories.

Installed Chrome build `3u0D79EHI0mZJpvL3-qT4` passed 16 scenarios at 390, 820 and 1280 CSS px with local Auth and Firestore. In all four affected narrow trials the heading returned to 137 px under a navigation edge at 73 px. A real delayed route response, edits followed by Back, and an untouched second record passed. In the narrow history control, Back restored the list to 101 px with its search intact, and Forward restored reading at 220 px. In the early case, the actual loading screen was still present when Back was requested. Back restored 100 px, and Forward showed the title at the beginning. The warmed offline opening displayed the heading below the larger offline header. I compared the clipped baseline, narrow online and offline results, the early Forward result, and tablet and desktop screenshots. All three Chrome profiles closed, and all eight owned ports were released. Evidence is in `artifacts/sermon-heading-fresh-landing-20261110`.

After an authorized deployment, confirm the revision and use one existing prepared account context. At 390×900, open Sermons, find two existing similarly named records, open the first, then use browser Back and open the second without scrolling it. Confirm the entire heading is visible below the pinned navigation. Scroll the second record and check that Back preserves the list search and position, and Forward preserves the reading place. Repeat with an already viewed record after switching the network off, then restore the network. Repeat once on the owner's phone. These checks require no edits to existing records. Close the browser tabs afterward. The two historic card taps that stayed on the list are tracked separately under `BUG-20261020-sermon-list-late-search-navigation`.

## BUG-20261013-note-editor-update-loop · Rapid input recheck on 2026-11-12

The application source was unchanged. Installed Chrome without a visible window on build `N1TnDnnZG3qBDU79uTfzS` from `19534162` completed ten runs at 390 and 1280 CSS px. The note scenarios used a single insertion, zero-delay key input, 4 ms key input, and typing before and after the new note acquired its permanent address. The two desktop comment scenarios repeatedly replaced selected text and reopened the saved comment. I inspected the final note and comment screenshots.

A separate build of the reported October source `67e06daf` (`6SCPVRWIdWXyPr0xgm77p`) completed the eight matching note runs. It used synthetic Firebase client settings and forwarded the old client's fixed port 8080 to the owned Firestore emulator. The installed packages declared by the historical lockfile match their entries in the current lockfile. The original compiled assets and browser profile were unavailable.

All 18 qualifying scenarios recorded trusted browser input and retained the exact text in the editor, emulator and reopened view. Both runs recorded zero update-depth errors, other browser errors and 5xx responses. All owned processes and loopback listeners closed. The five current editor and page suites passed 214 tests. The excluded diagnostics cover a focus precondition before the editor click, an incorrect test path, and missing historical fixture configuration and loopback routing. Evidence is in `artifacts/note-update-depth-20261112/`.

The original report remains in Requires recheck. Neither source revision reproduced the original error, and the checks did not exercise a physical keyboard or the original browser session. If the error recurs, save the full stack and input events before and after the address change. After authorized deployment, use a disposable note and verify the exact text after reload without repeating the stress loop.

### BUG-20261030-worker-background-get-failures · Offline continuation after a reload interrupts background streams

On `5634ba0e`, installed headless Chrome used build `6yYq6g9v5uGYVs7grVrbb` with isolated Auth and Firestore. The editor saved a cut in John 3:16–17 and reloaded at 390 and 1024 CSS px. With a local body delay, proxy identities matched three and two worker requests to the outgoing document across two runs. Each received HTTP 200 headers and closed at reload before the proxy delivered any body bytes.

Offline reload served the saved analysis with all 47 words and both lines. The repeat also showed the cached Studies note and opened the previously visited Sermons through its navigation link without replacing the document. I inspected the analysis and Sermons screenshots. The first run expected the wrong Studies heading while the correct workspace was visible. The repeat asserts the exact heading and note. The generic request-failure check includes intentionally interrupted and offline requests. Separate checks confirmed the saved revision and unrelated note and observed no page errors. All owned ports and profiles closed. Four focused suites passed 84 tests.

The original nine requests remain unclassified. Product source stayed unchanged. Evidence is at `artifacts/worker-reload-offline-20261113/report.md`. After an authorized deployment, use one disposable analysis, reload, and check a previously visited section on the same device. Keep delayed response bodies on the emulator.


## BUG-20261113-subpoint-move-refused-as-invalid · Preserve a choice when a subpoint is moved to two parents

Classic → Structure editor was opened on two profiles of the same account. The computer moved a subpoint to the right parent, and the offline phone moved it left. Each browser action order on `1afc076a` reproduced a terminal `invalid-document` refusal on reconnection. The generic per-list merge added the same subpoint under two parents. The shared merge now recognizes a newly duplicated identity across valid outline inputs and returns an outline conflict instead. This runs for sermon outlines and structure templates and preserves the existing checks for old ambiguous input.

Both regression tests failed on a duplicate without a conflict and passed after the guard. The protocol, linked-placement and server suites passed 890 tests. Full Jest passed 15,173 tests in 1,196 suites, with 17 tests and 3 suites skipped. TypeScript, the guarded production build and scoped ESLint with zero errors and seven warnings passed. An independent reviewer verified both choice paths and identified the combined-save gap below.

In installed headless Chrome at 820 and 1280 CSS px on build `PieOHfFPXnDm4IYplr8Tm`, isolated Auth and Firestore reproduced both action orders. The conflict persisted after reload. Keep my text and Take the other version were exercised in separate runs. Both choices reopened exactly one subpoint under the selected parent, kept its linked thought and retained the original words. I inspected the conflict and reopened outline. A separate run used Scratch offline and Classic online. The Scratch Save sent both a move and an unrelated point title. After reload, Scratch retained the draft and displayed a conflict and Retry. No choice buttons were available on that screen, so this run establishes the conflict and retained words but does not establish either resolution. All owned browser profiles and local listeners closed. Evidence is in `artifacts/subpoint-move-20261113`.

On the next baseline, Scratch recovery exposed the two choices, but taking the saved position dropped the independent point title. The regression reproduced that loss and the missing direct review button. The comparison now names the two parents, and a choice keeps the subpoint and linked thoughts together while merging independent edits from the same Save. Reopened Scratch drafts have a direct review action. The global notice points back to the editor for this conflict, where the independent changes can be saved. Tests also cover a parent created in the same Save, a later independent title, and a later move to the same or original parent. When the parent is the same and the order differs, the comparison names the neighboring subpoint.

Installed headless Chrome build `fVq2e8kjGKGP0-v7cRR3m` passed both choices in Classic, Scratch and Structure templates at 820 and 1280 CSS px with isolated Auth and Firestore. All six runs used real drags, offline delivery, a reconnection, and a reload before and after choice. Exactly one copy of the subpoint remained under the selected parent. Both Scratch runs also preserved the independent point title and linked thought. Reviewed the comparison and reopened boards visually. All owned browser profiles and nine test listeners closed. Final evidence is in `artifacts/subpoint-move-20261113/final-82062a22`. Jest passed 15,114 tests in 1,186 suites before the final same-parent display refinement. The focused suite passed 15 tests after it. Independent Codex review confirmed the main paths and identified the late-observation and closed-screen paths covered by the new tests.

The tracker retains separate work for the case where the same title also has competing words (`BUG-20261113-subpoint-placement-and-title-need-separate-review`) and for trustworthy action order of a nested move (`BUG-20261016-engine-asks-instead-of-chronology`). After authorized deployment, use one disposable sermon and one template. Move a subpoint on two profiles, edit an independent title in the offline Scratch Save, reconnect, check both choices on fresh fixtures, and reopen after reload. Close both profiles and remove only the disposable fixtures.

## BUG-20261113-subpoint-placement-and-title-need-separate-review · Review placement and title together

On `e7a97a20`, two Chrome profiles for one synthetic owner moved a subpoint to different parents, and both Saves changed the same point title. Scratch kept both copies after reconnect and reload, but its only comparison was the placement. Attempting that choice left both copies intact and showed an error. The captured server response also showed that, when title chronology was known, ordering had rewritten the title in the placement frames while the conflict response had dropped the independent title decision. The before capture is in `artifacts/subpoint-move-20261113/competing-title-before-e7a97a20`.

The server now preserves exact title evidence alongside a competing subpoint placement. The client presents separate choices for the unresolved titles and the subpoint location and applies them together against the shown revision. A title whose order is proven follows the existing chronology and keeps its original action time through recovery. The independent reviewer checked the ordinary and exact manual paths, stale authority, and repeated review. The UI and projection tests failed before the change and passed afterward. Server tests verify the title receipt in sermons and structure templates. The recovery tests also cover an opening title restored by a later action and a repeated conflict after a reviewed request.

Installed Chrome completed eight scenarios without a visible window on build `Krzsjdoqj25As06dwHuWq` at 820 and 1280 CSS px against isolated Auth and Firestore. Both action orders passed in Scratch, Classic, and structure templates with independently chosen placement and title. Two additional Scratch scenarios verified that the ordered title settled without a second question. The selected position and words survived reload, with one subpoint and its linked thought retained in sermons. The unknown-order scenarios withheld only the phone clock proof. I inspected the comparisons and the saved result. All owned Chrome profiles and local listeners closed. Evidence is in `artifacts/subpoint-move-20261113/competing-title-final`. Full Jest passed 15,119 tests in 1,186 suites, with 17 tests and three suites skipped. TypeScript and the production build passed. ESLint reported zero errors and 221 warnings.

After authorized deployment, use a disposable sermon and a structure template. Move one subpoint and change the same title differently on two profiles with one offline. Where order is unknown, keep the position from one profile and title from the other. Where title order is known, the comparison should ask only about position. Reopen after reload, verify one subpoint and the linked thought's text, then remove only the fixtures. The separate work item for trustworthy nested move order remains in `BUG-20261016-engine-asks-instead-of-chronology`.

## BUG-20261016-engine-asks-instead-of-chronology · Nested outline moves

On `edde50f6`, Chrome reproduced the misplaced automatic choice in six runs across Classic, Scratch, and Structure templates. Both profiles obtained a clock observation. The offline subpoint move still arrived without its gesture time, and both action orders opened a conflict. The later phone move stayed in a local draft. The controls are under `artifacts/subpoint-chronology-20261113/before-edde50f6`.

The shared outline board now records the subpoint gesture with its original time, parent, and neighbors. Classic and templates send it through the regular commit, and Scratch retains the gesture with the manually saved stage across reopen. The same server rule applies to sermons and templates. It uses the accepted revision to check what was shown, normalizes the moved child by identity, and merges independent words. When the chosen parent or anchors cannot be verified, the saved copy remains protected. The sermon link repair still reads the author's original frames to distinguish automatic link changes from independently moved thoughts. Repeated delivery reuses the receipt. The browser and manual adapters use the same comparison. Already ordered placement stays fixed when a title or note needs a choice.

The board regression failed before the fix because no gesture reached the writer. Four server regressions failed on a false conflict for both action orders across sermons and templates. The server suite also checks an unknown clock, a later explicit return, a return with unknown time, two gestures into one parent, a removed destination, exact queued ancestry, and displaced history. Form tests cover reopened gesture times, exact note choice on either side, and two disputed children with a third independent placement. The owner's shared history visibility setting remains off. The application records displaced positions through the existing owner-only history endpoint.

Installed headless Chrome build `-KnnnLQjgeGju25HU_ZmQ` passed nine scenarios on isolated Auth and Firestore. Both action orders passed in Classic, Scratch, and Structure templates. Scratch preserved both manual choices when the phone clock lacked a usable observation. With the phone move ordered last and the desktop note chosen separately, the stored copy retained both after reload and the linked thought followed its subpoint. I inspected the loaded outline and text selection screenshots. The note reload screenshot was taken during initial loading. Its persisted result is proven by the fresh authenticated read. Both disposable Chrome profiles and all nine ports closed after each group. Evidence is in `artifacts/subpoint-chronology-20261113/final`. Full Jest passed 15,162 tests in 1,187 suites, with 17 tests and three suites skipped. TypeScript, production build, and checks of all three locales passed. Scoped ESLint reported zero errors.

After authorized deployment, confirm the released revision and use one disposable sermon and one disposable template. In two profiles, let the offline device either move first or move last. Reconnect it, reload, and check for exactly one subpoint under the later parent. In the sermon, check that its linked thought follows and a separate note stays intact. Repeat on a disposable fixture with unproven timing and check the position comparison. For a proven position and two competing note versions, choose the words and verify the position and linked thought after reload. Remove only the fixtures. The wider audit of other fields remains in the tracker.


## BUG-20261112-typing-checkpoint-scans-all-unfinished-work · Keep unrelated pending Saves out of editor presentation

Typing in an open group editor re-rendered state, record presence, delivery and available actions. Those reads also rebuilt the open conflict questions and repeatedly walked the owner's whole in-memory queue. The new presentation lookups use the current account and resource, the pending request IDs, the choice's complete dependent and atomic-participant graph, and exact operation IDs in original journal order. The same lookups serve open manual forms. The existing queue, restoration, and transactional compare-and-set paths still read the complete evidence needed to decide or write. The index changes on accepted revisions, removal during refresh, and owner change.

`typingCost.test.ts` reproduced 0, 1,000 and 10,000 unrelated request visits around one edit with 0, 100 and 1,000 retained requests and simulated render subscribers. All three now visit zero and keep the one-letter checkpoint. The tests also exercise a choice spanning multiple documents, incomplete atomic ownership, removal from the index, and journal ordering. Existing local return, hidden-window, recovery, conflict, and durable form tests passed. Full Jest passed 15,512 tests in 1,204 suites with 17 skipped. TypeScript, production build, scoped ESLint and independent review passed.

Headless Chrome, local Auth and Firestore. Groups → open the group → select a block → Leader Notes. The before/after browser runs used the same input sequence and confirmed all six native inputs while the mounted engine retained 0, 100 or 1,000 unrelated synthetic requests in memory. Six letters went from 0, 6,600 and 66,000 unrelated visits to zero in all three cases. The real group saved exactly once to revision 2 and showed the same six letters on reload on 390 and 1280 px. Six samples per case are insufficient to establish a user-visible latency improvement. Screenshots, input counts, and fixture cleanup are in `artifacts/typing-unrelated-work-20261114`.

After authorized deployment, use one disposable group to type in Leader Notes, leave and reopen the block, and verify the original content and notes after reload. Repeat with the same profile temporarily offline, then restore the connection and verify the pending Save settles. Use the local fixture for volume measurements.

## BUG-20261112-collection-open-rescans-whole-cache · Batch confirmed list pages

The open list reuses its initial device load for its first server check. The snapshot adapter compares and saves changed rows of a page in one native transaction. The reader publishes first-page results after that transaction commits and reads the full scoped cache again at the end to pick up other tabs' durable rows. An exactly matching cached page takes no write lock. The cursor still depends on durable rows and resumes incomplete after a failed page. The full pending-request reads and in-memory projection remain open in BUGS.md.

The original Jest regression counted 14 snapshot transactions for four rows across two pages. The same test now counts four, with the first page available while the second is held. A failed second page rolls back its rows without losing the first. Additional checks cover the cached legacy page and newer or unrelated rows written by another adapter while listing. A snapshot-only external clearing of device data during listing is outside this check. Full Jest passed 15,530 tests in 1,204 suites with 17 skipped. TypeScript, production build, scoped ESLint and independent review passed.

On localhost, headless Chrome with Auth and Firestore emulators opened Studies at 390 and 1280 px with 105 disposable notes. The original build `0QXpW0yYyAO9qAR0lQFBo` returned 415 payloads across six scoped cache reads, plus 210 single-row reads and 105 row-write transactions. The final build `NCIapVjlBxnGwzamcBwbn` returned 105 payloads across two scoped cache reads, plus 105 single-row reads and two row-write transactions. Both sizes showed the first 100 notes while the second response was held, then all 105 with their content and count. Reload restored all 105 without opening a row-write transaction. The measurements count operations and rows. They do not establish a latency improvement. Reports and inspected frames are in `artifacts/collection-pages-20261114`.

After authorized deployment, verify the version, open Studies and confirm the first cards, total count and a known note after reload. Keep the multi-page load and transaction-count measurements on the emulator.

### Collection presentation with other pending work in memory

The remembered Commit requests now also have an owner-and-collection bucket. It follows the same remembered revision, retirement and owner reset paths. The list keeps its original request order. Study share links use an owner-scoped list of acknowledged journal entries while a durable cache projection finishes. Complete request reads on mutations and the existing disk reads on list open, watch and refresh still run. The latter remain open in BUGS.md.

The Jest test exercises list opening and watch publication at 0, 100 and 1,000 unrelated requests. Original traversal totals were 0, 500 and 5,000. All now reach zero while the relevant submitted local note stays visible. The focused suites cover collection ordering, pending state and return to local work. Full Jest passed 15,533 tests in 1,204 suites with 17 skipped. TypeScript, production build, scoped ESLint and independent review passed.

Headless Chrome used local Auth and Firestore. Studies showed the exact pending title of one synthetic in-memory request alongside the other two accepted notes. At 390 px with 100 group requests the projection made 300 unrelated visits before and zero after. At 1280 px with 1,000 it made 3,000 before and zero after. Both profiles showed all three accepted notes after a reload. The synthetic pending request existed only in memory for this specific probe. Reports and visual review frames are in `artifacts/collection-memory-20261114`.

After authorized deployment, use a disposable study note. Change its title on the local device and open Studies while the save is pending. Verify the title and neighboring cards, then reconnect and confirm the saved title on reload. Keep synthetic load measurements on the emulator.

### Repeat list reads with other pending work on disk

The native list reader learns a request's collection from the stored row and its unchanged primary key. On the next read it checks the currently committed keys for the owner and loads just the selected collection and previously unseen keys in the same readonly transaction. Older writers use those same keys. A revised selected request is fetched again, and a removed key retires from the local classification. Requests and their identity rows keep the existing format. Full reads still handle capture, delivery, cross-resource choices and recovery.

The red and green tests count full-range payload reads, retain newly discovered work, and exercise old request kinds, retired keys, changed revisions, corrupt rows and owner scoping. Existing race tests still cover a delayed list versus a newer acknowledgement, a new capture and account switch. Full Jest passed 15,538 tests in 1,205 suites with 17 skipped. TypeScript, production build, scoped ESLint and independent review passed.

Original Chrome on localhost returned 101 or 1,001 full request payloads across seven kind reads when Studies reopened over 100 or 1,000 unrelated group requests. The candidate enumerated the same number of keys, performed one exact read, and returned no full-range payloads. The exact read picked up a new refused note title seeded directly into native IndexedDB using the previous write format, without notifying the engine. The title and neighboring notes were visible after reload at 390 and 1280 px. Both profiles used local Auth and Firestore. The visual review, counts and local cleanup are in `artifacts/collection-durable-20261114`.

First read after a fresh application start still loads the full supported queue, and later reads enumerate all supported primary keys. A separate Chrome probe demonstrated that an already open old connection can block an upgrade and a third ordinary connection. Its writes survived once the blocking tab closed. A production schema migration requires a compatible rollout. See the remaining BUGS.md item and the retained local probe.

After authorized deployment, use a disposable note to verify that pending title and neighboring notes remain readable across a normal reload and reconnect. Keep native storage injection and volume measurement on the emulator.

## BUG-20261113-generation-watermarks-never-collected · Retire a finished screen editor's replay guard

The previous build `LpmvQoHvoxdUINwilZEAb`, using local Auth and Firestore, saved and reopened a test note three times. IndexedDB showed one, two and three retained generation markers, even though the commands were confirmed and their request and checkpoint rows were already collected. A regression in the browser storage adapter also distinguishes an active editor's retry protection from a retired editor's old marker.

New ordinary screen editors have a fresh identity recognized by the native request store. The store revokes that identity's future captures and removes its completed generation marker in one transaction after admitted local closing work can complete. The already captured requests keep their original identities and normal retry path. The bounded maintenance pass also reclaims markers recreated by an older collector for already retired ordinary openings. The capture store keeps generation protection while the editor is active. The regression with a refused first disk write verifies that the last words make it to the server before the guard is collected. Legacy requests, recovery forks and retained request rows have separate tests.

On local build `jbPhssRACZpvHMKCWKJi6`, headless Chrome at 390 and 1280 px navigated to Sermons → a sermon → Plan → By hand, saved three separate edits, left each editor through Back to sermon, and reopened the plan. Each open editor kept one watermark until exit. Each exit left zero watermarks, active openings or request rows for the test plan. The text, child paragraph and neighboring point remained visible. Reports and screenshots are in `artifacts/editor-watermark-retirement-20261114`.

After authorized deployment, use a disposable sermon and a dedicated profile. Save and reopen the manual plan three times, check the final words and inspect the owner-scoped IndexedDB keys before and after each exit. A browser terminated before recording retirement can leave an active opening and its marker. Historical IDs, one-shot actions and manual scopes require separate treatment and stay in BUGS.md.

Full Jest passed 15,782 tests with 17 skipped. TypeScript, scoped ESLint (warnings only), the production build and independent review passed.

A later recheck isolated an additional leak after a Chromium renderer crash. With both notes saved and their request rows already collected at `7e993b840`, crashing the first renderer and reopening its note in a new tab left both original keys behind. The new ordinary-editor admission records the exact native Web Lock once it has been acquired. It holds that lock through any closing writeback and releases it after the retirement transaction commits. The next application opening acquires the exact abandoned writer's lock before deleting its admission and generation keys in one transaction. The transaction first verifies the same admission and the absence of both the recovery checkpoint and retained requests. Historical booleans, unknown browser support and other scopes retain their existing protection. [Web Locks API draft](https://www.w3.org/TR/web-locks/#termination-of-locks)

Real headless Chrome on the final local production-mode build confirmed the crashed editor's exact two keys disappeared while the known live tab's remained. The live tab subsequently confirmed another save, and the final words of the crashed editor still reopened from storage. The integration regression also failed a live editor's IndexedDB capture during closing, let the neighboring collector run, and then restored storage and confirmed its last words before retirement. 326 targeted tests passed alongside TypeScript and changed-module ESLint. Proof is under `artifacts/ordinary-editor-crash-20261126`. Historical identities, manual forms and one-shot actions remain open in the tracker.

Analysis reshapes now perform their one native participant capture under a shared browser lease. The new participant identity ties capture to that lease. The store consumes the admission once, while network retries keep their exact stored requests. Once the lease is free, the regular collection pass can remove its terminal generations. The old identities and environments without Web Locks retain their former protection.

Two failing engine cases and two real Chrome scenarios distinguished the old terminal count of two from the new count of zero. The Chrome runs used an existing and a new recipient at 1280 and 390 px. One exact two-participant command was acknowledged, both ranges and words reopened, and startup also removed two marks simulating collection by an old bundle. Eight Jest suites passed 89 tests, including rollback and the held lease. Both production-mode local builds, TypeScript, scoped ESLint, visual acceptance and independent review passed. Evidence is in `artifacts/analysis-reshape-retention-20261127/verification.md`. Keep the remaining producers in the tracker.

Council carry now shares that one-shot admission and collector, using its own versioned identity. In the two hidden Chrome scenarios, one accepted transfer left all words and the source link intact. The existing receiver kept its original topic, and the newly created receiver reopened with one. Old terminal counts were two; new counts were zero. The six related suites passed 99 tests, and TypeScript, both local production-mode builds, scoped lint, visual acceptance and independent review passed. Evidence is in `artifacts/council-carry-retention-20261127/verification.md`.

## BUG-20261114-session-accepts-ahead-of-screen · Preserve text received before the editor shows it

Groups → open a group → select a meeting block → Content or Leader Notes. Heart matters → Brothers’ council → open a meeting → edit a section. When the engine receives different words before the editor displays them, the typed action keeps the displayed opening, the action time, and the accepted revision that was still unseen. Delivery compares those words when necessary. A later proven server edit still takes priority. An equal arrival, an independent edit, and Undo before the first save keep their ordinary outcomes. If React has already published a new value but ProseMirror still shows the previous words, the existing editor comparison holds the draft.

Two engine scenarios failed on `97fc1fe2c`. Follow-up regressions covered losing the opening after another local edit, Undo including coincident text, delaying the request until a third version and publishing the value before the editor installs it. The final related gate passed 1,685 tests in 21 suites, TypeScript, scoped ESLint with seven warnings in existing check locations, and independent code review. Hidden Chrome used isolated Auth and Firestore. A controlled pause between accepting and publishing the received revision let trusted keyboard input land on the original text. Chrome verified the saved choice in Groups and the local choice in Council after reopening, as well as independent sibling text. The highest sampled Next.js memory was 3.72 GiB and all five stand ports were released. The React-to-ProseMirror interval has a focused component regression. The tests establish the outcome at the controlled intervals. Evidence is in `artifacts/editor-opening-ahead-of-display-20261120/verified/verification.md` in the local case.

After an authorized deployment, use a test group and a test council in two short sessions with separate editor openings. Save one field from one session and type into its still-displayed opening as it arrives in the other. If both versions appear, confirm that they contain the exact words, make a choice, and reopen the record. Verify the chosen words and separately edited text. Repeat one ordinary edit after the newly saved words are visible.


## BUG-20261117-engine-editor-asks-on-equal-or-sibling-arrival · Accept matching words and independent edits quietly

Groups → open a group → Description. An incoming description that matches the current draft leaves the visible words in place. A saved change to the title updates the title while the description remains editable. A matching timed action retains its original opening and time until the queue records it. Undo after the match uses the saved words as its opening. A later proven action takes priority. A competing edit of the same words still offers both choices. Requests already in flight keep their identity until an exact answer arrives.

Six original regressions failed on `4e1b0391d`. Follow-up regressions verified delayed older changes, a newer arrival before the matching write is sent, undo, a replaced group block with the same ID and the conflict between recording a sermon and clearing its date. The engine gate passed 2,949 tests in 164 suites. All 14 final scenario tests passed separately. TypeScript and independent review passed. Scoped ESLint reported zero errors and 19 warnings in existing code. Headless Chrome used isolated Auth and Firestore. A fixture-only delay and explicit refresh delivered new data while the editor was still waiting to autosave. The browser checked matching words, the later description, the independently changed title, the two choices for competing words and the chosen server copy after reopening. The Next.js peak sample was 3.71 GiB and all five stand ports were released. Evidence is in `artifacts/benign-arrival-20261120/verified/verification.md` in the local case.

After an authorized deployment, open one test group in two short test-account sessions. Reproduce the description match and the separate title update while the other editor has a draft. Check that the equal description and renamed group appear without a version question. For a same-field disagreement before both saves settle, check that both choices remain available when the engine needs a decision. Reopen and verify the selected description and independent title.


## BUG-20261118-screens-keep-private-save-beside-engine · Own screen drafts in the data engine

The sermon plan, service-order fields, outline titles and notes, and group meeting form now share the engine’s edit and delivery path. A removed plan cell keeps one local copy of the latest words. A generated proposal remains recoverable after a storage refusal. Explicit rejection leaves the previously written text. An outline title typed before Enter survives departure. Both versions of an outline review stay available across reload and earlier in-flight writes. Template storage errors leave a single visible title and preserve retry.

The meeting form stages input immediately. Ready edits resume from the exact closed form on startup and use the original action evidence. Clearing a date keeps the meeting. A partial date remains a recoverable draft. The queue and local receipt update together. When an earlier Save survives without its form receipt, the later action is compared with that Save, including a return to the original words. Service fields can wait for an earlier Save to settle and keep the version actually shown when the user typed.

In headless Chrome with isolated Auth and Firestore, a trusted input reached IndexedDB before crashing the renderer. After reopening the browser, a changed place and a cleared date each sent one command. An unfinished date resumed only as a draft. Separate browser checks covered the service-order receipt, the template retry, the retained plan result and both decisions for the structure. The final local Jest run passed 17,545 tests with 31 skipped. TypeScript, ESLint and production build passed. ESLint reported 318 warnings. Two independent code reviews returned findings that were addressed and verified. Reports and screenshots are in `artifacts/plan-draft-migration-20261122/p7-local-acceptance-20261123/` in the local case.

After an authorized deployment, use test data in a single tab. In Groups, change a meeting place, clear its date and reopen the group. Verify that the meeting and the other fields remain. In Services, change the paragraph of a step and then its title, reopen the service and verify both fields. In a disposable sermon, leave the plan after typing and reopen it. Open its structure editor and verify that a title typed before Enter is recoverable after leaving. Close the test tab at the end. Keep the renderer-crash and forced-storage-failure checks on the local emulator.

## BUG-20261114-editor-drops-unshown-markdown-on-edit · Preserve images and HTML comments in the editor document

Studies → open a note → Edit. The shared Markdown editor previously could not represent an image or comment, so the first visible edit sent a body without it. The existing Markdown schema now retains their contents as inert nodes. The editor keeps its existing presentation and the reading view receives normal Markdown or safe, equivalent HTML. The fix is shared by the note's owned editing session and buffered plan, comment and group editors.

Backspace at a hidden boundary and replacement of visible selected prose preserve hidden content. Trusted document replacements and history keep their existing behavior. Images retain address, alt and title through reopen, including escaped punctuation and entity text. The editor does not create an active image address when preparing its view or serializing clipboard HTML. Tables use their existing HTML output when a multiline attachment cannot fit in a pipe row.

Ten initial red cases used actual note saves with original and incoming markup. Seven further red cases covered selected prose replacement, image attributes and preserving an adjacent formatting mark. Fifty-four focused tests pass. The shared editor, note and export profile passed 508 tests across 44 suites. TypeScript, production-mode build and changed-file ESLint passed. Independent review checked the paragraph boundary, selection, history, serialization context, and inert image path.

Hidden Chrome with isolated Auth and Firestore opened a note at 1280 px and received a newer saved note during editing at 390 px. Both cases retained the image, comments, table and new paragraph text after saving and reopening. The narrow case also replaced selected text across an inline comment. Browser request capture recorded zero requests for the fixture image while editing. The editor screenshots were visually checked. Evidence is in `artifacts/markdown-image-comment-preservation-20261125/`.

Unsupported elements beyond these image and comment forms, such as a raw details block, remain tracked. The owner discussion about their edit presentation remains in SYNC-20261114-unshown-markdown. After authorized rollout, verify with a disposable note containing an image and comments, edit ordinary prose, reopen the note and confirm the image in reading view and the saved comments in the source.


## BUG-20261114-caret-jumps-to-end-on-arrival · Protect the editing place in notes and shared editors

Studies → open a note → Edit. With an active caret or selection, an arriving edit in another cell or list item is applied inside the existing structure. The position and the forward or backward range are preserved. A nearby update that a pending editing key can reach is held until the person changes position or leaves the editor. The formatting toolbar belongs to the editing place. A native edit into held text carries the exact words that were drawn into the existing document session.

A pending title save no longer supplies body words the editor has yet to draw. Returning to the exact opening of unsubmitted typing removes only that local body change and allows a later waiting revision to appear. A title save and already captured body actions retain their normal semantics. Dictation can append during the hold while preserving the editing place, and Undo of that append preserves the arriving words. Silent IME completion rechecks the editor's actual idle state.

The first six checks failed on the previous editor. Later red checks covered focus on Bold, dictation, idle composition, pending title and cancellation before autosave, including two successive arrivals. Final Jest passed 1,504 tests in 82 suites with 14 skipped. TypeScript, changed-file ESLint with zero errors, the production build and independent review passed. The independent session probe kept the latest body across one or two arrivals with no title edit, an unsent title and a pending title.

Ten hidden Chrome scenarios used isolated Auth and Firestore. At 390 and 1280 px, the note kept a reversed range in a list and table, protected a nearby table from Backspace, formatted the selected words, and emitted no save on Undo of held typing after one or two arrivals. The Group block, Council summary, Manual plan and From Thoughts plan kept their selections and saved both edits after reload. I inspected the screenshots. Both stands released all ports. Local evidence and post-rollout steps are in `artifacts/caret-arrival-20261125/verification.md`. The visual indication for a held arrival remains a separate decision in `SYNC-20261114-caret-near-arrival`.


## BUG-20261117-note-two-tabs-offline-accepted-word-leaves-editor · Keep accepted note words in their editor

From Studies, open one ordinary note in two tabs of a single Chrome profile and put both in Edit. Tab B replaces the first paragraph. Tab A then enters competing words from the same opening. In the production-mode local app at `97b59bff5`, the request carrying A's words received revision 2. The delayed request carrying B's words, with no trusted clock sample, got a conflict against that revision. Back in the first editor, the accepted words remained with Saved and no inline version question. The second kept its exact words, displayed both versions and used the stored version only after the explicit choice. The unchanged second paragraph and the server copy were checked throughout.

The same assertions passed for two tabs that both went offline and for two browser windows using the same profile with controlled delivery. Neither run reported a page error. In the final captures the accepted editor also showed the global recovery banner for the other editor's unresolved save. Its words and Saved status remained correct. The other editor kept the inline comparison until confirming the stored version. Placement of that duplicate notice remains in `SYNC-20261116-two-places-for-one-question`. The current note uses the editing session introduced by `85ad7fead`; its body no longer follows the projected collection row from the original report. The local production build and 158 related tests passed. The former standalone witnesses are in the case archive; the new screenshots, outcomes and port check are in `artifacts/note-two-tabs-20261126`.

After authorized deployment, open one dedicated test note in two tabs in the same signed-in browser. Confirm that both begin from the same paragraph. If both edits reach the server, the editor should follow the accepted order. When the server cannot establish the order and declines the second delivery, check that the accepted editor still shows Saved and its accepted words, the other retains its words and the stored words appear there only after choosing them.

## BUG-20261119-merged-reference-lagging-writer-review · Check action order when a visible Scripture reference has been coalesced

On `959e0ce06`, hidden Chrome opened Studies → Note → Edit with local Auth and Firestore. The browser added John 3:16. A second test client added the same passage with another ID. While the server's coalescing receipt was held away from the browser, the browser added Romans 8:28 and removed the old visible John row. With verifiable action times the three writes were acknowledged and only Romans remained. The same removal produced the inline comparison without reliable action times, also after a phone edit to John 3:16–17 and after an explicit return to John 3:16. All four runs retained Romans and the exact note body, with no page errors.

The note has two possible action histories when the order is unknown. A late delivery could represent either an addition before the removal or a re-addition after it. The existing question preserves both possibilities. The remaining choice is tracked in BUGS.md. Reports and screenshots are in `artifacts/note-reference-alias-20261126`. Use the isolated fixture to repeat the delayed-receipt and missing-clock paths. After an authorized rollout, use a disposable study note for the ordinary two-device add, then remove sequence and verify the remaining Scripture references after reload.

## BUG-20261126-shared-note-counts-guest-twice · Count one opening of a public note as one view

On a guest opening a shared note, the root account workspace remounts once when Firebase finishes restoring identity. The first component issued a public GET while the account was still loading. Its replacement issued the same GET before the first had set a view cookie. In a controlled Chrome visit with no cookie, both returned HTTP 200 and the stored counter went from zero to two. A wider local comparison recorded 18 browser visits and 16 direct requests. The browser made two requests per visit, and one visit without a cookie took 7.86 seconds to reach the content. In the same mixed series on the final build, all 34 operations returned HTTP 200 and the longest of the nine visits without a cookie took 297 ms.

The public page now shares only a pending request for the exact link. It starts without waiting for account restoration. A completed or rejected result is retired, and late results cannot replace a different note on screen. The existing 15-second detail budget bounds the full read and aborts a stalled request so a later open can ask again. The server still authorizes every new GET. Revocation and the server's view-counting and quota rules keep their existing contracts.

The duplicate and stalled-request tests were red on their respective baselines. The final local production-mode build, scoped lint and 75 related tests passed. Hidden Chrome on local Auth and Firestore captured one authorized GET and one stored view for the same guest opening. A later visit after owner revocation returned HTTP 404. In a separate run a held request timed out in 15.7 seconds, left the counter at zero and opened normally on reload with one stored view. Reports and screenshots are in `artifacts/share-guest-read-20261126`. The older private-route HTTP 503 investigation remains in BUGS.md.

After an authorized release, create a disposable shared note, open the link in one guest profile and confirm the view count advances by one. Reload once and confirm the recent-view cookie suppresses another increment. Revoke the link and open it again in the same profile to verify the guest sees the unavailable notice.

## BUG-20261125-bulk-create-contends-on-collection-head · Keep lists readable while one command times out

The report came from Hard questions during a burst of creates. In the baseline `be375bed3`, a queued command held past its five-second deadline returned HTTP 503 with a 30-second retry window. The unrelated collection head answered 503 in 7 ms, and the list displayed the read failure while the store could still serve the existing entries.

A queued Data Engine command still answers within five seconds and remains eligible for its existing idempotent delivery retry. Its timeout alone leaves independent reads available. An active pause is reported with its remaining time. An explicit resource-exhausted error starts the established pause, including when the SDK delivers it after the command's response. Ordinary read and legacy route handling kept their existing checks.

Four focused suites passed 102 tests. The unit regressions covered a successful late write, a genuine quota refusal, its delayed arrival and an existing pause. TypeScript and the isolated production build passed. Scoped ESLint reported zero errors, and independent source review covered the late response.

Headless Chrome used the real list and HTTP routes against isolated Auth and Firestore. A fixture-only delay held one command. The list stayed readable, showed the late row, and repeating the same operation returned the original single revision. A separate synthetic quota response left the warm list visible with its real read failure. A bounded burst of 47 genuine local writes returned 47 command timeouts while the reads still returned 200 and the list showed no warning. The later collection changes read returned 503 with a 30-second retry window and the list reported the true read failure. A fixture log identified a read deadline. Completion of the whole burst was unverified and is recorded in the separate local read issue. Peak sampled Next.js memory was 398 MiB. All seven loopback ports were released.

After an authorized release, use one test tab and a disposable test record. Confirm the list remains usable during an ordinary save and still shows the completed record after reload. The isolated replay exercises deterministic slow and quota paths without spending the shared production quota.

Local case evidence: `artifacts/collection-write-timeouts-20261127/`.

## BUG-20261118-modal-forms-hide-remote-change-and-ask-after-save · Show saved words in an untouched dialog

On a sermon, Thought options → Edit and on a series, Edit Series left the dialog showing its opening words after a saved edit from another device. Hidden Chrome on `18c2efb97` showed the old text in both dialogs after the backend acknowledged the new revision. The surrounding page could already display the saved text.

The untouched edit dialog displays the latest confirmed copy of the same live record. The first authored change uses the exact copy shown with that input, even if a newer arrival is now available. Reading the copy does not rewrite the durable form or send a command. A field already edited, including a deliberate return to its opening words, keeps its original ancestry. A reused thought ID, deleted record, unsaved recovery, and pending authored writes never become another observed opening.

A versionless legacy series needs its unchanged creation time for the first server revision to become its opening. A legacy sermon without a creation time needs the unique thought with the same ID and birth. If the available evidence cannot establish continuity, the form retains its opening for review.

The focused Jest gates covered the moment of the first edit, a held device write, a later arrival, the two legacy cases, a different thought birth, manual recovery, and the public Data Engine boundary. Nine focused suites passed 396 tests. Full Jest passed 18,334 tests in 1,312 suites, with 31 tests skipped. Scoped ESLint reported zero errors with warnings. Independent Codex review checked the transition and the legacy identity guard.

Eight headless Chrome checks at 390 and 1280 px against the local Auth and Firestore emulators covered both forms with ordinary records, both first revisions of legacy records, both already-edited forms, and both caret positions. Untouched fields outside the focused editor displayed the new text in 137–172 ms in these runs. An arrival next to the cursor waited for the cursor to move one character and then kept that new position. The six clean and caret checks added private text, used Undo and Redo, sent exactly one Save, and read the result after reload. The two already-edited fields stayed at their private words without sending anything. TypeScript and the production build passed on the local stand. Peak sampled Next.js memory was 381 MiB. All seven test ports were released.

The remaining owner decision concerns where and how the dialog asks when already typed words disagree with saved words. The existing editor also retains its caret and composition protection when a saved edit touches the active selection. Those presentation decisions are recorded in BUGS.md.

After an authorized release, use a disposable sermon and series in the test account. Open each edit dialog on one device without typing, save a different version on the second, and verify that it appears in the original dialog. Add a new line, undo and redo it, save once and reopen. Repeat with words already typed and verify they remain visible before any version choice.

Local case evidence: `artifacts/manual-modal-observation-20261127/`.

## BUG-20261113-generation-watermarks-never-collected · Retire closed explicit manual forms

Series → a series → Edit Series exposed the retained storage. On `476232930`, three saved titles in three page lifetimes left three generation watermarks and three compact manual rows after all requests had been acknowledged and the parent editors had closed.

A new explicit manual form uses the durable admission of its own parent editor. Capture checks that admission in the same transaction as the command write. While the parent is active, the scope keeps its generation and compact marker. Once the parent ends, terminal markers are released. The parent waits for a Save already invoked even if its stage transaction has not notified JavaScript yet. A pending request can finish after leaving the page, and a private draft can still be recovered or discarded precisely.

Explicit discard and acknowledgement check the admission before retaining a marker. A subsequent full maintenance pass also removes terminal markers left by an older bundle while preserving live, legacy, and referenced rows. The maintenance budget adds two indexed key ranges; per-request collection remains as before.

The storage regressions failed on the previous implementation. Thirteen suites passed 723 tests, and the maintenance budget and Bible reader suites passed 33 more. Scoped ESLint reported zero errors. TypeScript and the isolated production build passed. Independent review checked delayed close, explicit discard, and cleanup shared by old and new bundles.

Headless Chrome used the real pages at 390 px with the local Auth and Firestore emulators. All three closes left zero generation rows, compact forms, full forms and pending requests for the series. The last title remained after reload. A second run held the application command, left the series page, and found one durable request with its form record. Releasing it accepted one operation at revision 2 and removed all associated rows. The saved title was visible on reopening. The optimized stands peaked at 371 MiB of sampled Next.js memory. An interrupted cold development run peaked at 2.94 GiB. All seven test ports were released.

This slice covers new explicit manual forms. Automatic group-meeting recovery, old identities that lack admission proof, non-form one-shot actions, and active crash records without terminal evidence remain in the tracker.

After an authorized release, use one test account profile and a disposable series. Edit and save its title three times, returning to Series and reopening between saves. Inspect only that record's local generation and manual keys after each acknowledgement and exit, and verify the last title after reload. Repeat once with the network paused after local Save, return to Series and reconnect. The pending request should remain until acknowledgement.

Local case evidence: `artifacts/manual-generation-retention-20261127/`.

## BUG-20261118-stand-read-routes-503-under-rapid-loads · Collection reads no longer block saves

Studies → a note. The collection list and change feed used Firestore's default read-write transaction even though their only work was reading. Both now read in a read-only transaction. The head, the feed pointers and the rows still use one consistent snapshot. User commands keep their existing transaction. The Firestore SDK uses one attempt for a read-only transaction. The existing route and client availability handling remains in place. [Firestore Node.js transaction reference](https://docs.cloud.google.com/nodejs/docs/reference/firestore/latest/firestore/firestore#runtransactionupdatefunction-transactionoptions)

Both transaction-mode tests failed on the previous code. All 1,104 focused Jest tests passed, including the route deadline guard and the build environment boundary. Scoped lint reported zero errors and 12 existing warnings. TypeScript and the production-mode local build passed. Independent review verified the SDK's transaction ID and default snapshot consistency, pagination, owner checks, and command behavior.

In headless Chrome at 390 px on the local Auth and Firestore emulators, a disposable note save waited for release of the held list and feed reads on the previous code. They took 1,670 and 1,683 ms. After the change both saves completed while the read was still held, in 29 and 19 ms. Each in-flight read returned HTTP 200 at the original revision with the original words. The exact newer note opened after its acknowledged command, with no console exception or document command from the reading tab. I inspected the saved note screenshots.

At 1280 px, 20 out of 20 notes rendered both before and after the change. The rapid series logged 117 and 118 targeted responses respectively, with zero 503s. On each build three slower browser controls and 20 direct Node requests also passed. The original intermittent 503 has no confirmed cause. The final Next.js process peaked at 291 MiB sampled memory and all seven local ports were released.

After an authorized release, open one test note a few times in a single tab, save an identifiable line, and reopen it. Verify that the text persists and record status and Retry-After if a genuine 503 returns. Keep the held-transaction fixture on the local emulator.

Local case evidence: `artifacts/store-read-locks-20261127/`.

## BUG-20261030-worker-background-get-failures · Match cancelled prefetches to the previous page

Bible → John 3:16–17 → Analysis. At local head `209cd226a`, real Chrome split the passage with the editor's New line control and saved it. The same revision and exact 47 words in two parts reopened after each reload at 1280, 390 and 1024 px. A separate control note also retained its exact source revision. Chrome ran without a visible window with local Auth and Firestore emulators.

Holding the first bytes of background RSC bodies for 800 ms, then reloading while the old document was still fetching, gave five worker `ERR_FAILED` events. Each had the same response ID in the worker, the browser page and the proxy. The outgoing page reported `ERR_ABORTED` at replacement of its document; the worker ended within 15 ms of that replacement. All five HTTP 200 responses had zero body bytes delivered. In the delay-matched control, all nine held bodies finished before reloading and the worker logged no failures. The natural run completed all 33 traced proxy requests with HTTP 200. The same worker remained attached for all three reloads in each run. There were no page exceptions, and I inspected the reloaded mobile and wide analysis screens.

That establishes what happened in the controlled reload. The original nine events lack matching request and document identities. The historical entry remains open. The largest sampled Next.js process was 386 MiB, and all eight local ports were released.

For any separately authorized deployment check, save and reload one disposable analysis, then check the exact edited line. If a natural failure occurs, capture its full URL, CDP loader ID and the response lifecycle before comparing it with this run. The timed proxy belongs to the local stand.

Local case evidence: `artifacts/worker-prefetch-trace-20261127/`.

## BUG-20261113-generation-watermarks-never-collected · Retire completed automatic group meeting forms

Groups → Group → Location. On the previous source, three ordinary updates acknowledged at revisions 2, 3 and 4. Leaving the group kept the completed form and its acknowledged request after each update. The updated screen uses the existing retirement mechanism for new meeting forms with a tracked parent. The parent admission remains in force for live edits and allowed writes. The startup path may resume the exact stored draft after checking its version, generation, collection, selected fields, and any competing requests in the same transaction.

A saved request whose form receipt never arrived, and a matching receipt written before the screen closed, both settle through the existing watermark path. The latter requires the same generation, request, group, and saved words. An active form or an uncertain lease is skipped. The earlier forms whose identities lack retirement authority stay recoverable.

Three regressions failed against the previous source. An additional exact interruption after the local form receipt also failed before its fix. All 410 focused Jest tests passed. The local production-mode build and TypeScript passed. Scoped lint reported zero errors and 34 warnings. Independent review covered later edits, old identities, pending delivery, and duplicate protection.

In headless Chrome at 390 px with local Auth and Firestore emulators, the new build acknowledged the three venue changes at the same three revisions and reopened each exact value. After each exit there were zero form, generation, admission and request rows for that group. The date and audience stayed intact. In a separate run an unfinished date and private venue survived leaving and reloading, and choosing the saved draft restored both fields. It issued no command and the server remained at revision 1. I inspected the saved meeting and recovered document. The final stands peaked at 374 MiB sampled Next.js memory and all seven ports were released.

After an authorized release, use one disposable group in one tab. Save a venue, return to Groups and reopen. Repeat once. Confirm the date, audience and latest venue. Enter a partial date and another venue, leave, then recover the saved draft before completing the date. Keep interruption and exact receipt fixtures on the local emulator.

Local case evidence: `artifacts/meeting-form-retention-20261127/`.

## Closed editors and saved versions

### BUG-20261113-generation-watermarks-never-collected · Measure a one-shot tag addition

Settings → Tags. On local head `1d057d087`, Chrome created three named tags through the actual form. Each acknowledged at revision 1 and was visible after reloading. The device kept one additional generation row per creation, with zero remaining requests, checkpoints and admission rows for the three tags. The optimized local stand used Auth and Firestore emulators and peaked at 352 MiB. All seven ports were released.

The same action ID can still be needed to answer a refused creation from the global banner. A later cleanup needs to show completed rows going away and prove that closing, local handoff and either recovery choice preserve that original intent. This entry records the baseline.

Local case evidence: `artifacts/one-shot-tag-retention-20261127/`.

### BUG-20261113-generation-watermarks-never-collected · Retire completed custom tag additions

New tag creations carry the existing five-part action identity and a native writer lease. The original request and checkpoint retain their authority while delivery or a decision is pending. A matching shown recovery version can claim the same identity after a crash. A closed or superseded writer cannot create a fresh request or retire a newer lease. Once a request and its checkpoint are settled, the collection pass can remove the old admission even when the original tab died.

Chrome at 390 × 900 used local Auth and Firestore for all three scenarios. Three successive creations each reached revision 1 and left zero generation, request, checkpoint and admission rows after reload. When delivery was deliberately held, the optimistic row was visible and one request and one checkpoint remained until acknowledgement. A real duplicate-name refusal retained the attempted name and color across reload. The Copy button supplied both to a page-local clipboard stub. After confirming Discard, the attempted record was absent, the existing tag stayed at revision 1, and all four local row counts were zero after a reload.

Three regressions failed before their corresponding changes and passed after. The last test specifically caught a dismissed refusal whose durable checkpoint still existed. The explicit cancellation now settles that checkpoint before collection. Independent review covered the lease race, repeated collection and exact cancellation. The local production-mode build, TypeScript, scoped ESLint and 190 focused Jest tests passed. The three captured Next.js memory samples were 371 MB, 384 MB and 274 MB. Chrome and the local services closed and all seven temporary ports were free.

After an authorized release, create a disposable custom tag in Settings → Tag Management, reload, and verify it appears once and its finished local rows are gone. A duplicate-name test should preserve the first tag and let the user copy or discard the attempted one. Unmarked existing rows, other one-shot actions and new actions in runtimes without Web Locks remain part of the tracker.

Case evidence and after-release steps: `artifacts/one-shot-tag-retention-20261127/verification.md`.

### BUG-20261113-generation-watermarks-never-collected · Retire completed tag color changes

Settings → Tag Management → click a saved tag's color → Save. Before the change, three successful edits to the same tag left three generation rows in the device database after reload. Each color was saved at its own revision. The final color and original tag remained visible.

One-shot color changes now use the same writer lease and terminal cleanup as new tag creation. The new opening is explicit. Reopening a previous action still requires its exact shown recovery version. The creation identity stays byte-for-byte compatible. The existing color capture still contains the seen color, generation, revision and action time for the server decision.

The regression failed for all three leftover rows before the change. The same test and all 191 focused Jest tests passed afterward. TypeScript passed. Changed-code ESLint had zero errors. Independent review checked the normal capture, exact comparison, existing creation identity and browser locking fallback.

Headless Chrome at 390 × 900 on local Auth and Firestore saved three colors at revisions 2, 3 and 4 under the same tag ID. After each save and a final reload, the generation, request, checkpoint and admission counts were zero. The final color on the tag card matched the saved value. Normal creation, a delayed creation response, and duplicate-name recovery with explicit Discard all passed again on the same build. The browser and emulators closed after the scenarios. The actual listening Next process used up to 3.39 GiB in the periodic samples and all seven temporary ports were free at shutdown.

After an authorized deployment, change a disposable tag through three colors, checking that the most recent color and original name remain after reload. Inspect the four local row types for that tag and check that its color history shows the earlier selections. The remaining tracker entry includes other one-shot actions and older markers.

Local case evidence: `artifacts/tag-color-retention-20261127/`.

The exact committed archive at `4cc17eb11` later passed 1,312 Jest suites and 18,377 tests with 3 suites and 31 tests skipped, plus TypeScript, full ESLint and the local production-style build.

### BUG-20261113-generation-watermarks-never-collected · Retire completed tag removals

Settings → Tag Management → Delete tag → Confirm. In the original build, three tag removals left three generation rows after reload. Each removal successfully detached just its own reference from a sermon thought. The same thought ID, text, and unrelated tag remained.

Deletion now uses the existing exact one-shot tag lease. The deletion request and its checkpoint remain durable while offline or awaiting a server response. The established deletion and guarded sermon-label cleanup still own their request and receipt. Once the client receives a terminal answer and releases its references, the completed admission and generation can retire.

The before/after regression failed on the leftover generation. It also verifies that the original offline operation is used once on reconnect and that the tag's original document receives its confirmed deletion. All 1,281 targeted tests passed across 12 suites, including server cleanup. TypeScript and changed-code ESLint passed. Independent review covered the two capture APIs, the cascade receipt, and the existing refusal choices.

Six headless Chrome scenarios on local Auth and Firestore passed. Three direct removals and three with the first dispatch held each left zero local rows after acknowledgement and reload. Before releasing the held dispatch, there was one request and one checkpoint, and both the tag and its attached references remained intact on the server. After delivery the sermon thought had its original ID and text and only its unrelated tag. Creation, delayed creation, duplicate refusal, and recoloring were also repeated. The listening Next process peaked at about 3.19 GiB between scenarios and all seven ports were free at shutdown.

After an authorized release, use a disposable custom tag attached to one disposable thought. Delete it in Tag Management with the confirmation in view, then reload and verify that the thought's words and an unrelated label remain. Check the four local row types for that tag only. The remaining tracker includes other one-shot actions and historical markers.

Local case evidence: `artifacts/tag-deletion-retention-20261127/`.

### BUG-20261113-generation-watermarks-never-collected · Retire completed structure template creations

Settings → Structure templates → enter a name → Create. On `2f2f4d90d`, three successful creations left one generation row each after reload. The server had all three names and their empty structures at revision 1.

New template creations reuse the exact writer lease for finished one-shot actions. The allowed openings are explicit. Existing tag identities and the structure template document format stay the same. A queued creation keeps its original request and recoverable checkpoint until delivery. After the terminal result, the completed editor no longer has permission to capture a new request and its generation can retire.

The regression first reproduced the leftover generation after reconnect. The same test then passed alongside 252 related tests. TypeScript and changed-code ESLint passed. Independent review checked exact lease ownership, occupied and abandoned editors, tag identity compatibility, and the fallback for browsers without Web Locks.

Headless Chrome on Auth and Firestore emulators saved six templates across normal and delayed scenarios. All six appeared once at revision 1. The first delayed command had one durable request and checkpoint before dispatch. Its original operation ID created the document when released. After confirmation and reload, the generation, request, checkpoint and admission counts were zero for every new template. The listener peaked at 3.57 GiB in samples. Chrome and the services stopped and all seven temporary ports were released.

After an authorized release, create disposable templates through the same screen, reload, and verify the exact names and empty structure. Inspect finished local rows for those IDs. A delayed dispatch should retain the checkpoint and request until the same operation is confirmed. Other one-shot actions, historical markers and browsers without Web Locks remain tracked.

Local case evidence: `artifacts/plan-template-creation-retention-20261127/README.md`.

### BUG-20261113-generation-watermarks-never-collected · Retire template deletions from closed cards

Settings → Structure templates → Delete on a closed card → confirm. On `d241ca13f`, two confirmed deletions reached revision 2 and left one generation row each. Closed template deletion now uses the existing one-shot lease shared with tag deletion. The persisted tag IDs and template creation IDs stay exactly as before. The existing receipt and deletion ordering retain the first command and the shifted collection view while dispatch is pending.

The regression failed on the template generation row after reconnect and passed on the existing tag deletion. Both cases and 290 related tests passed after the change. TypeScript, changed-code ESLint and independent review passed.

On local Auth and Firestore, hidden Chrome at 390 × 900 removed six disposable templates across normal and delayed runs. The held request and checkpoint remained until delivery. The same operation produced the one confirmed deletion at revision 2. All four finished local row counts were zero after reload. The unrelated template remained unchanged at revision 1. Screenshots show the confirmation and final list. All temporary listeners stopped with a peak sample of 3.41 GiB for Next.js.

After an authorized release, remove a disposable template from its closed card, reload and inspect its finished rows. Check that a second template remains unchanged. Deletion from an expanded editor is recorded separately as `BUG-20261127-expanded-plan-template-delete-loses-editor`.

Local case evidence: `artifacts/plan-template-deletion-retention-20261127/README.md`.

### BUG-20261113-generation-watermarks-never-collected · Retire completed one-shot template updates

Settings → Structure templates → Edit → change the name → Save. Before the fix, three accepted renames on `003cfe492` left three editor generation rows after reload. Template updates now use the existing exact action lease, with the same canonical payload and field proof. The version-guarded fallback uses the same lifetime, and point editing still belongs to the open template document editor.

Both offline regression cases failed on the leftover generation and passed after the change. The final test checks the stored old name and observed revision when there is proof and its absence for the fallback. 315 related tests passed. A separate set of nine tests confirmed the offline property and server name chronology, including displaced name preservation when one accepted action wins. TypeScript, scoped ESLint and independent review passed.

In headless Chrome on Auth and Firestore emulators, three normal and three delayed-scenario renames reached revisions 2, 3 and 4 with proofs for observed revisions 1, 2 and 3. The held first request and checkpoint remained until the original operation arrived. The same template kept its structure, appeared with the last name after reload and had zero finished rows. The history API correctly returned no displaced entries after these orderly renames. All temporary ports were released, with Next.js at 3.55 GiB in the highest sample.

After an authorized release, rename a disposable template three times and reload. Verify the final name, original point text, and zero finished rows. A delayed dispatch keeps its own request and checkpoint until the same operation is delivered. Other one-shot sections, historical markers and browsers without Web Locks remain tracked.

Local case evidence: `artifacts/plan-template-rename-retention-20261127/README.md`.

### BUG-20261113-generation-watermarks-never-collected · Retire completed prayer actions

Heart matters → Prayer Journal. Creating, editing and explicitly deleting a prayer used to leave one, then two, then three finished generation rows on the device. Prayer actions now use the existing lease for one-shot openings. A delayed request keeps its original operation and checkpoint. The binding begins before capture and retires after acknowledgement. Existing unmarked openings keep their original semantics.

All three offline regressions failed on the leftover row and passed after registration. Another test queued an edit followed by Delete, closed the opening and reconnected. The exact edit delivered first and the delete used the same prayer generation. The final 120 related Jest tests, TypeScript, scoped ESLint, a local production build and independent review passed.

Headless Chrome at 390 × 900 used local Auth and Firestore. A real restart reopened the precise renamed prayer with its original description intact. The baseline left one finished marker per action. The fixed browser runs left none, including when the original create was held with one pending request and one checkpoint until delivery. Each run sent one create, one verified title edit and one delete for the same document. All seven temporary listeners were released.

After an authorized release, create, edit, reopen and delete a disposable prayer. Verify the title and unchanged description at reopening and inspect its finished local rows. Other one-shot sections, legacy rows and the shared re-opening path without a native lease remain tracked.

Local case evidence: artifacts/prayer-action-retention-20261129/README.md.


### BUG-20261020-sermon-list-late-search-navigation · Recheck the two historical card misses

On local build source `2c67ac59a`, hidden Chrome at 390 and 1280 px with an active service worker opened the expected sermon in every one of 22 trusted card clicks. Back restored the typed search and its URL value. Three real HTTP 200 Flight responses were delayed by 881–883 ms. In the separate unfiltered sequence, a neighboring sermon opened about 3.15 seconds before the delivered answer to an inline Save. The edited point survived return and reload. Other fixtures were unchanged. The 26 related tests and exact production build passed. Screenshots were inspected and temporary listeners stopped.

The original v2 trace records a trusted click for B4. All nine HTTP 200 responses for B4 are prefetches. The available trace gives no cause for that click staying on the list. The historical reproduction remains open and this recheck changed documentation only.

Local case evidence: artifacts/sermon-list-navigation-recheck-20261130/README.md.


### BUG-20261118-stand-read-routes-503-under-rapid-loads · Repeat the original series on two source revisions

The same isolated localhost recipe built the historically affected `3301091cd` and current `447713d71` one at a time. Two fresh hidden Chrome profiles per build made 20 rapid note openings and three slower controls each. One profile allowed the real service worker and one blocked it. All 92 exact note headings rendered. All 409 targeted browser responses and 40 direct Node responses returned 200. The median interval in each rapid series was 302 ms. The test recorded response timing, Retry-After and browser errors, and observed zero 503s or targeted aborts. The 75 availability and routing tests passed.

The historic behavior did not reproduce on its reported source. The observation remains open for its original conditions. No application code changed. Four Chrome profiles and all temporary listeners closed.

Local case evidence: artifacts/rapid-note-503-recheck-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release completed occasion search fact openings

The Engine tracks the short-lived editor for newly recorded search answers and excluded topics. Closing it after acknowledgement releases its generation. A pending command and checkpoint remain available until delivery.

The baseline local build kept one generation for each of three real creates from A word for the case. The fixed build kept zero. A held first create had a pending request and checkpoint before the original acknowledgement. After reload and offline re-entry the topic reopened and all three facts kept their recorded relationships. Hidden Chrome ran at 390 px with local emulators and a stubbed model answer. The 78 related tests also cover the remembered-choice source. TypeScript, scoped ESLint with zero errors, the production build, the inspected offline view and independent review passed.

After an authorized release, use a disposable account. Record a search answer, exclude a topic, then repeat the search with Ask again. Check that the accepted facts reopen offline and that the completed openings have no generation records. Hold one test command before returning its acknowledgement and check that its request and checkpoint remain meanwhile. The broader tracker stays open for other writers and legacy cleanup.

Local case evidence: artifacts/occasion-learn-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release finished own-topic creation and rename openings

Create and Rename in A word for the case now use the shared lifetime tracking for one-shot editors. Their existing write behavior and the separate topic deletion journal are unchanged.

On the baseline, hidden Chrome with local emulators left one IndexedDB generation record after creating a topic and two after renaming it. Both fixed runs left zero. A controlled delay kept one rename request and checkpoint locally while the server still had the original name. After release the same topic reached revision two, with the same document generation. The revised title returned after reopening and stayed visible offline. The 99 related tests, TypeScript, scoped ESLint, production build, visual check and independent review passed.

After an authorized release, use a disposable own topic under Heart matters → A word for the case. Create it, rename it, reopen it and take the already opened page offline. Check that the title is exact and that no generation records survive the acknowledgements. With an isolated delayed rename, verify the retained request and checkpoint before release, then the same topic at its next revision. Remaining action paths and legacy marks stay in the broader tracker.

Local case evidence: artifacts/occasion-topic-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release finished Scripture-place openings

An ordinary add, edit or remove of a saved place uses the established one-shot editor lease. The same action routes are used for a single passage and a chain. The existing whole-topic journal remains separate.

In hidden Chrome on local emulators, adding John 3:16, extending it with Romans 8:28, and confirming removal left one, two and three generation rows on the baseline. Both fixed runs left zero for all three actions. A live delayed deletion retained its request and checkpoint locally until release. The topic's sibling stayed unchanged and visible offline after reopen. All 116 related tests, TypeScript, scoped ESLint, the exact production build, visual acceptance and independent review passed.

After an authorized release, open a disposable own topic with a saved sibling passage. Add another passage, extend it into a two-place chain and remove the chain. Reload and go offline. Verify the sibling passage and the absence of the removed chain. With a delayed emulator or test command, check that the original removal remains queued until acknowledgement and that the completed generation is released.

Local case evidence: artifacts/occasion-place-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release finished service-order creation openings

The creation lifetime covers an own service and entries created through the standard-set command. Both use the same one-shot opening, and the original command and checkpoint remain available until acknowledgement. The seed relation continues to use its existing identity and adoption rules.

On local Auth and Firestore, hidden Chrome at 390 px created one new service and ten standard services. The baseline left eleven generation rows; both fixed runs left zero. A held initial request and checkpoint remained local until release. The confirmed services and their exact steps reopened, selected cards were visible offline, and no duplicate creation was sent. The 190 related tests, TypeScript, scoped ESLint, exact production build, visual check and independent review passed.

After an authorized release on a disposable account, open Heart matters → Conducting services. Create one own service and add the standard set. Verify eleven distinct cards and their steps. Open the list again and take the device offline. Check the previously seen cards and confirm that accepted create openings no longer retain generation rows. Keep controlled delay and replay tests on the emulator.

Local case evidence: artifacts/service-creation-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release a finished service deletion opening

The service removal now shares the existing one-shot editor lease. Explicit confirmation and the existing draft flush precede the original deletion request. The completed generation can retire after acknowledgement.

On hidden Chrome at 390 px with local emulators, Cancel sent no command and kept the service. Confirm sent one deletion and left the original neighboring service unchanged. The baseline kept one generation. Both fixed runs kept zero. A held delete retained the original request and checkpoint until release. The list opened again and the surviving card remained visible offline. The 240 related tests, TypeScript, scoped ESLint, production build, visual check and independent review passed.

After an authorized release, use a disposable service with a neighboring test service. Open Edit → Delete this service. Cancel once, then confirm a fresh deletion. Reopen the list, take it offline and verify the surviving service and its full content. Use the emulator for a controlled held command and inspect the completed generation rows.

Local case evidence: artifacts/service-delete-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Reopen a saved version comparison with and without Web Locks

On pinned `7c8a004c4`, hidden Chrome created a real tag-color conflict on isolated emulators. The harness stripped the first outgoing clock proof after a known competing write. Both sides appeared and the first request and checkpoint were saved. Without Web Locks on restart, choosing the local color sent no replacement. Both visible colors and the stored work remained. The raw editor-lease warning is tracked separately. After restarting the same profile with locks the same button sent one acknowledged replacement, preserving the tag name. The independent normal-lock run also settled. No product code changed.

Local case evidence: artifacts/tracked-choice-no-locks-20261130/README.md.


### BUG-20261130-version-choice-lease-error-in-english · Explain how to retry the saved comparison

The same refusal now uses a translated message. It tells the person that the draft is still on the device and to reopen the app before retrying. Three locale regressions changed from the raw refusal to the translated copy. All 149 related tests, TypeScript, scoped ESLint with zero errors and the production build passed.

At 390 px, English and Russian hidden Chrome showed the exact message on the saved tag-color comparison. The request, checkpoint and both shown values remained. A normal restart supported the same choice and saved it once. The Russian view was inspected. The tracked dependency on browser locks remains in BUG-20261113-generation-watermarks-never-collected.

After an authorized release, confirm standard version choices in a disposable tag. Keep browser capability faults and intentional conflicts on the isolated stand. Exercise the three locale messages in their existing translation tests.

Local case evidence: artifacts/version-choice-message-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release finished theme and ungrouped question creations

Ordinary theme and question creations in Hard questions now use the established one-shot editor lease. A pending original command and its checkpoint keep their lifetime. Grouped question creation retains its own atomic admission.

On local Auth and Firestore, hidden Chrome at 390 px created a theme and wrote down a question without a theme or group. The baseline left one generation for each, and both fixed runs left zero. A held theme creation retained one request and its checkpoint until it was released. The exact theme and question reopened and stayed visible offline. The 161 related tests, TypeScript, scoped ESLint, the local production build, visual acceptance and independent review passed.

After an authorized release, create a disposable theme and use Write down — answer later on a question without a theme or group. Verify exact titles on reopen, the unanswered item offline, and no generation rows for the acknowledged creations. Keep artificial delays on the emulator.

Local case evidence: artifacts/hard-question-create-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release finished theme and question removals

An explicitly confirmed theme or question removal now uses the existing one-shot lease and releases its generation after acknowledgement.

On local emulators, hidden Chrome at 390 px confirmed that cancelling sent nothing. Removing the theme preserved the question and its exact answer under Without a theme. Removing the question separately kept its neighbor visible after reopen and offline. The baseline left one generation per command and both fixed builds left zero. A delayed original removal retained its request and checkpoint. The 180 related tests, TypeScript, scoped ESLint, the production build, visual check and independent review passed.

After an authorized release, use a disposable theme with a question and a separate existing question. Cancel and confirm theme removal. Check the linked question and its answer now shown under Without a theme, then remove it directly and verify the other question. Keep deliberate delivery holds on the emulator. The empty Themes heading seen in this run is tracked separately.

Local case evidence: artifacts/hard-question-delete-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release finished ordinary theme updates

Theme reordering and changes to a theme's groups or bases share the existing one-shot update lease. Explicit theme editing and atomic rank repair keep their established admissions. Two regressions changed from a lingering generation to retirement after acknowledgement. The 187 related tests, TypeScript, scoped ESLint, production build, visual acceptance and independent review passed.

Hidden Chrome at 390 px reordered a theme and added a group. The baseline kept one and then two generation rows. Both fixed runs kept zero. A held group change retained its original request and checkpoint to acknowledgement. The same theme reopened with its exact introduction and new group, the neighboring theme stayed intact, and the reopened view remained visible offline.

After an authorized release, create two disposable themes with distinct introductions, reorder one and add a group to it. Reopen the list and the moved theme. Check ordering, introduction and group, then take the reopened view offline. Inspect generation retirement and hold deliveries on isolated emulators.

Local case evidence: artifacts/theme-update-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release finished ordinary question updates

The ordinary one-shot lease now covers moving a question to a theme or group and movement within its visible list. The captured placement and its isolated evidence request remain intact until acknowledged. Manual answer editing and atomic rank repair keep their separate admissions. The two red regressions became green. All 231 related tests, TypeScript, scoped ESLint, the production build and independent review passed.

Hidden Chrome at 390 px moved a question from Without a theme into an existing theme and moved it up. The baseline left one and then two generation rows. Both fixed runs left zero. Holding the original move retained one protected request and its checkpoint. The same question reopened with both exact answers and stayed visible offline. The neighbor, destination list and question were verified visually.

After an authorized release, use a disposable ungrouped question with a short and detailed answer. Choose Question actions → Move in the question, select a theme with an existing question, then move the transferred question up from the theme's rearranging controls. Reopen the question and check its placement and words. Keep controlled delivery delays and request inspection on the isolated emulator.

Local case evidence: artifacts/question-update-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release finished ordinary service updates

Service-card moves and ordinary step actions now use the same one-shot update lease. The original placement and flag proofs remain in the pending request. The separate service input draft retains its existing lifetime. Two regressions went red to green. All 479 related tests, TypeScript, scoped ESLint, both production builds and independent review passed.

Hidden Chrome at 390 px on local Auth and Firestore moved one service up and marked its opening step Do not forget. The baseline left one and then two generation rows. Both fixed runs left zero. The held flag retained its exact request and checkpoint until release. The service kept its title, ordering, step words and Scripture. The neighboring service stayed exact. The list and the reopened offline service were visually checked.

After an authorized release, rearrange two disposable services, open the moved service, and set Do not forget on one step in Edit. Reopen it and confirm the same order, exact step words and mark. Keep controlled delivery delay and storage inspection on the emulator.

Local case evidence: artifacts/service-update-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release the finished council Undo opening

Undo after finishing a council uses the ordinary one-shot update lease. Finish and history restoration still use the council screen's persistent editor. One regression changed from a retained generation row to retirement after acknowledgement. The 327 related tests, TypeScript, scoped ESLint, both production builds and independent review passed.

Hidden Chrome at 390 px opened a council with one section, finished it from Conduct, returned to its detail page and used Undo. The baseline left one action generation. Both fixed runs left zero. A held Undo kept the exact original request and checkpoint. Its action time, planned date, section and summary were preserved, and the council showed Preparing when reopened and taken offline. The finished and reopened views were visually inspected.

After an authorized release, finish a disposable council with a planned date and written section. On the detail page click Undo, reopen the council and verify its status, planned date and full section. Keep deliberate delivery holds and storage inspection on isolated emulators.

Local case evidence: artifacts/council-undo-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release a confirmed sermon deletion opening

The shared card and sermon menu delete path uses the one-shot lease. Its ordering guard and the server's existing series detachment are unchanged. The new regression went from one held generation after acknowledgement to zero. The service deletion control and all 284 related tests passed, together with TypeScript, scoped ESLint, production build and independent review.

Hidden Chrome at 390 px cancelled and then confirmed removal of a standalone sermon. Cancel wrote nothing. Confirm sent one exact command and left one baseline generation, or zero on both fixed runs. A held delivery retained one original request and one checkpoint. The exact neighboring sermon survived and was visible after reopen and switching offline. The confirmation and offline view were inspected.

After an authorized release, open Sermons with two disposable records. Cancel deletion from the card menu once, then confirm. Reopen Sermons and verify that the chosen card is gone and the other card's words remain. Keep the deliberate delivery hold and local row inspection on the emulator.

Local case evidence: artifacts/sermon-delete-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release creation of a sermon from a note

Creating a sermon from a note uses the shared one-shot creation lease. Its stable sermon ID, original request and provenance retain the existing semantics. One red regression became green. The 416 related tests, TypeScript, scoped ESLint, local production builds and independent review passed.

Hidden Chrome at 390 px opened a note, ran the actual source outline and used a stubbed cut result. The live command created exactly one sermon with the original source ID, Scripture and exact scratch words. The source note stayed intact. The baseline left one generation and both fixed runs left zero. The held creation kept its original request and checkpoint. The result and Scratch screen were visually inspected. The new card stayed visible after reopening Sermons and switching offline.

After an authorized release, use a disposable note with a recognizable passage and words. Create a test sermon from the note and open Scratch. Verify the link back to the same note, its written content, the chosen Scripture and the prepared words. Inspect stored rows and delay delivery on the emulator.

Local case evidence: artifacts/sermon-create-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release a finished source-note choice

Saving the source picker uses an action admission specific to source-note links. The exact shown version, touched note and captured time stay in the request until acknowledgement. Opening the picker uses its existing read path. The final two regressions went from red to green. All 467 related tests, TypeScript, scoped ESLint with zero errors, production builds and independent review passed.

Hidden Chrome at 390 px linked and then unlinked one disposable note. The baseline left one and then two generation rows, and both fixed runs left zero. A delayed unlink kept its original request and checkpoint. The other link and both note documents remained exact. The remaining link was visible on reopening the sermon and switching offline. The picker and reopened sermon were inspected.

After an authorized release, open a disposable sermon already linked to one note. In Options → Change linked notes select and save a second note, then remove that link. Reopen and verify both note documents and the still linked original. Keep deliberate delivery delays and row inspection on the emulator.

Local case evidence: artifacts/sermon-source-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release completed scratch Undo openings

Ordinary scratch restoration and restoration of an older outline reminder now use the shared one-shot update lease. The existing proof for the deletion, exact item identity and text recovery retain their behavior. Two retention regressions went red to green. All 296 related tests, TypeScript, scoped ESLint, production builds and independent review passed.

Hidden Chrome at 390 px deleted and undid one ordinary scratch note, then deleted and undid a reminder inside its original outline point. The baseline left one and then two action generations. Both fixed runs left zero. A delayed Undo kept the original request and checkpoint. Both restored texts and their intended locations were checked visually, and the neighboring scratch text and Scripture remained exact.

After an authorized release, use a disposable sermon with an ordinary scratch card and a legacy reminder in Structure. Delete and undo each in the Scratch view. Reopen the sermon and verify both restored items, the point's remaining text and the neighbor. Keep controlled delays and service row inspection on local emulators.

Local case evidence: artifacts/scratch-undo-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release a first Bible analysis creation after adoption

The first ordinary creation uses the shared one-shot admission. Its exact capture remains referenced through acknowledgement until an open analysis editor owns it. The regression now removes the generation in that final state. All 167 related tests, TypeScript, scoped ESLint, local production builds and independent review passed.

Hidden Chrome at 390 px opened Analyse the passage for John 3:16 in KJV and added the first line break. The baseline left one action generation after adoption, and both fixed runs left zero. A held creation kept the original command, checkpoint and visible cut. The resulting analysis reopened at its permanent address and stayed visible with the complete passage and same cut offline. An independent note remained exact.

After an authorized release, use a disposable account and a verse without an existing analysis. In the verse menu choose Analyse the passage and make the first line break. Reopen the saved analysis and confirm the place, text and cut. Keep controlled delays and generation-row inspection on the emulator.

Local case evidence: artifacts/analysis-create-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Release a finished single-analysis range update

Changing the verses of a single analysis uses the shared one-shot update lease. The existing opening guard and the separate multi-document reshape remain in place. The regression went red to green. All 176 related tests, TypeScript, scoped ESLint, production builds and independent review passed.

Hidden Chrome at 390 px expanded KJV John 3:16 to 3:16–17. The same analysis and reference retained the existing cut and added the second verse at its normal boundary. The baseline left one generation and both fixed runs left zero. A held update kept the exact request and checkpoint. The same passage and its cut remained visible after the analysis reopened and the browser went offline. The independent note stayed exact.

After an authorized release, create a disposable one-verse analysis with a cut. Use Change the analysis’s verses to add the following verse, then reopen and confirm the place, original cut and full text. Keep controlled holds and row inspection on the emulator.

Local case evidence: artifacts/analysis-update-retention-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Take the saved color of an already closed action without Web Locks

The native transaction checks the exact device copy, closed admission and cancellation frontier. A newer saved color refreshes the comparison and leaves the original action pending until another confirmation. A fresh same-color rename is preserved. No new command is sent.

The parent leaves both colors and one request and checkpoint when Use saved version is confirmed. The final mounted regression passes. Two additional red-to-green cases check the new saved color and unrelated renaming. A reopening, amended checkpoint and later dependent Save protect their work. The 476 related tests, TypeScript, scoped ESLint with zero errors, local production builds and independent review passed.

Hidden Chrome at 390 CSS px confirmed both sequences with local Auth and Firestore. In the newer-color sequence, the warning stayed visible with both colors and dismissed after the second confirmation. Both resulting swatches were inspected. A neighboring tag remained intact. All local listeners stopped. The no-lock replacement for Use my version remains open.

After an authorized release, use a disposable account with a visible tag-color comparison and confirm Use saved version. Reopen and check the swatch, tag name and a neighboring tag. Keep the missing-Web-Locks simulation and storage inspection on the emulator.

Local case evidence: artifacts/stored-tag-color-no-locks-20261130/README.md.


### BUG-20261113-generation-watermarks-never-collected · Keep a local tag color from an already closed comparison without Web Locks

The transaction checks the exact comparison and its closed admission, cancels the old request and durably captures one new color action. A write failure rolls the whole decision back. The resulting ACK releases the exact captured copy when it holds no later work. A later checkpoint remains recoverable.

Two original regressions failed on the unavailable lease. The intermediate cleanup failed with actual unknown tab presence. The 479 related tests passed, including write failure, raw checkpoint retirement and delayed ACK with a newer private draft. TypeScript, ESLint with zero errors, the local production build and independent source review passed.

Hidden Chrome on local Auth and Firestore confirmed Use my version and rendered the chosen swatch. In the interruption run, a new tab without Web Locks continued the same persisted request after losing the first connection. One server ACK, the neighbor's complete record unchanged, and zero related requests, checkpoints or generations once settled. All seven owned listeners stopped.

After an authorized release, use a disposable tag with a visible color comparison and select Use my version. Reopen Settings → Tag Management, and check the swatch and unchanged neighbor. Keep deliberate connection interruption and missing-Web-Locks simulation on local emulators.

Local case evidence: artifacts/own-tag-color-no-locks-20261130/README.md.


## BUG-20261113-generation-watermarks-never-collected · Check ordinary creation before reclaiming its receipt

Sermons → New Sermon. Two real creations on the 390 px local stand each left a compact stage receipt and one generation watermark after delivery and request collection. Both titles and passages survived reload. In the unchanged overlap test, the delayed Save got the original receipt. Removing just the watermark made the test red. The diagnostic verified a newly queued identity for the same stage and sermon. The command remained in the test outbox. The tracker keeps this path open while all admitted writers still rely on the watermark.

Local case evidence: artifacts/normal-sermon-creation-retention-20261130/README.md.


## BUG-20261113-generation-watermarks-never-collected · Accept a closed template's saved name without Web Locks

Settings → Structure templates. The list showed the refused and saved names after reopening. The previous code could not accept either name without Web Locks. The saved-name button now projects the exact single template rename and cancels the existing request atomically without admitting another writer. The saved structure, neighboring template and both retained words during a changed-version prompt survive. The local-name button is still open in this environment.

Two integration tests went red to green. In 390 px Chrome, one accepted the displayed name and the other refreshed the newer saved name, waited for the second confirmation and then settled. Both sent only the original refused rename. Related Jest passed 143 tests. TypeScript, scoped ESLint with zero errors, the exact production build, visual acceptance and independent review passed. The fixtures stayed on the local emulator and all seven listeners stopped.

After an authorized release, open Settings → Structure templates on a disposable account. On a template already showing a name comparison after reopening, accept its saved name. Make sure the saved outline and neighboring template remain. Keep forced refusals, lock unavailability and timed updates on the emulator.

Local case evidence: artifacts/template-stored-name-no-locks-20261130/README.md.


## BUG-20261113-generation-watermarks-never-collected · Keep a closed template's own name without Web Locks

Settings → Structure templates. Choosing the local name of a single closed comparison now cancels its predecessor and captures one scoped replacement in the same IndexedDB transaction. A disk write error leaves the original refusal and draft. When accepted, the replacement clears only the exact submitted checkpoint. The prior tag choice format remains valid.

Two integration tests went red to green. Headless Chrome at 390 px verified both uninterrupted delivery and reopening the same profile after closing before the acknowledgement. Only the name travelled in the replacement, and its retry kept the exact same ID. Both the independently updated structure and the neighboring template remained. There was a single acknowledgement and the local request, checkpoint and generation rows cleared. Related Jest passed 145 tests. TypeScript, scoped ESLint with zero errors, the exact production build, visual acceptance and read-only review passed. Local emulators and Chrome stopped.

After an authorized release, use a disposable template already showing a name comparison after reopening. Choose the local name, reopen the list and confirm the matching outline contents. Exercise forced interruption and unavailable Web Locks on the emulator.

Local case evidence: artifacts/template-mine-name-no-locks-20261130/README.md.


## BUG-20261112-collection-open-rescans-whole-cache · Avoid duplicate initial legacy scans on the Dashboard

Several lists opened by the same Dashboard now reuse the initial owner key classification when they start on a legacy database. Each request still reads current values in its own transaction. If the leading storage call misses its completion, the next call waits up to the existing silence threshold and opens its own read. An older completion can retire only its own wait.

The three-section regression decoded 3,006 full payloads before and 1,002 after. The missed-completion regression failed on the intermediate change and passed with bounded waiting. All 11 focused and 175 related tests, scoped ESLint, TypeScript, production build and independent review passed. Hidden Chrome v1 with 1,002 local request rows reduced six complete collection-presentation reads to one. Dashboard retained the local study and sermon titles without any browser write or console error. The schema and separate startup replay reads stayed the same. The visual result was inspected, and all local listeners stopped.

An old database still has one initial full read and subsequent key scans. After an authorized release, check the Dashboard with disposable pending study and sermon changes, and keep the large synthetic fixture and missing-completion control on local emulators.

Local case evidence: artifacts/legacy-collection-cold-read-20261130/README.md.


## BUG-20261118-stand-read-routes-503-under-rapid-loads · Reproduce with the Dashboard open during note creation

The first reproducing step is to open the signed-in Dashboard before sending twenty sequential note creates from the other test client. Then open each note by exact address. Seed-first runs did not recreate this overlap. In the reproduced failure, a study-note changes request started during those creates and answered after about three seconds with Retry-After 30. Many subsequent requests returned quick refusals during the shared pause. The note documents had already been saved.

Chrome on local Auth and Firestore opened 40 of 46 notes and recorded 47 targeted 503 responses on historical revision `3301091cd`. The exact parent of `209cd226a` produced 96 targeted 503 responses and opened 18 of 23 notes. The child opened 23 of 23 and all 91 targeted responses were 200. Its runtime change makes the collection listing and changes transactions read-only. The current branch opened all 46 and recorded 247 targeted 200 responses, with and without a service worker. Eighty direct Node checks after the browser phases returned 200. The rejected and recovered screens were visually inspected, all stands stopped, and independent review checked the causal boundary.

The local evidence covers the reproduced Dashboard and note-creation overlap. The first RPC in the historic 18 November run has no exact trace. After an authorized release, use an ordinary disposable note to check the page and reload. Keep the bulk scenario on the emulator.

Local case evidence: artifacts/rapid-note-active-dashboard-20261130/README.md.


## BUG-20261113-generation-watermarks-never-collected · Keep one receipt for a finished new sermon form

A new creation stage and its requests use storage keys older builds do not scan. The new native transaction checks the entire ordered request group against the exact durable saving stage. A delayed Save with the same input recovers the stage receipt after compaction. A malformed or partial linked request cannot enter the queue. Captured requests retain their references when acknowledgement arrives before the stage records the IDs.

The two added late-capture regressions found surplus generation rows before the change. The early-acknowledgement and malformed-cohort checks cover both boundaries. Legacy stages retain their existing replay guard. A completed new form keeps one compact receipt. The broader tracker remains open for legacy stages, follow-up work on receipt retention and other actions.

Chrome with local emulators covered standalone and series-linked sermon creation at 390 and 1280 px. A delayed command left the exact participant rows pending. One command per creation produced one saved sermon and, where selected, one membership. After delivery the four forms each retained one receipt and no generation row. Titles, passages and membership survived reload. Screenshots, TypeScript, scoped ESLint and a production build were verified.

After an authorized deployment, create one disposable sermon in a series and one without a series. Reopen both after reload and verify the relationship. Keep overlapping Save and storage inspection on the local emulator.

Local case evidence is in artifacts/guarded-sermon-creation-20261130/README.md.


## BUG-20261112-collection-open-rescans-whole-cache · Skip unrelated request payloads on legacy storage

The list derives the address from a resource-bound editor key, including ordinary manual forms and recovery forks. It reads selected payloads and classifies opaque keys from their stored records. A cold range that may all belong to the selected section retains one bulk read. The immutable address check on decoded records keeps the owner and document bound to the native key.

Headless Chrome at 1280 px read 1,003 complete payloads before the change and 3 afterward across six Dashboard list presentation transactions with 1,002 saved requests. The retained study and sermon names appeared in both. The suite passed 180 related tests, TypeScript, the production build and scoped ESLint with zero errors. Independent review found the same-section load edge and the final suite covers it. The legacy database remains at version 1, scans its key ranges and keeps the existing startup replay. The tracker stays open for the staged index migration.

After authorized deployment, check that the Dashboard and the individual lists still show recent study and sermon work. Keep the synthetic volume and blocked migration probes on the local emulators.

Local case evidence is in artifacts/legacy-collection-resource-keys-20261130/README.md.

## BUG-20261113-generation-watermarks-never-collected · Retire a confirmed deletion of a study comment

Studies → a comment → More options → Delete. This explicit action uses the engine's existing lifetime for single actions. The existing checkpoint, original request and replay protection survive while delivery is pending. The clean closed action retires after the exact deletion is acknowledged.

One regression changed from red to green. The related 118 tests, TypeScript, production-mode build and scoped ESLint passed. Chrome at 390 px showed one generation left behind before the change and zero afterward. Repeating the check with a held delivery retained the request and checkpoint until its only acknowledgement. Cancel kept the comment. The adjacent study note stayed exact, and the removed comment remained absent when the browser reopened.

After authorized deployment, cancel and then confirm deletion of a disposable comment from Studies. Reopen the list and check the neighboring note. Keep held delivery and local storage inspection on the emulator. The wider watermark tracker remains open.

Local case evidence is in artifacts/comment-delete-retention-20261130/README.md.

## BUG-20261013-note-editor-update-loop · Recheck composition across the first note save

On 471092e26, the 390 and 1280 px Chrome runs started composition in Studies → New note before the permanent address existed. The first save was held until the address changed. It acknowledged while the body still had focus and the composition was open. Trusted composing input continued at the permanent address. The finished text appeared exactly in the editor, the emulator and on reload. Both runs had one Create and zero page or React update-depth errors.

The 237 related tests in 14 suites passed. Independent production-mode compilation and TypeScript passed. Evidence covers Chrome's automated composition. The original failing session was unavailable, so the historical tracker entry remains open.

Local case evidence is in artifacts/note-ime-first-address-20261130/README.md.

## BUG-20261130-membership-recovery-reads-closed-receipts · Query live membership stages in new databases

Dashboard → Unfinished series actions → Recover selected draft. Newly created IndexedDB stores index live membership stages by owner and kind. Closed receipts retain their original key for completion and late Save. Existing stores without the index retain their compatible reads at the same database version.

Headless Chrome on local Auth and Firestore emulators read 1,001 values on the baseline, one on the indexed candidate and 1,001 on the candidate with a pre-existing v1 store. All three opened the same selected sermon and read the old closed receipt as acknowledged. The saved series stayed the same and the browser issued no data commands. One red regression became green, all 173 related tests passed, and TypeScript, scoped ESLint, production compilation and independent source review passed.

After an authorized deployment, confirm an unfinished test series selection opens on the Dashboard. Keep the large receipt and legacy database fixtures on the emulator. Existing store migration remains tracked in BUG-20261112-collection-open-rescans-whole-cache.

Local case evidence is in artifacts/membership-live-index-20261130/README.md.

## Cached lists and pending work

### BUG-20261112-collection-open-rescans-whole-cache · Reuse proven keys from the initial legacy queue read

A full queue read on a database without the native index can now establish the collection of opaque keys. The next list still enumerates keys and rereads fresh matching and unknown values. A malformed address cannot enter the classification. Reads using the native index and legacy-schema compatibility remain available.

In hidden Chrome on a version 1 database, Settings completed a full queue read and then its scoped read decoded 1,001 already seen values. With the fix the scoped read decoded none. Studies opened immediately afterward on the same profile, read the two current note requests and rendered the same saved note. No data command left the client. The automated red test reproduced 1,002 repeated values and passed with two point reads. All 323 related tests, TypeScript, scoped ESLint, production compilation and independent review passed.

Scope reads that run before classification and the full delivery scan remain in the tracker. After authorized release, open Settings and Studies in an existing profile and verify both a saved note and a recoverable local note.

Local case evidence is in artifacts/dec02-legacy-queue/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Read only the current document's remembered confirmations

The cached document reader uses the existing request bucket for the selected owner and document. The original ownership, snapshot identity and revision checks still determine the visible confirmed version.

The red test read the latest note offline but visited 1,000 unrelated requests in memory. The same test then passed with zero unrelated visits. Hidden Chrome opened a group from the Groups list, with the same 1,000 retained requests in a different collection, and a temporary counter measured 1,000 visits before and zero after. The saved group matched and the browser sent no command. All 428 related tests, TypeScript, production compilation and independent review passed. Scoped lint reported zero errors.

After authorized release, open a recently confirmed test note and verify its latest words can still be reopened offline. The broader queue scans remain tracked.

Local case evidence is in artifacts/dec02-cached-document-acknowledgement/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Open manual forms with their own saved evidence

Opening and recovering a manual form copies only the requests tied to its selected fields or the predecessor of its stored stage. The stored predecessor can still refer to an earlier request after the device has collected its own entry. Existing identity and ancestry checks apply to the full selected chain.

The red mounted test measured 1,000 unrelated visits. Hidden Chrome also counted 1,000 copied requests in Edit Series before the fix and zero after. The form screenshots matched byte for byte. Cancel sent no command and kept the saved series unchanged. All 479 related tests, scoped ESLint, TypeScript, production compilation and independent review passed.

After authorized release, reopen a disposable series form with a retained draft and verify its saved and unsaved fields. The full durable delivery scan remains open in the tracker.

Local case evidence is in artifacts/dec02-manual-opening-evidence/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Check the current sermon's receipts when listing sketch drafts

When a choice still points to an already completed sketch action, the list reconciles it with that sermon's remembered confirmation. The original checkpoint stays in storage until normal cleanup. An independent draft remains available.

The mounted regression visited 1,000 unrelated requests before the change and zero after. Hidden Chrome used a confirmed deletion, a stale checkpoint and an independent guarded draft on a disposable sermon. The real recovery-list method considered 1,001 requests before and one after. It returned only the independent draft, left the saved sketch visible and sent no mutation. All 497 related tests, TypeScript, production compilation and independent review passed. Full ESLint reported zero errors.

After authorized release, reload a disposable sermon after a sketch deletion and check that the removed sketch stays out of the recovery list while an independent draft remains. Startup delivery and legacy classification remain in the tracker.

Local case evidence is in artifacts/dec02-recovery-list-receipts/README.md.

### BUG-20261114-editor-drops-unshown-markdown-on-edit · Preserve authored image dimensions

The shared Markdown editor retains width and height on an image in prose or in an HTML table. The editor represents the image with the existing hidden placeholder. Reading mode still uses the saved image source, size, alternative text and title.

The old unit checks lost width and height in edited prose and a serialized table. The corrected editor preserved both sets of attributes and reopened the same document. In hidden Chrome, Study note → Edit → Done → Reload saved the added sentence and the image layout in desktop and touch runs. The old Chrome run saved the sentence but lost both authored dimensions. The editing surface requested no image. All 196 related tests, TypeScript, production compilation and independent review passed. Scoped ESLint reported zero errors and warnings.

After an authorized release, edit one sentence in a disposable note that contains an image with width and height, then compare the image in reading mode after reload. Unsupported HTML beyond the currently preserved types and the general presentation decision are still tracked.

Local case evidence is in artifacts/dec02-markdown-image-layout/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Reuse classifications completed during a list open

A list open checks what is known when storage returns its keys. If startup finished identifying the same old keys in the meantime, the list reads only the records that can belong to the chosen section. Each selected record still comes from the list's own native transaction. The change introduces no wait for startup.

The red regression counted 2,002 full records in two overlapping reads of a 1,001-record queue. It now counts one 1,001-record startup read and one individual record for Studies. Hidden Chrome used real IndexedDB on a legacy database without the collection index and controlled the transaction order. A newer version of the note's retained local request was written between the two transactions. Both versions of the app read that new revision, and the fixed version skipped all 1,000 Groups bodies in the second read. The Studies screenshots matched byte for byte. All 637 related tests, TypeScript, production compilation and independent review passed. Scoped lint reported zero errors.

After an authorized release, open Studies with a retained note on a test profile and verify the latest saved work. Full startup delivery and cold keys with no classification remain open in BUGS.md.

Local case evidence is in artifacts/dec02-legacy-cache-overlap/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Use read-only key facts when the completion signal is late

After the full queue read pairs each returned body with its immutable native key, its collection is known. The list can use this information right away. The full queue still waits for its own transaction result, and the list still obtains each selected body through a fresh native read.

The red check held the full queue's completion and counted 2,002 records read in bulk. With the fix, the two reads used one batch of 1,001 records and one selected read. Hidden Chrome used real IndexedDB in the old database format. The test delayed only delivery of the first completion to the app. The list returned the chosen row at revision 2 before the full queue returned its original revision 1. The Studies screen matched the baseline. No save command was sent. All 638 related tests, TypeScript, production compilation and independent review passed. Scoped lint reported zero errors.

After an authorized release, open Studies after a retained note on an existing test profile and confirm the visible saved words. Full startup payload delivery and unclassified cold keys remain in the tracker.

Local case evidence is in artifacts/dec02-legacy-cache-completion/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Discover unsaved manual drafts without reading other Saves

Manual recovery now first identifies retained stages for the form's exact record and fields. A clean retained stage with a predecessor still checks that request. A draft with unsaved words remains eligible on its own.

Two red storage tests each read 1,000 unrelated records. Both read zero after the fix and the same unsaved draft was still offered. Hidden Chrome opened Edit Series with 1,000 unrelated requests on the device. Each discovery went from 1,000 rows to zero, the dialog image stayed byte-identical and Cancel left the saved record unchanged without sending any command. All 303 related tests, scoped lint, TypeScript, production compilation and independent review passed.

After an authorized release, open a disposable series in Edit, then reopen it after an unfinished offline edit and verify the draft is offered and Cancel leaves the saved series untouched. Keep the volume fixture on the emulator.

Local case evidence is in artifacts/dec02-manual-recovery-discovery/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Read the saved draft's own request by identity

When a manual stage contains no extra unsaved words, its recovery choice depends on the current status of its earlier Save. The queue now looks up only the requested owner and IDs, observes the matching receipts, and falls back to its full list if the index cannot account for each ID.

Three red native-storage tests read 1,001 request rows for the queued, acknowledged and cancelled cases. The fixed path reads zero full ranges. The draft appears for the queued case and stays hidden after acknowledgment or cancellation. Legacy and adapter controls preserve the full-list fallback. Hidden Chrome saw the former draft's preview in the series form and each read went from 1,001 requests to one indexed match. Cancel left the server document unchanged and sent no command. All 493 related tests, scoped lint, TypeScript, production compilation and independent review passed.

After authorized release, reopen a disposable series with a prior unfinished Save and verify its preview. After the Save is confirmed, reopen and verify no duplicate draft is offered. Keep volume fixtures on the emulator.

Local case evidence is in artifacts/dec02-manual-recovery-predecessor/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Load the current collection's request evidence when a form opens

Manual form opening now loads request evidence through the existing collection reader. It still reconciles saved ancestors and receipts when the form is restored or a delivery finishes during opening. The timing tests hold the scoped read, then check what the user had actually opened across ordinary, cancelled and newly created records.

The red test returned 1,000 unrelated request bodies in read-only opening transactions. It now returns zero. Hidden Chrome measured the same scope on Edit Series, rendered the same dialog image, and preserved the document when Cancel was pressed. All 524 related tests, scoped lint, TypeScript and production compilation passed. The native write used for retention still has a separate broad read.

After authorized release, open and cancel a disposable series edit, and confirm the new request proof still follows the actual series at the moment its editor opens. Keep the volume fixture on the emulator.

Local case evidence is in artifacts/dec02-manual-opening-queue/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Skip unrelated retention scans when creating a fresh manual stage

A new stage without proof of an acknowledged recovered Save only adds durable references. Its original identity, origin and predecessor validation stay inside the write transaction. Cleanup still runs where an existing stage or a recovered Save can release references and during normal commit delivery.

The red test measured 1,000 request rows in the read-write form-opening transaction. The fixed test measured zero, and the existing read-only check still passed. Hidden Chrome measured the same result on Edit Series, rendered the identical frame and left the saved series unchanged after Cancel. All 630 related tests, lint, TypeScript, production compilation and independent review passed.

After authorized release, open a clean series editor, type in a disposable record, and confirm the draft can still be reopened after leaving. Keep volume fixtures on the emulator.

Local case evidence is in artifacts/dec02-manual-opening-fresh-retention/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Keep active manual typing independent of unrelated receipts

An active ordinary form can store its next stage without collecting the rest of the owner's queue when all previous references stay in place. Meeting stages can carry implicit references while their own receipts are missing, and keep the established path. Releasing a reference, closing a form, or storing a recovery acknowledgement still performs retention.

Two updates read 2,000 request bodies on the original storage test and zero after the fix. The same test verified the exact durable words, and a control showed that dropping the last reference still collects a completed request. Hidden Chrome measured the same read count while editing a series. After reload, Open the change restored the last title without modifying the server record. All 632 related tests, lint, TypeScript, local production compilation and independent review passed.

After authorized release, edit a disposable series title without submitting, reload and use Open the change. Verify the latest title is back in the field and the series still has its previous title until explicitly saved. Keep all large queue fixtures on the emulator.

Local case evidence is in artifacts/dec02-manual-form-typing-retention/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Read only manual draft records that can belong to the selected document

A document-scoped draft listing reads the owner range of keys. It can skip a draft if its canonical manual parent identifies a different document. Opaque historical keys still receive a value read. New writes and scoped reads check the document and physical key invariants, and the selection preserves native key order.

The red test read 1,002 draft bodies. The fixed reader reads the two bodies for the selected document, including the retained record with a four-element parent key. Hidden Chrome showed the same legacy preview in Edit Series. Each native read removed 1,000 unrelated records. Cancel sent no command and kept the saved series unchanged. All 640 related tests, lint, TypeScript, local production compilation and independent review passed.

After authorized release, open a series with a retained draft and confirm its title preview and deliberate restoration. Existing old-browser data should still be found. Keep the 1,000-draft volume fixture local.

Local case evidence is in artifacts/dec02-manual-resource-drafts/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Scope the opening reads of a confirmed study note

A normal existing study-note opening first checks the note's collection. An unfinished Save for that exact record keeps the full dependency proof. A fresh controller without a restored or submitted checkpoint also scopes its later replay, with its ownership and request identity checks intact.

The native-style red test read 2,000 unrelated request bodies. The fixed test reads zero and a pending Save still opens with its exact unsent words alongside the unchanged confirmed version. Hidden Chrome measured 1,000 to zero in each of the two opening reads, and initial header and text were identical. The open operation left the saved note unchanged and sent no command. All 339 related tests, lint, TypeScript, local production compilation and independent review passed.

After authorized release, open a confirmed note from Studies and check its title and text. Then open a disposable note with an unfinished local Save and confirm its pending title or words remain visible. Preserve the oversized queue fixture on the emulator.

Local case evidence is in artifacts/dec02-study-note-opening-queue/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Scope saved checkpoint discovery to the document

The document's draft search now uses a common primary-key reader shared with manual stages. It skips payloads only when the canonical address identifies another document, and loads opaque historical keys. Native range and row order stay stable. A checkpoint that claims a different document from its canonical key is offered only as text to copy, through the existing unreadable-copy view, while the original device record is retained.

The native red test read 1,002 bodies. The fixed query reads the two usable records of the note, including the legacy key. Hidden Chrome read one body instead of 1,001 and showed an identical preview beside the unchanged saved note. No save command was sent. Scoped lint, TypeScript, local production compilation and independent review passed.

After authorized release, open a disposable note with an earlier unsent draft, choose its preview, and confirm the exact saved and draft words remain separate. Keep the large and damaged-record fixtures on the emulator.

Local case evidence is in artifacts/dec02-document-recovery-checkpoint-scope/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Check the current queue when previewing an unsent note draft

A normal unsent draft of an existing note now checks its collection. If the local queue contains unfinished work for that exact note, the underlying choice still checks its full dependency scope. Recovery involving a stored pending request, prepared Save, explicit decision or other document type retains the previous full path.

The native red test read 1,000 unrelated requests. The fixed test reads zero, and a separate control verifies a Save captured after the checkpoint still appears as pending. The matched hidden Chrome runs measured 200 to zero while displaying the same older draft beside the saved note. TypeScript, scoped lint, local production compilation, independent review and 575 related tests passed.

After authorized release, open a disposable note with a previous unsent edit and verify its preview. If there is already an outstanding Save, compare it with the known queued text. Keep all large fixtures on the emulator.

Local case evidence is in artifacts/dec02-study-note-draft-queue/README.md.


### BUG-20261112-collection-open-rescans-whole-cache · Scope startup discovery of group meeting drafts

When the app searches for meeting edits from a closed group, it reads the primary keys first. Addressed forms from unrelated slots are skipped. Historical or opaque keys still get checked, and candidates retain the existing draft and acknowledged Save checks. A new structured form cannot be stored under a different slot in its key.

The native regression began with 1,001 bodies, including one historical meeting draft. It now reads just the meeting draft. Hidden Chrome, starting again on the group page, read two bodies rather than 1,002 in the search transaction, showed the same recovered location, and sent exactly one Save. The screenshots have identical bytes. The separate Save admission and retention passes keep their previous scope. All 456 related tests, scoped lint, TypeScript, production compilation and independent review passed.

After authorized release, open a disposable group with a meeting, interrupt a location edit after it is written locally and before it is sent, then reopen. Verify the exact location returns and only one change is recorded for that meeting. Keep the large queue fixture on the emulator.

Local case evidence is in artifacts/dec02-group-meeting-startup-scan/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Scope the admission of a resumed meeting Save

Admission reads forms that may belong to the same group. It keeps the existing atomic checks on source version, the shown meeting and waiting commands. A verified earlier recovery fork for the exact source still prevents a background Save. Old opaque form keys remain candidates, and a new fork must match the source document.

The native regression previously loaded a range of 1,001 bodies. Hidden Chrome read three instead of 1,003 at Save admission with 1,000 unrelated forms, including 100 from other groups. Both runs showed the exact location and sent one Save to the original meeting. The screenshot bytes match. All 490 scoped tests, TypeScript, lint without new warnings, production compilation and independent source review passed.

After authorized release, interrupt a location edit in a disposable group before sending, then reopen. Verify the location is applied once. An already-open recovery fork of the exact draft should continue to own its choice. Keep the oversized fixtures local.

Local case evidence is in artifacts/dec02-group-meeting-admission/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Scope queued work at admission of a fresh recovered meeting Save

A fresh recovered meeting Save can query its collection in the existing write transaction. A waiting action for the same group still defers the Save. A predecessor or interrupted receipt still triggers the full ancestry check. The reader works with and without the native index.

The native regression and hidden Chrome measured 1,000 unrelated request bodies down to zero in this transaction. Chrome restored the exact previous location and sent one update, with identical rendered output. All 510 related tests, TypeScript, scoped lint without new warnings, local production compilation and independent source review passed.

After authorized release, interrupt a disposable group's location Save and reopen. The location should return once. Repeat with a competing queued change for the same group and verify neither captured action is bypassed. Keep the load fixture local.

Local case evidence is in artifacts/dec02-group-meeting-queue/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Scope preparation of a recovered meeting Save

The queue prepares a fresh recovered group meeting from its collection if there is explicitly no predecessor and no pending projection. Continued histories and stores without a scoped reader still use the full list. This change scopes preparation before the atomic admission checks.

A native regression performs the same capture twice with 1,000 unrelated commands. The full-range body count fell from 2,001 to zero, with the same request ID and authored action time. Hidden Chrome measured 1,000 to zero for one preparation, showed the same recovered location and sent one update. All 725 related tests, TypeScript, local production compilation and independent review passed. Scoped lint reported zero errors and the same existing warning locations.

After authorized release, leave a location edit in a disposable group before it is sent and reopen. Compare the location and its history with the original action. Keep the large fixture on the emulator.

Local case evidence is in artifacts/dec02-group-meeting-preparation/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Scope the queue lookup after discovering only fresh meeting drafts

After discovering fresh meeting drafts with no earlier Save, startup now checks the group queue when there are no other draft types to recover. An interrupted form receipt, recorded predecessor, other checkpoint or service-order reserve retains the complete read. The general delivery pass still processes every collection.

The normal-engine red test requested the full queue immediately after discovering a meeting. The fixed test requests groups and still verifies one update, exact words and form retirement. Hidden Chrome measured 1,000 unrelated request bodies to zero at this lookup, with identical screenshots and one update. All 726 related tests, TypeScript, local production compilation and independent review passed. Scoped lint had zero errors and the same warning count.

After authorized release, reopen a disposable group whose meeting location was written on the device just before interruption. Verify the exact location returns once, and separately confirm that another section's pending Save is delivered normally. Keep the large queue fixture local.

Local case evidence is in artifacts/dec02-group-meeting-recovery-queue/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Skip request bodies when no accepted projection can run

Startup now probes owner/state and owner/atomic-kind indexes in one read transaction. A possible acknowledgement, cancellation, exceptional atomic repair or missing index keeps the original owner list and its topology checks. The new indexes are part of initial database creation, without starting a version change for existing databases.

The normal-engine test reproduced 1,000 unrelated refused note bodies. Hidden Chrome opened the same confirmed group and measured four reads of 1,000 bodies on the baseline and four reads of zero on the fix. An existing v1 database kept the full read. All three screenshots matched and no Save was sent. The fixed suite covers acknowledgement, cancellation, old-shaped requests and incomplete schemas. All 527 related tests, TypeScript, local production compilation and independent review passed. Scoped lint had zero errors and the existing warnings.

After authorized release, open a confirmed disposable group on a fresh profile and separately confirm a disposable edit gets its acknowledgement. Keep the large and legacy database fixtures on the emulator. Local evidence is in artifacts/dec02-accepted-projection-startup/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Preserve delivery when a Save arrives during startup discovery

An empty draft scan alone cannot eliminate the next delivery pass. While one tab awaits the scan, a second queue can write a durable Save and leave before sending. In the normal-engine regression the shortcut sent zero commands. Restoring the existing pass sent one command and saved the exact group description before the first tab completed startup. All 51 automatic recovery tests passed. Application behavior is unchanged, and the general delivery pass remains open in the tracker. Local evidence is in artifacts/dec02-empty-startup-delivery/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Scope closed-copy settlement to one collection

Startup settlement uses the existing collection reader when all waiting closed copies come from one section. With mixed sections or cancelled action replay it uses the full owner queue, preserving rollback order and the exact-version storage check.

The red test loaded 1,001 request bodies while settling one answered note. The fix reads at most one and still retires the settled copy. A cancellation control kept the full queue. Hidden Chrome reloaded the confirmed note, opened the same retained draft, and measured 1,000 unrelated request bodies per observed settlement pass on the dev baseline and zero per pass on the compiled fix. Both screenshots show the same saved and draft text and a local storage warning under the synthetic load. No Save was sent. The combined 680 tests, TypeScript, scoped lint, production compilation and independent review passed.

After authorized release, finish a disposable note Save after a reload and check that a draft in another section stays available. Keep the large fixture on the emulator. Local evidence is in artifacts/dec02-closed-checkpoint-settlement/README.md.

### BUG-20261202-settled-series-removal-still-offered · Recheck a refused add when the connection returns

The mounted recovery panel defers its optional proof while disconnected and checks once per action when connectivity returns. A late negative result from a previous press cannot hide the proof shown by the new connection. A durable choice still requires an explicit press and server recheck.

A normal-engine test failed to show “Keep the server version” after an offline opening. A second red test showed a late answer clearing the new button. Hidden Chrome on local emulators at 1,180 px and with touch at 1,200 px showed the button after reconnecting, then kept exactly one server member and sent no additional Save. The baseline showed only the ordinary recovery door. All 237 related tests, TypeScript, scoped lint, production compilation and independent review passed.

After authorized release, verify the same panel remains open through a brief disconnect on a disposable series. Confirm the choice becomes available and leaves the member once. Local evidence is in artifacts/dec02-series-recovery-reconnect/README.md.

### BUG-20261202-settled-series-removal-still-offered · Check an add when its refusal becomes durable

A pending membership request did not yet qualify for a fresh server read, but the open panel already remembered checking it. The optional check now follows the exact refused request revision observed by the engine. It can start while the same panel stays open and the connection remains up. The authoritative proof and the explicit choice follow the existing engine path.

The normal-engine integration test held delivery until the ordinary panel was visible. The red base kept that heading after refusal. Hidden Chrome on production builds with local emulators measured zero fresh reads before refusal on both versions, then zero on the baseline and one on the fix. Both desktop and touch runs displayed “Keep the server version” and left one saved member with no additional Save. All 331 related tests, TypeScript, scoped lint, production compilation and independent review passed.

After authorized release, verify a disposable pending add reports a same-result server copy on the original open panel when it becomes refused. Local evidence is in artifacts/dec02-series-recovery-refusal/README.md.

### BUG-20261202-settled-series-removal-still-offered · Identify each returned action in the same series

The recovery selector puts the affected sermon or group ahead of the series title. A cached title needs no network read. A missing title may be looked up once for that exact item when the engine is reachable. Identical labels remain separately selectable. A label update preserves the current discard question while the scope, captured action and account still match.

A normal-engine regression produced two indistinguishable options on the base. A second red proved that improving a label closed the open confirmation. Hidden Chrome with local emulators reproduced two refusals after switching between two existing forms. The fixed production build showed each name at 1,180 and 390 CSS pixels. Discarding the selected second action left the first action alone, produced no new Save and used no document read for the cached labels. All 447 related tests, TypeScript, scoped lint, production compilation and independent review passed.

After authorized release, check the displayed options in a disposable series with two already retained actions. Keep controlled refusals on the emulator. Local evidence is in artifacts/dec02-series-recovery-choice-titles/README.md.

The full run on `abbae53a2` exposed two forbidden imports of a membership implementation. That run was stopped after its architecture failure. A local follow-up calls the same functions through the public engine interface. The architecture suite and recovery component then passed all 20 tests.

### BUG-20261202-settled-series-removal-still-offered · Show the saved series member after keeping the server copy

A click on Keep the server version uses its existing authoritative proof. The engine then publishes that one durably confirmed row to the active collection reader before the original action is retired. The version guard keeps a newer row or a confirmed legacy absence. The feed position and other records stay outside this one-row publication.

The mounted normal-engine regression cleared the recovery panel and left the old empty list. Hidden Chrome confirmed that baseline while the ordinary series feed was held. At desktop and narrow touch widths, the final production build showed a count of one and the saved sermon as soon as the panel closed. The press used its one existing proof read and sent no Save. All 546 related tests, 196 tests including the architecture suite, TypeScript, scoped lint, production compilation and independent review passed.

After authorized release, check the active list count with a disposable series already holding the add. Keep the controlled timing tests on the emulator. Local evidence is in artifacts/dec02-series-recovery-project/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Share the queue read between recovery notice routes

The dashboard recovery notice now classifies all screen drafts and their form routes from one persisted request view. Initial discovery uses its existing read. Polling and action-time revalidation use the same helper, and an explicit decision still rechecks the exact saved action and account.

With two refused screen edits, the mounted regression was red on five full reads and green on two. Hidden Chrome reproduced that change in two successive refreshes of a 1,002-row local queue at desktop and narrow touch widths. Both original plans remained saved, both refused captures were retained, and the notice linked to a fixture sermon. All 631 scoped tests across the two runs, TypeScript, scoped lint, production build, visual inspection and independent review passed.

After authorized release, check that the dashboard recovery notice points to the correct screen for disposable retained edits. Use the emulator for injected refusals and request counts. Local evidence is in artifacts/dec02-screen-recovery-queue/README.md.

### BUG-20261202-settled-series-removal-still-offered · Offer the saved result of an already completed removal

A refused action for one item from one confirmed series can offer Keep the server version. A read-only transaction checks the saved source, the live member, the member's verified membership head and the current owner catalog version. The explicit choice repeats its proof. Newer observations, positive membership in another series, unresolved writes that can return series, and an incomplete acknowledgement leave the original edit for review.

A normal-engine regression was red with the proof available. Additional red tests covered an accepted reply containing another series and prepared series or member-deletion requests whose answers could still be in the delivery journal. On the compiled fix, the early proof and the press each used one HTTP read. Hidden Chrome confirmed both viewport sizes and the control where the sermon had already joined another series. The sermon remained in the library and no second Save was sent. All 1,306 final related tests, the architecture gate, TypeScript, scoped lint, local production compilation, visual inspection and independent review passed.

After authorized release, use an existing disposable retained removal with a verified current catalog and confirm that the choice clears only the retained action. Keep injected refusals on the local emulator. Local evidence is in artifacts/dec02-series-removal-proof/README.md.

### BUG-20261202-settled-series-removal-still-offered · Offer the saved result of an exact reorder

A refused reorder can offer Keep the server version when one authoritative read covers the entire ordered membership. The check requires the original series generation and the exact replay trace. A replaced item with the same row ID, a newer differing order or a relevant unresolved reply keeps the original edit available.

The normal-engine regression was red on the missing choice. Hidden Chrome showed the original path on the baseline and the direct action on the compiled fix at desktop and narrow touch widths. A differing control left the previous order and the original refused action. The successful choice used one proof read on display and one on the press, preserved the complete saved series, and sent no new Save. All 141 related tests, TypeScript, scoped lint, production compilation, visual inspection and independent review passed.

After authorized release, verify one disposable retained reorder whose saved order already matches. Keep controlled refusals on the local emulator. Local evidence is in artifacts/dec02-series-reorder-proof/README.md.

### BUG-20261202-settled-series-removal-still-offered · Offer the saved result of a move between two series

A refused move of one sermon or group from one confirmed series to another can offer Keep the server version. A single read-only transaction checks both saved series, the member and its verified location at the current catalog version. The explicit choice checks again and closes both original refusals in a single local transaction. A newer differing destination or a changed receipt keeps both refusals available.

The normal-engine regression was red. Hidden Chrome at 1,180 and 390 CSS pixels used the Sermons menu to capture a real two-series Save. Once another client saved the move, the fixed build showed the direct action. The saved source, destination and sermon were identical before and after the press. One initial proof read and one confirmation read covered both series. The control with the original membership kept the warning and the usual recovery actions. All 1,393 related and architecture tests, TypeScript, scoped lint, production compilation, visual inspection and independent review passed.

After authorized release, exercise a disposable retained move that is already saved in the chosen series. Verify the notice clears and check both series and the library. Keep controlled refusals on the local emulator. Evidence is in artifacts/dec02-series-move-proof/README.md.

### BUG-20261202-settled-series-removal-still-offered · Use the full captured order for an older reorder

An older refused reorder can offer Keep the server version if its whole saved order matches the same series generation. The engine compares the original capture with a full permutation of the opening members. The original request must contain exactly that projection, so additional text or an incompatible member keeps the ordinary recovery. The same capture check runs in the final native cancellation.

The temporary fixture created a stage through the real browser engine with the old format. Its native stage and request contained the complete order. On the baseline, the normal series detail still offered Open the change after another client saved the matching order. On the corrected build, desktop and touch Chrome showed the direct choice. It checked the server on display and on the press, left the saved series intact, and sent only the original Save. The control with a different order kept the warning. All 172 targeted and architecture tests, TypeScript, scoped lint, production compilation, independent review and visual inspection passed.

The screenshots also revealed that the detail page can display generic recovery notices about the same membership action below its dedicated notice. That separate problem is tracked in `BUG-20261202-series-membership-recovery-repeated-on-detail`. After authorized release, check one disposable older reorder with an exactly matching saved list. Keep controlled refusals on the local emulator. Evidence is in artifacts/dec02-series-legacy-reorder/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Use one request read for the dashboard recovery notice

The dashboard now shares one durable queue read between identifying recoverable drafts and finding where to open them. It reads the recovery journal and stored checkpoints first. Both parts use the same set of requests within that owner's engine generation. Pressing a recovery action still performs a fresh check and the engine validates the exact request before changing it.

An integration test failed with two complete request reads and passed with one. In hidden Chrome, two refused sermon-plan Saves and 1,000 unrelated requests produced 2,004 decoded rows per settled dashboard refresh on the baseline and 1,002 on the fixed build. The wide and touch layouts showed the warning and its link. Both drafts stayed available, both saved plans stayed intact, and Chrome sent only the original two requests. The wide fixed screenshot also captured a read warning on the unrelated Upcoming dates tile. Calendar behavior was outside this scenario. All 543 focused and architecture tests, TypeScript, scoped lint, local production compilation and independent review passed.

After authorized release, confirm that the dashboard opens the intended disposable sermon for review and that its original text is still available. Keep controlled refusals and seeded request volume on the emulator. Evidence is in artifacts/dec02-workspace-recovery-one-read/README.md. Separate startup delivery and support for old database indexes remain in the issue. A repeat with ordinary native request and identity keys confirmed two reads per settled refresh before the fix and one after it. Both Chrome runs preserved four real refused Saves with 1,000 unrelated requests in storage. The first probe used shortened keys for its synthetic rows. The follow-up evidence is in artifacts/dec02-workspace-recovery-one-read/correct-key-recheck.

### BUG-20261112-collection-open-rescans-whole-cache · Project closed drafts without repeatedly scanning unrelated requests

Closed draft recovery and closed editor settlement now order the durable queue once and reuse the requests for each document. The complete order is established before splitting by document, so each document sees the same order as the full queue, even when cancellations from different documents trade places. Each draft still verifies ownership and which requests it held.

In the regression, nine closed drafts performed 9,000 address checks of 1,000 unrelated requests. The fixed engine checked those addresses at most 1,000 times and returned all nine drafts. An independent test preserved a cancellation across document boundaries and left an acknowledgement from another owner unapplied. The browser exercised four refused plan Saves, with 1,000 unrelated requests also present, at 1,180 and 390 CSS pixels. It showed the draft panel, opened the indicated sermon, and retained the four drafts and previously saved paragraphs. The 705 related tests, 44 architecture checks, TypeScript, scoped lint, local production compilation, visual inspection and independent review passed.

After authorized release, check that the dashboard opens the indicated document for a disposable retained edit. Keep controlled refusals and queue-volume fixtures on the emulator. Evidence is in artifacts/dec02-recovery-projection-batch/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Publish one Groups view after replaying local answers

Groups now shares the request notification batch used by recovery. A list subscriber reads the latest view once after a synchronous replay, then accepts independent updates from the confirmed snapshot feed. Existing editor and journal subscriptions still receive individual results and account changes end pending work from the previous subscription.

The red native-adapter test published forty views after a replay of forty refusals. The fixed test published one view with all forty pending choices and the same confirmed group. The instrumented local Chrome build observed the actual view calculations on the Groups page. The original build gradually calculated views with one through forty requests and then received one more complete feed update. The fixed build calculated two complete views at desktop and touch widths. The group and visible warning stayed in place, no new command was sent, and the confirmed document was identical. All 470 related tests, TypeScript, scoped lint, visual inspection and independent source review passed.

After authorized release, return to Groups with a disposable retained action and check the saved group and its recovery notice. Keep seeded refusals and projection counters on the emulator. Evidence is in artifacts/dec02-collection-replay-publications/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Read the receipts named by a startup capture race

When startup waits for a fresh document and another Save is captured first, the native transaction supplies the competing receipt IDs. The shared follow-up for service-order and group-meeting recovery now reads the waiting IDs through the existing identity lookup. It keeps the full owner queue as a fallback if a receipt has no usable identity entry. Initial discovery and atomic capture still use their existing checks.

The two regression cases failed against the old behavior. The normal path now loads one request instead of 1,001. A simulated missing identity still finds the competing Save through the full read. All 246 related tests passed. The hidden Chrome trace captured the native IndexedDB transaction stopping on one competing Save. The first read after that stop returned 1,001 bodies on the old build and one on the corrected build. With enough time for both writes to settle, each build showed the same new name and the closed draft's step text after reopening. The count covers one lookup, and the different wait windows do not establish a timing improvement. TypeScript, production compilation and scoped lint passed with zero errors.

After authorized release, reopen a disposable service order with a retained step draft and an independently queued name change. Confirm that it shows both after the queue settles. The injected race and the 1,000 old rows stay on the isolated emulator. Evidence is in artifacts/dec03-startup-autosave-receipt/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Scope the service-order recovery admission to its collection

The native transaction checks the closed draft's exact proof and looks in the service-order queue for work on that order. An independently captured title Save still makes recovery wait. When that receipt settles, the engine saves the authored step text as its own action.

The red tests counted 1,001 bodies from the full queue in that transaction. Both passed after it reused the collection reader. The 294 related tests passed. Hidden Chrome measured one body for the same check, both with the current index and with a version-1 database created without indexes. The emulator confirmed the title and step text, and all three reopened screens matched pixel for pixel. TypeScript, production compilation and scoped lint passed with zero errors.

After authorized release, follow the service-order scenario above and confirm that a separately saved title and the restored step are both visible. Evidence is in artifacts/dec03-service-draft-admission/README.md.

The full gate on `d91c91f6e` passed 1,335 suites and 19,344 tests. Three suites and 31 tests were skipped. TypeScript and ESLint passed with zero errors. The sermon preparation fixture and the architecture guard passed in that revision.

### BUG-20261112-collection-open-rescans-whole-cache · Prepare a closed service field from its own queue

Preparing a retained service field with an empty predecessor now uses the service-order collection reader. A manual comparison or a capture with a pending dependency takes the existing full lookup path. The read runs before the atomic check described above.

The red regression read 1,000 other requests while preparing the step. After the fix all 260 related tests passed. Hidden Chrome read one instead of 1,001 when a title Save arrived before preparation. The old version-1 database without collection indexes also read one. The emulator saved the two fields independently and each reopened screen matched. TypeScript, production compilation and scoped lint passed with zero errors. Evidence is in artifacts/dec03-service-draft-preparation/README.md.

### BUG-20261112-collection-open-rescans-whole-cache · Begin service-only startup recovery with its own queue

When the startup scan finds service drafts or reserves alone, it reads the service-order queue to decide what to resume. Mixed drafts take the full queue path. The regular delivery pass handles requests that arrive while the recovery pass is starting.

The red regression read 1,000 refused note requests in the service recovery pass. The fixed test read zero and saved the draft. All 552 related tests passed. In hidden Chrome the aggregate before the fresh service read was 7,000 stored request bodies on the baseline and 6,000 on the indexed candidate. The old version-1 database without collection indexes was also able to restore the exact step. The three reopened screens matched, and the emulator advanced one revision in each run. TypeScript, production compilation and scoped lint passed with zero errors. Evidence is in artifacts/dec03-service-draft-discovery/README.md.

### BUG-20261113-generation-watermarks-never-collected · Recheck adding and removing service steps

In Heart matters → Conducting services → Edit, hidden Chrome added an empty step and separately confirmed removal of a different test step. Cancelling the removal first preserved the document. After returning to the list while delivery waited, both runs kept exactly one original request and its checkpoint. Acknowledgement cleared both records and the generation watermark. The reopened service displayed the expected steps and preserved the neighboring text and Scripture. The scenarios used the Web Locks path and isolated emulators.

The audited revision `0be8e99ad` passed 1,335 Jest suites and 19,346 tests, with 31 skipped. TypeScript, full lint and the production build ran successfully. Screenshots and native observations are in artifacts/dec03-service-step-retention/README.md.

### BUG-20261202-settled-series-removal-still-offered · Verify a move of several members from the same series

In Series → open the destination → Add Sermon, a refused Save can now offer Keep the server version when every selected member has already moved from the same confirmed source to the destination. The verification checks both series and every selected member at one catalog version in a read-only transaction. An explicit choice repeats the check and clears both local receipts together. A missing or differing member leaves the original edit available.

The normal-engine regression was red. All 1,305 related tests passed, including the unchanged single-member contract, an older server without the batch endpoint, an incomplete proof, and the selection limit. In hidden Chrome the prior build offered only Open the change even though it displayed both saved sermons. The corrected production-mode local build showed the direct choice at desktop and touch widths. Each run made one read request to offer the choice and one to confirm it, with no new Save or changes to either series or either sermon. The differing control left the recovery notice in place. TypeScript, production compilation, scoped lint, visual inspection, and independent review passed.

After authorized release, check a disposable series pair with two disposable sermons and verify that both rows stay in the destination after choosing the already saved version. Keep controlled refusals on the emulator. Evidence is in artifacts/dec03-series-move-two/README.md.

### BUG-20261202-settled-series-removal-still-offered · Verify a move from different source series

In Series → open the destination → Add Sermon, one selection can now be recognized as already saved when each selected sermon has moved out of its own confirmed source. One read-only transaction covers every participating series and every selected member at one catalog version. The browser refreshes its series queue once per proof. The explicit choice rechecks the complete result before clearing the three refused receipts. A missing copy, a newer saved answer that changes membership, or a proof too large for the response limit leaves the original action available.

The prior build displayed both sermons in the destination but offered only Open the change. The corrected build in hidden Chrome offered Keep the server version at desktop and touch widths. Both runs made one proof request to offer the choice and one on the press. They sent no new Save and left the three series and two sermon snapshots identical. When only the first sermon had moved, the recovery notice stayed. Regression tests reproduced the missing choice, repeated queue reads, and oversized response before the fixes. All 1,310 related tests, TypeScript, scoped lint, production compilation, visual inspection, and independent review passed.

After authorized release, check two disposable sermons from different source series on a disposable destination. Verify the destination shows both rows after choosing the already saved result, and each source no longer includes its moved row. Controlled refusals and the partial move stay on the local emulator. Evidence is in artifacts/dec03-series-move-multiple-origins/README.md.

### BUG-20261202-settled-series-removal-still-offered · Verify a move combined with an unassigned sermon

In Series → open the destination → Add Sermon, the picker can select one sermon from another series and one that has no series. The opening identifies which series need their saved copies checked. The catalog proof still has to include every selected sermon in the destination. The same explicit choice clears the local refusal when they are both already saved.

Both regression variants failed on `82eb80ac7` and passed with the existing shared proof. All 159 related tests passed. In hidden Chrome the prior build kept offering recovery even after both sermons were saved. The corrected production-mode build showed the direct choice at desktop and touch widths, kept the full saved copies and sent no new Save. When only the transferred sermon was saved, the notice stayed. Visual inspection, TypeScript, scoped lint and production compilation passed.

After authorized release, exercise a disposable pair of sermons with only one already in a series. Verify that both are in the destination after choosing the saved result. Controlled refusal stays on the emulator. Evidence is in artifacts/dec03-series-mixed-add/README.md.

### BUG-20261202-settled-series-removal-still-offered · Verify a removal after an independent series title save

In Series → open a series → Remove from Series, a first Save that changes only metadata on a separate series previously stopped the app from checking the already saved removal. The new check can proceed after that title Save is confirmed. A predecessor on a participating series, a membership change, or an earlier chain still requires the original recovery path.

The native reproduction failed before the fix. All 189 related tests, TypeScript, production compilation and independent review passed. Scoped lint reported zero errors. Hidden Chrome at desktop and touch widths offered Keep the server version after the browser received the refusal. One fresh proof read offered the choice and a second verified the press. The choice sent no new Save. The emulator kept the independent title and the sermon itself, and the sermon stayed out of the series.

After authorized release, use a disposable sermon and two disposable series to check that changing the title of one and removing the sermon from the other preserves both outcomes. Use a naturally occurring matching refusal for a production check of the button. Controlled refusals stay on the emulator. Evidence is in artifacts/dec03-removal-after-series-title/README.md.

### BUG-20261202-settled-series-removal-still-offered · Verify an already saved addition after renaming a separate series

In Series → open a series → Add Sermon, a separate pending title Save could prevent the app from checking a refused addition of a free sermon. Once that title Save has settled, the app can check the destination and the member through one catalog proof. It repeats the check when the person presses Keep the server version. The existing single-series path is used for simple additions without the earlier Save.

The native regression was red under the previous eligibility check. Seven suites passed 1,338 tests. Scoped lint reported zero errors. TypeScript, the production build and independent review passed for this arrival order. Hidden Chrome at desktop and touch widths resolved the matching refusal with two fresh reads and no new Save. In a third run, the emulator did not have the addition and the normal recovery remained. Both the title and material were preserved. The reverse arrival order and a momentarily older composition beneath the saved-result notice are tracked in BUGS.md.

After authorized release, use two disposable series and one unassigned sermon, rename one series and add the sermon to the other. Verify both changes after reopening. If a matching refusal occurs naturally, choose the saved version and check that the sermon appears once. Controlled refusals stay on the isolated emulator. Evidence is in artifacts/dec03-add-after-series-title/README.md.

### BUG-20261202-settled-series-removal-still-offered · Verify membership after a separate title arrives later

The Series screen can now confirm an already saved addition, removal or transfer when an independent series title reaches the server afterward. The server checks as many as four later entries in the same read-only catalog snapshot. Missing evidence, an unexpected membership or a longer gap leaves the original action available. The exact-version path makes no additional reads. The bounded path makes at most eight additional document reads.

All three server regressions were red on the previous version. Seven related suites passed 1,341 tests. Six tests passed again after a review finding about malformed removal evidence was fixed. TypeScript and the production build passed. Scoped lint reported zero errors. In hidden Chrome, add at desktop and phone widths and remove at desktop passed with the membership saved at catalog version 3 and the unrelated title at version 4. Each choice did two reads and sent no extra Save. An unsaved comparison still showed Open the change. The exact server regression and the existing engine tests cover transfer.

After authorized release, use two disposable series and two devices. Confirm membership on the first device and rename the other series on the second. Verify both persisted outcomes after reopening. For a naturally matching refusal, check the saved-version choice. Controlled refusals stay on the local emulator. Evidence is in artifacts/dec03-series-proof-after-title/README.md.

## BUG-20261209-subpoint-drop-races-parent-removal

In Sermons → open a sermon → Structure, a move started from an older view now checks both parent points and the sub-point in the draft it is about to change. If a parent has been removed, that point stays deleted and the sub-point keeps its current place. This also applies when the board has no saved version with which to sign the move.

The writer regressions reproduced the receiving point coming back in signed and unsigned moves. A third test reproduced the original point coming back after the sub-point had already moved out. All three pass with the guard. In hidden Chrome, a normal move kept its linked thought. With a signed move held before delivery, a second session for the same user deleted the receiving point. The delayed move returned a comparison, and a reopened copy showed that the deletion and the original thought link were intact. The simultaneous success message and version question on the first screen remain tracked under `BUG-20261207-subpoint-move-command-edges`. Reviewed the comparison and saved outline visually. The 1,015 related tests and the separate full-engine delay regression passed, along with TypeScript, the production build, scoped ESLint and independent review. Evidence is under `artifacts/dec09-subpoint-removal/`.

After authorized deployment, move a sub-point with a linked thought to another point in a disposable sermon, reopen and check both. Use two emulator sessions with a controlled request delay to verify the removal case.

## BUG-20261207-subpoint-move-command-edges (case 1)

In Sermons → open a sermon → Structure → Move on a sub-point, identical names in the list of destinations now show the ordinal suffixes already used for points. Long titles retain their full text.

The component regression and baseline Chrome showed two identical buttons. The corrected dialog displayed distinct labels in English and Russian. Choosing the first placed the sub-point between the two examples. Choosing the second placed it after both. Reopening showed each selected location, and the linked thought followed the sub-point. The neighbors retained their stored positions. Visually checked the menus and the reopened outline. The 291 related tests, TypeScript, production build and scoped ESLint passed. Evidence is under `artifacts/dec09-duplicate-subpoint/`.

After authorized deployment, choose each of the two numbered destinations in a disposable sermon with two identical sub-point titles. Reopen the sermon to verify the selected location and the linked thought.

## BUG-20261207-subpoint-move-command-edges (case 5)

In Sermons → open a sermon → Structure → Move a sub-point, the local save makes the move visible and offers Undo while the server reply is pending. The success notice follows confirmation of the chosen position. A refused move leaves the usual comparison. A more recent position already saved on the device takes priority over a delayed notice, even if another edit is still being saved.

The original two-session browser run showed a success notice and a comparison together after the destination point was deleted. The saved document retained the sub-point and its thought at the source. Three real-page regressions went from red to green and cover acceptance, refusal, and a late answer after promoting the same sub-point. The 174 related tests, translation coverage, TypeScript and the production build passed. Repository ESLint reported zero errors and 424 warnings, including one new complexity warning in the sub-point command. Independent review checked that the latest locally saved outline remains known during another write and that an immediate acknowledgement can still show success.

In hidden Chrome on isolated emulators, an ordinary move confirmed its new parent. A delayed write showed the pending notice with Undo. When the other session removed the destination, the existing comparison appeared and the pending notice cleared. Reopening the saved sermon confirmed the original sub-point and thought. Undo pressed before the reply was saved after the forward move and restored both. Promoting the sub-point before that late reply retained the promoted point and its thought. Only the promotion notice remained. Visually checked all four paths on local production builds. Evidence is under `artifacts/dec09-subpoint-feedback/`.

After authorized deployment, move a sub-point with a linked thought in one disposable sermon, press Undo and reopen. Check the location of both items. Replay the deliberate delays and destination deletion on the isolated emulator.

## Cross-device checks in December

### Main intake through 00dd41161 and the shared outline mover

The classic sermon sidebar and Structure now use the same move commands. The integration retains recording guards, deferred Undo, the device receipt for a sub-point, and the sidebar's own queue for typed words. The writer that owns the latest request restores its rows. A delayed refusal of an older gap used to reset a newer move in the sidebar. Its regression failed with the later point missing and passed after the change.

For BUG-20261207-subpoint-move-command-edges case 2, the gap, move and nesting use the displayed order of the affected siblings. In hidden Chrome a plan stored as Third, First, Second displayed First, Second, Third. Moving First after Second issued one command. The reopened plan and emulator both held Second, First, Third at positions 2000, 2500 and 3000. The tests caught the original ordering discrepancy. The initial browser run did not establish the pointer's gap and is excluded as a failing control. The dialog, Undo and legacy queued moves remain in the tracker.

On the final local production build a newer order arriving during a drag either closed the gap with a single warning or preserved both independent moves. Escape wrote nothing. A rejected rename and addition each kept the words, saved once on explicit retry and survived reopening. Cancelling a rejected title kept it out of a later save. The sermon list fit 390, 768 and 1260 CSS pixels. Screenshots were inspected. The older overlapping rejection is covered in Jest. The separate device refusal followed by automatic retry (BUG-20261207-thought-move-half-refused-rolls-the-screen-back-only) remains open.

The 769 scoped tests and 10 translation checks passed. TypeScript and the production build passed. Scoped ESLint reported 13 warnings and zero errors. Disposable Auth and Firestore emulators only. Sampled Next.js memory reached 0.274 GiB and all seven ports closed. Evidence for frontend tree 48cc881f4 is in artifacts/dec12-main-intake. The whole-branch suite remains due before handoff.

After an authorized rollout, move one point and one sub-point in a disposable sermon. Reopen it in both views and check the order, names and Undo. Keep deliberate storage failures on the emulator.

### Offline edits of a new document

`BUG-20261203-own-chain-conflict-remains-outside-council-fields`, 2026-12-12. Consecutive edits now identify the previous request even when the response creating the document arrives during typing. A city change stays scoped to the same church. The council outcome keeps its original queue across the creation response.

On `12ab7ddff`, 38 of 136 scenarios failed, plus 8 of 14 additional sermon and template subpoint cases. All 150 passed with the fix, along with 1,865 adjacent tests. These include both answers to a second device changing a field. Matching title values across devices, council section type and service steps are separate work.

In headless Chrome with local Auth and Firestore emulators, create a sermon offline, add a point and rename it twelve times with Enter. The old server stopped at “Welcome 10” and the page asked which version to keep. With the fix, all 13 submitted commands were acknowledged. The server and reloaded structure both showed “Welcome 12”. Local evidence is in `artifacts/dec12-row-creation` in the October 15 bug case.

Release check: verify the published revision. Repeat the offline sequence only with disposable data on an isolated account. A public health check alone cannot verify offline persistence.

### Subpoint placement after an edit on another device

`BUG-20261207-subpoint-move-command-edges`, case 4, 2026-12-12. A delayed move could push a newly added first row to the end, even when the delayed move lost by action time. The server now undoes the gesture in its author's copy, restores the original positions only for matching sibling lists, merges the words, then places winning moves using displayed neighbours. Equal or uncertain action times still use the existing comparison path.

The two late-arrival cases, two reversed-storage cases and two winning-placement cases failed before the fixes. All passed in the 1,222-test run. Of 12,000 generated histories, 2,742 ended with an accepted late command and 8,477 with a comparison. No accepted case lost a row or its edited words, reversed unaffected neighbours or placed a winner on the wrong side. Twelve exhausted numeric gaps still shifted heights and were investigated separately.

Headless Chrome on local emulators showed the wrong first row before the fix. The losing move, winning move and mixed storage orders now survive reload with the server and board in agreement. Evidence is in `artifacts/dec12-subpoint-order`. For release, check the published revision and repeat the two-device workflow only in an isolated account.

### Duplicate names in the subpoint move dialog

`BUG-20261207-subpoint-move-command-edges`, case 2, 2026-12-12. The first displayed “Example” used to be number 2 when the database array was reversed. Full labels and shortened spoken labels now follow the same order as the board and still skip a number already taken by a literal title. Two regressions turned green in a 42-test utility run.

In headless Chrome on the local emulators the first and second choices placed the moved row after the corresponding “Example”. Undo restored both lists and their positions after reload. Evidence is in `artifacts/dec12-gap-names`. Release verification should use a disposable reversed list. Older commands queued by a previous app version remain a separate compatibility concern.

### Moving into an exhausted numeric gap

`BUG-20261207-subpoint-move-command-edges`, case 3, 2026-12-12. When two distinct adjacent positions have no representable midpoint, the menu and drag preview skip that gap. A server replay encountering such a gap asks for comparison. A valid preferred height for Undo still takes precedence. The existing repair for already equal positions is unchanged.

The menu and drag cases failed first, then all 97 tests in the two suites passed. Repeating the 12,000 generated histories gave 2,736 accepted late commands and 8,483 comparisons. No accepted history shifted a neighbouring height. The rest had no late move to send.

In headless Chrome on local emulators a position of 1000.0000000000001 used to become 3000. The unsafe choice is now absent. Moving to the next available gap leaves both positions intact and Undo survives reload. See `artifacts/dec12-gap-names`. Release checks can repeat that fixture on a disposable account.

### Reordering a document created offline

`BUG-20261212-new-document-moves`, 2026-12-12. A single offline council reorder asked which version to keep on reconnect. A queued move can now name the acknowledged revision if this device wrote all revisions since the gesture’s opening version and the rows match the order the user moved from. This reuses the queue's own revision history for councils, groups, plan templates and sermon plans.

Initially 32 of 40 tests failed. Three additional cases still failed when adding a row and moving it in an existing document. The broader rule passed all 44 and 234 adjacent tests, including checks with an intervening second device. In headless Chrome on emulators, create a council offline, add three sections, choose Order and move the first section down. The old command named revision 0 and got a conflict. The new command named revision 4 and received the fifth acknowledgement. Reload showed the chosen order. A new sermon on the structure page submitted ordinary outline changes and passed on both versions. Its signed-command coverage is from the engine tests. On an existing council, adding a third section offline and immediately moving it up used to trigger another comparison. Both updates were acknowledged and the chosen order survived a reload. A separate “This saved generation is already complete” message and an older recovery copy remain tracked in `BUG-20261212-council-second-section-generation-complete`. See `artifacts/dec12-council-order` and `artifacts/dec12-council-rows`. The same council steps are the release check on an isolated account.

### Moving a subpoint while the board still shows the previous save

`BUG-20261207-subpoint-move-command-edges`, case 8, 2026-12-12. While the board stays still during recording, the server can acknowledge a change the person has just made. The next move can use that reply when this opening witnessed every intervening revision as its own and the visible source, destination and neighbours still match. A revision from a second device breaks that proof.

Two of four new tests failed before the fix. All 45 targeted tests passed after it, including an edit from the phone followed by another local edit. In headless Chrome on the emulators, start recording in the introduction, promote “More grace” to a point, wait for the reply, then move “Question” between “A gift” and “Gratitude” under “Grace”. Previously the second command cited revision 1 and prompted for a choice. Both saves now succeed and reopening shows the new point and the chosen order. The unfinished recording stayed available. Evidence in `artifacts/dec12-held-board`. Repeat on an isolated account for release acceptance. The local test used synthetic sound and did not check external transcription.

### Saving a new row and its first words together

`BUG-20261212-council-second-section-generation-complete`, 2026-12-12. In Heart matters → Brothers’ council, create an undated council, then add, name and finish two sections in quick succession. The first addition already contained its title, but a second autosave for the same edit blocked the next section until reload. Local saves now remember the exact row edits included with an addition. Acknowledgement retires only those edits. No extra field action is sent to the server.

All nine new tests failed before the change. After it 839 tests passed, including group blocks, sermon points, subpoints, thoughts, a later choice of identical words and reopening offline. In headless Chrome on Auth and Firestore emulators the council and two sections received three acknowledgements. Both titles were on the server before reload. On an existing council, add a third section offline, move it up and reconnect. Both writes succeeded. Reopening showed the chosen order without the old draft notice. A council created and reordered entirely offline also reopened correctly. Evidence in `artifacts/dec12-council-rows/after`. Repeat on an isolated account for release acceptance.

### Moving beside one remaining neighbour

`BUG-20261212-subpoint-move-one-neighbour-left` and case 4 of `BUG-20261207-subpoint-move-command-edges`, 2026-12-12. On a laptop offline, move a subpoint between two others. On the phone move one neighbour to another point. When the signed history confirms which neighbour left, the server can place the subpoint on the chosen side of the remaining neighbour. The original opening and destination are checked before replay. If both neighbours left or the remaining one also moved, a guess could overwrite the user's choice.

Six of ten tests failed before the fix. All 50 targeted tests passed after it. A separate run of 12,000 seeds detected no lost words or unexpected shifts of unrelated rows. In two headless Chrome profiles on local emulators, a version question previously interrupted delivery. With either neighbour moved away, both screens now reopen in the chosen order. See `artifacts/dec12-remaining-neighbour`. Repeat both directions on an isolated release account.

### Replaying a queued move from an older application

`BUG-20261207-subpoint-move-command-edges`, case 2, 2026-12-12. An older client could name the starting neighbours in storage order even when the screen sorted the subpoints by position. The compatibility check requires exactly one move, matching starting neighbours in storage and an exact match between the entire proposed outline and a replay in display order. A mixed edit or an unverifiable move cannot take this shortcut.

Four out of eight compatibility checks failed before the fix. All eight passed afterwards, along with the 58 targeted tests. On local emulators an older command delivered after a move on the phone triggered a question in both time orders. Now the later action wins. Chrome showed the subpoint in the conclusion for the older queued action and between the chosen neighbours for the newer one. The commands were synthetic. This does not establish that such a queue exists on an owner's device. See `artifacts/dec12-stored-neighbours`. Repeat with a disposable sermon on an isolated deployment.

### Checking the service the user chose to delete

`BUG-20261203-service-delete-erases-words-written-during-the-question`, 2026-12-12. Open a service for editing and ask to delete it. The confirmation keeps the words the person saw. If a new version arrives, the existing Delete operation now requires a new decision on that content. Moving a card in the service list alone does not change the service. The server still checks the actual deletion against newer writes. A completed deletion can navigate to the list only from the editor that asked for it.

Four regression cases failed before the content check. All 228 tests in five suites passed after it. A separate late-navigation test failed and then passed, followed by 13 and 19 passing checks. In two headless Chrome profiles on local emulators, the old confirmation deleted an added paragraph. The new dialog displayed the paragraph, picked up a second change, and kept it after “Keep it” and a reload. A fresh explicit deletion returned to the list. Leaving for the dashboard with storage delayed used to pull the user back to the list. It now stays on the dashboard. See `artifacts/dec12-service-delete` and `artifacts/dec12-service-delete-nav`. Use two disposable copies on an isolated deployment to verify the two paths. Offline deletion remains unavailable.

### Ordering repeated words and long queues

2026-12-12 · BUG-20261204-equal-words-rule-asks-about-own-later-edit, BUG-20261204-proof-eviction-asks-about-own-words, part of BUG-20261204-equal-value-is-taken-for-the-same-action-outside-row-text.

- Equal text with uncertain order gives neither writer authority over the other. Keep the range of possible latest times so an edit later than both can proceed. Keep a compact last operation identity when a full row proof makes room for others. A stale writer cannot acquire that identity by copying the words. A missing history for a near-limit document still requires review.
- Red and green checks covered timed and untimed writes, identical repeats, unseen changes and a return to the first of 36 rows. The independent stress run covered 715 histories. Five cases with two devices and more than 32 other thoughts still prompted unnecessarily. They remain tracked. Both hard-question paths have separate checks for stale continuations.
- Local production build, synthetic Firestore and Auth. On the original server the council queue asked on write 34. With the fix all 36 writes were acknowledged. In two hidden Chrome profiles, both changed the same topic to “Ask the team” at the same injected time, then one edited it to “Call on Monday” 65 seconds later. All three writes were acknowledged. Inspected the reopened topic on both screens. No production account or device used. Evidence in the local case under dec12-row-history and full-board/sameCouncil.

### Moving a subpoint after an independent addition or removal

2026-12-12 · BUG-20261207-subpoint-move-command-edges, case 4.

Compare the relative order of surviving unsigned rows. Keep the removal of a row in its own history so its return cannot silently authorize a stale gesture. The partner's focused run had 51 failures in 101 cases before the change and none after. Rechecked both new and adjacent suites in the combined candidate.

Local hidden Chrome with emulated accounts. Offline, moved “A conclusion” to immediately after “Opening picture”. Sent another device's edit through the command endpoint, once adding a separate row and once removing a different row. The previous server asked both times. The new server acknowledged both moves. Inspected both reopened lists and checked stored order, including the added and removed rows. Evidence in dec12-queue-series, before/after otherRows. Older unsigned queues and first-generation saves remain separately deferred.

### 2026-12-12 — Recheck a settled membership across repeated catalog edits (BUG-20261202-settled-series-removal-still-offered)

- Three failing server histories (addition, removal and transfer with ten intervening renames) now pass. Five related suites passed 1,328 tests. A separate boundary run verifies coverage of eight distinct series and refusal at nine. Corrupt, mismatched and legacy heads cannot supply missing evidence.
- The existing catalog head records the last version of each of up to eight recently touched series. Short intervals still require the existing change pointers. Longer intervals can now read relevant current documents, two in the rename scenario. The maximum remains eight extra reads per check, with no additional writes.
- Hidden Chrome with local emulators, simulated initial refusal. After the same removal on a second device and ten renames, the panel offered a checked dismissal instead of only reopening the change. Dismissal rechecked membership and survived reload. Moving the sermon into a third series prevented dismissal and preserved that membership. The resulting panel label is covered separately.
- Production check after rollout: confirm the release version publicly. Exercise the rename and third-series cases on the emulators, never against live account data. Evidence in the local case under `dec12-queue-series/series`.

### 2026-12-12 — Hide a saved title only when the reopened editor continues the same queue (BUG-20261204-council-reopened-queue-shows-superseded-title)

- Red on the previous engine in three council and two group scenarios. Three additional direct-rule checks needed the new helper name. All are green in the 335-test run. New unsubmitted words, separate branches, mismatched accounts and refused saves must remain recoverable.
- Hidden Chrome, local emulators, council section title. Saved while offline, reloaded, renamed, reloaded again, and reconnected. Before the fix the prior title was offered twice. Afterward there was no duplicate on either reopening, both requests were acknowledged and the server retained the final title. Slow or failed local journal reads remain a separate case.
- Local evidence in `dec12-queue-series/{before,after,proof}`. Production verification uses the public version and repeats the offline scenario only on the matching local build.

### 2026-12-13 — Order edits made while a new document is still waiting for its first acknowledgement (BUG-20261204-council-topic-kind-older-edit-overwrites-later-one)

- A council can start empty. Its first section can be a second pending save. Preserve the action times of the fields changed in that queue. For a type switch alone, retain the identity of the queue that added the section while its result is untouched. A reopened editor must have received the exact pending predecessor in the same generation. Changing or clearing a decision does not inherit this permission.
- New document command checks went from 52 failures to 79 passes. The additional empty-council checks reproduced the type conflict and a separate conflict after reopening. Five regressions passed, including the later laptop edit, later phone edit, missing time and cleared result. The combined focused pass covered 105 cases. The larger document and hook run passed 1,129 tests in 12 suites and 22 snapshots.
- Local Chromium with Auth and Firestore emulators. Created an empty council offline, added a section and switched its type twice. With a provably later phone action, the fourth response changed from conflict to acknowledgement. After reload the section was an announcement. With no trustworthy time both choices appeared and taking the saved version survived reload. Without a second device, reloading offline and switching once more changed from four acknowledgements plus a question to five acknowledgements. Checked the final section and heading visually.
- Release check with a disposable council. Reopen a queued section, change its type, reconnect and verify the last type without a question about one's own action. The separate service step fields still need coverage.

### 2026-12-13 — Sign a subpoint move queued during the first save (BUG-20261207-subpoint-move-command-edges, case 6)

- A legacy sermon can start without a generation. Moving a subpoint while a rename was still in flight lost the basis for ordering the later phone move. Use the acknowledged generation only for a continuous chain of this device's own saves with matching placement. Five cases failed first and both final suites passed all 20 checks.
- On local Firestore and Auth emulators in Chrome the old build kept Who can help? under Grace after the later phone move. I inspected three reopened boards on the integrated build. The later phone move placed it and both thoughts under Faith and hope. Without reliable timing the stored placement remained available for review. Two moves before the response preserved their sequence.
- Case 7 remains limited to commands prepared by a previous app version. In ten historical simulations, eight continued and two requested review where the order was unproven. None reproduced the reported invalid-argument refusal. Already prepared operations were left intact. Earlier verified cases cover duplicate labels, old neighbour order, numeric gaps, later edits, acknowledgement and stale board views.

### 2026-12-13 — Avoid repeated collection of offline saves (BUG-20261213-long-offline-queue-reread-on-every-write)

Reproduced four failing queue checks, then 13/13 green. Checking a predecessor's key passed 31 tests after a red check for reading entire documents. Closing the next thought also used to scan the queue even when a dependent save already held the previous request. The linked-form test failed with four scans in five edits. Reference transfers now stay inside their write transaction. The collector checks again after rollback, releases, an owner switch and at a bounded interval. An active predecessor still needs its cancellation state.

In headless Chrome with local Auth and Firestore, a 40-thought sermon with 12 offline edits and a separate unresolved comparison went from 12 complete request scans during writes to zero. Local values read during those edits fell from 2,231 to 1,589. The second run, with every thought already assigned, also had zero such scans. All 12 edits arrived once in each run and the previous question remained. The screen and stored order agreed after restart. These are IndexedDB counts. Delivery still read 2,179 values versus 2,180 before. A separate nine-save note also retained every word. The remaining cost stays in BUGS.md. Local evidence in the October 15 case under `artifacts/dec13-offline-and-plan/queue`.

### 2026-12-13 — Keep each saved outline answer visible until settled (BUG-20261207-kept-plan-question-several-copies-tabs-refused-storage)

The page provider could hide the second copy when an answer started automatically. An unsuccessful removal allowed the same answer to run again. A single owner now handles matching pending copies, while distinct questions remain selectable. The page reports long waits and work in another tab. Without Web Locks a previously selected answer needs an explicit Save. A failed removal retains a receipt tied to that exact copy. A later edit at the same address can still be submitted.

Regression checks failed on the hidden question, both refused-removal paths and a leftover receipt. The combined final run passed 626 tests. Reviewed two hidden Chrome tabs on local emulators. Three stored copies resulted in two distinct commands and revisions 2 and 3. The shared delivery queue repeated HTTP delivery with the same identifiers. No second application occurred. Reload did not replay the decisions. Without Web Locks the two tabs sent nothing until Save, then one command. Replacing a blocked copy left the new wording on the server and zero old receipts. If both deletion and every write fail, the visible warning and protection are limited to the open page. See `dec13-offline-and-plan/answer` in the October 15 case.

### 2026-12-13 — Follow the time of edits across the preacher's devices (BUG-20261016-engine-asks-instead-of-chronology)

The sermon passage had an extra restriction that discarded timing evidence as soon as someone added words to a reference. Use the field's existing chronology and keep the displaced words in history. Carry the same evidence through offline sequences that return an edit to its opening value. Coverage includes Scripture lists, theme order, moving the same card twice, analysis and independent changes in a queue. The field inventory distinguishes remaining questions from proved ordering. It records separate follow-ups for different cards, plan text, custom topics, previous positions and basis references.

In the local case `dec13-editor-and-actions`, the focused ordering, return and duration tests failed 32 of 50 on 70365e4f0 and passed 50/50 together. On the Auth and Firestore emulators, two commands with measured times arrived in each order. Hidden Chrome showed the later passage and explanation in Edit Sermon. The history endpoint contained the earlier words and their replacement. Overlapping intervals returned a conflict. The existing visibility setting for history stayed off. See `runs/f-orders-from-e-red.log`, `runs/f-orders-from-e-green.log` and `after-y/verseHistoryServer`. Physical devices and authenticated production were outside this check.

### 2026-12-13 — Return a field to its original words beside a pending choice (BUG-20261016-engine-asks-instead-of-chronology)

A value that matches the opening may still be the last thing the preacher deliberately typed. Carry that action through an answer about a different field. The original reproductions affected note text and title, council sections and group blocks.

The combined red and green ordering runs are in `dec13-editor-and-actions/runs/f-orders-from-e-red.log` and `dec13-editor-and-actions/runs/f-orders-from-e-green.log`. In Chrome on local emulators, the laptop changed duration, rewrote the content, titled the step and returned the content to its opening words. The phone changed duration and content. Without a measured order, taking the phone's 78 minutes left a second choice about the words. Each answer survived reload with the independent step title. See `after-aa/groupReturnKeep` and `after-aa/groupReturnSaved`.

### 2026-12-13 — Show both meeting durations when the same save also includes text (BUG-20261016-engine-asks-instead-of-chronology)

The comparison previously disappeared whenever the request changed another field of the group as well. Use the existing single-field conflict and keep independent changes. A fixed example and generated histories exercise mixed saves.

On the emulator the old group page asked for a choice without either number. Hidden Chrome on the new build showed 61 and 78 minutes. Taking 78 kept the laptop's block content after reload. See `dec13-editor-and-actions`, the failing and passing `groupDurationBody` runs on after-x and after-y and the focused tests in `runs/f-orders-from-e-red.log` and `runs/f-orders-from-e-green.log`.

### 2026-12-13 — Keep the Markdown of untouched blocks (BUG-20261114-editor-drops-unshown-markdown-on-edit)

Track the Markdown source by document and block throughout editor transactions. An earlier source with the same visible words must never supply the formatting of the current document. This covers external replacements, moving identical blocks, undo, appending text, images and markup the rich view cannot fully display.

In `dec13-editor-and-actions` the isolated red run failed 73 of 89 cases, then passed 89/89. Two independent probes that used to bring back hidden HTML now pass with the control. In Chrome on local emulators the note kept references, links, footnotes, a details element, a task list and a comment byte-for-byte through an edit elsewhere, undo, Cyrillic IME input and reopen. See `after-u/richKitchen` and `after-y/richLinksIME`. A separate same-block probe found six differences in seven examples, including actual lost attributes. That issue stays open.

### 2026-12-13 — Preserve the last edit when the other device removed a row (BUG-20261016-engine-asks-instead-of-chronology)

A saved reply could offer to overwrite a missing row and the confirmation promised to discard words that actually remained available. Identify edited rows still in the local draft, including pending saves, and keep their latest words as a separate recovery after accepting the stored version. If another thought already has that id, opening the saved words adds a distinct thought outside the plan. A point nested in a section is not a deleted list row.

The first emulator run showed an actionable Keep button for a missing row. A later candidate overwrote a replacement on recovery and misclassified two outline choices. The new tests failed for both replacement histories, three unrelated conflicts and four confirmations. The 32 checks then passed. In local Chrome, `after-aa/goneRestoredCard` and `after-aa/replacedRestored` verified two laptop edits, phone removal or replacement, a truthful confirmation, preview, explicit restore, server contents and reload with the other thought intact. See `dec13-editor-and-actions`. No former placement is inferred. Device clocks cannot make a missing row a safe write target.

### 2026-12-13 — Apply two point moves from the same opening in action order (BUG-20261205-structure-point-reorder-merge-silent)

Two moves could silently put the earlier point first or offer a stale neighbour when the requested place had changed. Reconstruct the two moves only from a verified opening. Preserve the live titles and notes. A continuous side can still identify the exact interior gap beside a restored point. A replacement at an edge cannot establish an anchor by itself. Ambiguous results stay open for a decision.

Before the change 25 of the 39 focused cases failed. All 39 passed after it, including the permanent 720-pair delivery check. A prior candidate regressed placementSiblingWords. Its original assertion and two new cases now pass. Independent review also passed 98 checks. Four red Chrome runs and the corrected runs on local emulators cover two moves to the beginning, a departed neighbour, moves across sections, both delivery orders of a pair that move one another's neighbours, both answers when order was unknown, updated titles, five notes and reload. See `dec13-editor-and-actions/proof`, `dec13-editor-and-actions/runs/column-f-red.log` and `dec13-editor-and-actions/runs/column-f-green.log`. Longer intertwined queues and old evidence remain under review.

### 2026-12-13 — Count only additional series reads (BUG-20261202-settled-series-removal-still-offered)

A renamed removal source is already part of the transaction. Retain one more catalog entry for that source and count at most eight other documents. Keep the question on a gap, a changed assignment or insufficient history. Two failing cases (source first and last) became green in a 38-test run. Chrome on the emulator reproduced the extra question and verified the explicit confirmation and reopening, nine other changes, and a membership change during the check. No write was needed to confirm a match. See the local case under `dec13-editor-and-actions/proof/series`.

### 2026-12-13 — Order single passages and chains as one choice (BUG-20261016-engine-asks-instead-of-chronology)

The same place can be written as one passage or a chain. Use one timed field for either shape. Preserve the observed order of theme groups and bases and keep an unknown order open for review. The combined action checks with sermon notes and queued answers went from 33 failures to 99 passes. Two timed requests against the local app changed a chain to a single passage and to a newer chain. Chrome showed John 1 and John 5 together after the delayed single passage and after reload. See `dec13-editor-and-actions/proof/after-ac/occasionOrder`.

### 2026-12-13 — Follow sketch words and outline reminders through delayed saves (BUG-20261016-engine-asks-instead-of-chronology)

Record the actual words, the row identity and the moment of the edit for a sketch and both levels of older outline reminders. Keep earlier words in history, and recheck older queued forms without inventing a timestamp. The combined red/green run covers earlier and later arrivals, unknown clocks, an older page and saves behind either answer. In Chrome, editing the sketch in Scratch emitted the timed command. An older edit delivered afterwards was acknowledged and the later words survived reopening. See `dec13-editor-and-actions/proof/after-ac/sketchHand`. Independent fragment changes merge, but a later re-mark of the same fragment still needs its own chronology and is tracked separately.

### 2026-12-13 — Exercise waiting saves across document types (BUG-20261016-engine-asks-instead-of-chronology)

Keep the reproducible answer sequences in the regular suite, including edits after a sketch, a deleted thought and a deleted council section. Additional random exploration and single-history replay are opt-in diagnostics. The fixed examples are in the 99 passing focused cases, with no expected failures. The combined emulator build also exercised the sketch and date recovery screens. See `dec13-editor-and-actions/runs/check-35-36-integration-green.log`.

### 2026-12-13 — Keep compatible card moves under one point (BUG-20261213-two-cards-moves-ask)

Match the two board aliases and the exact old order, card identities, section and action times. Project just the slots in that point. A newer gesture can already leave the entire intended order in place. Accept that result without requiring a second visible change. Other rows and newer words remain untouched.

Four initial failures, four more boundary cases, and two failing properties in the follow-up sweep. The final sweep passed all 12 checks. Of 320 timed pairs tested in both delivery orders, 182 agreed without a question, 138 asked both ways and none asked in only one direction (previously 30). The sweep also covers missing and overlapping times. Chrome drag and drop on the emulator confirmed both deliveries, separate destinations, three preserved phone edits, and a retained question for unresolved choices. For the follow-up, moving A after B and then B after C now reopens as ACBDE either way. Evidence is in `dec13-editor-and-actions/proof/cards` and `runs/moving`.

### 2026-12-13 — Preserve a block around one local edit (BUG-20261114-editor-drops-unshown-markdown-on-edit)

Locate the changed part in the original block, keep the surrounding source and retain a candidate only if parsing produces the requested node. Preserve leading definitions. The original writer failed 23 of 32 checks and six of seven independent examples. Both sets passed on this build. Chrome on the emulator reproduced the loss of a title and a reference-style link. Inspected stored source after typing, undo, editing the label, Russian input and reopening. The remaining cases of changing marks or typing on both sides were reproduced separately. See `dec13-editor-and-actions/proof/after-ac`.

### 2026-12-13 — Keep surrounding source when styling or editing several words (BUG-20261114-editor-drops-unshown-markdown-on-edit)

Use the existing bounded sequence alignment for changes between the two serializer outputs. Project only runs anchored to visible text, retaining gaps with unrecognized markup. Reparse before accepting the candidate. Match text and source offsets in UTF-16 units, including after emoji. The dedicated inline module keeps this work out of document tracking.

Five formatting or separated-edit regressions and three emoji cases failed before the corresponding change. All 143 editor checks passed. In Chrome a paragraph with an abbreviation title and a reference link previously lost both forms after bold or two spaced edits. Compared the stored source and the reopened page for both changes. The first bold shortcut run produced no command. Rechecking the actual selected word, resulting strong element and saved markup confirmed the change. This does not cover arbitrary structural replacements. See `dec13-editor-and-actions/proof/after-ad` and `proof/after-ae`.

### 2026-12-13 — Refuse to infer a missing member from damaged rows (BUG-20261202-settled-series-removal-still-offered)

Check the complete membership representation before confirming absence. Do not use display fallbacks as membership evidence. Keep the supported older list of sermon IDs, rejecting damaged, duplicate or contradictory identities. Five failures and a separate missing-list failure preceded the change. Seven focused checks and 38 related checks passed. In Chrome on the emulator, missing identifiers and a missing pair of lists kept the question. The old ID list could be verified, explicitly accepted and reopened. All three temporary fixtures were restored and reread. See `dec13-editor-and-actions/proof/series`.

### 2026-12-13 — Distribute long verification suites and test both placement outcomes (BUG-20261205-structure-point-reorder-merge-silent)

Split the long suites using the same case matrices. Check storage and server activity on every turn and sample the expensive pending copies when activity changes or at a regular interval. Keep the original quiet window. The first combined pass revealed five tests waiting for a choice after two placements that now converge on the same order. Returning the server to its earlier behavior reproduced the old question. The comparison fixture now places the same point in two distinct destinations with no clock. Two additional cases protect both deliveries of the converging gestures. All seven focused tests passed. The diagnostic replays remain opt-in. See `dec13-editor-and-actions/runs/moving`.

### 2026-12-13 — Resume delivery after an answer when an earlier edit already matches (BUG-20261016-engine-asks-instead-of-chronology)

A saved revision and the other fields brought into a draft after the first acknowledgement are not additional unsaved input. Require each difference to agree with the confirmed document. For a plan cell, check the offered saved text and reserve the next generation for a separate draft change left after a partial save. On the combined base, 11 tests failed in three suites before the change. All 59 passed afterwards.

Chrome on the emulator reproduced a blocked Keep on the sermon title. Both choices preserved a changed verse after reload, including the explicit discard confirmation on a 390 px viewport. On the plan page, two offline saves of a point followed by the phone saving the first version offered the two texts. Both choices retained the requested words after reopening. The simultaneous draft remainder is covered at the session boundary. See `dec13-editor-and-actions/runs/equal`, `proof/after-ad` and `proof/after-ae`.

### 2026-12-13 — Use the displayed order of sermon subpoints (BUG-20261207-subpoint-move-command-edges)

A subpoint added in Scratch and one added in Structure can be stored in a different order from their displayed positions. Compare the displayed order for sermon move continuity and for the revision the user actually saw. Keep historical receipts and templates on their existing representation. Two server failures and four revision failures preceded the change. The combined checks passed 192 regular tests, 216 chains and two sequences starting from a fresh outline. Among 120 phone histories the ten spurious choices disappeared.

Chrome reproduced both a false comparison and a silent overwrite of a positions-only edit. The repaired build kept the moved subpoint and both linked thoughts together after reload and held the unproven move for review. This is separate from commands prepared by an older client. See `dec13-editor-and-actions/proof/subpoints`.

### 2026-12-13 — Follow a verified chain of dialog saves during delivery (BUG-20261213-long-offline-queue-reread-on-every-write)

Use explicit predecessors from one opening to order saves made in separate dialogs. Reject branches, mixed openings, unverified links and unfinished dependencies. A focused failing delivery test passed after the change, with 16 surrounding tests and five more boundaries. Chrome changed the text and destination of 12 thoughts offline, reopened and reconnected. The 12 commands arrived exactly once in order, preserving both board representations. Full local queue reads during reconnection fell from 116 to 105 (1,392 to 1,260 rows), including 101 to 89 reads between sends. The screen still reads the queue for other purposes. See `dec13-editor-and-actions/proof/queue`.

### 2026-12-13 — Keep the date decision and preserve removed rows (BUG-20261016-engine-asks-instead-of-chronology)

The generic missing-thought decision disabled the calendar's own Keep draft action. Separate the comparison from the copy made when someone accepts the saved document. A service step can be restored or kept separately. Council sections must also remain recoverable. The hook test looks up the document recovery by identity now that the preparation fields have their own lookup.

Two calendar component cases and two mixed-row checks failed before the change. Narrowing both consumers together also lost the last words in three recovery scenarios. All six affected suites passed (129 passed, 2 skipped). Headless Chrome with local Auth and Firestore confirmed the disabled action before and an enabled action after, on edit and when marking preached. Chrome also exposed a separate display problem after Keep. See dec13-editor-and-actions, before-fix-date and after-f1.

### 2026-12-13 — Leave the preaching note visible after Keep draft (BUG-20261016-engine-asks-instead-of-chronology)

Choosing Keep cannot restore a removed date over a newer calendar. The decision stops before writing and the draft is already durable. Return this specific refusal to the caller while leaving the comparison open and the editor queue settled. Storage errors still use the failure path.

Two new assertions failed when the comparison disappeared. Both passed after the change. On the local Auth and Firestore stand in headless Chrome, edit, mark as preached and the 390 px layout retained the note on screen and after reload. The server held only the other date and no successful replacement write. Deleted and replaced thought copies also reopened separately. See dec13-editor-and-actions, after-f1 and after-f2.

### 2026-12-13 — Check that editing continues from the incoming Markdown (BUG-20261114-editor-drops-unshown-markdown-on-edit)

The earlier test expected a stale spelling after the same rich content arrived with different Markdown. Assert the opening source, the incoming source and the subsequent typed words. Three stale expectations failed. All eight cases pass.

On local Auth and Firestore in headless Chrome, a second writer changed the strong delimiter and bullet spelling. Continuing another paragraph kept the exact incoming Markdown and new words on the server and after reopening. See dec13-editor-and-actions, after-f2/richArrival. This commit changes the test only.

### 2026-12-13 — Keep the whole thought when its window answers a deletion (BUG-20261016-engine-asks-instead-of-chronology)

A tag or a place changed in the thought window has nowhere to go once the thought is deleted elsewhere. The window switches the impossible Keep action off, shows the thought itself instead of a point's internal id, and accepting the saved sermon keeps the changed thought as a separate copy. Three checks failed before the change; 540 tests of nine suites passed after it.

### 2026-12-13 — Guard the capture of a series change (BUG-20261202-settled-series-removal-still-offered)

A series change is captured under a stage that an older tab does not know, as document creation already was. It can neither collect the request early nor capture it again. Existing stages keep their keys.

### 2026-12-13 — Refresh the workspace notice once per delivery pass (BUG-20261213-long-offline-queue-reread-on-every-write)

The notice read every recoverable copy after each delivered save. During an ordinary pass it now reads them once at the end. A question, a refusal or its withdrawal still refreshes at once, even while another request hangs.

### 2026-12-13 — Stop reconfiguring the note editor on every keystroke (BUG-20261013-note-editor-update-loop)

The owned editor rebuilt its extensions and properties on every render, and a note page renders on every keystroke: 20 keys made 20 `Editor.setOptions` calls, now none. The historical update loop was never reproduced in jsdom, so its record stays open for a physical device.

### 2026-12-13 — Report the browser storage promise and usage (BUG-20261203-undelivered-work-waits-for-the-app-to-be-opened)

The technical report carries whether the storage is persistent, how much is used and allowed. Numbers and one flag, never words of the person, and it never asks for the promise itself. The measurement starts when the feedback form opens: a report is collected once at the press of Send, so a measurement started then would always arrive empty.

### 2026-12-13 — Order list and window edits of a document created offline (BUG-20261016-engine-asks-instead-of-chronology)

A field changed from a list, a window or a switch before the creation of its document was answered lost the version it was made on. It now brings the opening the person saw, also when that opening is a save still waiting in the queue. 4,400 tests of 85 affected suites passed.

### 2026-12-13 — Compare the earliest moment of a place edit with the server (BUG-20261119-merged-reference-lagging-writer-review)

A measured action has a margin, so its latest possible moment lies after its arrival when it is delivered at once. Seventeen rules compare the earliest bound with the server clock; the places of a note compared the latest one and lost the time, and after an offline start this covered everything done in the last thirty seconds. The person was asked although the order was known. One guard was red before the change.

### 2026-12-13 — Deliver a plan edit whose words the server already has (BUG-20261204-equal-value-is-taken-for-the-same-action-outside-row-text)

In the exegetical plan an offline edit to the words that the phone had already saved was refused as an empty change, and the next own edit behind it stayed in the queue with a question. An explicit action now reaches the server even when its words are equal, as the neighbouring fields already did. The Scripture of a service step has a guard for the same history.

### 2026-12-13 — Keep the order of own edits after a reload and in long lists (BUG-20261213-later-return-sent-with-earlier-time, BUG-20261213-long-save-disputes-its-own-next)

A second independent review of the whole change set found four faults that it had brought in. After a reload the words of a closed editor live only in its waiting Saves, and the answer about another field took the time of the first of them: a text written again later lost against the other device's earlier one. The evidence is now folded over all waiting Saves.

A Save with more items than the record of a list holds (64) pushed its own items off the record, and the same person's next offline Save was taken for an edit made blindly. The record now names the Save that raised its floor. A service order written by the previous server keeps the known revision of each single line when the new record starts, instead of one revision for all. A kept copy of an untitled council section is named by its decision and options, and a basis or a step without words by its places.

Each correction was switched off in turn: 13 of 124 tests fail without them, and all pass with them.

### 2026-12-13 — Move a point that was added a moment ago (BUG-20261205-structure-point-reorder-merge-silent)

A point added offline and moved at once raised a needless question when the other device had reordered the old plan meanwhile: the server did not recognise a node born after the version that the move was signed with, although the birth was the person's own. The move is accepted when the plan it was made in already held the point and the history shows exactly one change to it, its birth. A number born again or moved by another device still asks. Words are never carried by a move.

### 2026-12-13 — Edit a plan whose record is damaged (BUG-20261207-plan-commands-on-damaged-plan-shapes)

Old sermons may hold one number twice, a thought outside its lists or the name of a missing thought. A note no longer moves under a foreign sub-point, a thought stays in the section of its removed point, names of missing thoughts are not written again (the server had refused the whole save), and a broken record of the lists is read as having no lists. Six of the new checks were red before. Such shapes are rare: one thought of the owner's data at the last count.

### 2026-12-13 — Follow the own chain in the places of a note (BUG-20261119-merged-reference-lagging-writer-review)

Without a known clock a place taken out and put back in a row asked the person about his own edits. A save now names the own saves before it, and the server counts them as known. Old pages and old records behave as before. Each of the four parts was switched off in turn and turned its test red.
