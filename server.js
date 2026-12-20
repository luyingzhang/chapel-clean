'use strict';
const fs = require('fs');
const path = require('path');
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const { createApp } = require('./src/app');
const PORT = parseInt(process.env.PORT || '12201', 10);
const HOST = process.env.HOST || '127.0.0.1';
const app = createApp();

const server = app.listen(PORT, HOST, () => {
  console.log(`[打掃忍者] listening on http://${HOST}:${PORT}  BASE_URL=${process.env.BASE_URL || 'http://localhost:12201'}`);
});

// 自動提醒排程：每 30 分鐘檢查一次（預設關閉，見後台設定）
const timer = setInterval(() => {
  app.locals.runReminderScheduler().catch(e => console.error('reminder scheduler', e.message));
}, 30 * 60e3);
timer.unref();

function shutdown() { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); }
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
