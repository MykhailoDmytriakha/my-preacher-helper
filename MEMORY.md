# MEMORY.md — who owns which rule

Before you write a rule of your own, find the module that already owns it: `grep -i "<word>" MEMORY.md`, in Russian or in English. Every line of the map reads: search words — what is decided there → the owning module · its recipe in `.howto/`. Paths start at `frontend/app/`; a recipe is named without `.md`. Nothing found is not proof that nothing exists: try the English term, then `head -1 .howto/*.md`.

**What belongs here.** A module that came to own a shared rule gets one line in this form, up to 200 characters; a moved or removed module takes its line with it. How to do something, what an error means, what a mistake taught — a recipe. What was done and decided — the case journal. How to work here always — `CLAUDE.md`.

## Rules of the domain

- **A place of Scripture is one whole.** Bible, location, range and quote belong to one authored reference; two different edits of it never merge into a third passage. `data-engine/protocol.ts` (`mergeFields`) · write-a-document-field.
- **Heavy AI work starts from a button.** The person asks for it; nothing generates by itself.
- **Seen once, available offline** (owner, 2026-09-30). A list, a document or a page the person has once seen on this device opens without network. An empty screen, an endless skeleton or a full reload there is a bug, not «no network». Content that never reached this device is exempt.
- **A lock pins the place** (owner, 2026-12-06). A locked item of the sermon structure moves nowhere: not to another section, not to another level, not past another locked item. An unlocked one may be put between two locked ones; the relative order of the locked items inside each section never changes. A locked point is a point whose thoughts are all locked; a locked thought is not dragged, edited or changed. `utils/outlineLocks.ts`.
- **The saved list is the order of thoughts** (2026-12-07). Inside a lane — a point without sub-points, a sub-point, a section's unassigned thoughts — the section's saved list is the order for the board, the plan and the export. A thought's number (`position`) says only how high a point's own thought stands among its sub-point headings; without a number it stands below them. Nothing invents display numbers. `utils/thoughtPlace.ts` · order-sermon-thoughts.
- **«Заметка» / note is one entity:** a note of Studies. Another feature names its items by its own word (scratch — «набросок»), in every string of its namespace · add-translation-key.
- **One device, one person** (owner, 2026-10-31). Nobody else uses his browser profile, so offline copies stay on the device after sign-out; the accounts of the application are still kept strictly apart · keep-accounts-apart. Ask again if devices become shared.

## Where things live

- Code: `frontend/app/` is Next.js App Router — `(pages)/(private)/` behind sign-in, `(pages)/share/` public, `api/` server routes, `utils/` pure rules, `hooks/`, `components/`, `services/`.
- State: the data engine owns the person's documents, drafts and delivery; React Query — only what has not moved to it; the address owns navigation; Context only passes dependencies.
- Data flow: screen → data-engine facade → durable intent on the device → authenticated command on the server → Firestore and its feed → the same facade. If device storage fails, a read-only copy is shown. Contract — `data-engine/README.md`; state per collection — `docs/architecture/data-engine-migration-log.md`.

## Map: data, saving, offline

- данные, запись, сохранить, черновик — how a screen reads and writes a document → `data-engine/react.client.tsx` · use-data-engine-in-a-screen, write-a-document-field, read-owner-documents
- коллекция, движок — which collections are always on the engine → `data-engine/engineOwnedCollections.ts`; what an environment adds → `data-engine/clientPolicy.ts`, `data-engine/activation.ts` · migrate-domain-to-data-engine
- итог, число, пусто, не удалось прочитать — whether a screen may state a list's total or its emptiness → `utils/listReadState.ts` · read-owner-documents
- синхронизация, статус, не отправлено — when a sync line is shown at all → `data-engine/status.ts` (`isSyncTrouble`) · keep-a-screen-quiet
- свежесть, какая копия новее — comparing a server copy with a local one of a legacy collection → `utils/readFreshness.ts` · compare-local-and-server-copies
- нет сети, офлайн — whether the browser is offline → `utils/connectivity.ts` · keep-a-write-across-offline
- запуск, слабая связь — how long the start waits: for the page → `utils/offlineRscNavigation.ts`; for Google to name the person → `utils/identityStartLimit.client.ts` · set-up-the-service-worker
- ошибка сети — whether a failure was the connection or an answer → `utils/connectionFailure.ts` · consolidate-a-duplicated-rule
- порядок правок, часы — which of two edits is later → `data-engine/actionClock.ts`; the time of an action → `data-engine/actionClock.client.ts` · order-two-edits-by-action-time
- форма документа, схема — what a stored document may contain → `data-engine/resourceSchemas.ts` · validate-input-with-zod
- очистить поле, undefined — an empty value has to say so; what strips `undefined` before a write → `utils/deepCleanUndefined.ts` · clear-a-field-over-the-wire
- удалить заметку, проповедь, каскад — what is detached or removed together with a document → `data-engine/serverRelations.ts` · link-two-entities
- связь, новый документ — a reference to a document still being created → `data-engine/documentReferences.ts` · link-two-entities
- удаление в очереди — the order of waiting deletions while unsent work still needs the document → `data-engine/deletionOrdering.ts` · link-two-entities
- список, удалённая строка — which rows a list shows while a deletion waits → `data-engine/collectionPresentation.ts` · use-data-engine-in-a-screen
- запись не найдена, загрузка — what a screen shows while a record is first read or is gone → `components/RecordUnavailable.tsx` · say-a-record-is-gone
- выбор версии, конфликт плана — choosing my plan after a conflict → `utils/outlineChoice.ts` · compare-local-and-server-copies
- выбор версии, расстановка — keeping a chosen placement of thoughts and points → `data-engine/localPlacementChoice.ts` · compare-local-and-server-copies
- мои/чужие, другая вкладка — keep mine or take the other copy, atomically on the device → `data-engine/commits.ts` · keep-a-write-across-offline
- вкладка — what a tab shows when the person returns to it → `data-engine/liveSubmittedWork.ts` · keep-a-write-across-offline
- вкладка — whether a thing is open in another tab → `utils/openInTab.ts` · know-if-open-in-another-tab
- аккаунт, выход — whose cache it is after the account changes → `utils/accountQueryCache.ts`; whose request → `utils/authenticatedRequest.ts` · keep-accounts-apart
- без аккаунта, гость — which pages open without signing in, and what of the person's a guest never sees → `utils/guestVisit.ts`; the frame around it → `components/bible/GuestBible.tsx` · keep-accounts-apart
- настройка устройства — a choice kept on this device → `utils/deviceChoice.ts`; one that follows the person → `utils/accountChoice.ts` · keep-a-device-choice
- старые запросы, React Query — reading owner data that is not on the engine → `hooks/useServerFirstQuery.ts` · use-server-first-query

## Map: drafts and recovery

- черновик — an unsaved draft found on opening, asked about once → `hooks/useDurableDraft.ts` · keep-a-write-across-offline
- черновик, какой новее — which of two local drafts is newer → `utils/durableDraft.ts` · keep-a-write-across-offline
- черновик, копия — when a local text backup may be dropped → `utils/draftCaptureRecovery.client.ts` · keep-a-write-across-offline
- черновик комментария — finding the kept copy of a comment's unsaved text → `utils/commentDrafts.ts` · keep-a-write-across-offline
- восстановление, другая вкладка — why a recovery offer is hidden → `data-engine/recoveryPresence.ts` · use-data-engine-in-a-screen
- восстановление, источник — which stored versions a recovered text came from → `data-engine/recoverySource.ts`; when they may be retired → `data-engine/manualRecovery.client.ts` after a manual save, `data-engine/checkpointStorage.client.ts` after a draft's save · use-data-engine-in-a-screen
- восстановление, выбросить — removing a saved draft on the person's word → `data-engine/recoveryDiscard.client.ts` · use-data-engine-in-a-screen
- разбор, уход — leaving an analysis before its first save on the device → `components/bible/analysis/useAnalysisDeparture.tsx` · keep-a-write-across-offline
- разбор, дубль — a second analysis of the same passage made offline → `data-engine/analysisCreation.ts` · keep-a-write-across-offline

## Map: inside the engine (only when you change the engine itself)

- обещание записи — what an awaited engine write promises → `utils/recoverableWrite.ts` · use-data-engine-in-a-screen
- долг записи — device writes owed by a closed form → `data-engine/localWriteback.ts` · keep-a-write-across-offline
- подтверждение сервера — an accepted copy kept in the request when the snapshot cache failed → `data-engine/engine.ts` (`knownSnapshot`) · keep-a-write-across-offline
- IndexedDB, один ключ — atomic update of one key → `utils/storageUpdate.ts` · read-owner-documents
- страницы коллекции — paging an owner collection on the server → `data-engine/server.ts` · measure-data-engine-sync-cost
- транзакция — many documents in one server write → `data-engine/legacyBoundary.server.ts` · write-in-a-firestore-transaction

## Map: places of Scripture and Bible texts

- ссылка, место Писания — how a reference is written and searched → `utils/scriptureReference.ts` · format-scripture-reference
- псалом, нумерация, версификация — the same place in another Bible → `utils/versification` · add-a-bible-translation
- диапазон, конец стиха — where a verse range ends, across chapters too → `utils/scriptureReferenceNumbering.ts` · format-scripture-reference
- линейка, стихи отрывка — a passage chosen on the chapter ruler → `components/bible/VerseRuler.tsx`; the rule of a pressed or pulled verse → `utils/passagePick.ts` (`stretchRun`, `pulledRun`)
- продиктованная ссылка — «глава», «стих», numbers in words → `utils/scriptureReferenceNormalizer.ts` · format-scripture-reference
- падеж, название книги — book names in grammatical cases → `utils/scriptureReferenceParser.ts` · format-scripture-reference
- ссылка в тексте — references that can be pressed while reading → `components/bible/ScriptureLinks.tsx` · format-scripture-reference
- порядок книг, группы книг — order, parts and groups of Bible books → `components/bible/bookOrder.ts` · add-a-bible-translation
- какие стихи где стоят — where documents keep verses → `utils/scriptureUsage.ts` · show-my-material-on-the-bible
- перекрёстные ссылки — the links of a verse → `utils/crossReferences.ts` · show-bible-cross-references
- слово на случай — finding a topic by the pastor's own words → `utils/wordForOccasionSearch.ts` · search-the-word-for-the-occasion

## Map: the Bible reader and the analysis
- Библия рядом со страницей, ширина страницы, а не окна — what stands beside a page and how wide the page is → `components/bible/beside/BibleBeside.tsx`, `utils/pageWidth.ts` · put-something-beside-a-page
- записи браузера пережили обновление, Safari теряет localStorage — every `localStorage` write has a copy in a database, the newer one wins → `utils/localMirror.client.ts` · keep-a-device-choice
- лист Библии тянется пальцем вниз, касание в рамке — a pulled sheet; a finger in the frame moves only it → `components/bible/useSheetPull.ts`, `beside/frameTouch.ts` · put-something-beside-a-page
- поиск после обновления страницы — the search on the screen comes back after a reload, for its account only → `components/bible/search/overReload.ts` · put-something-beside-a-page

- поиск, формы слова — word forms of Russian and Ukrainian → `utils/bibleSearch/wordFormLexicon.ts` · search-the-bible
- поиск, однокоренные — words of one family («ревность» finds «возревновал») → `utils/bibleSearch/wordFamilies.ts` · search-the-bible
- поиск, фраза в кавычках — quoted and unfinished phrases → `utils/bibleSearch/phrases.ts` · search-the-bible
- поиск, число словами → `utils/bibleSearch/numberWords.ts` · search-the-bible
- поиск, имя книги — a book name that is also an ordinary word → `utils/bibleSearch/lineChoice.ts` · search-the-bible
- слово из стиха, карта слов — searching the words pressed in a verse → `utils/bibleSearch/verseWords.ts` · search-the-bible
- поиск, похожее, опечатка — verses like a line remembered loosely → `utils/bibleSearch/similar.ts` · search-the-bible
- поиск кругами, мысль фразы, словарь синонимов — what a phrase means, its words and verses; kept per person in `bibleThoughts` → `components/bible/search/thoughts.ts`, `utils/bibleThought.ts`, `api/bible/thought` · search-the-bible
- близкие слова по всей Библии — the whole Bible walked by sets of words → `utils/bibleSearch/wordSets.ts`; words that stand beside a word → `utils/bibleSearch/companions.ts` · search-the-bible
- меню стиха — hold, right click, menu key → `components/bible/verseCopy/VerseHoldSurface.tsx`; what the menu holds, its button for the keyboard → `components/bible/verseCopy/useVerseCopy.ts` · copy-verses
- скопировать стих, цитата, кавычки — the text of a copied verse → `utils/verseCopy.ts` · copy-verses
- маркер, карандаш, ластик — what is marked and what a stroke does → `utils/bibleMarks.ts` · paint-marks-over-bible-text
- недавно в Библии, когда отметил — recent marks, paragraphs, comments and analyses by day → `components/bible/recent/recentPlaces.ts`; when a verse was marked → `utils/bibleMarkDays.ts` · paint-marks-over-bible-text
- выбор места — where the picker window stands → `components/bible/BiblePicker.tsx` · open-a-modal
- колонки, место по центру — keeping a passage centred → `components/bible/usePassageRest.ts` · draw-a-big-book
- панели читалки — who sets the pane layout flags → `hooks/useWorkspacePanes.ts` · keep-a-pane-scrolling-on-ipad
- след мест, назад по местам — where the person has been → `utils/placeTrail.ts` · show-the-place-trail
- комментарий, повтор слова — which occurrence of a comment opens → `components/CommentDialog.tsx` · show-my-material-on-the-bible
- разбор, его Библия — opening an analysis in its own Bible → `components/bible/useReadingBible.ts` · paint-marks-over-bible-text, open-an-analysis-outside-the-reader
- разбор, номера слов — which Bible the word positions belong to → `utils/studyAnalysisSource.ts` · format-scripture-reference
- разбор, другой отрывок — changing the passage, split and move → `utils/studyAnalysisReshape.ts` · save-several-documents-atomically
- разбор, стрелки — room for relation arrows → `components/bible/analysis/analysisGeometry.ts` · format-scripture-reference

## Map: sermon — thoughts, structure, plan

- перетаскивание — carrying a card, a point or a row by hand → `mover/mover.ts` · drag-and-drop
- место мысли — turning a place on the board into what is stored → `utils/thoughtPlace.ts` · order-sermon-thoughts
- порядок мыслей, экспорт — one order for the board, the plan, audio and export → `utils/sermonVisualOrder.ts` · order-sermon-thoughts
- тег раздела — introduction, main part, conclusion in any language → `utils/structureTags.ts` · order-sermon-thoughts
- замок, пункт переехал — whether a point or a thought may move → `utils/outlineLocks.ts` · drag-and-drop
- убрать пункт, отменить — removing a point and putting it back → `utils/outlinePointRemoval.ts` · undo-a-removal-from-the-plan
- части пункта, закон плана — what a plan point consists of → `utils/planLaw.ts` · build-a-plan-point-from-thoughts
- объём плана, коротко средне детально — how much the AI writes for each part of the sermon, kept in the account → `components/plan/planVolume.ts` · keep-a-device-choice
- версии пункта, листать — a text not yet in the plan → `(pages)/(private)/sermons/[id]/plan/planVersions.ts` · apply-a-generated-plan-point
- правки к плану, круги — a round of his edits: what changes, what stays, where it is kept → `utils/planLineEdits.ts` (the lines), `(pages)/(private)/sermons/[id]/plan/usePlanEdits.ts` (the rounds, `planEdits`) · apply-a-generated-plan-point
- режимы проповеди — address of prep, classic and raw → `utils/urlUtils.ts` · fix-clipped-or-misaligned-layout
- проповедь ← заметка, источник — which notes a sermon grew from; a deleted one stays only as a link to remove → `hooks/useSermonNoteLinks.ts` · link-two-entities
- проповедь из заметки — how many sketches a note is cut into → `utils/noteCutCorridor.ts` · create-sermon-from-note
- доска, ширина колонок → `utils/structureBoardLayout.ts` · lay-out-cards-and-rows
- тихий экран, проповедую, выскочило сообщение — nothing pops up while he preaches → `utils/quietScreen.ts` · keep-a-screen-quiet
- экспорт, выгрузка, TXT — the text of a sermon to take away → `utils/exportContent.ts` · check-a-word-export

## Map: notes, Markdown, editor

- редактор, текст — who owns the text being typed → `components/ui/useEditorOwnedText.ts` · record-and-transcribe-audio
- показать Markdown → `components/MarkdownDisplay.tsx` · render-note-markdown; safe HTML → `utils/markdownHtml.ts` · extend-tiptap-editor
- заголовки, разделы заметки — where a section begins → `utils/markdownHeadings.ts`; labels and matching → `utils/markdownSections.ts`; folding → `utils/markdownFolding.ts` · render-note-markdown
- превью, выдержка, простой текст — Markdown as plain words → `utils/markdownPlainText.ts` · render-note-markdown
- исходник Markdown — editing without touching code and links → `utils/markdownSource.ts` · extend-tiptap-editor
- место строки в редакторе (сдвиг, списки, клавиши) → `components/ui/blockIndent.ts`, `listToggle.ts`, `markdownLineKeys.ts`; в чтении → `utils/lineIndent.ts` · extend-tiptap-editor
- таблица — in the editor → `components/ui/markdownTable.ts`; in Word → `utils/markdownTables.ts` · extend-tiptap-editor
- блок кода в Word → `utils/markdownCode.ts` · extend-tiptap-editor
- старые выноски [Quote: …] → `utils/markdownStructuredBlocks.ts` · render-note-markdown
- кнопки экспорта, PDF → `components/ExportButtons.tsx` · fix-effect-dependencies, debug-pdf-export
- ссылка «поделиться» — links of a deleted note → `hooks/useStudyNoteShareLinks.ts` · update-react-query-cache
- заглавная буква, заголовок — text the person typed → `utils/textNormalization.ts` · normalize-user-text

## Map: windows, address, scrolling

- окно, Escape, фокус — which window gets the keyboard → `utils/modalLayerRegistry.ts` · open-a-modal
- окно, «Назад» — what Back does while a window is open → `utils/modalHistory.client.ts` · open-a-modal; a full screen over a page → `utils/historyStep.ts` · make-back-close-a-screen
- «точно удалить?» — a question before an action → `hooks/useConfirm.tsx` · ask-are-you-sure
- поиск в адресе — search text kept in the address → `hooks/useSearchInputQuery.ts` · keep-search-in-the-url
- пришёл по ссылке к месту — scrolling to a target once → `hooks/useWayInOnce.ts` · take-an-address-way-in
- прокрутка, возврат — the scroll place on Back and Forward → `utils/windowHistoryPosition.client.ts` · read-while-offline
- прокрутка, загрузка — marking a screen that is still loading → `globals.css` · read-while-offline
- шапка на телефоне — lending the app's header to a page → `components/navigation/shellHeader.tsx` · lend-the-phone-header
- кнопки окна iPad поверх шапки — room for the buttons iPadOS draws over an app's window: class `clear-window-controls` on a bar at the top → `components/navigation/WindowControlsRoom.tsx`, `utils/pwaEnv.ts` · lend-the-phone-header
- раздел, меню — pages of the navigation → `components/navigation/navConfig.ts` · add-a-page-to-navigation

## Map: look and touch

- цвет, тема — every colour → `utils/themeColors.ts` · pick-a-colour; light and dark → `utils/themePreference.ts` · follow-os-theme
- метка, тег — `components/ui/Chip.tsx` · draw-a-chip
- список выбора — `components/ui/Select.tsx` · draw-a-dropdown
- переключатель — `components/ui/Switch.tsx` · draw-a-toggle-switch
- подсказка — `components/ui/Tooltip.tsx` · show-a-tooltip
- правка и удаление у строки — `components/ui/HoverActions.module.css` · show-actions-on-hover
- нажать и удержать → `hooks/useLongPress.ts` · press-and-hold
- скопировать, «Скопировано» → `hooks/useClipboard.ts` · copy-verses
- поля текста на телефоне → `utils/phoneWidth.ts` · lay-out-cards-and-rows
- ширина экрана → `hooks/useMediaQuery.ts` · detect-viewport-safely
- колесо времени → `hooks/useTimeWheel.ts` · keep-time-wheel-selection
- перевод, строка интерфейса — how a component gets its words → `frontend/locales/useTranslation.ts` · add-translation-key
- язык интерфейса, дата, месяц → `utils/appLocale.ts` · resolve-locale-and-month-name
- календарь, книга проповеди — which Bible book a sermon counts for → `components/calendar/calendarAnalytics.ts` · work-with-the-calendar
- календарь, окно списка — the sermons behind a number of the calendar → `components/calendar/PreachedSermonsWindow.tsx` · open-a-modal
- технические подробности — a report for a state nobody can explain → `utils/appDiagnostics.ts` · show-technical-details
- таймер встречи, часы — time of a block and of the whole group meeting, pause, dark screen → `utils/meetingClock.ts` · test-with-fake-timers

## Map: AI, voice, server, offline copies of pages

- ИИ, JSON, неверный ответ модели — how every text answer of a model is asked and checked → `api/clients/structuredOutput.ts` · call-ai-with-structured-output
- структура проповеди одним взглядом — the names of points and sub-points the model finds in the thoughts, what may be replaced by them → `utils/sermonStructure.ts`; one command of the whole plan with its «Отменить» → `components/sermon/useWholePlanChange.ts` · call-ai-with-structured-output
- лимит ИИ, тариф — who may call and what is counted → `services/usageLimits.server.ts` · gate-and-meter-an-ai-call; the message about a limit → `components/usage/UsageCapGlobalHandler.tsx` · show-an-error-once
- какая модель, цена → `api/clients/ai/functionCatalog.ts` · gate-and-meter-an-ai-call, handle-gemini-rate-limits
- запись голоса, расшифровка → `utils/transcriptionRetryClient.ts` · record-and-transcribe-audio
- расшифровка на сервере — how a recording becomes text for a field, a note, a prayer → `api/clients/voiceText.server.ts` · record-and-transcribe-audio
- запись за записью без ожидания, очередь диктовок → `hooks/useRecordingLine.ts` (общая очередь); мысли проповеди и структуры → `hooks/useThoughtRecordings.ts`; наброски → `hooks/useDictationQueue.ts`; поле формы → `complete` в `hooks/useTextDictation.ts` · record-and-transcribe-audio
- большая запись голоса не влезает в отправку (4,5 МБ) → `utils/uploadableAudio.ts` · record-and-transcribe-audio
- куда ложится надиктованная мысль, если её пункт перенесли → `utils/recordedThoughtPlace.ts` · record-and-transcribe-audio
- озвучка → `components/audio/StepByStepWizard.tsx` · generate-sermon-audio
- письмо владельцу → `services/ownerMail.server.ts` · notify-the-owner
- права администратора → `api/admin/adminAuth.ts` · gate-and-meter-an-ai-call
- база не отвечает, квота — how long the server waits for Firestore → `services/storeAvailability.server.ts` · raise-route-time-limit
- service worker, весь код офлайн → `frontend/scripts/pwa-precache.mjs` · set-up-the-service-worker
- новая версия приложения, когда спросить — a newer build while the tab stays open → `utils/newerBuild.ts`; the comparison → `utils/runningBuild.ts` · set-up-the-service-worker
- какие страницы открываются без сети → `utils/offlineShellRoutes.ts`; where their copies live → `utils/offlinePageStorage.ts` · set-up-the-service-worker
