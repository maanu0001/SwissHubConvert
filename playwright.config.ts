import { defineConfig } from "@playwright/test";

/** UI end-to-end tests against a running instance (BASE_URL, default http://localhost:3000). */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 120_000,
  workers: 1,
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:3000",
    ignoreHTTPSErrors: process.env.INSECURE === "1",
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
});
