#!/bin/bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

fail() {
  printf "\nОШИБКА: %s\n" "$1" >&2
  printf "Подробные инструкции: NOVA-MAC-BUILD-RU.md\n" >&2
  exit 1
}

printf "NOVA — сборка macOS\n"
printf "Папка проекта: %s\n\n" "$ROOT"

[[ "$(uname -s)" == "Darwin" ]] || fail "Этот скрипт нужно запускать на macOS."
ARCH="$(uname -m)"
[[ "$ARCH" == "arm64" ]] || printf "Предупреждение: обнаружена архитектура %s, а не Apple Silicon arm64.\n" "$ARCH"

xcode-select -p >/dev/null 2>&1 || fail "Не найдены Xcode Command Line Tools. Установите их командой: xcode-select --install"

# NOVA требует Node 24 (package.json: >=24 <26). Если активен Node 26,
# автоматически устанавливаем из официального дистрибутива в домашнюю папку,
# не трогая системный Node и не требуя Homebrew/sudo.
command -v node >/dev/null 2>&1 || fail "Node.js не найден. Установите Node.js 24.x или 25.x не подходит."
NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [[ "$NODE_MAJOR" -ne 24 ]]; then
  printf "Обнаружен Node %s; NOVA требует Node 24.x. Подготавливаю отдельный Node 24 для NOVA...\\n" "$(node --version)"
  if command -v nvm >/dev/null 2>&1; then
    nvm install 24
    nvm use 24
  else
    command -v curl >/dev/null 2>&1 || fail "Не найден curl для загрузки Node.js 24."
    command -v tar >/dev/null 2>&1 || fail "Не найдена утилита tar."
    DIST_INDEX="$(mktemp)"
    trap 'rm -f "$DIST_INDEX"' EXIT
    curl -fsSL https://nodejs.org/dist/index.json -o "$DIST_INDEX" || fail "Не удалось получить список версий Node.js с nodejs.org."
    NODE_VERSION="$(node -e 'const fs=require("fs"); const a=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); const x=a.find(v=>v.version.startsWith("v24.") && !v.version.includes("-")); if(!x) process.exit(2); process.stdout.write(x.version)' "$DIST_INDEX")" || fail "Не удалось определить последнюю стабильную версию Node.js 24."
    case "$ARCH" in
      arm64) NODE_ARCH="arm64" ;;
      x86_64) NODE_ARCH="x64" ;;
      *) fail "Неизвестная архитектура Mac: $ARCH" ;;
    esac
    NODE_HOME="$HOME/.local/share/nova/node-$NODE_VERSION"
    if [[ ! -x "$NODE_HOME/bin/node" ]]; then
      mkdir -p "$HOME/.local/share/nova"
      NODE_TARBALL="node-$NODE_VERSION-darwin-$NODE_ARCH"
      TMP_DIR="$(mktemp -d)"
      curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/$NODE_TARBALL.tar.gz" -o "$TMP_DIR/node.tar.gz" || fail "Не удалось скачать Node.js $NODE_VERSION."
      tar -xzf "$TMP_DIR/node.tar.gz" -C "$TMP_DIR" || fail "Не удалось распаковать Node.js."
      mv "$TMP_DIR/$NODE_TARBALL" "$NODE_HOME"
      rm -rf "$TMP_DIR"
    fi
    export PATH="$NODE_HOME/bin:$PATH"
  fi
fi
NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
[[ "$NODE_MAJOR" -eq 24 ]] || fail "Нужен Node.js 24.x; после подготовки обнаружен $(node --version)."

# pnpm устанавливаем автоматически в пользовательскую папку, если его нет.
# Это не требует Homebrew, sudo или изменения системного Node.
if ! command -v pnpm >/dev/null 2>&1; then
  printf "pnpm не найден. Устанавливаю pnpm 10 локально для NOVA...\n"
  command -v npm >/dev/null 2>&1 || fail "В комплекте Node.js не найден npm; не удалось подготовить pnpm."
  PNPM_HOME="$HOME/.local/share/nova/tools"
  mkdir -p "$PNPM_HOME"
  npm install --prefix "$PNPM_HOME" --no-audit --no-fund pnpm@10 || fail "Не удалось установить pnpm 10. Проверьте подключение к интернету."
  export PATH="$PNPM_HOME/node_modules/.bin:$PATH"
fi
PNPM_MAJOR="$(pnpm --version | cut -d. -f1)"
[[ "$PNPM_MAJOR" -ge 10 && "$PNPM_MAJOR" -lt 12 ]] || fail "Нужен pnpm 10 или 11; обнаружен $(pnpm --version)."

# Rust устанавливаем через официальный rustup в домашнюю папку пользователя.
# Это не требует Homebrew или sudo; Xcode Command Line Tools проверены выше.
if ! command -v rustc >/dev/null 2>&1 || ! command -v cargo >/dev/null 2>&1; then
  printf "Rust не найден. Устанавливаю официальный Rust stable через rustup...\n"
  command -v curl >/dev/null 2>&1 || fail "Не найден curl для установки Rust."
  case "$ARCH" in
    arm64) RUSTUP_ARCH="aarch64-apple-darwin" ;;
    x86_64) RUSTUP_ARCH="x86_64-apple-darwin" ;;
    *) fail "Неизвестная архитектура Mac для установки Rust: $ARCH" ;;
  esac
  RUSTUP_TMP="$(mktemp -d)"
  curl --proto '=https' --tlsv1.2 -fsSL "https://static.rust-lang.org/rustup/dist/$RUSTUP_ARCH/rustup-init" -o "$RUSTUP_TMP/rustup-init" || fail "Не удалось скачать rustup с официального сервера Rust."
  chmod +x "$RUSTUP_TMP/rustup-init"
  "$RUSTUP_TMP/rustup-init" -y --profile minimal --default-toolchain stable || fail "Не удалось установить Rust stable через rustup."
  rm -rf "$RUSTUP_TMP"
  export PATH="$HOME/.cargo/bin:$PATH"
fi

# rustup может присутствовать, но stable toolchain ещё не установлен.
export PATH="$HOME/.cargo/bin:$PATH"
if command -v rustup >/dev/null 2>&1; then
  rustup toolchain install stable --profile minimal || fail "Не удалось подготовить Rust stable toolchain."
  rustup default stable >/dev/null 2>&1 || fail "Не удалось выбрать Rust stable по умолчанию."
fi
command -v rustc >/dev/null 2>&1 || fail "После установки rustc всё ещё не найден."
command -v cargo >/dev/null 2>&1 || fail "После установки cargo всё ещё не найден."

printf "Node: %s\n" "$(node --version)"
printf "pnpm: %s\n" "$(pnpm --version)"
printf "Rust: %s\n\n" "$(rustc --version)"

printf "Установка зависимостей...\n"
pnpm install --frozen-lockfile

printf "\nСборка NOVA для macOS...\n"
pnpm tauri:build

BUNDLE_DIR="$ROOT/src-tauri/target/release/bundle"
[[ -d "$BUNDLE_DIR" ]] || fail "Сборка завершилась, но каталог bundle не найден."

printf "\nСборка завершена. Найденные пакеты:\n"
find "$BUNDLE_DIR" -maxdepth 3 \( -name "*.dmg" -o -name "*.app" \) -print

if command -v open >/dev/null 2>&1; then
  open "$BUNDLE_DIR"
fi

printf "\nГотово. Если macOS покажет предупреждение о неподписанном приложении, это связано с отсутствием Developer ID-подписи для этой локальной сборки.\n"
