#!/usr/bin/env bash
# 重新啟動（會重新讀取 .env 與 ANTHROPIC_* 環境變數）
. "$(dirname "$0")/scripts-common.sh"
if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
  pm2 restart "$APP_NAME" --update-env
else
  pm2 start ecosystem.config.cjs --update-env
fi
pm2 save >/dev/null 2>&1
sleep 2
"$APP_DIR/check.sh"
