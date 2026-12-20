# 打掃忍者（chapel-clean）

讓小組成員用手機認領清潔區域、回報打掃進度、累積點數解鎖搞笑稱號的平台。
正式網址：https://chapel-clean.pgninja.com

## 功能
- 樓層簡圖（表格）一鍵認領，也有清單模式；回報進度 0～100%，可附照片
- 免登入就能用（選名字並記在手機上），也可以用 Google 登入綁定身分
- 點數、42 個里程碑稱號（例如累計打掃 3 樓男廁 3 次 →「三樓男廁鎮守使」）、排行榜
- 留言：公開、私訊、只給組長；邀約一起打掃；缺少物資回報
- 組長、副組長可以發公告（可置頂，可用 AI 擬稿）
- 後台：成員與權限、到期日與期別、提醒信（範本、預覽、草稿、確認後才寄出）、區域、API 用量、財務報表、設定、稽核紀錄

詳細設計決策請見 [DECISIONS.md](DECISIONS.md)。

## 本機開發
```bash
npm install
cp .env.example .env              # 填入 ADMIN_PASSWORD 等設定
cp seed/members.example.json seed/members.local.json   # 填入成員名單（不會進 git）
./start.sh                        # pm2 啟動，http://localhost:12201
./check.sh                        # 健康檢查
./restart.sh                      # 重新啟動（重新讀取 .env）
./kill.sh                         # 停止
npm test                          # 執行測試
```

## 環境變數
見 `.env.example`。重點：
- `GOOGLE_CLIENT_ID`／`GOOGLE_CLIENT_SECRET`：Google OAuth，Callback 為 `https://chapel-clean.pgninja.com/auth/google/callback`
- `SMTP_USER`／`SMTP_PASS`：Gmail 與 Google「應用程式密碼」；`EMAIL_SEND_ENABLED=true` 才會真的寄信
- Claude API：正式環境使用 `~/.bashrc` 裡的 `ANTHROPIC_*`（Workload Identity Federation），`start.sh` 會自動載入

## 目錄
```
server.js            入口（讀取 .env、啟動、排程）
src/app.js           Express 應用程式、安全設定
src/db.js            SQLite 結構與初始資料
src/points.js        點數與稱號引擎
src/ai.js            Claude API 呼叫、用量與費用紀錄
src/mail.js          提醒信
src/routes/          API
public/              前台（index.html）與後台（admin.html）、自繪 SVG 圖示
test/                node:test 測試
deploy/              nginx 設定與部署腳本
```
