import fs from "node:fs";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright configuration for MASARIK end-to-end tests.
 *
 * Execution model
 * ---------------
 * - Tests run against a PRODUCTION build (`next start`) so they validate what
 *   will actually be deployed. Run `npm run build` first, or point the suite at
 *   an already-running deployment with `PLAYWRIGHT_BASE_URL`.
 * - Public-journey tests need only the app (and, for data-dependent assertions,
 *   a reachable Supabase project). They never write data.
 * - Authenticated tests are opt-in: they run only when the matching
 *   `E2E_*_EMAIL` / `E2E_*_PASSWORD` variables exist and otherwise are reported
 *   as SKIPPED (never silently passed). Tests that create or mutate data
 *   additionally require `E2E_ALLOW_WRITES=1`.
 *
 * Optional variables may be placed in `.env.e2e` (git-ignored via `.env*`).
 * See docs/TESTING.md.
 */

function loadEnvFile(fileName: string): void {
  const filePath = path.resolve(__dirname, fileName);
  if (!fs.existsSync(filePath)) return;

  for (const rawLine of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separatorIndex = line.indexOf("=");
    if (separatorIndex === -1) continue;
    const key = line.slice(0, separatorIndex).trim();
    const value = line
      .slice(separatorIndex + 1)
      .trim()
      .replace(/^(['"])(.*)\1$/, "$2");
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

// `.env.e2e` holds test-account credentials; `.env.local` lets the spawned
// production server and the suite share the same Supabase configuration.
loadEnvFile(".env.e2e");
loadEnvFile(".env.local");

const PORT = Number(process.env.PLAYWRIGHT_PORT ?? 3000);
const externalBaseUrl = process.env.PLAYWRIGHT_BASE_URL?.trim();
const baseURL = externalBaseUrl || `http://127.0.0.1:${PORT}`;
const isCI = Boolean(process.env.CI);

// Optional: drive an already-installed browser ("chrome" | "msedge") instead of
// the Playwright-managed Chromium download. Useful on machines where
// `npx playwright install chromium` cannot reach the download CDN.
const channel = process.env.PLAYWRIGHT_CHANNEL?.trim() || undefined;

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./test-results",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  workers: isCI ? 2 : 3,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
  ],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    actionTimeout: 25_000,
    navigationTimeout: 40_000,
  },
  projects: [
    {
      name: "desktop-chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        channel,
      },
    },
    {
      name: "mobile-chromium",
      use: { ...devices["Pixel 5"], channel },
    },
  ],
  webServer: externalBaseUrl
    ? undefined
    : {
        command: `npm run start -- --port ${PORT}`,
        url: `http://127.0.0.1:${PORT}/en`,
        reuseExistingServer: !isCI,
        timeout: 120_000,
        stdout: "ignore",
        stderr: "pipe",
      },
});
