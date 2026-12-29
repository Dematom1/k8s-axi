import { test, expect } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { load } from "js-yaml";
import { object, objects, text } from "../src/kubectl.js";
function workflow(name: string) {
  return object(
    load(readFileSync(".github/workflows/" + name + ".yml", "utf8")),
  );
}
function assertPublishGate(value: unknown) {
  const jobs = object(object(value).jobs),
    publish = object(jobs.publish),
    build = object(jobs.build),
    release = object(jobs["release-please"]);
  expect(publish.needs).toBe("build");
  expect(publish.if).toBe(
    "${{ !cancelled() && needs.build.result == 'success' }}",
  );
  expect(publish.environment).toBe("npm-publish");
  expect(object(publish.permissions)["id-token"]).toBe("write");
  expect(release.permissions).toEqual({});
  const steps = objects(publish.steps);
  expect(steps.some((s) => text(s.uses).startsWith("actions/checkout"))).toBe(
    false,
  );
  expect(steps.some((s) => /npm (?:ci|install)/.test(text(s.run)))).toBe(false);
  expect(steps.map((s) => s.run).join("\n")).toContain(
    'npm stage publish "./$TARBALL" --access public --provenance --ignore-scripts',
  );
  expect(JSON.stringify(publish)).toContain("11.15.0");
  expect(object(build.permissions)["id-token"]).toBeUndefined();
  const validation = objects(build.steps).find(
    (step) => step.name === "Validate recovery tag",
  );
  expect(validation).toBeDefined();
  const run = text(validation?.run);
  const validate = (tag: string, ref: string) =>
    spawnSync("bash", ["-c", run], {
      env: { ...process.env, TAG: tag, GITHUB_REF: ref },
      encoding: "utf8",
    }).status;
  expect(validate("v1.2", "refs/tags/v1.2")).not.toBe(0);
  expect(validate("v1.2.3", "refs/heads/main")).not.toBe(0);
  expect(validate("k8s-axi-v1.2.3", "refs/tags/k8s-axi-v1.2.3")).toBe(0);
  const all = JSON.stringify(build);
  expect(all.indexOf("npm pkg set gitHead")).toBeLessThan(
    all.indexOf("npm pack"),
  );
  expect(all.indexOf("npm pack")).toBeLessThan(
    all.indexOf("JSON.parse(text).gitHead"),
  );
  expect(all.indexOf("JSON.parse(text).gitHead")).toBeLessThan(
    all.indexOf("actions/upload-artifact"),
  );
  for (const [name, job] of Object.entries(jobs))
    if (name !== "publish")
      expect(object(object(job).permissions)["id-token"]).toBeUndefined();
}
test("release boundaries and manual dispatch gate", () => {
  const w = workflow("release-please");
  assertPublishGate(w);
  const broken = structuredClone(w);
  object(object(broken.jobs).publish).if = undefined;
  expect(() => assertPublishGate(broken)).toThrow();
});
test("all action refs pinned and triggers safe", () => {
  for (const f of readdirSync(".github/workflows")) {
    const raw = readFileSync(".github/workflows/" + f, "utf8");
    expect(raw).not.toContain("pull_request_target");
    for (const m of raw.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm))
      expect(m[1]).toMatch(/@[a-f0-9]{40}$/);
  }
});
const KEY_HOLDERS = [
  "monthly-release/release",
  "release-please/release-please",
];
const MERGE_ACTION =
  "Dematom1/argocd-axi/.github/actions/merge-release@0f44195afc659da991ef069c745cb8b5ad9dc4fa";

// The release key rule: the private key is read only by the App-token step of a
// job bound to the main-only Environment, in a workflow no pull request starts.
test("release key is read only by protected token steps", () => {
  const holders: string[] = [];
  for (const file of readdirSync(".github/workflows")) {
    const name = file.replace(/\.ya?ml$/, "");
    const w = object(load(readFileSync(".github/workflows/" + file, "utf8")));
    // Indexed and whole-context reads could carry the key without naming it.
    expect(JSON.stringify(w)).not.toMatch(
      /toJSON\(\s*secrets|secrets\s*(\[|\.\*)/i,
    );
    let allowed = 0;
    for (const [id, value] of Object.entries(object(w.jobs))) {
      const job = object(value);
      expect(job.secrets, `${file}/${id} forwards secrets`).toBeUndefined();
      if (job.environment !== "trusted-main-automation") continue;
      expect(job["continue-on-error"]).toBeUndefined();
      const steps = objects(job.steps);
      for (const step of steps) {
        if (
          !/^actions\/create-github-app-token@[0-9a-f]{40}$/.test(
            text(step.uses),
          )
        )
          continue;
        const holder = `${name}/${id}`;
        expect(step["continue-on-error"]).toBeUndefined();
        expect(step.name).toBe("Mint release App token");
        expect(step.with).toEqual({
          "app-id": "${{ secrets.RELEASE_APP_ID }}",
          "private-key": "${{ secrets.RELEASE_APP_PRIVATE_KEY }}",
          // An owner with no repository would cover the whole installation.
          repositories: "${{ github.repository }}",
          "permission-contents": "write",
          "permission-pull-requests": "write",
        });
        const output = "${{ steps." + text(step.id) + ".outputs.token }}";
        const user = steps.find((s) =>
          Object.values(object(s.with ?? {})).includes(output),
        );
        expect(user?.name, holder + " has no token user").toBeDefined();
        expect(user?.["continue-on-error"]).toBeUndefined();
        holders.push(holder);
        allowed++;
      }
    }
    // Actions matches secret names without regard to case.
    expect(
      JSON.stringify(w).toUpperCase().split("RELEASE_APP_PRIVATE_KEY").length -
        1,
      file + " reads the release key outside a protected token step",
    ).toBe(allowed);
    if (allowed)
      for (const event of Object.keys(object(w.on)))
        expect(["push", "schedule", "workflow_dispatch"]).toContain(event);
  }
  expect(holders.sort()).toEqual(KEY_HOLDERS);
});

// The operators these job conditions use, with GitHub's case-insensitive
// string comparison. Anything else throws.
function expression(source: string, values: Record<string, unknown>) {
  const tokens = source.match(/'[^']*'|&&|\|\||==|[!()]|[\w.-]+|\S/g) ?? [];
  let at = 0;
  const take = (token: string) => tokens[at] === token && ++at > 0;
  const primary = (): unknown => {
    if (take("!")) return !primary();
    if (take("(")) {
      const value = either();
      if (!take(")")) throw new Error("unbalanced: " + source);
      return value;
    }
    const token = tokens[at++] ?? "";
    if (token.startsWith("'")) return token.slice(1, -1);
    if (token === "toJSON") return JSON.stringify(primary() ?? null);
    if (!(token in values)) throw new Error(`${source} reads ${token}`);
    return values[token];
  };
  const equals = (): unknown => {
    let value = primary();
    while (take("==")) {
      const other = primary();
      if (typeof value !== "string" || typeof other !== "string")
        throw new Error("non-string comparison: " + source);
      value = value.toLowerCase() === other.toLowerCase();
    }
    return value;
  };
  const both = (): unknown => {
    let value = equals();
    while (take("&&")) {
      const other = equals();
      value = value && other;
    }
    return value;
  };
  const either = (): unknown => {
    let value = both();
    while (take("||")) {
      const other = both();
      value = value || other;
    }
    return value;
  };
  const result = either();
  if (at !== tokens.length) throw new Error("unsupported: " + source);
  return Boolean(result);
}

const shell = (script: string, env: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), "k8s-axi-workflow-"));
  try {
    const out = join(dir, "output");
    const run = spawnSync("bash", ["-ec", script], {
      env: { PATH: process.env.PATH, ...env, GITHUB_OUTPUT: out },
      encoding: "utf8",
    });
    expect(run.status, run.stderr).toBe(0);
    return readFileSync(out, "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

// Only a real merge from main may reach the job that holds the key: on the
// first Monday or by a dispatch with dry run off. A dry run holds no key.
test("monthly release routes every event, ref, day and dry-run value", () => {
  const w = workflow("monthly-release");
  const on = object(w.on);
  expect(Object.keys(on).sort()).toEqual(["schedule", "workflow_dispatch"]);
  expect(on.schedule).toEqual([{ cron: "0 8 * * 1" }]);
  expect(object(object(on.workflow_dispatch).inputs)["dry-run"]).toMatchObject({
    type: "boolean",
    default: true,
  });
  const jobs = object(w.jobs),
    gate = object(jobs.gate),
    preview = object(jobs.preview),
    release = object(jobs.release);
  const step = objects(gate.steps)[0];
  expect(step?.id).toBe("gate");
  expect(step?.env).toEqual({ EVENT: "${{ github.event_name }}" });
  expect(gate.outputs).toEqual({ run: "${{ steps.gate.outputs.run }}" });
  const script = text(step?.run);
  let cases = 0;
  for (const event of ["schedule", "workflow_dispatch"])
    // Expressions ignore case, so Main is the branch that would slip past them.
    for (const ref of [
      "refs/heads/main",
      "refs/heads/Main",
      "refs/heads/fix",
      "refs/tags/v1.0.0",
    ])
      for (const day of ["01", "07", "08", "31"]) {
        const out = shell('date() { echo "$DAY"; }\n' + script, {
          DAY: day,
          EVENT: event,
          GITHUB_REF: ref,
        });
        const run = /^run=(.*)$/m.exec(out)?.[1];
        for (const dry of event === "schedule" ? [null] : [true, false]) {
          cases++;
          const values = {
            "github.event_name": event,
            "github.ref": ref,
            "inputs.dry-run": dry,
            "needs.gate.outputs.run": run,
          };
          const main = ref === "refs/heads/main";
          const inCalendar = event !== "schedule" || day <= "07";
          expect(
            [
              expression(text(preview.if), values),
              expression(text(release.if), values),
            ],
            `${event} ${ref} day ${day} dry-run ${dry}`,
          ).toEqual([main && dry === true, main && inCalendar && dry !== true]);
        }
      }
  expect(cases).toBe(48);

  expect(preview.environment).toBeUndefined();
  expect(release.environment).toBe("trusted-main-automation");
  for (const job of [preview, release]) {
    expect(job.needs).toBe("gate");
    expect(job.concurrency).toEqual({
      group: "merge-release-${{ github.repository }}",
      "cancel-in-progress": false,
    });
  }
  const merge = (job: Record<string, unknown>) =>
    objects(job.steps).find((step) => step.uses === MERGE_ACTION)?.with;
  expect(merge(preview)).toEqual({
    "dry-run": "true",
    "release-author": "${{ vars.RELEASE_APP_BOT_LOGIN }}",
  });
  expect(merge(release)).toEqual({
    "dry-run": "false",
    "release-author": "${{ steps.app.outputs.app-slug }}[bot]",
    "release-token": "${{ steps.app.outputs.token }}",
  });
});
test("release-please and CI also run on a weekly schedule", () => {
  for (const name of ["release-please", "ci"])
    expect(object(workflow(name).on).schedule).toHaveLength(1);
  const release = object(
    object(workflow("release-please").jobs)["release-please"],
  );
  expect(release.if).toBe("${{ github.event_name != 'workflow_dispatch' }}");
  expect(release.environment).toBe("trusted-main-automation");
});
test("CI exercises supported hosts, runtimes, kubectl versions, and packed CLI", () => {
  const jobs = object(object(workflow("ci")).jobs);
  const check = object(jobs.check),
    realKubectl = object(jobs["real-kubectl"]);
  expect(object(object(check.strategy).matrix)).toEqual({
    os: ["ubuntu-latest", "macos-latest"],
    node: [22, 24],
  });
  expect(object(object(realKubectl.strategy).matrix)).toEqual({
    os: ["ubuntu-latest", "macos-latest"],
    kubectl: ["v1.32.0", "v1.36.2"],
  });
  const steps = objects(realKubectl.steps);
  expect(
    steps.some((step) => text(step.run).includes("scripts/real-kubectl.sh")),
  ).toBe(true);
});
