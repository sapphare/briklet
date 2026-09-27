#!/bin/bash
# ─────────────────────────────────────────────────────────────
#  Briklet — запуск в один клик (для друзей)
#
#  macOS помечает приложение, скачанное из интернета
#  (Telegram / почта / браузер), меткой «quarantine» и
#  блокирует его запуск. Этот скрипт снимает метку с DMG и
#  установленного приложения, ставит Briklet в /Applications
#  и запускает его. Пароль не нужен, защита macOS при этом
#  не отключается.
# ─────────────────────────────────────────────────────────────

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"

# Куда ставить приложение (по умолчанию — /Applications)
DEST_DIR="${DEST_DIR:-/Applications}"

# 1. Ищем DMG — рядом со скриптом или в ~/Downloads
DMG=""
for c in "$DIR/Briklet.dmg" "$HOME/Downloads/Briklet.dmg"; do
  [ -f "$c" ] && DMG="$c" && break
done

if [ -z "$DMG" ]; then
  echo ""
  echo "  ❌ Не найден файл Briklet.dmg"
  echo "     Положи его рядом с этим скриптом (или в папку Downloads)"
  echo "     и запусти скрипт ещё раз."
  echo ""
  read -r -p "  Нажми Enter, чтобы закрыть… " _
  exit 1
fi

# 2. Снимаем метку quarantine с самого DMG
xattr -d com.apple.quarantine "$DMG" 2>/dev/null || true

# 3. Монтируем DMG (если ещё не смонтирован)
if [ ! -d "/Volumes/Briklet/Briklet.app" ]; then
  hdiutil attach "$DMG" -nobrowse >/dev/null 2>&1 || true
  for _ in $(seq 1 20); do
    [ -d "/Volumes/Briklet/Briklet.app" ] && break
    sleep 0.5
  done
fi

if [ ! -d "/Volumes/Briklet/Briklet.app" ]; then
  echo ""
  echo "  ❌ Не получилось открыть DMG."
  echo "     Попробуй вручную: двойной клик по Briklet.dmg → «Открыть»."
  echo ""
  read -r -p "  Нажми Enter, чтобы закрыть… " _
  exit 1
fi

APP_SRC="/Volumes/Briklet/Briklet.app"
APP_DEST="$DEST_DIR/Briklet.app"

# 4. Ставим приложение (если его ещё нет)
if [ ! -d "$APP_DEST" ]; then
  echo "  📦 Устанавливаю Briklet в $DEST_DIR …"
  if ! cp -R "$APP_SRC" "$APP_DEST" 2>/dev/null; then
    echo "  ⚠️  Нет прав на запись в $DEST_DIR — запускаю прямо из DMG."
    APP_DEST="$APP_SRC"
  fi
fi

# 5. Снимаем метку quarantine с приложения (и с копии в DMG на всякий случай)
xattr -r -d com.apple.quarantine "$APP_DEST" 2>/dev/null || true
xattr -r -d com.apple.quarantine "$APP_SRC" 2>/dev/null || true

# 6. Запускаем
echo "  🚀 Запускаю Briklet…"
open "$APP_DEST"
