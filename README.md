# NOVA — AI App Studio

NOVA — русскоязычная производная версия Open Builder 2.1.0 на Tauri 2, React, TypeScript и Vite.

**Исходный код приложения:** [NOVA-studio-v2.1.0/](NOVA-studio-v2.1.0/)

## Быстрый запуск в браузере

Требуются Node.js 24.x и pnpm 10.x.

```bash
cd NOVA-studio-v2.1.0
pnpm install --frozen-lockfile
pnpm dev:browser
```

Затем откройте http://127.0.0.1:5173. Браузерный режим не предоставляет доступ к macOS Keychain, локальным CLI-агентам и нативным командам Tauri. API-ключи в браузерном режиме хранятся в localStorage без шифрования и доступны JavaScript страницы; не используйте там рабочие или высокопривилегированные ключи. В настольной NOVA ключи хранятся в macOS Keychain. Если Keychain недоступен, NOVA не записывает новые ключи в настройки открытым текстом: ключ остаётся в памяти текущего сеанса, а после перезапуска может потребоваться повторное подключение. Для постоянной работы с API-ключами восстановите доступ к Keychain.

## Сборка macOS

На Mac с установленными Xcode Command Line Tools и Rust:

```bash
cd NOVA-studio-v2.1.0
pnpm install --frozen-lockfile
pnpm tauri:build
```

Для пошаговой инструкции см. [сборку NOVA для Mac](NOVA-studio-v2.1.0/NOVA-MAC-BUILD-RU.md) и [скрипт сборки](NOVA-studio-v2.1.0/BUILD-NOVA-MAC.command).

## Состояние проекта

- [Подробное описание приложения](NOVA-studio-v2.1.0/README.md)
- [Фактические возможности и ограничения](NOVA-studio-v2.1.0/NOVA-STATUS-RU.md)
- [План разработки](ROADMAP-RU.md)
- [Настройка GitHub MCP и macOS signing](docs/RELEASE_AND_MCP_SETUP.md)

Нативная сборка, реальный запуск на Mac M1, проверка Keychain и notarization считаются подтверждёнными только после успешных соответствующих проверок. Не отправляйте API-ключи, PAT или Apple-секреты в репозиторий или сообщения.

## Лицензия

NOVA основана на Open Builder 2.1.0 и распространяется по GPL-3.0. См. [лицензию приложения](NOVA-studio-v2.1.0/LICENSE) и [уведомления о происхождении](NOVA-studio-v2.1.0/NOVA-FORK-NOTICES.md).
