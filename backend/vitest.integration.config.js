import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.integration.test.js"],
    pool: "forks",
    maxWorkers: 1,
    minWorkers: 1,
    fileParallelism: false,
    sequence: {
      concurrent: false,
    },
    testTimeout: 120_000,
    hookTimeout: 900_000,
  },
});
