#!/bin/zsh
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "$0")" && pwd)"
PROJECT_DIR="$ROOT_DIR/NOVA-studio-v2.1.0"
URL="http://127.0.0.1:5173"

if [[ ! -d "$PROJECT_DIR" ]]; then
  echo "Не найдена папка NOVA-studio-v2.1.0."
  echo "Запусти этот файл из полного архива или клона репозитория NOVA."
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Для запуска NOVA нужен Node.js 24 или 25."
  echo "Установи его с https://nodejs.org/en/download/ и снова запусти этот файл."
  open "https://nodejs.org/en/download/" >/dev/null 2>&1 || true
  exit 1
fi

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [[ "$NODE_MAJOR" -lt 24 || "$NODE_MAJOR" -ge 26 ]]; then
  echo "Сейчас установлен Node.js $(node --version). Для этой версии NOVA нужен Node.js 24 или 25."
  echo "Установи Node.js 24 LTS: https://nodejs.org/en/download/"
  open "https://nodejs.org/en/download/" >/dev/null 2>&1 || true
  exit 1
fi

cd "$PROJECT_DIR"

if command -v corepack >/dev/null 2>&1; then
  PNPM=(corepack pnpm@10)
elif command -v pnpm >/dev/null 2>&1; then
  PNPM=(pnpm)
else
  echo "Не найден pnpm. В терминале выполни: corepack enable"
  echo "Затем снова запусти OPEN-NOVA-WEB.command."
  exit 1
fi

PNPM_VERSION="$("\${PNPM[@]}" --version)"
PNPM_MAJOR="\${PNPM_VERSION%%.*}"
if [[ "$PNPM_MAJOR" -lt 10 || "$PNPM_MAJOR" -ge 12 ]]; then
  echo "Установлен pnpm $PNPM_VERSION. Нужен pnpm 10 или 11."
  exit 1
fi

echo ""
echo "NOVA: проверяю и устанавливаю зависимости..."
"\${PNPM[@]}" install --frozen-lockfile

echo ""
echo "Запускаю NOVA в браузере."
echo "Браузер откроется автоматически: $URL"
echo "Не закрывай это окно Терминала, пока работаешь с NOVA."
echo "Для остановки нажми Control + C."
echo ""

"\${PNPM[@]}" dev:browser -- --open
