// social-mcp - PM2 config. Binds to 127.0.0.1 by default; expose behind nginx/TLS or a tunnel.
// Secrets come from .env in this folder (see .env.example), never from this file.
const logDir = `${process.env.HOME || "/tmp"}/.pm2/logs`;

module.exports = {
  apps: [
    {
      name: "social-mcp",
      cwd: __dirname,
      script: "dist/server.js",
      node_args: "--max-old-space-size=256",
      autorestart: true,
      max_restarts: 10,
      min_uptime: "10s",
      kill_timeout: 12000, // server.js force-exits after 10s on SIGTERM
      merge_logs: true,
      error_file: `${logDir}/social-mcp-error.log`,
      out_file: `${logDir}/social-mcp-out.log`,
    },
  ],
};
