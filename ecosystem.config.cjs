// social-mcp - pm2 config. Binds to 127.0.0.1 only; reachable through nginx (social.najworks.com).
// Secrets come from .env in this folder (see .env.example), never from this file.
module.exports = {
  apps: [
    {
      name: "social-mcp",
      cwd: __dirname,
      script: "dist/server.js",
      interpreter: "/usr/bin/node",
      node_args: "--max-old-space-size=256",
      autorestart: true,
      max_restarts: 10,
      min_uptime: "10s",
      kill_timeout: 12000, // server.js force-exits after 10s on SIGTERM
      merge_logs: true,
      error_file: "/home/naradaagastya/.pm2/logs/social-mcp-error.log",
      out_file: "/home/naradaagastya/.pm2/logs/social-mcp-out.log",
    },
  ],
};
