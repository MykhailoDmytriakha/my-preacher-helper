when: проверить, что правка клиента движка не меняет команды в чужих для неё случаях · сравнить с выкатанным клиентом · released client oracle · snapshot of released behaviour · «не хуже прода» по телам команд · второй редактор, устаревшая отрисовка · jest resolver · не обновлять снимки через -u

# Сравнить правку клиента движка с выкатанным кодом по телам команд

**Зачем.** Правка порядка записи легко проходит свои тесты и при этом меняет команды там, где не должна (второй редактор того же документа, набор на устаревшей отрисовке). Ожидание, написанное руками, повторяет заблуждение автора. Надёжнее снять тела команд с выкатанных файлов и сравнивать с ними.

**Где это уже сделано.** `frontend/app/data-engine/__tests__/scenarios/rowAutosaveDuringDrain.test.tsx`, случаи `matches released client …`: снимки в `__snapshots__/` рядом получены от клиента `40c68a031`.

**Как получить снимки от выкатанного клиента.**
1. Вынести выкатанные версии изменяемых файлов клиента во временную папку ВНЕ репозитория:
   `for f in commits.ts controller.ts retention.client.ts rowDetailCapture.ts rowFieldAutosave.ts session.ts; do git show <выкатанный-commit>:frontend/app/data-engine/$f > "$TMP/$f"; done`
2. Положить туда же `resolver.cjs`, который подменяет эти файлы при загрузке модулей:
   ```js
   const fs = require('node:fs');
   const path = require('node:path');
   const client = path.join(process.cwd(), 'app/data-engine');
   const released = ['commits.ts', 'controller.ts', 'retention.client.ts', 'rowDetailCapture.ts', 'rowFieldAutosave.ts', 'session.ts'];
   module.exports = (request, options) => {
     if (options.basedir === __dirname && request.startsWith('../')) {
       const absolute = path.resolve(__dirname, request);
       if (absolute.startsWith(process.cwd() + path.sep)) request = absolute;
     }
     const resolution = options.defaultResolver(request, options.basedir === __dirname ? { ...options, basedir: client } : options);
     const name = path.basename(resolution);
     return path.dirname(resolution) === client && released.includes(name) && fs.existsSync(path.join(__dirname, name))
       ? path.join(__dirname, name)
       : resolution;
   };
   ```
3. Из `frontend/`: `npx jest --resolver "$TMP/resolver.cjs" --runTestsByPath <файл сценариев> -t "matches released client"` — на этом шаге, и только на нём, снимки создаются или обновляются.
4. Без `--resolver` тот же файл должен пройти на новом клиенте с `CI=true` (снимки не переписываются): совпало — команды, ответы и слова на сервере те же, что у выкатанного клиента.

**Чего не делать.** Не запускать `jest -u` на этих файлах и не удалять снимки: они пересоздадутся от текущего клиента, и сравнение с выкатанным исчезнет без единого красного теста. В CI стоит `--ci`, там пропавший снимок — ошибка; локальный запуск без `CI=true` молча запишет новый.

**Когда снимок меняется законно.** Правка намеренно добавляет доказательство в каком-то случае — показать пару «тело выкатанного клиента — новое тело» и объяснить отличие в сообщении commit-а; остальные снимки должны остаться байт в байт.
