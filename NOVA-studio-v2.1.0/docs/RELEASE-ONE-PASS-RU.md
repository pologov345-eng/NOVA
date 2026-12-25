# NOVA — единый выпускной прогон (Runbook)

Этот документ заменяет разрозненные ручные проверки. Выполнять на ветке `nova/russian-browser-api`; PR #1 остаётся Draft до отдельного решения. Не сливать в `main`.

## Почему выпуск был заблокирован

1. **Проверки запускались не как единый gate.** Browser CI, security scan и нативная ARM64-сборка — отдельные workflow. Успех одного не означает успех остальных.
2. **Последний полный browser CI выявил реальную регрессию.** На commit `1dc44a3f0e51a8ec4682a6762267cd03b6827e63` TypeScript, ast-grep, аудит зависимостей и desktop security прошли; браузерная сборка прошла; 2 291 тест прошли, 5 упали в `src/lib/ai/task-intent.test.ts`. Все пять относились к русским отрицательным формам «Проверь, не нужно/не надо/не следует собирать/компилировать». Это было ошибкой классификатора, а не проблемой ARM64.
3. **ARM64 workflow запускался только на push / workflow_dispatch.** Он не является частью PR checks. Его нужно отдельно дождаться для того же HEAD SHA.
4. **Нативные запуски на каждый коммит создавали очередь.** Для выпуска нужен последний HEAD, а не сборка каждого промежуточного коммита.
5. **Три этапа требуют реальных внешних ресурсов:** физический Mac M1/Keychain, GitHub fine-grained PAT, Apple Developer ID + notarization credentials. Кодом и CI нельзя честно подменить эти доказательства.

## Однократная подготовка секретов

Добавить в GitHub Repository → Settings → Secrets and variables → Actions:

| Secret | Что положить |
|---|---|
| `APPLE_CERTIFICATE` | Base64 от экспортированного из Keychain файла `.p12`, содержащего Developer ID Application и приватный ключ |
| `APPLE_CERTIFICATE_PASSWORD` | Пароль экспорта `.p12` |
| `APPLE_SIGNING_IDENTITY` | Точное имя leaf-сертификата вида `Developer ID Application: Имя (TEAMID)` |
| `APPLE_ID` | Apple ID владельца Developer Program |
| `APPLE_PASSWORD` | App-specific password Apple ID |
| `APPLE_TEAM_ID` | Team ID из Apple Developer |

Не добавлять сертификат, пароль или PAT в репозиторий, PR, issue, логи или обычные файлы. Секреты должны быть добавлены до итогового нативного прогона. Workflow проверяет соответствие сертификата и приватного ключа, тип Developer ID и Team ID.

Для GitHub MCP создать отдельный fine-grained PAT с минимально необходимым read-only доступом к выбранным репозиториям и только тем permissions, которые нужны для планируемого чтения. Не использовать classic PAT с широкими правами. Сам PAT не требуется для сборки и не должен передаваться в этот документ.

## Единый порядок выполнения

1. **Зафиксировать один HEAD SHA** ветки `nova/russian-browser-api`. Все результаты ниже должны относиться к нему; при новом коммите весь выпускной прогон начинается заново.
2. **Дождаться Browser checks**: pnpm install, MCP Inspector fixture, ast-grep tests/scan, TypeScript, pnpm audit, desktop security, version/workflow checks, полный Vitest, Playwright E2E, production browser build. Требование: все шаги зелёные; никаких пропущенных тестов из-за раннего падения.
3. **Дождаться Security scan**: Betterleaks, RustSec/cargo-audit, Trivy, zizmor. Требование: все сканеры установлены и завершились успешно; не принимать `skipped` или `continue-on-error` за успешный аудит.
4. **Дождаться Native checks на macOS 15 Apple Silicon**: подтвердить `uname -m = arm64`; pnpm build; Cargo locked metadata/check/tests; Tauri ARM64 build; проверка ровно одного `.app` и одного `.dmg`; проверка bundle metadata, архитектуры, подписей, совпадения бинарника в DMG; manifest и SHA-256. Требование: workflow зелёный, artifact `NOVA-macOS-aarch64` существует и относится к тому же SHA.
5. **Проверить подпись и notarization**: в manifest должна быть подпись `Developer ID`, не `ad-hoc`; `codesign --verify`, `spctl --assess --type execute --verbose=4`, `xcrun stapler validate` для приложения и DMG. Не объявлять релиз подписанным, если credential set отсутствует или manifest указывает ad-hoc.
6. **Физический Mac M1**: скачать artifact; проверить SHA-256; установить/открыть приложение; подтвердить Gatekeeper; проверить создание, чтение, обновление и удаление тестового секрета в Keychain; перезапустить приложение и убедиться в сохранности/миграции; проверить отказ доступа и отсутствие секретов в логах. Зафиксировать macOS version и результат.
7. **GitHub MCP smoke test**: в NOVA добавить GitHub preset с PAT через UI; выполнить реальный read-only handshake и discovery; проверить список доступных инструментов; отдельно убедиться, что 401/403/истёкший PAT не показывают секрет и корректно переводят соединение в ошибку/needs-auth. После теста отозвать временный PAT.
8. **Финальный gate**: сверить HEAD SHA, три CI workflow, артефакт, manifest/checksum, M1/Keychain протокол, GitHub MCP протокол, notarization. Только после всех доказательств можно снять Draft; merge — отдельное явное решение пользователя.

## Протокол результата (заполнять только фактами)

- HEAD SHA:
- Browser checks URL / conclusion:
- Security scan URL / conclusion:
- Native checks URL / conclusion:
- Artifact URL / name:
- Manifest signature / bundle ID / version / target:
- SHA-256 verification:
- Gatekeeper / stapler:
- Physical Mac model / macOS:
- Keychain create-read-update-delete / restart / migration:
- GitHub MCP handshake / discovery / 401-403:
- Reviewer findings:
- Release decision: BLOCKED / READY FOR USER APPROVAL

## Правило продолжения

После каждого прогона исправлять все найденные дефекты одним согласованным пакетом, затем запускать полный gate на новом HEAD. Не делать косметические коммиты между выпускными проверками. Не считать queued/in_progress, локальную сборку, ad-hoc подпись или mock MCP test подтверждением релизной готовности.
