#!/usr/bin/env bash
# 健康檢查
. "$(dirname "$0")/scripts-common.sh"
ok=0
echo "== pm2 =="
pm2 describe "$APP_NAME" 2>/dev/null | grep -E "status|restarts|uptime|script path" || { echo "pm2 中找不到 $APP_NAME"; ok=1; }
echo "== 本機 http://127.0.0.1:$PORT/healthz =="
if curl -fsS --max-time 5 "http://127.0.0.1:$PORT/healthz"; then echo; else echo "本機健康檢查失敗"; ok=1; fi
if [ -f .env ] && grep -q '^BASE_URL=https' .env; then
  url=$(grep '^BASE_URL=' .env | cut -d= -f2-)
  echo "== $url/healthz =="
  if curl -fsS --max-time 8 "$url/healthz"; then echo; else echo "對外網址檢查失敗"; ok=1; fi
fi
echo "== 設定狀態 =="
for k in GOOGLE_CLIENT_ID SMTP_USER SMTP_PASS EMAIL_SEND_ENABLED; do
  if [ -f .env ] && grep -qE "^$k=.+" .env; then echo "$k: 已設定"; else echo "$k: 未設定"; fi
done
for k in ANTHROPIC_API_KEY ANTHROPIC_FEDERATION_RULE_ID ANTHROPIC_ORGANIZATION_ID ANTHROPIC_IDENTITY_TOKEN_FILE ANTHROPIC_SERVICE_ACCOUNT_ID; do
  if [ -n "${!k}" ]; then echo "$k: 已設定"; else echo "$k: 未設定"; fi
done
[ $ok -eq 0 ] && echo "結果：正常" || echo "結果：有問題"
exit $ok
