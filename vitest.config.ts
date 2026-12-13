import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const CLOUDFLARE_WORKERS_SPECIFIER = "cloudflare:workers";
const CLOUDFLARE_WORKERS_SHIM_PATH = fileURLToPath(
  new URL("./relay/tests/cloudflareWorkersShim.ts", import.meta.url),
);

export default defineConfig({
  plugins: [
    {
      name: "cloudflare-workers-test-shim",
      resolveId(source) {
        if (source === CLOUDFLARE_WORKERS_SPECIFIER) {
          return CLOUDFLARE_WORKERS_SHIM_PATH;
        }
        return null;
      },
    },
  ],
  test: {
    environment: "node",
    include: [
      "shared/tests/**/*.test.ts",
      "cli/tests/**/*.test.ts",
      "relay/tests/**/*.test.ts",
    ],
  },
});
