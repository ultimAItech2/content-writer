// pm2 process file:  pm2 start ecosystem.config.cjs && pm2 save
// HUB_PORT and HUB_NODE come from .env (deploy/remote-install.sh writes them), so the hub can
// run on a free port with its own Node runtime next to other apps on the same server.
require("dotenv").config({ path: __dirname + "/.env", quiet: true });

const port = process.env.HUB_PORT || "3000";
const node = process.env.HUB_NODE || "node";

module.exports = {
  apps: [
    {
      name: "hub-web",
      cwd: __dirname,
      script: "node_modules/next/dist/bin/next",
      args: `start -p ${port} -H 127.0.0.1`,
      interpreter: node,
      env: { NODE_ENV: "production" },
      max_memory_restart: "800M",
    },
    {
      name: "hub-worker",
      cwd: __dirname,
      script: "node_modules/tsx/dist/cli.mjs",
      args: "src/worker/index.ts",
      interpreter: node,
      env: { NODE_ENV: "production" },
      // Give running article generations time to finish on restart/deploy.
      kill_timeout: 600000,
    },
  ],
};
