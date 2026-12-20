// PM2: pm2 start ecosystem.config.js && pm2 save
module.exports = {
  apps: [
    {
      name: 'ml-whatsapp-bot',
      script: 'dist/index.js',
      cwd: __dirname,
      instances: 1,            // NUNCA use mais de 1 instância (sessão do WhatsApp é única)
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 20,
      min_uptime: '30s',
      restart_delay: 5000,
      max_memory_restart: '400M',
      time: true,
      env: { NODE_ENV: 'production' },
    },
  ],
};
