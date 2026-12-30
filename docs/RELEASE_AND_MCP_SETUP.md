# NOVA: GitHub MCP и macOS release setup

Этот документ содержит только шаги, которые требуют доступа владельца репозитория или Apple Developer account. Секреты нельзя отправлять в чат, issue, PR или коммитить в репозиторий.

## 1. GitHub MCP (fine-grained PAT)

1. Откройте https://github.com/settings/personal-access-tokens/new.
2. Создайте fine-grained token с ограничением на репозиторий `pologov345-eng/NOVA`.
3. Для первого подключения оставьте только минимальные read-only разрешения, необходимые для чтения репозитория и MCP-инструментов. Не выдавайте Actions write или Contents write, если они не нужны.
4. В NOVA откройте MCP Servers → Connect GitHub.
5. Вставьте токен в отдельное поле GitHub token и сохраните сервер.
6. Проверьте подключение чтением репозитория. Добавляйте write-разрешения отдельно и только при необходимости.

Токен хранится в desktop Keychain через секретное хранилище NOVA. В браузерном режиме безопасного доступа к macOS Keychain нет; не используйте там PAT.

## 2. Apple Developer ID и notarization

В GitHub откройте Settings → Secrets and variables → Actions → New repository secret. Добавьте:

| Secret | Значение |
| --- | --- |
| `APPLE_CERTIFICATE` | Base64 от экспортированного Developer ID Application .p12 (например, `base64 -i certificate.p12 | tr -d '\\n'`) |
| `APPLE_CERTIFICATE_PASSWORD` | Пароль .p12 |
| `APPLE_SIGNING_IDENTITY` | Полное имя Developer ID Application identity; при отсутствии можно оставить незаданным, если Tauri определит identity из сертификата |
| `APPLE_ID` | Apple ID, используемый для notarization |
| `APPLE_PASSWORD` | App-specific password Apple ID |
| `APPLE_TEAM_ID` | Team ID Apple Developer |

Все три notarization значения (`APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`) должны быть заданы вместе. Для Developer ID подписи необходим действительный сертификат с приватным ключом в .p12. Если включена notarization, CI дополнительно проверяет subject leaf-сертификата и отклоняет Apple Development, Apple Distribution и Developer ID Installer: нужен именно Developer ID Application. Не добавляйте сертификат или пароли в репозиторий.

После добавления секретов запустите workflow **NOVA native checks** вручную через GitHub Actions → workflow → Run workflow на ветке `nova/russian-browser-api`.

Без сертификата workflow может создать ad-hoc пакет для внутренней проверки, но он не является Developer ID подписанным и не проходит notarization.

## 3. Проверка на реальном Mac M1

После появления артефакта `NOVA-macOS-aarch64` (манифест вычисляет SHA-256 потоково, поэтому большой DMG не загружается целиком в память):

1. Скачайте ZIP артефакта из GitHub Actions и распакуйте его на Mac M1.
2. В каталоге артефакта выполните `shasum -a 256 -c SHA256SUMS.txt`. Обе контрольные суммы должны пройти.
3. Откройте `NOVA-macos-release-manifest.json`: проверьте `commit`, `target`, `runnerArchitecture`, версию приложения и поле `application.signature`. Значение `ad-hoc` означает тестовую подпись; `Apple Development` и `Apple Distribution` не считаются Developer ID. Для распространения вне App Store требуется именно `Developer ID` и notarization. `other-signed` означает, что подпись обнаружена, но сертификат не распознан как один из поддерживаемых типов.
4. Установите/откройте NOVA и проверьте запуск, создание MCP-сервера и сохранение/повторное чтение тестового секрета.
5. Проверьте, что секрет отсутствует в обычном persisted config, а запись появляется в macOS Keychain под сервисом `ai.nova.studio`.
6. Удалите тестовый MCP-сервер и убедитесь, что его Keychain entry удалён.
7. Для ad-hoc сборки macOS может показывать предупреждение Gatekeeper; не обходите системную защиту для неизвестных сборок. Для распространения используйте Developer ID + notarization.

## Текущие ограничения

- CI проверяет GitHub MCP Bearer header на mock endpoint; реальная авторизация требует PAT владельца.
- GitHub Actions ARM64 build не заменяет запуск и Keychain-проверку на целевом пользовательском Mac.
- PR #1 остаётся Draft до успешного нативного пакета, проверки реального GitHub MCP и Apple signing/notarization.
