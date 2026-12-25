import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 20000,
    // Vitest defaults to one worker per core minus one, and each worker is a
    // full Node process, so memory would otherwise grow with the core count.
    maxWorkers: 4,
  },
});
