#!/usr/bin/env bash
# 啟動打掃忍者（pm2，port 12201）
. "$(dirname "$0")/scripts-common.sh"
command -v pm2 >/dev/null || npm i -g pm2
[ -d node_modules ] || npm ci --omit=dev
if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
  echo "[$APP_NAME] 已在執行，改為重新啟動"
  pm2 restart "$APP_NAME" --update-env
else
  pm2 start ecosystem.config.cjs --update-env
fi
pm2 save >/dev/null 2>&1
sleep 2
"$APP_DIR/check.sh"
