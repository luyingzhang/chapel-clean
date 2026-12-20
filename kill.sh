#!/usr/bin/env bash
# 停止並從 pm2 移除
. "$(dirname "$0")/scripts-common.sh"
pm2 delete "$APP_NAME" 2>/dev/null && echo "[$APP_NAME] 已停止" || echo "[$APP_NAME] 沒有在執行"
pm2 save >/dev/null 2>&1
# 若仍有程序占用 port，列出供檢查（不強制終止其他程式）
if command -v ss >/dev/null && ss -ltnp 2>/dev/null | grep -q ":$PORT "; then
  echo "警告：port $PORT 仍被占用："; ss -ltnp | grep ":$PORT "
fi
