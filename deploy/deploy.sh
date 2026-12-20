#!/usr/bin/env bash
# 從本機部署到正式機（不覆蓋 data/、.env、logs/）
set -euo pipefail
REMOTE=${REMOTE:-boris_lds@pgninja.com}
DIR=${DIR:-/home/boris_lds/run/chapel-clean}
cd "$(dirname "$0")/.."
npm test
rsync -az --delete \
  --exclude node_modules --exclude data --exclude logs --exclude .env --exclude .git \
  --exclude seed/members.local.json \
  ./ "$REMOTE:$DIR/"
# 成員名單只在正式機沒有時才複製（避免覆蓋）
if [ -f seed/members.local.json ]; then
  ssh "$REMOTE" "test -f $DIR/seed/members.local.json" || scp seed/members.local.json "$REMOTE:$DIR/seed/members.local.json"
fi
ssh "$REMOTE" "cd $DIR && bash -lc 'source ~/.nvm/nvm.sh >/dev/null; npm ci --omit=dev --no-audit --no-fund >/dev/null && ./restart.sh'"
