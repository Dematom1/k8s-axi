import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  computeCodexConfigUpdate,
  computeSessionStartHookRemoval,
  computeSessionStartHookUpdate,
  detectInstallMethod,
  installSessionStartHooks,
  sessionStartHookStatus,
  type HookSettings,
} from "axi-sdk-js";
import {
  claudeSettingsPath,
  installSessionEndHook,
  uninstallSessionEndHook,
  sessionEndHookStatus,
  writeClaudeSettings,
} from "../session-hook.js";
import type { Parsed } from "../args.js";
import { fail, usage } from "../errors.js";
import { object, objects } from "../kubectl.js";
import { encodeObject } from "../toon.js";
const OPENCODE_MANAGED_MARKER = "axi-sdk-js managed opencode plugin: k8s-axi";
function entrypoint(): string {
  return realpathSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../bin/k8s-axi-ctx.js"),
  );
}
function quote(s: string): string {
  return `'${s.replaceAll("'", "'\\''")}'`;
}
function isManagedCtxScriptPath(rawPath: string): boolean {
  const normalized = rawPath.replaceAll("\\", "/");
  return /(?:^|\/)(?:dist\/bin|node_modules\/k8s-axi\/(?:dist\/)?bin)\/k8s-axi-ctx\.js$/.test(
    normalized,
  );
}
function isNodeExecutable(token: string): boolean {
  if (token === process.execPath) return true;
  const name = token.replaceAll("\\", "/").split("/").pop() ?? "";
  return /^node(?:js|\d+(?:\.\d+)*)?(?:\.exe)?$/i.test(name);
}
function parseShellWords(command: string): string[] | null {
  const words: string[] = [];
  let current = "";
  let inWord = false;
  let quoteChar: "'" | '"' | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (ch === undefined) continue;
    if (quoteChar === "'") {
      if (ch === "'") quoteChar = null;
      else current += ch;
      continue;
    }
    if (quoteChar === '"') {
      if (ch === '"') quoteChar = null;
      else if (ch === "\\") {
        const nextCh = command[i + 1];
        if (nextCh !== undefined && '"\\$`'.includes(nextCh)) {
          i++;
          current += nextCh;
        } else current += ch;
      } else current += ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inWord) {
        words.push(current);
        current = "";
        inWord = false;
      }
      continue;
    }
    inWord = true;
    if (ch === "'" || ch === '"') {
      quoteChar = ch;
    } else if (ch === "\\" && i + 1 < command.length) {
      i++;
      current += command[i] ?? "";
    } else {
      current += ch;
    }
  }
  if (quoteChar !== null) return null;
  if (inWord) words.push(current);
  return words;
}
function isUnquotedManagedCtxPath(command: string): boolean {
  return (
    /^(?:\/|[A-Za-z]:[\\/])/.test(command) &&
    !/\s(?:[A-Za-z]:)?[\\/]/.test(command) &&
    !/[;&|<>`\n\r]/.test(command) &&
    isManagedCtxScriptPath(command)
  );
}
function isManagedClaudeStartHook(hook: unknown): boolean {
  const command = object(hook).command;
  if (typeof command !== "string") return false;
  const expected = `${quote(process.execPath)} ${quote(entrypoint())}`;
  if (command === expected || command === "k8s-axi-ctx") return true;
  const words = parseShellWords(command);
  const [first, second] = words ?? [];
  if (
    words?.length === 1 &&
    first !== undefined &&
    isManagedCtxScriptPath(first)
  )
    return true;
  if (
    words?.length === 2 &&
    first !== undefined &&
    second !== undefined &&
    isNodeExecutable(first) &&
    isManagedCtxScriptPath(second)
  )
    return true;
  return isUnquotedManagedCtxPath(command);
}
function renderOpenCodePlugin(entry: string): string {
  const stage = mkdtempSync(join(tmpdir(), "k8s-axi-opencode-"));
  const stageErrors: string[] = [];
  try {
    // axi-sdk-js writes ~/.claude/settings.json unconditionally and does not
    // export its OpenCode plugin renderer; isolate it in a scratch home.
    installSessionStartHooks({
      marker: "k8s-axi",
      execPath: entry,
      binaryNames: [],
      distEntrypoints: ["dist/bin/k8s-axi-ctx.js"],
      homeDir: stage,
      onError: (e) => stageErrors.push(e),
    });
    const renderedPath = sessionStartHookStatus({
      marker: "k8s-axi",
      homeDir: stage,
    }).opencode.path;
    if (stageErrors.length || !existsSync(renderedPath))
      throw new Error(
        stageErrors.join("; ") || "OpenCode plugin was not generated",
      );
    return readFileSync(renderedPath, "utf8");
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
function updateClaudeStartHook(
  settings: Record<string, unknown>,
  command?: string,
): boolean {
  const hooks = object(settings.hooks);
  const groups = objects(hooks.SessionStart);
  const legacy = Array.isArray(hooks.session_start) ? hooks.session_start : [];
  const legacyKept = legacy.filter((entry) => !isManagedClaudeStartHook(entry));
  const legacyChanged = legacyKept.length !== legacy.length;
  const managed = groups
    .flatMap((group) => objects(group.hooks))
    .filter(isManagedClaudeStartHook);
  if (
    !legacyChanged &&
    ((command &&
      managed.length === 1 &&
      object(managed[0]).command === command) ||
      (!command && managed.length === 0))
  )
    return false;
  const destination = groups.findIndex((group) =>
    objects(group.hooks).some(isManagedClaudeStartHook),
  );
  const broad = groups.findIndex((group) => {
    const matcher = object(group).matcher;
    return matcher === undefined || matcher === null || matcher === "";
  });
  const target = destination === -1 ? broad : destination;
  let changed = legacyChanged;
  if (legacyChanged) {
    if (legacyKept.length) hooks.session_start = legacyKept;
    else delete hooks.session_start;
  }
  const next: Record<string, unknown>[] = groups.flatMap((group, index) => {
    const entries = objects(group.hooks).filter((entry) => {
      const isManaged = isManagedClaudeStartHook(entry);
      if (isManaged) changed = true;
      return !isManaged;
    });
    if (command && index === target) {
      entries.push({ type: "command", command, timeout: 10 });
      changed = true;
    }
    return entries.length ? [{ ...group, hooks: entries }] : [];
  });
  if (command && target === -1) {
    next.push({
      matcher: "",
      hooks: [{ type: "command", command, timeout: 10 }],
    });
    changed = true;
  }
  if (!changed) return false;
  if (next.length) hooks.SessionStart = next;
  else delete hooks.SessionStart;
  if (Object.keys(hooks).length) settings.hooks = hooks;
  else delete settings.hooks;
  return true;
}
export function hookStatus() {
  const s = sessionStartHookStatus({ marker: "k8s-axi" });
  const claudePath = claudeSettingsPath();
  s.claude.path = claudePath;
  for (const [file, json] of [
    [s.claude.path, true],
    [s.codex.path, true],
    [s.codex.userFeaturePath, false],
    [s.opencode.path, false],
  ] as const) {
    try {
      const raw = readFileSync(file, "utf8");
      if (json) {
        const v: unknown = JSON.parse(raw);
        if (typeof v !== "object" || v === null || Array.isArray(v))
          throw new Error("not an object");
        const hooks = object(v).hooks;
        if (
          hooks !== undefined &&
          (typeof hooks !== "object" || hooks === null || Array.isArray(hooks))
        )
          throw new Error("invalid hooks");
        for (const event of ["SessionStart", "SessionEnd"]) {
          const groups = object(hooks)[event];
          if (
            groups !== undefined &&
            (!Array.isArray(groups) ||
              groups.some((g) => !Array.isArray(object(g).hooks)))
          )
            throw new Error("invalid hook groups");
        }
      }
    } catch (e) {
      if (e && typeof e === "object" && "code" in e && e.code === "ENOENT")
        continue;
      fail("CONFIG_INVALID", `cannot read or parse hook destination ${file}`);
    }
  }
  const claudeHooks = existsSync(claudePath)
    ? object(object(JSON.parse(readFileSync(claudePath, "utf8"))).hooks)
    : {};
  const claudeLegacyManaged = (
    Array.isArray(claudeHooks.session_start) ? claudeHooks.session_start : []
  ).some(isManagedClaudeStartHook);
  s.claude.installed =
    claudeLegacyManaged ||
    objects(claudeHooks.SessionStart).some((group) =>
      objects(group.hooks).some(isManagedClaudeStartHook),
    );
  const expected = `${quote(process.execPath)} ${quote(entrypoint())}`;
  const starts = (file: string) => {
    if (file === s.claude.path && claudeLegacyManaged) return false;
    const commands = objects(
      object(object(JSON.parse(readFileSync(file, "utf8"))).hooks).SessionStart,
    )
      .flatMap((g) => objects(g.hooks))
      .map((hook) => object(hook).command)
      .filter((command): command is string =>
        file === s.claude.path
          ? isManagedClaudeStartHook({ command })
          : typeof command === "string" &&
            (command.includes("k8s-axi") || command === "k8s-axi-ctx"),
      );
    return commands.length === 1 && commands[0] === expected;
  };
  const claude = s.claude.installed
    ? starts(s.claude.path)
      ? "installed"
      : "partial"
    : "absent";
  const codex = s.codex.installed
    ? starts(s.codex.path) && s.codex.userFeatureEnabled
      ? "installed"
      : "partial"
    : "absent";
  const end = sessionEndHookStatus();
  const expectedEnd = `${quote(process.execPath)} ${quote(join(dirname(entrypoint()), "k8s-axi.js"))} context end`;
  const endCurrent =
    end &&
    objects(
      object(object(JSON.parse(readFileSync(s.claude.path, "utf8"))).hooks)
        .SessionEnd,
    )
      .flatMap((g) => objects(g.hooks))
      .some((h) => h.command === expectedEnd);
  return {
    claude,
    codex,
    opencode: s.opencode.installed
      ? readFileSync(s.opencode.path, "utf8").includes(
          `const command = ${JSON.stringify(entrypoint())};`,
        )
        ? "installed"
        : "partial"
      : "absent",
    sessionEnd: end ? (endCurrent ? "installed" : "partial") : "absent",
  };
}
export async function setupCommand(p: Parsed): Promise<string> {
  if (!["hooks", "status", "uninstall"].includes(p.action))
    usage("choose setup hooks, setup status or setup uninstall", "setup");
  const before = hookStatus();
  if (p.action === "status") {
    if (Object.values(before).includes("partial"))
      fail(
        "CONFIG_INVALID",
        `partial hook installation: ${JSON.stringify(before)}`,
        ["Run `k8s-axi setup hooks` to repair paths"],
      );
    return encodeObject(before);
  }
  const errors: string[] = [];
  let wroteSettings = false;
  const s = sessionStartHookStatus({ marker: "k8s-axi" });
  s.claude.path = claudeSettingsPath();
  if (p.action === "uninstall") {
    try {
      const current: unknown = JSON.parse(readFileSync(s.claude.path, "utf8"));
      if (
        typeof current !== "object" ||
        current === null ||
        Array.isArray(current)
      )
        throw new Error("settings must be a JSON object");
      const changed = updateClaudeStartHook(current as Record<string, unknown>);
      if (changed) writeClaudeSettings(current as Record<string, unknown>);
    } catch (error) {
      if (!(
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ENOENT"
      ))
        errors.push(`could not remove Claude hook: ${String(error)}`);
    }
    try {
      if (existsSync(s.codex.path)) {
        const current = JSON.parse(
          readFileSync(s.codex.path, "utf8"),
        ) as HookSettings;
        const [updated, changed] = computeSessionStartHookRemoval(
          current,
          "k8s-axi",
        );
        if (changed)
          writeFileSync(
            s.codex.path,
            `${JSON.stringify(updated, null, 2)}\n`,
            "utf8",
          );
      }
    } catch (error) {
      errors.push(`${s.codex.path}: ${String(error)}`);
    }
    try {
      if (existsSync(s.opencode.path)) {
        if (
          readFileSync(s.opencode.path, "utf8").includes(
            OPENCODE_MANAGED_MARKER,
          )
        )
          rmSync(s.opencode.path, { force: true });
        else
          errors.push(
            `${s.opencode.path}: refusing to remove unmanaged OpenCode plugin`,
          );
      }
    } catch (error) {
      errors.push(`${s.opencode.path}: ${String(error)}`);
    }
    try {
      uninstallSessionEndHook();
    } catch {
      errors.push("SessionEnd removal failed");
    }
  } else {
    const entry = entrypoint();
    if (detectInstallMethod({ entry }).kind === "npx")
      fail(
        "REFUSED",
        "setup hooks needs a persistent install, not an ephemeral npx cache",
        [
          "Install globally with npm install -g k8s-axi, then run `k8s-axi setup hooks`",
        ],
      );
    // Agent JSON commands run through a shell; pin Node too and quote both paths.
    const expected = `${quote(process.execPath)} ${quote(entry)}`;
    try {
      const current = object(
        existsSync(s.claude.path)
          ? JSON.parse(readFileSync(s.claude.path, "utf8"))
          : {},
      );
      if (updateClaudeStartHook(current, expected)) {
        writeClaudeSettings(current);
        wroteSettings = true;
      }
    } catch (error) {
      errors.push(`could not pin Claude hook command: ${String(error)}`);
    }
    try {
      const installed = existsSync(s.codex.path)
        ? readFileSync(s.codex.path, "utf8")
        : "{}\n";
      const current = object(JSON.parse(installed));
      const initial = JSON.stringify(current, null, 2) + "\n";
      const [next, changed] = computeSessionStartHookUpdate(
        current as HookSettings,
        {
          marker: "k8s-axi",
          command: expected,
        },
      );
      // Work around axi-sdk-js#259: its update repairs only the first managed hook.
      const groups = objects(object(next.hooks).SessionStart);
      const isManaged = (hook: unknown) => {
        const command = object(hook).command;
        return (
          typeof command === "string" &&
          (command.includes("k8s-axi") || command === "k8s-axi-ctx")
        );
      };
      const broadGroup = groups.findIndex((group) => {
        const matcher = object(group).matcher;
        return matcher === undefined || matcher === null || matcher === "";
      });
      const managedGroup = groups.findIndex((group) =>
        objects(group.hooks).some(isManaged),
      );
      const destination = managedGroup === -1 ? broadGroup : managedGroup;
      const managedEntry = groups
        .flatMap((group) => objects(group.hooks))
        .find((hook) => object(hook).command === expected);
      const canonical = {
        ...(managedEntry ? object(managedEntry) : {}),
        type: "command",
        command: expected,
        timeout: 10,
      };
      const normalized: Record<string, unknown>[] = groups.flatMap(
        (group, index) => {
          const kept = objects(group.hooks).filter((hook) => !isManaged(hook));
          if (index === destination) kept.push(canonical);
          return kept.length ? [{ ...group, hooks: kept }] : [];
        },
      );
      if (destination < 0) normalized.push({ matcher: "", hooks: [canonical] });
      object(next.hooks).SessionStart = normalized;
      const serialized = JSON.stringify(next, null, 2) + "\n";
      if ((changed || serialized !== initial) && serialized !== installed) {
        mkdirSync(dirname(s.codex.path), { recursive: true });
        writeFileSync(s.codex.path, serialized);
        wroteSettings = true;
      }
    } catch (error) {
      errors.push(`could not pin Codex hook command: ${String(error)}`);
    }
    try {
      const current = existsSync(s.codex.userFeaturePath)
        ? readFileSync(s.codex.userFeaturePath, "utf8")
        : "";
      const [updated, changed] = computeCodexConfigUpdate(current);
      if (changed) {
        mkdirSync(dirname(s.codex.userFeaturePath), { recursive: true });
        writeFileSync(s.codex.userFeaturePath, updated, "utf8");
        wroteSettings = true;
      }
    } catch (error) {
      errors.push(`${s.codex.userFeaturePath}: ${String(error)}`);
    }
    if (before.opencode !== "installed") {
      try {
        const next = renderOpenCodePlugin(entry);
        mkdirSync(dirname(s.opencode.path), { recursive: true });
        const current = existsSync(s.opencode.path)
          ? readFileSync(s.opencode.path, "utf8")
          : undefined;
        if (
          current !== undefined &&
          !current.includes(OPENCODE_MANAGED_MARKER)
        ) {
          errors.push(
            `${s.opencode.path}: refusing to overwrite unmanaged OpenCode plugin`,
          );
        } else if (current !== next) {
          writeFileSync(s.opencode.path, next, "utf8");
          wroteSettings = true;
        }
      } catch (error) {
        errors.push(`${s.opencode.path}: ${String(error)}`);
      }
    }
    try {
      installSessionEndHook(realpathSync(join(dirname(entry), "k8s-axi.js")));
    } catch {
      errors.push("SessionEnd installation failed");
    }
  }
  const after = hookStatus(),
    desired = p.action === "uninstall" ? "absent" : "installed";
  if (errors.length || Object.values(after).some((x) => x !== desired))
    fail(
      "CONFIG_INVALID",
      `hook ${p.action} incomplete; observed ${JSON.stringify(after)}; ${errors.join("; ")}`,
      [
        "Fix destination permissions, then run `k8s-axi setup status` and retry",
      ],
    );
  if (
    !wroteSettings &&
    JSON.stringify(before) === JSON.stringify(after) &&
    p.action === "hooks"
  )
    return encodeObject({ ...after, changed: false });
  return encodeObject(after);
}
