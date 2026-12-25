import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 20000,
    // Each worker is a full Node process, and `vitest run` defaults to one per
    // core minus one. The minimum keeps that default on small machines, such as
    // CI runners, where a plain 4 would start more workers instead of fewer.
    maxWorkers: Math.min(4, Math.max(1, availableParallelism() - 1)),
  },
});
