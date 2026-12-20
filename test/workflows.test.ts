import { test, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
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
  expect(
    readFileSync(".github/workflows/no-mistakes-required.yml", "utf8"),
  ).toContain("@f6441c96c352a18b9cadcaef6b6c7017e9ac3970");
});
test("monthly release uses the shared pinned workflow and release App", () => {
  const w = workflow("monthly-release");
  const release = object(object(w.jobs).release);
  expect(release.uses).toBe(
    "Dematom1/argocd-axi/.github/workflows/merge-release.yml@363667756e14f3237fc803387a7c0029c6b5ff39",
  );
  expect(object(release.secrets)).toEqual({
    RELEASE_APP_ID: "${{ secrets.RELEASE_APP_ID }}",
    RELEASE_APP_PRIVATE_KEY: "${{ secrets.RELEASE_APP_PRIVATE_KEY }}",
  });
  expect(object(release.with)["dry-run"]).toBe(
    "${{ github.event_name == 'workflow_dispatch' && inputs.dry-run }}",
  );
});
test("release-please and CI also run on a weekly schedule", () => {
  for (const name of ["release-please", "ci"])
    expect(object(workflow(name).on).schedule).toHaveLength(1);
  const release = object(
    object(workflow("release-please").jobs)["release-please"],
  );
  expect(release.if).toBe("${{ github.event_name != 'workflow_dispatch' }}");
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
