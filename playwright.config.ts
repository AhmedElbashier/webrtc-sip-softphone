import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against the real lab (Kamailio + FreeSWITCH in Docker).
 * Start the lab first:  docker compose up -d
 * Chromium uses a fake microphone (a beep) and auto-accepts the mic prompt.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
    viewport: { width: 1180, height: 860 },
    permissions: ["microphone"],
    launchOptions: {
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
    },
  },
  webServer: {
    command: "npm run build && npm run preview",
    url: "http://localhost:5173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
