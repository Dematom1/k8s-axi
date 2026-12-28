import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { decode } from "@toon-format/toon";
import { expect, test } from "vitest";

const liveTest = test.skipIf(process.env.K8S_AXI_LAB_LIVE !== "1");
const cliPath = resolve(
  process.env.K8S_AXI_TEST_PACKAGE ?? ".",
  "dist/bin/k8s-axi.js",
);
function run(args: string[]) {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    encoding: "utf8",
    env: process.env,
    timeout: 30_000,
  });
  if (result.error) throw result.error;
  return {
    status: result.status,
    stdout: result.stdout,
    data: decode(result.stdout, { strict: true }) as Record<string, unknown>,
  };
}

liveTest("statefulset views separate a ready set from a crash loop", () => {
  const healthy = run(["statefulsets", "view", "ledger", "-n", "fixtures"]);
  expect(healthy.status).toBe(0);
  expect(healthy.data).toMatchObject({
    statefulset: "ledger",
    ready: "1/1",
    status: "Ready",
    crashLooping: 0,
  });
  const broken = run([
    "statefulsets",
    "view",
    "ledger-crash",
    "-n",
    "fixtures",
  ]);
  expect(broken.data).toMatchObject({
    statefulset: "ledger-crash",
    status: "NotReady (0/1)",
    crashLooping: 1,
  });
  const list = run(["statefulsets", "-n", "fixtures", "--problems"]);
  expect(list.stdout).toContain("ledger-crash");
  expect(list.stdout).not.toMatch(/\bledger\b[^-]/);
});

liveTest("daemonset views separate a ready set from a crash loop", () => {
  expect(
    run(["daemonsets", "view", "agent", "-n", "fixtures"]).data,
  ).toMatchObject({ daemonset: "agent", status: "Ready", crashLooping: 0 });
  expect(
    run(["daemonsets", "view", "agent-crash", "-n", "fixtures"]).data,
  ).toMatchObject({ daemonset: "agent-crash", crashLooping: 1 });
});

liveTest("cronjob views report the last schedule and failed jobs", () => {
  expect(
    run(["cronjobs", "view", "cron-ok", "-n", "fixtures"]).data,
  ).toMatchObject({ cronjob: "cron-ok", failedJobs: 0 });
  const failing = run(["cronjobs", "view", "cron-fail", "-n", "fixtures"]);
  expect(failing.data).toMatchObject({
    cronjob: "cron-fail",
    status: "LastRunFailed",
  });
  expect(failing.data.failedJobs).toBeGreaterThanOrEqual(1);
  expect(run(["cronjobs", "-n", "fixtures", "--problems"]).stdout).toContain(
    "cron-fail",
  );
});

// Source: a newer failed run must stay visible when an older overlapping run
// succeeds after it.
liveTest(
  "a newer failed run shows although an older run succeeded later",
  () => {
    for (const args of [["cronjobs", "--problems"], ["triage"]])
      expect(run([...args, "-n", "fixtures"]).stdout, args.join(" ")).toMatch(
        /\bcron-overlap\b.*LastRunFailed/,
      );
    expect(
      run(["cronjobs", "view", "cron-overlap", "-n", "fixtures"]).data,
    ).toMatchObject({ active: 0, status: "LastRunFailed" });
  },
);

liveTest("limited read-only account can read the controller views", () => {
  for (const args of [
    ["statefulsets"],
    ["statefulsets", "view", "ledger"],
    ["daemonsets", "view", "agent"],
    ["cronjobs"],
    ["cronjobs", "view", "cron-ok"],
  ])
    expect(
      run([...args, "-n", "fixtures", "--context", "limited"]).status,
      args.join(" "),
    ).toBe(0);
});
