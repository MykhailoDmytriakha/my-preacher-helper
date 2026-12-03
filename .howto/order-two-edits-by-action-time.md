when: time null · action time missing · serviceOrderTitleAction.time null · conflict asked instead of the later edit winning · These changes conflict with the server version · one person asked "my version or the saved one" · action clock sample · x-engine-action-clock · actionClock.capture returns undefined · captureActionTime · usesActionClock · readsDocumentActionClock · later edit wins · no sample in the page session · cold start offline · порядок двух правок · время действия · спрашивает моё или с сервера · поздняя правка побеждает · сверка времени с сервером

# Order two edits of one field by the time of the action

One person changes the same short field on two of their devices. The later ACTION wins and the earlier value goes to the field's history only when both commands carry an action time. A command with `time: null` is compared by the copy it saw, and the person is asked.

## How

- The time of an action is SERVER time. `frontend/app/data-engine/actionClock.client.ts` keeps one sample per page session (the server time echoed for a fresh challenge) and adds the page's elapsed time (`performance.now`) to it. The device wall clock alone never decides order.
- A sample arrives with engine reads that carry the `x-engine-action-clock` challenge: the document read (collections in `readsDocumentActionClock`), the full list read and the change feed (collections in `usesActionClock`, `frontend/app/data-engine/actionClock.ts`). Client: `transport.client.ts` `read` / `list` / `changes`. Server: `server.ts` `readDocument` / `listDocuments` / `readCollectionChanges`. A new read route that a screen depends on must carry the challenge too, or its page session has no time.
- A screen stamps an action at the moment of the action through the public facade (`useDocumentActions().captureActionTime()` or the `capture*` helpers of `react.client`). The stamp is stored with the request, so a late delivery keeps the time of the action.
- The server compares two stamps only when their intervals do not overlap (`compareActionTime`); an interval wider than 175 s is dropped (`boundedActionTime`).

## Check it live

Two browser profiles on the emulator stand, production build: `node clock.cjs warm|cold|coldlate` in `.cases/2026-12-03-dvizhok-do-kontsa/stand/`. It prints both commands' `time`, the server's answer and whether the person was asked. `node probe-clock.cjs <profile> <route>` lists the engine reads of a page and which of them carried a challenge and an echo.

## When it goes wrong

- Both commands show `time: null` on devices that are online → the page session never received a sample. Until 2026-12-03 the change feed carried no challenge, and a device that already holds its list reads nothing else: measured one `changes/serviceOrders` request, no challenge, no echo; the earlier rename was answered `conflict`. Tests on fresh profiles passed, because a fresh profile starts with a full list read. Check on a profile that was opened before.
- `time: null` after a start without a network, a reload offline, or a page the system killed in the background → this page session has no sample yet, the action goes out without a time and the server asks (`BUG-20261016-engine-asks-instead-of-chronology` in `BUGS.md`).

See also: .howto/run-a-live-check.md · .howto/use-data-engine-in-a-screen.md
