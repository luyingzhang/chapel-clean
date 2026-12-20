# 共用：載入 nvm 與 ~/.bashrc 中的 ANTHROPIC_* 變數（.bashrc 在非互動式 shell 會提早 return）
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_NAME=chapel-clean
PORT=12201
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null 2>&1
if [ -f "$HOME/.bashrc" ]; then
  eval "$(grep -E '^[[:space:]]*export[[:space:]]+ANTHROPIC_[A-Z_]+=' "$HOME/.bashrc")"
fi
# 空字串的 ANTHROPIC_* 會讓 SDK 誤判，移除它們
for v in $(env | grep -oE '^ANTHROPIC_[A-Z_]+=' | tr -d '='); do
  [ -z "${!v}" ] && unset "$v"
done
cd "$APP_DIR" || exit 1
mkdir -p logs data
