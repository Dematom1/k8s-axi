#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
lab="$root/.lab-live"
lock="$lab/.lock"
real_home=${HOME:?HOME is required}
# Keep leases outside the disposable lab and stable when HOME is isolated below.
BERTH_STATE=${BERTH_STATE:-${XDG_STATE_HOME:-$real_home/.local/state}/berth}
case "$BERTH_STATE" in /*) ;; *) echo 'BERTH_STATE must be absolute' >&2; exit 1 ;; esac
# Pin dibs to the existing shared ledger, including legacy BERTH_STATE callers.
DIBS_STATE=${DIBS_STATE:-$BERTH_STATE}
case "$DIBS_STATE" in /*) ;; *) echo 'DIBS_STATE must be absolute' >&2; exit 1 ;; esac
BERTH_STATE=$DIBS_STATE
export DIBS_STATE BERTH_STATE
owned=0
dibs_ready=0
case "${1:-}" in
  run|crashloop) mode=$1 ;;
  *) echo 'usage: scripts/lab-live.sh run|crashloop' >&2; exit 2 ;;
esac
command -v docker >/dev/null || { echo 'docker is required' >&2; exit 1; }
command -v curl >/dev/null || { echo 'curl is required' >&2; exit 1; }
command -v go >/dev/null || { echo 'Go 1.26+ is required for dibs v0.2.7' >&2; exit 1; }
kind_bin="$lab/bin/kind"
dibs_bin="$lab/bin/dibs"
create_pid=
cleanup() {
  result=$?
  trap - EXIT HUP INT TERM
  export HOME="$real_home"
  if [ -n "$create_pid" ]; then
    kill "$create_pid" 2>/dev/null || true
    wait "$create_pid" 2>/dev/null || true
    create_pid=
  fi
  if [ "$owned" = 1 ]; then
    cleanup_ok=1
    if [ "$dibs_ready" = 1 ]; then
      # Lookup also finds a lease saved before an interrupted/failed create.
      if "$dibs_bin" list --owner "pid:$$" --json > "$lab/leases.json" &&
        ids=$(node -e 'for (const l of require(process.argv[1]).leases) console.log(l.id)' "$lab/leases.json"); then
        for id in $ids; do
          if ! "$dibs_bin" release "$id" --confirm; then cleanup_ok=0; fi
        done
      else cleanup_ok=0; fi
    fi
    if [ "$cleanup_ok" != 1 ]; then
      echo "FAIL: lease cleanup incomplete; retained $lab and $BERTH_STATE for dibs sweep --confirm" >&2
      [ "$result" != 0 ] || result=1
    fi
    if [ "$(cat "$lock/pid" 2>/dev/null || true)" = "$$" ]; then
      if [ "$cleanup_ok" = 1 ]; then
        rm -rf "$lab/bin" "$lab/home" "$lab/tmp" "$lab/package" "$lab/kubeconfig" "$lab/live-results.json" "$lab/lease-id" "$lab/leases.json"
      fi
      rm -rf "$lock"
      rmdir "$lab" 2>/dev/null || true
    fi
  fi
  exit "$result"
}
mkdir -p "$lab"
start=$(date +%s)
while ! mkdir "$lock" 2>/dev/null; do
  owner=$(cat "$lock/pid" 2>/dev/null || true)
  if [ -n "$owner" ] && ! kill -0 "$owner" 2>/dev/null; then
    stale="$lab/.stale-lock-$$"
    if mv "$lock" "$stale" 2>/dev/null; then
      if [ "$(cat "$stale/pid" 2>/dev/null || true)" = "$owner" ]; then
        rm -rf "$stale"
        continue
      fi
      mv "$stale" "$lock" 2>/dev/null || true
    fi
  fi
  [ "$(( $(date +%s) - start ))" -lt 1200 ] || { echo 'FAIL: timed out waiting 20 minutes for the shared kind lab lock' >&2; exit 1; }
  sleep 10
done
owned=1
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
printf '%s\n' "$$" > "$lock/pid"
mkdir -p "$lab/bin" "$lab/home" "$lab/tmp"
case "$(uname -s)/$(uname -m)" in
  Darwin/arm64) platform=darwin-arm64; kubectl_platform=darwin/arm64 ;;
  Darwin/x86_64) platform=darwin-amd64; kubectl_platform=darwin/amd64 ;;
  Linux/x86_64) platform=linux-amd64; kubectl_platform=linux/amd64 ;;
  Linux/aarch64|Linux/arm64) platform=linux-arm64; kubectl_platform=linux/arm64 ;;
  *) echo "unsupported lab platform: $(uname -s)/$(uname -m)" >&2; exit 1 ;;
esac
verify() {
  file=$1
  expected=$(awk '{print $1}' "$file.sha256")
  case "$expected" in *[!0-9a-fA-F]*|'') echo "invalid SHA-256 file: $file.sha256" >&2; exit 1 ;; esac
  if command -v sha256sum >/dev/null; then actual=$(sha256sum "$file" | awk '{print $1}')
  else actual=$(shasum -a 256 "$file" | awk '{print $1}'); fi
  [ "$actual" = "$expected" ] || { echo "SHA-256 mismatch: $file" >&2; exit 1; }
}
GOBIN="$lab/bin" go install github.com/Dematom1/dibs@v0.2.7
[ "$("$dibs_bin" --version)" = 0.2.7 ] || { echo 'FAIL: dibs version mismatch' >&2; exit 1; }
dibs_ready=1
curl -fsSL "https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-$platform" -o "$lab/bin/kind-real"
curl -fsSL "https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-$platform.sha256sum" -o "$lab/bin/kind-real.sha256"
verify "$lab/bin/kind-real"
cp "$root/scripts/lab-kind.sh" "$kind_bin"
curl -fsSL "https://dl.k8s.io/release/v1.36.2/bin/$kubectl_platform/kubectl" -o "$lab/bin/kubectl"
curl -fsSL "https://dl.k8s.io/release/v1.36.2/bin/$kubectl_platform/kubectl.sha256" -o "$lab/bin/kubectl.sha256"
verify "$lab/bin/kubectl"
chmod +x "$kind_bin" "$lab/bin/kind-real" "$lab/bin/kubectl"
PATH="$lab/bin:$PATH"
export PATH
"$dibs_bin" create --adapter kind --owner "pid:$$" --ttl 1h \
  --resources '2 CPUs, k8s-axi live test lab' \
  --label project=k8s-axi --label task=lab-live --quiet > "$lab/lease-id" &
create_pid=$!
wait "$create_pid"
create_pid=
lease_id=$(cat "$lab/lease-id")
"$dibs_bin" list --owner "pid:$$" --json > "$lab/leases.json"
name=$(node -e 'const l = require(process.argv[1]).leases.find(l => l.id === process.argv[2]); if (!l?.resource_name) process.exit(1); console.log(l.resource_name)' "$lab/leases.json" "$lease_id")
kube_env=$("$dibs_bin" env "$lease_id")
eval "$kube_env"
config=$KUBECONFIG
cluster=$(kubectl config view --minify -o jsonpath='{.contexts[0].context.cluster}')
user=$(kubectl config view --minify -o jsonpath='{.contexts[0].context.user}')
export K8S_AXI_LAB_LEASE="$lease_id" K8S_AXI_LAB_OWNER="pid:$$" K8S_AXI_LAB_CLUSTER="$name"
KUBECONFIG="$config" kubectl config set-context kind-k8sx-alt --cluster="$cluster" --user="$user" --namespace=fixtures >/dev/null
KUBECONFIG="$config" kubectl config set-cluster ghost --server=https://127.0.0.1:1 >/dev/null
KUBECONFIG="$config" kubectl config set-context ghost --cluster=ghost --user="$user" --namespace=fixtures >/dev/null
KUBECONFIG="$config" kubectl config set-cluster blackhole --server=https://10.255.255.1:6443 >/dev/null
KUBECONFIG="$config" kubectl config set-context blackhole --cluster=blackhole --user="$user" --namespace=fixtures >/dev/null
node=$(KUBECONFIG="$config" kubectl get nodes -o jsonpath='{.items[0].metadata.name}')
export KUBECONFIG="$config" HOME="$lab/home" TMPDIR="$lab/tmp" KUBERC=off K8S_AXI_LAB_LIVE=1 K8S_AXI_LIVE=1 K8S_AXI_KIND="$kind_bin" K8S_AXI_REAL_HOME="$real_home"
if [ "$mode" = crashloop ]; then
  (cd "$root" && bash "$root/test/live/crashloop.sh" --leased)
  exit
fi
kubectl apply -f "$root/test/live/fixtures.yaml"
operator_token=$(kubectl create token operator -n fixtures --duration=1h)
kubectl config set-credentials operator --token="$operator_token" >/dev/null
kubectl config set-context operator --cluster="kind-$name" --user=operator --namespace=fixtures >/dev/null
kubectl create serviceaccount limited -n fixtures
kubectl create rolebinding "limited-$name" --clusterrole=view --serviceaccount=fixtures:limited -n fixtures
limited_token=$(kubectl create token limited -n fixtures --duration=1h)
kubectl config set-credentials limited --token="$limited_token" >/dev/null
kubectl config set-context limited --cluster="$cluster" --user=limited --namespace=fixtures >/dev/null
kubectl create serviceaccount nsonly -n fixtures
kubectl create role nsonly --verb=get,list,watch --resource=pods,events -n fixtures
kubectl create rolebinding nsonly --role=nsonly --serviceaccount=fixtures:nsonly -n fixtures
nsonly_token=$(kubectl create token nsonly -n fixtures --duration=1h)
kubectl config set-credentials nsonly --token="$nsonly_token" >/dev/null
kubectl config set-context nsonly --cluster="$cluster" --user=nsonly --namespace=fixtures >/dev/null
kubectl create serviceaccount previewer-patch -n fixtures
kubectl create role previewer-patch --verb=get,patch --resource=deployments.apps,configmaps -n fixtures
kubectl create rolebinding previewer-patch --role=previewer-patch --serviceaccount=fixtures:previewer-patch -n fixtures
previewer_token=$(kubectl create token previewer-patch -n fixtures --duration=1h)
kubectl config set-credentials previewer-patch --token="$previewer_token" >/dev/null
kubectl config set-context previewer-patch --cluster="$cluster" --user=previewer-patch --namespace=fixtures >/dev/null
kubectl wait -n fixtures --for=condition=Available deployment/web --timeout=120s
kubectl wait -n fixtures --for=condition=Ready pod/chatty --timeout=300s
kubectl wait -n fixtures --for=condition=Failed job/failjob --timeout=300s
kubectl wait -n fixtures --for=jsonpath='{.status.containerStatuses[0].restartCount}'=1 pod/crashy pod/crashy2 --timeout=300s
kubectl wait -n fixtures --for=jsonpath='{.status.conditions[?(@.type=="Progressing")].reason}'=ProgressDeadlineExceeded deployment/broken --timeout=300s
kubectl rollout status statefulset/ledger -n fixtures --timeout=300s
kubectl rollout status daemonset/agent -n fixtures --timeout=300s
# Restart counts keep growing, so wait for at least 2 rather than exactly 2.
i=0
until [ "$(kubectl get pod/ledger-crash-0 -n fixtures -o jsonpath='{.status.containerStatuses[0].restartCount}' 2>/dev/null || true)" -ge 2 ] 2>/dev/null && [ "$(kubectl get pod -l app=agent-crash -n fixtures -o jsonpath='{.items[0].status.containerStatuses[0].restartCount}' 2>/dev/null || true)" -ge 2 ] 2>/dev/null; do
  i=$((i + 1))
  [ "$i" -le 100 ] || { echo 'crash-looping pods did not restart twice in time' >&2; exit 1; }
  sleep 3
done
# The cron schedule fires on the next minute boundary, then the failing job exhausts its zero retries.
i=0
until [ -n "$(kubectl get cronjob/cron-fail -n fixtures -o jsonpath='{.status.lastScheduleTime}')" ] && [ -n "$(kubectl get cronjob/cron-ok -n fixtures -o jsonpath='{.status.lastSuccessfulTime}')" ] && [ "$(kubectl get jobs -n fixtures -o jsonpath='{range .items[*]}{.metadata.ownerReferences[0].name}{" "}{.status.failed}{"\n"}{end}' | grep -c '^cron-fail 1$')" -ge 1 ]; do
  i=$((i + 1))
  [ "$i" -le 90 ] || { echo 'cronjobs did not run in time' >&2; exit 1; }
  sleep 3
done
# Move both schedules away so no new job starts while the live tests read status.active.
for cj in cron-fail cron-ok; do kubectl patch "cronjob/$cj" -n fixtures --type=merge -p '{"spec":{"schedule":"0 0 1 1 *"}}'; done
i=0
until [ -z "$(kubectl get cronjob/cron-fail -n fixtures -o jsonpath='{.status.active[*].name}')" ] && [ -z "$(kubectl get cronjob/cron-ok -n fixtures -o jsonpath='{.status.active[*].name}')" ]; do
  i=$((i + 1))
  [ "$i" -le 60 ] || { echo 'cronjob runs did not finish in time' >&2; exit 1; }
  sleep 3
done
# cron-overlap is ready once an older run has succeeded after the newest one failed.
# Both must be read together, before the next even minute starts a newer run.
i=0
until kubectl get cronjobs,jobs -n fixtures -o json | node -e '
  const { items } = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const cron = items.find((x) => x.kind === "CronJob" && x.metadata.name === "cron-overlap");
  const newest = items
    .filter((x) => x.kind === "Job" && x.metadata.ownerReferences?.[0]?.uid === cron.metadata.uid)
    .sort((a, b) => b.metadata.creationTimestamp.localeCompare(a.metadata.creationTimestamp))[0];
  const failed = newest?.status.conditions?.some((c) => c.type === "Failed" && c.status === "True");
  process.exit(failed && !cron.status.active?.length && cron.status.lastSuccessfulTime > cron.status.lastScheduleTime ? 0 : 1);'; do
  i=$((i + 1))
  [ "$i" -le 100 ] || { echo 'cron-overlap runs did not finish out of order in time' >&2; exit 1; }
  sleep 3
done
kubectl patch cronjob/cron-overlap -n fixtures --type=merge -p '{"spec":{"schedule":"0 0 1 1 *"}}'
cd "$root"
npm run build
archive=$(npm pack --silent --pack-destination "$lab/tmp")
npm install --prefix "$lab/package" --ignore-scripts --no-audit --no-fund "$lab/tmp/$archive"
export K8S_AXI_TEST_PACKAGE="$lab/package/node_modules/k8s-axi" K8S_AXI_LIMITED_TOKEN="$limited_token" K8S_AXI_NSONLY_TOKEN="$nsonly_token" K8S_AXI_OPERATOR_TOKEN="$operator_token"
npx vitest run test/live/*.live.test.ts --reporter=default --reporter=json --outputFile "$lab/live-results.json"
node -e 'const r=require(process.argv[1]); if (!r.numTotalTests || r.numPendingTests || r.numFailedTests) { console.error("live tests did not all execute and pass", r); process.exit(1); }' "$lab/live-results.json"
