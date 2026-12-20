module.exports = {
  apps: [{
    name: 'chapel-clean',
    script: 'server.js',
    cwd: __dirname,
    instances: 1,            // SQLite + 記憶體限流：單一程序
    exec_mode: 'fork',
    max_memory_restart: '300M',
    env: { NODE_ENV: 'production', PORT: '12201', NODE_NO_WARNINGS: '1' },
    out_file: './logs/out.log',
    error_file: './logs/error.log',
    time: true,
  }],
};
