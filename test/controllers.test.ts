import { expect, test } from "vitest";
import {
  cronJobRows,
  workloadRow,
  isCrashLooping,
} from "../src/model/workloads.js";
import { cli } from "./helpers.js";
import { lab, targetRules } from "./lab.js";

const now = Date.parse("2026-12-20T12:00:00Z");
const row = (
  raw: Record<string, unknown>,
  noun: "statefulsets" | "daemonsets" | "cronjobs",
) => workloadRow(raw, noun, false, now);

test.each([
  [
    "all ready",
    { spec: { replicas: 3 }, status: { readyReplicas: 3, updatedReplicas: 3 } },
    { problem: false, status: "Ready", ready: "3/3", updated: "3/3" },
  ],
  [
    "missing replica",
    { spec: { replicas: 3 }, status: { readyReplicas: 2, updatedReplicas: 3 } },
    { problem: true, status: "NotReady (2/3)", ready: "2/3" },
  ],
  [
    "rolling update in progress",
    {
      spec: { replicas: 3 },
      status: {
        readyReplicas: 3,
        updatedReplicas: 1,
        currentRevision: "web-1",
        updateRevision: "web-2",
      },
    },
    { problem: false, status: "Updating", updated: "1/3" },
  ],
  [
    "partitioned canary is not an update in progress",
    {
      spec: {
        replicas: 3,
        updateStrategy: { rollingUpdate: { partition: 2 } },
      },
      status: {
        readyReplicas: 3,
        updatedReplicas: 1,
        currentRevision: "web-1",
        updateRevision: "web-2",
      },
    },
    { problem: false, status: "Ready" },
  ],
  [
    "stale generation",
    {
      metadata: { generation: 4 },
      spec: { replicas: 1 },
      status: { observedGeneration: 3, readyReplicas: 1 },
    },
    { problem: true, status: "StaleGeneration" },
  ],
  [
    "scaled to zero",
    { spec: { replicas: 0 }, status: {} },
    { problem: false, status: "ScaledToZero" },
  ],
])("statefulset %s", (_name, raw, expected) => {
  const r = row(raw, "statefulsets");
  expect({ problem: r.problem, ...r.cells }).toMatchObject(expected);
});

test.each([
  [
    "all nodes ready",
    {
      status: {
        desiredNumberScheduled: 3,
        numberReady: 3,
        updatedNumberScheduled: 3,
      },
    },
    { problem: false, status: "Ready", ready: "3/3" },
  ],
  [
    "unavailable node pod",
    {
      status: {
        desiredNumberScheduled: 3,
        numberReady: 2,
        numberUnavailable: 1,
        updatedNumberScheduled: 3,
      },
    },
    { problem: true, status: "Unavailable (1)", ready: "2/3" },
  ],
  [
    "misscheduled",
    {
      status: {
        desiredNumberScheduled: 2,
        numberReady: 2,
        numberMisscheduled: 1,
        updatedNumberScheduled: 2,
      },
    },
    { problem: true, status: "Misscheduled (1)" },
  ],
  [
    "rolling update in progress",
    {
      status: {
        desiredNumberScheduled: 3,
        numberReady: 3,
        updatedNumberScheduled: 1,
      },
    },
    { problem: false, status: "Updating", updated: "1/3" },
  ],
  [
    "no nodes match",
    { status: {} },
    { problem: false, status: "NoNodesScheduled", ready: "0/0" },
  ],
])("daemonset %s", (_name, raw, expected) => {
  const r = row(raw, "daemonsets");
  expect({ problem: r.problem, ...r.cells }).toMatchObject(expected);
});

const hourAgo = "2026-12-20T11:00:00Z";
const twoHoursAgo = "2026-12-20T10:00:00Z";
test.each([
  [
    "last run succeeded",
    {
      spec: { schedule: "0 * * * *" },
      status: { lastScheduleTime: hourAgo, lastSuccessfulTime: hourAgo },
    },
    {
      problem: false,
      status: "Idle",
      schedule: "0 * * * *",
      "last-schedule": "1h ago",
    },
  ],
  [
    "last run failed after an earlier success",
    {
      spec: { schedule: "0 * * * *" },
      status: { lastScheduleTime: hourAgo, lastSuccessfulTime: twoHoursAgo },
    },
    { problem: true, status: "LastRunFailed", "last-success": "2h ago" },
  ],
  [
    "never succeeded",
    { spec: {}, status: { lastScheduleTime: hourAgo } },
    { problem: true, status: "LastRunFailed", "last-success": "never" },
  ],
  [
    "run in flight is not a failure",
    {
      spec: {},
      status: { lastScheduleTime: hourAgo, active: [{ name: "x-1" }] },
    },
    { problem: false, status: "Active", active: 1 },
  ],
  [
    "suspended",
    { spec: { suspend: true }, status: { lastScheduleTime: hourAgo } },
    { problem: false, status: "Suspended" },
  ],
  [
    "never scheduled",
    { spec: {}, status: {} },
    { problem: false, status: "NeverScheduled", "last-schedule": "never" },
  ],
])("cronjob %s", (_name, raw, expected) => {
  const r = row(raw, "cronjobs");
  expect({ problem: r.problem, ...r.cells }).toMatchObject(expected);
});

// Source: a CronJob is classified from its newest owned Job, so an older
// overlapping run that succeeds later cannot hide a newer failed run.
const overlapCron = (status: object, spec: object = {}) => ({
  metadata: { name: "report", namespace: "sandbox", uid: "c1" },
  spec: { schedule: "0 * * * *", concurrencyPolicy: "Allow", ...spec },
  status,
});
const cronRun = (
  name: string,
  creationTimestamp: string,
  condition?: "Failed" | "Complete",
  uid = "c1",
) => ({
  metadata: {
    name,
    namespace: "sandbox",
    creationTimestamp,
    ownerReferences: [{ kind: "CronJob", name: "report", uid }],
  },
  spec: {},
  status: {
    conditions: condition ? [{ type: condition, status: "True" }] : [],
  },
});
const olderSucceededLater = {
  lastScheduleTime: hourAgo,
  lastSuccessfulTime: "2026-12-20T11:20:00Z",
};
test.each([
  [
    "newer run failed, older one succeeded later",
    olderSucceededLater,
    [
      cronRun("report-2", hourAgo, "Failed"),
      cronRun("report-1", twoHoursAgo, "Complete"),
    ],
    { problem: true, status: "LastRunFailed" },
  ],
  [
    "newer run failed, older one still running",
    { lastScheduleTime: hourAgo, active: [{ name: "report-1" }] },
    [cronRun("report-1", twoHoursAgo), cronRun("report-2", hourAgo, "Failed")],
    { problem: true, status: "LastRunFailed", active: 1 },
  ],
  [
    "newer run succeeded, older one failed later",
    { lastScheduleTime: hourAgo, lastSuccessfulTime: hourAgo },
    [
      cronRun("report-1", twoHoursAgo, "Failed"),
      cronRun("report-2", hourAgo, "Complete"),
    ],
    { problem: false, status: "Idle" },
  ],
  [
    "newest Job deleted, so the CronJob's own times decide",
    { lastScheduleTime: hourAgo, lastSuccessfulTime: twoHoursAgo },
    [cronRun("report-1", twoHoursAgo, "Complete")],
    { problem: true, status: "LastRunFailed" },
  ],
  [
    "failed Job of a deleted CronJob with the same name",
    { lastScheduleTime: hourAgo, lastSuccessfulTime: hourAgo },
    [cronRun("report-old", "2026-12-20T11:30:00Z", "Failed", "c0")],
    { problem: false, status: "Idle" },
  ],
])("cronjob with Jobs: %s", (_name, status, jobs, expected) => {
  const [r] = cronJobRows([overlapCron(status)], jobs, false, now);
  expect({ problem: r?.problem, ...r?.cells }).toMatchObject(expected);
});

test("list, --problems, view and triage all show the newer failed run", () => {
  const environment = lab([
    {
      prefix: ["get", "cronjob.batch", "report"],
      stdout: JSON.stringify(overlapCron(olderSucceededLater)),
    },
    {
      prefix: ["get", "cronjobs.batch"],
      stdout: JSON.stringify({ items: [overlapCron(olderSucceededLater)] }),
    },
    {
      prefix: ["get", "jobs.batch"],
      stdout: JSON.stringify({
        items: [
          cronRun("report-1", twoHoursAgo, "Complete"),
          cronRun("report-2", hourAgo, "Failed"),
        ],
      }),
    },
    ...targetRules(),
  ]);
  try {
    const failed = { cronjob: "report", status: "LastRunFailed" };
    expect(cli(["cronjobs"], environment.env).data).toMatchObject({
      cronjobs: [failed],
    });
    expect(
      cli(["cronjobs", "--problems", "-l", "app=report"], environment.env).data,
    ).toMatchObject({ cronjobs: [failed] });
    expect(
      environment
        .calls()
        .filter((call) => call.args[1] === "jobs.batch")
        .flatMap((call) => call.args)
        .filter((arg: string) => arg.startsWith("--selector")),
    ).toEqual([]);
    expect(
      cli(["cronjobs", "view", "report"], environment.env).data,
    ).toMatchObject(failed);
    const { problems } = cli(["triage"], environment.env).data as {
      problems: object[];
    };
    expect(problems).toContainEqual(
      expect.objectContaining({
        object: "cronjobs/sandbox/report",
        status: "LastRunFailed",
      }),
    );
  } finally {
    environment.clean();
  }
});

const crashingPod = (name: string, owner: object) => ({
  metadata: { name, namespace: "sandbox", ownerReferences: [owner] },
  spec: { containers: [{ name: "app" }] },
  status: {
    phase: "Running",
    containerStatuses: [
      {
        name: "app",
        ready: false,
        restartCount: 5,
        state: { waiting: { reason: "CrashLoopBackOff" } },
        lastState: { terminated: { reason: "Error", exitCode: 1 } },
      },
    ],
  },
});
const healthyPod = (name: string, owner: object) => ({
  metadata: { name, namespace: "sandbox", ownerReferences: [owner] },
  spec: { containers: [{ name: "app" }] },
  status: {
    phase: "Running",
    conditions: [{ type: "Ready", status: "True" }],
    containerStatuses: [{ name: "app", ready: true, restartCount: 0 }],
  },
});

test("statefulset view surfaces crash-looping pods owned by it only", () => {
  const owner = { kind: "StatefulSet", name: "db", uid: "u1" };
  const environment = lab([
    {
      prefix: ["get", "statefulset.apps", "db"],
      stdout: JSON.stringify({
        metadata: { name: "db", namespace: "sandbox", uid: "u1" },
        spec: { replicas: 2 },
        status: { readyReplicas: 1, updatedReplicas: 2 },
      }),
    },
    {
      prefix: ["get", "pods"],
      stdout: JSON.stringify({
        items: [
          healthyPod("db-0", owner),
          crashingPod("db-1", owner),
          crashingPod("other-0", { kind: "StatefulSet", name: "other" }),
        ],
      }),
    },
    ...targetRules(),
  ]);
  try {
    const result = cli(["statefulsets", "view", "db"], environment.env);
    expect(result.status, result.stdout).toBe(0);
    expect(result.data).toMatchObject({
      statefulset: "db",
      ready: "1/2",
      status: "NotReady (1/2)",
      pods: "1 problem of 2",
      crashLooping: 1,
      podList: [
        { pod: "db-1", status: "CrashLoopBackOff", restarts: 5 },
        { pod: "db-0", status: "Running" },
      ],
    });
  } finally {
    environment.clean();
  }
});

// Source: the live lab read crashLooping 0 for a pod it caught mid-restart.
// These are the states Kubernetes reported for one container that exits with 3
// at once, in the order it reported them.
const crashLoopReadings = [
  {
    ready: true,
    restartCount: 2,
    state: { running: { startedAt: "2026-12-30T08:36:08Z" } },
    lastState: {
      terminated: {
        exitCode: 3,
        reason: "Error",
        startedAt: "2026-12-30T08:35:54Z",
        finishedAt: "2026-12-30T08:35:54Z",
      },
    },
  },
  {
    ready: false,
    restartCount: 2,
    state: {
      terminated: {
        exitCode: 3,
        reason: "Error",
        startedAt: "2026-12-30T08:36:08Z",
        finishedAt: "2026-12-30T08:36:08Z",
      },
    },
    lastState: {
      terminated: {
        exitCode: 3,
        reason: "Error",
        startedAt: "2026-12-30T08:35:54Z",
        finishedAt: "2026-12-30T08:35:54Z",
      },
    },
  },
  {
    ready: false,
    restartCount: 2,
    state: { waiting: { reason: "CrashLoopBackOff" } },
    lastState: {
      terminated: {
        exitCode: 3,
        reason: "Error",
        startedAt: "2026-12-30T08:36:08Z",
        finishedAt: "2026-12-30T08:36:08Z",
      },
    },
  },
];
test("a crash loop counts whichever state between restarts is read", () => {
  const now = Date.parse("2026-12-30T08:36:09Z");
  for (const reading of crashLoopReadings)
    for (const ready of [true, false])
      for (const restartCount of [2, 3, 4, 5, 6])
        for (const field of ["containerStatuses", "initContainerStatuses"]) {
          // Kubernetes reports only a running container as ready.
          if (ready && !reading.state.running) continue;
          const status = { ...reading, ready, restartCount };
          expect(
            isCrashLooping({ status: { [field]: [status] } }, now),
            `${field} ${JSON.stringify(status)}`,
          ).toBe(true);
        }
});

test("a restarted container stops counting 10 minutes after its last crash", () => {
  const pod = { status: { containerStatuses: [crashLoopReadings[0]] } };
  const crashed = Date.parse("2026-12-30T08:35:54Z");
  expect(isCrashLooping(pod, crashed + 600_000)).toBe(true);
  expect(isCrashLooping(pod, crashed + 601_000)).toBe(false);
});

test("a crash loop caught between restarts still counts", () => {
  const pod = {
    status: {
      containerStatuses: [
        {
          ready: false,
          restartCount: 3,
          state: { terminated: { reason: "Error", exitCode: 3 } },
          lastState: { terminated: { reason: "Error", exitCode: 3 } },
        },
      ],
    },
  };
  expect(isCrashLooping(pod)).toBe(true);
  expect(
    isCrashLooping({
      status: {
        containerStatuses: [
          {
            ready: false,
            restartCount: 1,
            state: { terminated: { exitCode: 3 } },
          },
        ],
      },
    }),
  ).toBe(false);
});

test("a container that recovered long ago and now fails readiness is not a crash loop", () => {
  const status = (state: object) => ({
    status: {
      containerStatuses: [
        {
          ready: false,
          restartCount: 3,
          state,
          lastState: {
            terminated: {
              reason: "Error",
              exitCode: 1,
              finishedAt: "2026-12-20T01:00:00Z",
            },
          },
        },
      ],
    },
  });
  expect(
    isCrashLooping(status({ running: { startedAt: "2026-12-20T01:00:05Z" } })),
  ).toBe(false);
  expect(
    isCrashLooping(status({ terminated: { reason: "Error", exitCode: 1 } })),
  ).toBe(true);
});

test("init-container crash loops count, completed retries do not", () => {
  expect(
    isCrashLooping({
      status: {
        initContainerStatuses: [
          { ready: false, state: { waiting: { reason: "CrashLoopBackOff" } } },
        ],
      },
    }),
  ).toBe(true);
  expect(
    isCrashLooping({
      status: {
        phase: "Succeeded",
        containerStatuses: [
          {
            ready: false,
            restartCount: 2,
            state: { terminated: { reason: "Completed", exitCode: 0 } },
            lastState: { terminated: { reason: "Error", exitCode: 1 } },
          },
        ],
      },
    }),
  ).toBe(false);
});

test("cronjob pods join through the Job UID, not only its name", () => {
  const cron = { kind: "CronJob", name: "report", uid: "c1" };
  const environment = lab([
    {
      prefix: ["get", "cronjob.batch", "report"],
      stdout: JSON.stringify({
        metadata: { name: "report", namespace: "sandbox", uid: "c1" },
        spec: {},
        status: {},
      }),
    },
    {
      prefix: ["get", "jobs.batch"],
      stdout: JSON.stringify({
        items: [
          {
            metadata: {
              name: "report-1",
              namespace: "sandbox",
              uid: "j1",
              ownerReferences: [cron],
            },
            status: {},
          },
        ],
      }),
    },
    {
      prefix: ["get", "pods"],
      stdout: JSON.stringify({
        items: [
          crashingPod("report-1-a", {
            kind: "Job",
            name: "report-1",
            uid: "j1",
          }),
          crashingPod("report-1-old", {
            kind: "Job",
            name: "report-1",
            uid: "stale",
          }),
        ],
      }),
    },
    ...targetRules(),
  ]);
  try {
    const result = cli(["cronjobs", "view", "report"], environment.env);
    expect(result.data).toMatchObject({ pods: "1 problem of 1" });
  } finally {
    environment.clean();
  }
});

test("cronjob view flags a truncated job list", () => {
  const cron = { kind: "CronJob", name: "report", uid: "c1" };
  const items = Array.from({ length: 21 }, (_, i) => ({
    metadata: {
      name: `report-${i}`,
      namespace: "sandbox",
      uid: `j${i}`,
      ownerReferences: [cron],
    },
    status: {},
  }));
  const environment = lab([
    {
      prefix: ["get", "cronjob.batch", "report"],
      stdout: JSON.stringify({
        metadata: { name: "report", namespace: "sandbox", uid: "c1" },
        spec: {},
        status: {},
      }),
    },
    { prefix: ["get", "jobs.batch"], stdout: JSON.stringify({ items }) },
    ...targetRules(),
  ]);
  try {
    expect(
      cli(["cronjobs", "view", "report"], environment.env).data,
    ).toMatchObject({ jobsTruncated: true });
    expect(
      cli(["cronjobs", "view", "report", "--full"], environment.env).data,
    ).not.toHaveProperty("jobsTruncated");
  } finally {
    environment.clean();
  }
});

test("daemonset view surfaces crash-looping pods", () => {
  const owner = { kind: "DaemonSet", name: "agent" };
  const environment = lab([
    {
      prefix: ["get", "daemonset.apps", "agent"],
      stdout: JSON.stringify({
        metadata: { name: "agent", namespace: "sandbox" },
        spec: {},
        status: {
          desiredNumberScheduled: 2,
          numberReady: 1,
          numberUnavailable: 1,
          updatedNumberScheduled: 2,
        },
      }),
    },
    {
      prefix: ["get", "pods"],
      stdout: JSON.stringify({
        items: [healthyPod("agent-a", owner), crashingPod("agent-b", owner)],
      }),
    },
    ...targetRules(),
  ]);
  try {
    const result = cli(["get", "ds", "agent"], environment.env);
    expect(result.status, result.stdout).toBe(0);
    expect(result.data).toMatchObject({
      daemonset: "agent",
      status: "Unavailable (1)",
      unavailable: 1,
      crashLooping: 1,
    });
  } finally {
    environment.clean();
  }
});

test("cronjob view lists failed jobs and the pods of its jobs", () => {
  const cron = { kind: "CronJob", name: "report", uid: "c1" };
  const job = (name: string, conditions: object[], owner: object = cron) => ({
    metadata: { name, namespace: "sandbox", ownerReferences: [owner] },
    spec: { completions: 1 },
    status: { conditions },
  });
  const environment = lab([
    {
      prefix: ["get", "cronjob.batch", "report"],
      stdout: JSON.stringify({
        metadata: { name: "report", namespace: "sandbox", uid: "c1" },
        spec: { schedule: "*/5 * * * *", concurrencyPolicy: "Forbid" },
        status: { lastScheduleTime: "2026-12-20T11:55:00Z" },
      }),
    },
    {
      prefix: ["get", "jobs.batch"],
      stdout: JSON.stringify({
        items: [
          job("report-1", [{ type: "Complete", status: "True" }]),
          job("report-2", [
            { type: "Failed", status: "True", reason: "BackoffLimitExceeded" },
          ]),
          job(
            "unrelated-1",
            [{ type: "Failed", status: "True", reason: "DeadlineExceeded" }],
            { kind: "CronJob", name: "other" },
          ),
        ],
      }),
    },
    {
      prefix: ["get", "pods"],
      stdout: JSON.stringify({
        items: [
          crashingPod("report-2-x", { kind: "Job", name: "report-2" }),
          crashingPod("unrelated-1-x", { kind: "Job", name: "unrelated-1" }),
        ],
      }),
    },
    ...targetRules(),
  ]);
  try {
    const result = cli(["cronjobs", "view", "report"], environment.env);
    expect(result.status, result.stdout).toBe(0);
    expect(result.data).toMatchObject({
      cronjob: "report",
      schedule: "*/5 * * * *",
      concurrency: "Forbid",
      status: "LastRunFailed",
      failedJobs: 1,
      jobs: [
        { job: "report-2", status: "Failed (BackoffLimitExceeded)" },
        { job: "report-1", status: "Complete" },
      ],
      pods: "1 problem of 1",
      crashLooping: 1,
    });
  } finally {
    environment.clean();
  }
});

test.each([
  ["statefulsets", "statefulsets.apps", "statefulset"],
  ["daemonsets", "daemonsets.apps", "daemonset"],
  ["cronjobs", "cronjobs.batch", "cronjob"],
])("%s list is read-only and --problems filters", (noun, resource, key) => {
  const environment = lab([
    {
      prefix: ["get", resource],
      stdout: JSON.stringify({
        items: [
          {
            metadata: { name: "ok", namespace: "sandbox" },
            spec: { replicas: 1 },
            status: { readyReplicas: 1, updatedReplicas: 1 },
          },
          {
            metadata: { name: "bad", namespace: "sandbox" },
            spec: { replicas: 2 },
            status: {
              readyReplicas: 0,
              desiredNumberScheduled: 2,
              numberReady: 0,
              numberUnavailable: 2,
              lastScheduleTime: "2026-12-20T11:00:00Z",
            },
          },
        ],
      }),
    },
    ...targetRules(),
  ]);
  try {
    const result = cli([noun, "--problems"], environment.env);
    expect(result.status, result.stdout).toBe(0);
    const rows = (result.data as { [k: string]: { [k: string]: string }[] })[
      noun
    ];
    expect(rows?.map((r) => r[key])).toEqual(["bad"]);
    expect(
      environment.calls().every((call) => call.args[0] !== "rollout"),
    ).toBe(true);
  } finally {
    environment.clean();
  }
});

test("get and describe aliases route to the named views", () => {
  const environment = lab([
    {
      prefix: ["get", "cronjob.batch", "report"],
      stdout: JSON.stringify({
        metadata: { name: "report", namespace: "sandbox" },
        spec: { schedule: "@daily" },
        status: {},
      }),
    },
    ...targetRules(),
  ]);
  try {
    for (const args of [
      ["get", "cronjob", "report"],
      ["describe", "cj", "report"],
    ]) {
      const result = cli(args, environment.env);
      expect(result.status, result.stdout).toBe(0);
      expect(result.data).toMatchObject({ cronjob: "report" });
    }
  } finally {
    environment.clean();
  }
});

test("triage counts the new workload checks", () => {
  const environment = lab([...targetRules()]);
  try {
    const result = cli(["triage"], environment.env);
    const checks = (result.data as { checks: { check: string }[] }).checks.map(
      (c) => c.check,
    );
    expect(checks).toEqual(
      expect.arrayContaining(["statefulsets", "daemonsets", "cronjobs"]),
    );
  } finally {
    environment.clean();
  }
});
