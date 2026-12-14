import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The worker and the dashboard share server-only modules (DB, Claude client).
  serverExternalPackages: ["pg"],
};

export default nextConfig;
