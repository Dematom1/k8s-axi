import { object, objects, text, number, type Obj } from "../kubectl.js";
import { age } from "./time.js";
import { endedRecently, podRow } from "./pods.js";
import { conditionRows } from "./nodes.js";
import type { Row, ListSpec } from "../render.js";
export type WorkloadNoun =
  "deployments" | "statefulsets" | "daemonsets" | "jobs" | "cronjobs" | "pvcs";
export const workloadSpecs: Record<WorkloadNoun, ListSpec> = {
  deployments: {
    noun: "deployments",
    defaults: ["deployment", "ready", "updated", "status"],
    fields: ["deployment", "ready", "updated", "status", "age"],
  },
  statefulsets: {
    noun: "statefulsets",
    defaults: ["statefulset", "ready", "updated", "status"],
    fields: ["statefulset", "ready", "updated", "status", "age"],
  },
  daemonsets: {
    noun: "daemonsets",
    defaults: ["daemonset", "ready", "updated", "status"],
    fields: ["daemonset", "ready", "updated", "status", "age"],
  },
  cronjobs: {
    noun: "cronjobs",
    defaults: ["cronjob", "schedule", "last-schedule", "status"],
    fields: [
      "cronjob",
      "schedule",
      "last-schedule",
      "last-success",
      "active",
      "status",
      "age",
    ],
  },
  jobs: {
    noun: "jobs",
    defaults: ["job", "completions", "status", "age"],
    fields: ["job", "completions", "status", "age"],
  },
  pvcs: {
    noun: "pvcs",
    defaults: ["pvc", "status", "capacity", "age"],
    fields: ["pvc", "status", "capacity", "age"],
  },
};
export function workloadRow(
  raw: Obj,
  noun: WorkloadNoun,
  all = false,
  now = Date.now(),
  newestJob?: Obj,
): Row {
  const m = object(raw.metadata),
    s = object(raw.status),
    spec = object(raw.spec),
    created = text(m.creationTimestamp),
    id = `${all ? text(m.namespace) + "/" : ""}${text(m.name)}`;
  let status: string, problem: boolean;
  let cells: Row["cells"];
  switch (noun) {
    case "deployments": {
      const desired = number(spec.replicas, 1),
        conds = objects(s.conditions);
      const failed = conds.filter(
        (c) =>
          c.status === "False" &&
          (c.type === "Progressing" || (c.type === "Available" && desired > 0)),
      );
      const stale = number(s.observedGeneration) < number(m.generation);
      problem = stale || failed.length > 0;
      status = stale
        ? "StaleGeneration"
        : failed
            .map((c) => `${text(c.type)}=${text(c.reason, "False")}`)
            .join(";") || (desired === 0 ? "ScaledToZero" : "Available");
      cells = {
        deployment: id,
        ready: `${number(s.readyReplicas)}/${desired}`,
        updated: `${number(s.updatedReplicas)}/${desired}`,
        status,
        age: age(created),
      };
      break;
    }
    case "statefulsets": {
      const desired = number(spec.replicas, 1),
        ready = number(s.readyReplicas),
        updated = number(s.updatedReplicas),
        partition = number(
          object(object(spec.updateStrategy).rollingUpdate).partition,
        ),
        stale = number(s.observedGeneration) < number(m.generation),
        revisionsDiffer =
          text(s.updateRevision) !== "" &&
          text(s.updateRevision) !== text(s.currentRevision);
      problem = stale || ready < desired;
      status = stale
        ? "StaleGeneration"
        : ready < desired
          ? `NotReady (${ready}/${desired})`
          : desired === 0
            ? "ScaledToZero"
            : revisionsDiffer &&
                text(object(spec.updateStrategy).type) !== "OnDelete" &&
                updated < Math.max(0, desired - partition)
              ? "Updating"
              : "Ready";
      cells = {
        statefulset: id,
        ready: `${ready}/${desired}`,
        updated: `${updated}/${desired}`,
        status,
        age: age(created, now),
      };
      break;
    }
    case "daemonsets": {
      const desired = number(s.desiredNumberScheduled),
        ready = number(s.numberReady),
        updated = number(s.updatedNumberScheduled),
        unavailable = number(s.numberUnavailable),
        misscheduled = number(s.numberMisscheduled),
        stale = number(s.observedGeneration) < number(m.generation);
      problem = stale || unavailable > 0 || misscheduled > 0 || ready < desired;
      status = stale
        ? "StaleGeneration"
        : unavailable > 0 || ready < desired
          ? `Unavailable (${Math.max(unavailable, desired - ready)})`
          : misscheduled > 0
            ? `Misscheduled (${misscheduled})`
            : desired === 0
              ? "NoNodesScheduled"
              : updated < desired &&
                  text(object(spec.updateStrategy).type) !== "OnDelete"
                ? "Updating"
                : "Ready";
      cells = {
        daemonset: id,
        ready: `${ready}/${desired}`,
        updated: `${updated}/${desired}`,
        status,
        age: age(created, now),
      };
      break;
    }
    case "cronjobs": {
      const last = text(s.lastScheduleTime),
        success = text(s.lastSuccessfulTime),
        active = objects(s.active).length,
        run = latestRunState(newestJob, last),
        failed =
          spec.suspend !== true &&
          (run === undefined
            ? last !== "" &&
              active === 0 &&
              (success === "" || Date.parse(success) < Date.parse(last))
            : run === "failed");
      problem = failed;
      status =
        spec.suspend === true
          ? "Suspended"
          : failed
            ? "LastRunFailed"
            : active > 0 || run === "running"
              ? "Active"
              : last === "" && run === undefined
                ? "NeverScheduled"
                : "Idle";
      cells = {
        cronjob: id,
        schedule: text(spec.schedule, "unknown"),
        "last-schedule": last ? `${age(last, now)} ago` : "never",
        "last-success": success ? `${age(success, now)} ago` : "never",
        active,
        status,
        age: age(created, now),
      };
      break;
    }
    case "jobs": {
      const conds = objects(s.conditions),
        failed = conds.find((c) => c.type === "Failed" && c.status === "True");
      problem = !!failed;
      status = failed
        ? `Failed (${text(failed.reason, "unknown")})`
        : conds.some((c) => c.type === "Complete" && c.status === "True")
          ? "Complete"
          : spec.suspend === true
            ? "Suspended"
            : "Running";
      cells = {
        job: id,
        completions: `${number(s.succeeded)}/${number(spec.completions, 1)}`,
        status,
        age: age(created),
      };
      break;
    }
    case "pvcs":
      status = text(s.phase, "Unknown");
      problem = ["Pending", "Lost"].includes(status);
      cells = {
        pvc: id,
        status,
        capacity: text(object(s.capacity).storage, "-"),
        age: age(created),
      };
      break;
    default: {
      const exhaustive: never = noun;
      throw new Error(String(exhaustive));
    }
  }
  return { cells, problem, why: status, created };
}
export function claimOrJobDetail(
  raw: Obj,
  noun: "jobs" | "pvcs",
  full = false,
): Record<string, unknown> {
  const spec = object(raw.spec),
    status = object(raw.status);
  return {
    ...workloadRow(raw, noun).cells,
    namespace: text(object(raw.metadata).namespace),
    ...(noun === "jobs"
      ? {
          active: number(status.active),
          succeeded: number(status.succeeded),
          failed: number(status.failed),
        }
      : {
          volume: text(spec.volumeName),
          storageClass: text(spec.storageClassName),
          requested: text(object(object(spec.resources).requests).storage),
        }),
    conditions: conditionRows(status.conditions, full),
  };
}
export function deploymentDetail(
  raw: Obj,
  full = false,
): Record<string, unknown> {
  return {
    ...workloadRow(raw, "deployments").cells,
    namespace: text(object(raw.metadata).namespace),
    generation: number(object(raw.metadata).generation),
    observed: number(object(raw.status).observedGeneration),
    conditions: conditionRows(object(raw.status).conditions, full),
  };
}

const POD_LIMIT = 20;
export interface WorkloadContext {
  pods: Obj[];
  jobs: Obj[];
}
function ownedBy(raw: Obj, kind: string, owner: Obj): boolean {
  const name = text(object(owner.metadata).name),
    uid = text(object(owner.metadata).uid);
  return objects(object(raw.metadata).ownerReferences).some(
    (ref) =>
      ref.kind === kind &&
      ref.name === name &&
      (uid === "" || text(ref.uid) === "" || ref.uid === uid),
  );
}
// lastSuccessfulTime says when some run succeeded, not which one, so with
// overlapping runs only the newest Job itself tells how the newest run ended.
// A Job older than lastScheduleTime is not that run: history limits or a TTL
// already deleted it, and only the CronJob's own times are left to go by.
function latestRunState(
  newestJob: Obj | undefined,
  lastSchedule: string,
): "failed" | "complete" | "running" | undefined {
  if (
    !newestJob ||
    (lastSchedule !== "" &&
      Date.parse(text(object(newestJob.metadata).creationTimestamp)) <
        Date.parse(lastSchedule))
  )
    return undefined;
  const ended = (type: string) =>
    objects(object(newestJob.status).conditions).some(
      (c) => c.type === type && c.status === "True",
    );
  return ended("Failed")
    ? "failed"
    : ended("Complete")
      ? "complete"
      : "running";
}
export function cronJobRows(
  cronJobs: Obj[],
  jobs: Obj[],
  all = false,
  now = Date.now(),
): Row[] {
  const key = (namespace: unknown, name: unknown) =>
    `${text(namespace)}/${text(name)}`;
  const jobsByOwner = new Map<string, Obj[]>();
  for (const job of jobs) {
    const meta = object(job.metadata);
    for (const ref of objects(meta.ownerReferences)) {
      if (ref.kind !== "CronJob") continue;
      const owner = key(meta.namespace, ref.name),
        owned = jobsByOwner.get(owner);
      if (owned) owned.push(job);
      else jobsByOwner.set(owner, [job]);
    }
  }
  const created = (job: Obj) =>
    Date.parse(text(object(job.metadata).creationTimestamp));
  return cronJobs.map((raw) => {
    const meta = object(raw.metadata);
    const newest = (jobsByOwner.get(key(meta.namespace, meta.name)) ?? [])
      .filter((job) => ownedBy(job, "CronJob", raw))
      .reduce<Obj | undefined>(
        (best, job) => (best && created(best) >= created(job) ? best : job),
        undefined,
      );
    return workloadRow(raw, "cronjobs", all, now, newest);
  });
}
// A crash loop cycles through waiting in CrashLoopBackOff, running (and ready,
// without a readiness probe) and terminated, so a single read can catch any of
// them: count all three. lastState stays set for hours after a container
// recovers, so a running one counts only while its last crash is recent.
export function isCrashLooping(pod: Obj, now = Date.now()): boolean {
  const status = object(pod.status);
  if (status.phase === "Succeeded") return false;
  return [
    ...objects(status.initContainerStatuses),
    ...objects(status.containerStatuses),
  ].some((c) => {
    const state = object(c.state),
      current = object(state.terminated),
      last = object(object(c.lastState).terminated);
    if (object(state.waiting).reason === "CrashLoopBackOff") return true;
    if (number(c.restartCount) < 2) return false;
    if (Object.keys(current).length > 0)
      return c.ready !== true && number(current.exitCode) !== 0;
    return (
      Object.keys(object(state.running)).length > 0 &&
      number(last.exitCode) !== 0 &&
      endedRecently(last, now)
    );
  });
}
export function podSummary(
  pods: Obj[],
  full: boolean,
  now = Date.now(),
): Record<string, unknown> {
  const rows = pods
    .map((x) => podRow(x, false, now))
    .sort((a, b) => Number(b.problem) - Number(a.problem));
  const shown = full ? rows : rows.slice(0, POD_LIMIT);
  return {
    pods: `${rows.filter((r) => r.problem).length} problem of ${rows.length}`,
    crashLooping: pods.filter((pod) => isCrashLooping(pod, now)).length,
    podList: shown.map((r) => ({
      pod: r.cells.pod,
      ready: r.cells.ready,
      status: r.cells.status,
      restarts: r.cells.restarts,
      "last-exit": r.cells["last-exit"],
    })),
    ...(shown.length < rows.length ? { podsTruncated: true } : {}),
  };
}
export function controllerDetail(
  raw: Obj,
  noun: "statefulsets" | "daemonsets" | "cronjobs",
  ctx: WorkloadContext,
  full = false,
  now = Date.now(),
): Record<string, unknown> {
  const meta = object(raw.metadata),
    spec = object(raw.spec),
    status = object(raw.status),
    base = {
      ...(noun === "cronjobs"
        ? cronJobRows([raw], ctx.jobs, false, now)[0]
        : workloadRow(raw, noun, false, now)
      )?.cells,
      namespace: text(meta.namespace),
    };
  if (noun === "cronjobs") {
    const jobs = ctx.jobs.filter((j) => ownedBy(j, "CronJob", raw));
    const jobRows = jobs
      .map((j) => workloadRow(j, "jobs", false, now))
      .sort((a, b) => Number(b.problem) - Number(a.problem));
    const pods = ctx.pods.filter((x) => jobs.some((j) => ownedBy(x, "Job", j)));
    return {
      ...base,
      concurrency: text(spec.concurrencyPolicy, "Allow"),
      suspend: spec.suspend === true,
      failedJobs: jobRows.filter((r) => r.problem).length,
      jobs: (full ? jobRows : jobRows.slice(0, POD_LIMIT)).map((r) => ({
        job: r.cells.job,
        completions: r.cells.completions,
        status: r.cells.status,
        age: r.cells.age,
      })),
      ...(jobRows.length > POD_LIMIT && !full ? { jobsTruncated: true } : {}),
      ...podSummary(pods, full, now),
    };
  }
  const pods = ctx.pods.filter((x) =>
    ownedBy(x, noun === "statefulsets" ? "StatefulSet" : "DaemonSet", raw),
  );
  return {
    ...base,
    generation: number(meta.generation),
    observed: number(status.observedGeneration),
    strategy: text(object(spec.updateStrategy).type, "RollingUpdate"),
    ...(noun === "statefulsets"
      ? {
          partition: number(
            object(object(spec.updateStrategy).rollingUpdate).partition,
          ),
          currentRevision: text(status.currentRevision),
          updateRevision: text(status.updateRevision),
        }
      : {
          current: number(status.currentNumberScheduled),
          available: number(status.numberAvailable),
          unavailable: number(status.numberUnavailable),
          misscheduled: number(status.numberMisscheduled),
        }),
    conditions: conditionRows(status.conditions, full),
    ...podSummary(pods, full, now),
  };
}
