import type { Parsed } from "../args.js";
import { deadline, remaining, type ListResource } from "../registry.js";
import { resolveTarget, resolveScope, scopeLabel, scoped } from "../target.js";
import {
  kubectl,
  object,
  objects,
  parseObject,
  readList,
  text,
  number,
} from "../kubectl.js";
import { fail } from "../errors.js";
import {
  cronJobRows,
  workloadRow,
  workloadSpecs,
  deploymentDetail,
  claimOrJobDetail,
  controllerDetail,
  type WorkloadNoun,
} from "../model/workloads.js";
import { renderList, validateFields } from "../render.js";
import { encodeObject } from "../toon.js";
import { recentEvents } from "./events.js";
const getResource = {
  deployments: "deployment.apps",
  statefulsets: "statefulset.apps",
  daemonsets: "daemonset.apps",
  jobs: "job.batch",
  cronjobs: "cronjob.batch",
  pvcs: "persistentvolumeclaim",
} as const satisfies Record<WorkloadNoun, string>;
const listResource = {
  deployments: "deployments.apps",
  statefulsets: "statefulsets.apps",
  daemonsets: "daemonsets.apps",
  jobs: "jobs.batch",
  cronjobs: "cronjobs.batch",
  pvcs: "persistentvolumeclaims",
} as const satisfies Record<WorkloadNoun, ListResource>;
const eventKind = {
  deployments: "Deployment",
  statefulsets: "StatefulSet",
  daemonsets: "DaemonSet",
  jobs: "Job",
  cronjobs: "CronJob",
  pvcs: "PersistentVolumeClaim",
} as const satisfies Record<WorkloadNoun, string>;
export async function workloadsCommand(p: Parsed): Promise<string> {
  if (!(p.command in workloadSpecs)) throw new Error("invalid workload noun");
  const noun = p.command as WorkloadNoun,
    spec = workloadSpecs[noun];
  validateFields(spec, p);
  const d = deadline(p.timeout);
  if (p.rolloutStatus) d.end = Date.now() + p.timeout * 1000;
  const t = await resolveTarget(p.context, d),
    s = resolveScope(p, t),
    name = p.name;
  if (
    p.action === "view" &&
    name &&
    (s.kind === "namespace" || p.rolloutStatus)
  ) {
    const read = async () => [
      parseObject(
        await kubectl(
          {
            op: "get",
            resource: getResource[noun],
            name,
            ...(s.kind === "namespace" ? { namespace: s.name } : {}),
          },
          t,
          d,
        ),
      ),
    ];
    let rows =
      s.kind === "namespace" ? await scoped(s, t, d, read) : await read();
    if (p.rolloutStatus) {
      while (true) {
        const deployment = rows[0] ?? {};
        const conditions = objects(object(deployment.status).conditions);
        const deadlineExceeded = conditions.find(
          (condition) =>
            condition.type === "Progressing" &&
            condition.status === "False" &&
            condition.reason === "ProgressDeadlineExceeded",
        );
        const metadata = object(deployment.metadata);
        const status = object(deployment.status);
        const desired = number(object(deployment.spec).replicas, 1);
        const complete =
          number(status.observedGeneration) >= number(metadata.generation) &&
          number(status.updatedReplicas) === desired &&
          number(status.availableReplicas) === desired &&
          conditions.some(
            (condition) =>
              condition.type === "Progressing" && condition.status === "True",
          ) &&
          conditions.some(
            (condition) =>
              condition.type === "Available" && condition.status === "True",
          );
        if (deadlineExceeded)
          fail(
            "UPSTREAM_ERROR",
            `deployment ${name} rollout failed: ${text(deadlineExceeded.reason)}`,
            [`Inspect pods for deployment ${name}`],
          );
        if (complete) break;
        if (remaining(d) === 0)
          fail("UPSTREAM_ERROR", `deployment ${name} rollout is not complete`, [
            `Inspect pods for deployment ${name}`,
          ]);
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(1000, remaining(d))),
        );
        rows =
          s.kind === "namespace" ? await scoped(s, t, d, read) : await read();
      }
    }
    let detail: Record<string, unknown>;
    if (noun === "deployments")
      detail = deploymentDetail(rows[0] ?? {}, p.full);
    else if (
      noun === "statefulsets" ||
      noun === "daemonsets" ||
      noun === "cronjobs"
    ) {
      // Pods and Jobs are joined by ownerReferences so that nothing here trusts
      // the object's spec.selector to match pods or to build kubectl arguments.
      const [pods, jobs] = await Promise.all([
        readList({ op: "list", resource: "pods", scope: s }, t, d),
        noun === "cronjobs"
          ? readList({ op: "list", resource: "jobs.batch", scope: s }, t, d)
          : Promise.resolve([]),
      ]);
      detail = controllerDetail(rows[0] ?? {}, noun, { pods, jobs }, p.full);
    } else detail = claimOrJobDetail(rows[0] ?? {}, noun, p.full);
    return encodeObject({
      context: t.context,
      ...detail,
      events: await recentEvents(t, s, d, eventKind[noun], name, p.full),
    });
  }
  const all = s.kind === "all";
  const rows = await scoped(s, t, d, async () => {
    // The selector names CronJob labels, which their Jobs need not carry.
    const [items, jobs] = await Promise.all([
      readList(
        {
          op: "list",
          resource: listResource[noun],
          scope: s,
          selector: p.selector,
        },
        t,
        d,
      ),
      noun === "cronjobs"
        ? readList({ op: "list", resource: "jobs.batch", scope: s }, t, d)
        : Promise.resolve([]),
    ]);
    return noun === "cronjobs"
      ? cronJobRows(items, jobs, all)
      : items.map((x) => workloadRow(x, noun, all));
  });
  return renderList(rows, spec, p, scopeLabel(s), t.context);
}
