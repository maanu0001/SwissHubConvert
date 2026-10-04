import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 180_000,
    hookTimeout: 300_000,
    fileParallelism: false,
    globalSetup: ["tests/global-setup.ts"],
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://swisshub:swisshub@localhost:5432/swisshub_test",
      APP_SECRET: "test-secret-test-secret-test-secret-test-secret",
      STORAGE_DIR: "./tests/.tmp/storage",
      TMP_DIR: "./tests/.tmp/tmp",
      SECRETS_DIR: "./tests/.tmp/secrets",
      NODE_ENV: "test",
    },
  },
});
