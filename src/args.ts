import { usage } from "./errors.js";
export type NamespaceName = string & { readonly __brand: "NamespaceName" };
export type ResourceName = string & { readonly __brand: "ResourceName" };
export type PodUid = string & { readonly __brand: "PodUid" };
export function isPodUid(value: string): value is PodUid {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value);
}
function validatePodUid(value: string): PodUid {
  if (!isPodUid(value))
    usage("--pod-uid requires a bounded Pod UID token", "exec");
  return value;
}
export type Selector = string & { readonly __brand: "Selector" };
function isNamespace(x: string): x is NamespaceName {
  return x.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(x);
}
function isResource(x: string): x is ResourceName {
  return x.length <= 253 && x.split(".").every(isNamespace);
}
function isSelector(x: string): x is Selector {
  return (
    x.length > 0 &&
    x.length <= 4096 &&
    !x.startsWith("-") &&
    /^[a-zA-Z0-9_./=,!()\s-]+$/.test(x)
  );
}
export function validateNamespace(x: string): NamespaceName {
  if (!isNamespace(x)) usage("namespace must be a DNS label");
  return x;
}
export function validateResourceName(x: string): ResourceName {
  if (!isResource(x)) usage("name must be a lowercase DNS subdomain");
  return x;
}
export function validateSelector(x: string): Selector {
  if (!isSelector(x)) usage("invalid selector");
  return x;
}
export function integer(
  x: string,
  flag: string,
  min: number,
  max: number,
): number {
  if (!/^\d+$/.test(x) || Number(x) < min || Number(x) > max)
    usage(`${flag} must be an integer from ${min} to ${max}`);
  return Number(x);
}
export function parseDuration(x: string): number {
  const m = /^(\d+)(s|m|h|d)$/.exec(x);
  if (!m) usage("duration needs a unit: 30s, 15m, 1h, 1d");
  const n =
    Number(m[1]) * ({ s: 1, m: 60, h: 3600, d: 86400 }[m[2] ?? ""] ?? 0);
  if (!Number.isSafeInteger(n) || n <= 0) usage("duration must be positive");
  return n;
}
export const NOUNS = [
  "nodes",
  "namespaces",
  "pods",
  "deployments",
  "statefulsets",
  "daemonsets",
  "jobs",
  "cronjobs",
  "pvcs",
  "services",
  "events",
  "secrets",
  "triage",
  "ctx",
  "setup",
  "context",
  "audit",
  "exec",
  "apply",
  "diff",
] as const;
export type Noun = (typeof NOUNS)[number];
const WORKLOAD_SELECTOR_NOUNS: string[] = [
  "pods",
  "deployments",
  "statefulsets",
  "daemonsets",
  "jobs",
  "cronjobs",
];
const globalFlags = ["context", "timeout", "help"];
const listFlags = [
  "namespace",
  "all-namespaces",
  "selector",
  "problems",
  "limit",
  "fields",
  "full",
];
const aliases: Record<string, string> = {
  n: "namespace",
  A: "all-namespaces",
  l: "selector",
  c: "container",
  h: "help",
  f: "filename",
};
const booleans = new Set([
  "help",
  "all-namespaces",
  "problems",
  "full",
  "warnings",
  "previous",
  "execute",
]);
const hints: Record<string, string> = {
  follow: "Nothing streams; use --tail and --since",
  f: "Nothing streams; use --tail and --since",
  watch: "Nothing streams; use --tail and --since",
  w: "Nothing streams; use --tail and --since",
  o: "Output is always TOON",
  output: "Output is always TOON",
  json: "Output is always TOON",
  reveal: "Secret values are never shown; no flag reveals them",
  decode: "Secret values are never shown; no flag reveals them",
  "show-values": "Secret values are never shown; no flag reveals them",
  kubeconfig: "Set KUBECONFIG in the environment",
  as: "Uses the context as configured",
  token: "Uses the context as configured",
  server: "Uses the context as configured",
};
export interface Parsed {
  command: Noun | "home";
  action: string;
  name?: ResourceName;
  context?: string;
  namespace?: NamespaceName;
  all: boolean;
  selector?: Selector;
  limit: number;
  fields?: string[];
  problems: boolean;
  full: boolean;
  timeout: number;
  help: boolean;
  warnings: boolean;
  since?: number;
  sinceArg?: string;
  forObject?: string;
  container?: ResourceName;
  tail: number;
  previous: boolean;
  rolloutStatus: boolean;
  auditAction?: "exec" | "port-forward" | "apply";
  execute?: boolean;
  remoteArgv?: string[];
  execDeployment?: boolean;
  podUid?: PodUid;
  filename?: string;
}
export function actionsFor(command: Parsed["command"]): string[] {
  return command === "pods"
    ? ["view", "logs"]
    : [
          "nodes",
          "namespaces",
          "deployments",
          "statefulsets",
          "daemonsets",
          "jobs",
          "cronjobs",
          "pvcs",
          "services",
          "events",
          "secrets",
        ].includes(command)
      ? ["view"]
      : command === "setup"
        ? ["hooks", "status", "uninstall"]
        : command === "context"
          ? ["end"]
          : [];
}

// Help is resolved in one pass over the tokens: the route is the first positional
// that is a valid action, skipping unknown flags (which never take a value) and the
// values of known flags. Invalid input never gets validated when help is asked for.
function helpRoute(
  command: Parsed["command"],
  args: string[],
  allowed: string[],
): Parsed {
  let action = "list";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg.startsWith("-")) {
      const [raw = "", ...rest] = arg.replace(/^--?/, "").split("=");
      const key = aliases[raw] ?? raw;
      if (allowed.includes(key) && !booleans.has(key) && !rest.length) i++;
      continue;
    }
    if (actionsFor(command).includes(arg)) {
      action = arg;
      break;
    }
  }
  return {
    command,
    action,
    all: false,
    limit: 100,
    problems: false,
    full: false,
    timeout: 20,
    help: true,
    warnings: false,
    tail: 100,
    previous: false,
    rolloutStatus: false,
  };
}

export function parseArgs(command: Parsed["command"], args: string[]): Parsed {
  const separator = command === "exec" ? args.indexOf("--") : -1;
  const remoteArgv = separator >= 0 ? args.slice(separator + 1) : [];
  if (separator >= 0) args = args.slice(0, separator);
  const pos: string[] = [];
  const flags = new Map<string, string | true>();
  const allowed = [
    ...globalFlags,
    ...(command === "exec"
      ? ["namespace", "container", "full", "execute", "pod-uid"]
      : ["apply", "diff"].includes(command)
        ? ["filename", "namespace", "full"]
        : command === "audit"
          ? ["limit", "action"]
          : ["ctx", "context", "setup"].includes(command)
            ? []
            : listFlags.filter(
                (f) =>
                  f !== "selector" || WORKLOAD_SELECTOR_NOUNS.includes(command),
              )),
    ...(command === "events" ? ["warnings", "since", "for"] : []),
    ...(command === "pods" ? ["container", "tail", "since", "previous"] : []),
  ];
  if (args.some((x) => x === "--help" || x === "-h"))
    return helpRoute(command, args, allowed);
  if (command === "exec") {
    if (
      args.some((x) =>
        ["-i", "-t", "--stdin", "--tty"].includes(x.split("=")[0] ?? ""),
      )
    )
      usage("interactive sessions are not supported", command);
    if (separator < 0 || !remoteArgv.length)
      usage("exec requires -- <argv...>", command);
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (!arg.startsWith("-")) {
      pos.push(arg);
      continue;
    }
    const [raw = "", ...rest] = arg.replace(/^--?/, "").split("=");
    const key = aliases[raw] ?? raw;
    if (key === "execute" && ["apply", "diff"].includes(command))
      usage(`--execute is not available for ${command}`, command);
    if (!allowed.includes(key))
      usage(
        `${hints[raw] ?? `Unknown flag ${arg}`}; valid flags: ${allowed.map((x) => "--" + x).join(", ")}`,
        command,
      );
    if (flags.has(key)) usage(`Repeated --${key}`, command);
    if (booleans.has(key)) {
      if (rest.length) usage(`--${key} takes no value`, command);
      flags.set(key, true);
    } else {
      const value = rest.length ? rest.join("=") : args[++i];
      if (
        !value ||
        (value.startsWith("-") && !(key === "filename" && value === "-"))
      )
        usage(`--${key} requires a value`, command);
      flags.set(key, value);
    }
  }
  const str = (key: string): string | undefined => {
    const v = flags.get(key);
    return typeof v === "string" ? v : undefined;
  };
  let action = "list";
  let name: ResourceName | undefined;
  const execDeployment =
    command === "exec" && (pos[0] ?? "").startsWith("deployment/");
  if (command === "exec") {
    if (pos.length !== 1)
      usage("exec requires one pod or deployment/<name>", command);
    name = validateResourceName(
      execDeployment
        ? (pos[0] ?? "").slice("deployment/".length)
        : (pos[0] ?? "").replace(/^pod\//, ""),
    );
  } else if (pos.length) {
    action = pos[0] ?? "";
    const actions = actionsFor(command);
    if (!actions.includes(action))
      usage(`Unknown subcommand ${action}`, command);
    if (["view", "logs"].includes(action)) {
      if (pos.length !== 2 && !(flags.has("help") && pos.length === 1))
        usage(`${action} requires one name`, command);
      if (pos[1]) name = validateResourceName(pos[1]);
    } else if (pos.length !== 1) usage("Surplus positional arguments", command);
  }
  if (flags.has("all-namespaces") && flags.has("namespace"))
    usage("-A and -n are mutually exclusive", command);
  if (["view", "logs"].includes(action) && flags.has("all-namespaces"))
    usage("view and logs require one namespace, not -A", command);
  if (
    (flags.has("container") && action !== "logs" && command !== "exec") ||
    (flags.has("tail") && action !== "logs") ||
    (flags.has("previous") && action !== "logs")
  )
    usage("log flags require pods logs", command);
  if (
    ["nodes", "namespaces"].includes(command) &&
    ["namespace", "all-namespaces", "selector"].some((x) => flags.has(x))
  )
    usage("cluster-scoped command does not accept scope flags", command);
  if (
    command === "events" &&
    action === "view" &&
    ["warnings", "since", "for"].some((f) => flags.has(f))
  )
    usage("event filters require a list command", command);
  if (command === "pods" && flags.has("since") && action !== "logs")
    usage("--since requires pods logs", command);
  if (
    ["view", "logs"].includes(action) &&
    ["selector", "problems", "limit", "fields"].some((f) => flags.has(f))
  )
    usage("list flags require a list command", command);
  const auditAction = str("action");
  if (auditAction && !["exec", "port-forward", "apply"].includes(auditAction))
    usage("--action must be exec, port-forward, or apply", command);
  const forObject = str("for");
  if (
    forObject &&
    !/^[A-Za-z][A-Za-z0-9]*\/[a-z0-9][a-z0-9.-]*$/.test(forObject)
  )
    usage("--for needs Kind/name", command);
  return {
    command,
    action,
    name,
    filename: str("filename"),
    context: str("context"),
    namespace: str("namespace")
      ? validateNamespace(str("namespace") ?? "")
      : undefined,
    all: flags.has("all-namespaces"),
    selector: str("selector")
      ? validateSelector(str("selector") ?? "")
      : undefined,
    limit: integer(str("limit") ?? "100", "--limit", 1, 1000),
    fields: str("fields")?.split(","),
    problems: flags.has("problems"),
    full: flags.has("full"),
    timeout: integer(
      str("timeout") ?? (command === "exec" ? "30" : "20"),
      "--timeout",
      1,
      command === "exec" ? 300 : 120,
    ),
    help: flags.has("help"),
    warnings: flags.has("warnings"),
    since: str("since") ? parseDuration(str("since") ?? "") : undefined,
    sinceArg: str("since"),
    forObject,
    container: str("container")
      ? validateResourceName(str("container") ?? "")
      : undefined,
    tail: integer(str("tail") ?? "100", "--tail", 1, 1000),
    previous: flags.has("previous"),
    rolloutStatus: false,
    execute: flags.has("execute"),
    remoteArgv: command === "exec" ? remoteArgv : undefined,
    execDeployment,
    podUid: str("pod-uid") ? validatePodUid(str("pod-uid") ?? "") : undefined,
    auditAction:
      auditAction === "exec" ||
      auditAction === "port-forward" ||
      auditAction === "apply"
        ? auditAction
        : undefined,
  };
}
