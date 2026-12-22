import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";

const summaryPath = join(process.cwd(), "ledger", "summary.json");

const nextConfig: NextConfig = {
  env: {
    LEDGER_BUILD_SUMMARY: existsSync(summaryPath) ? readFileSync(summaryPath, "utf8") : "",
  },
};

export default nextConfig;
