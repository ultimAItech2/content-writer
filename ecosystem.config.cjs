// pm2 process file for the EC2 instance:  pm2 start ecosystem.config.cjs && pm2 save
module.exports = {
  apps: [
    {
      name: "hub-web",
      script: "node_modules/next/dist/bin/next",
      args: "start -p 3000 -H 127.0.0.1",
      env: { NODE_ENV: "production" },
      max_memory_restart: "800M",
    },
    {
      name: "hub-worker",
      script: "node_modules/tsx/dist/cli.mjs",
      args: "src/worker/index.ts",
      env: { NODE_ENV: "production" },
      // Give running article generations time to finish on restart/deploy.
      kill_timeout: 600000,
    },
  ],
};
