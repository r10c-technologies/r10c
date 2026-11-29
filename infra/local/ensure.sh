#!/usr/bin/env bash
# Make the local dev datastores usable, healing whatever rung of the ladder is
# broken — and nothing more. Wired as the `ensure-infra` nx target that every
# backend `dev` depends on, so it runs 3-4 times per app boot: the healthy path
# must stay cheap (a handful of TCP probes, no kubectl, no rollout waits).
#
#   L0 tooling      minikube/kubectl/nc present          (not healable — reports)
#   L1 cluster      minikube Running                     -> minikube start --ports
#   L1b kubecontext kubeconfig points at the apiserver   -> minikube update-context
#   L2 port mapping NodePorts published to 127.0.0.1     (not healable — reset --hard)
#   L3 workloads    namespace + deployments reconciled   -> apply.sh
#   L4 rollout      each deployment has a Ready replica  -> restart the pod once
#   L5 probes       TCP + protocol handshake             -> back to L4
#   L5b mongo rs    the replica set has a primary         -> rs.initiate()
#   L5c pg dbs      the fleet's Postgres databases exist  -> create database
#   L6 hosted login v2 login container up on :30081      -> secret + apply -k
#   L7 zitadel seed instance has project/app/branding/actions/policy/SMTP,
#                   and accepts the token the fleet holds      -> restore from the
#                   cluster's Secrets, else zitadel-seed.mjs
#
# Before any rung, a refusal: no local fleet starts while a lab-cluster fleet
# runs on the same stores (-> pnpm run infra:down -- --target lab).
#
# Healing here is destructive nowhere. When the ladder cannot fix something it
# exits non-zero naming the exact command that can.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$DIR/lib.sh"

# `R10C_INFRA=reset pnpm nx run <app>:dev` routes the whole dependency graph
# through a reset, for the nx-native path that has no root script.
if [[ "${R10C_INFRA:-}" == "reset" ]]; then
  exec bash "$DIR/reset.sh" --yes
fi

ROLLOUT_TIMEOUT="${INFRA_ROLLOUT_TIMEOUT:-180s}"
PROBE_ATTEMPTS="${INFRA_PROBE_ATTEMPTS:-45}"

reset_hint() {
  echo "  pnpm run back-office:dev:reset            # recreate datastores (wipes local data)" >&2
  echo "  bash infra/local/reset.sh --hard       # also recreates the minikube cluster" >&2
}

# L5, with patience: a rollout reports Ready a moment before the socket answers.
wait_for_probes() {
  local i
  for (( i = 0; i < PROBE_ATTEMPTS; i++ )); do
    all_probes_green && return 0
    sleep 2
  done
  return 1
}

# ------------------------------------------------------- lab-cluster fleet
# Not a rung of this ladder but a refusal before it: a lab-cluster fleet left
# up writes the same stores, holds flow-engine shards in the same Postgres, and
# raises the lab's alerts on a fresh reset (#790). Asked of the cluster only
# while its up's marker says it may be running; its own up passes through.
if [[ -f "$LAB_FLEET_MARKER" && "${R10C_CLUSTER_FLEET_UP:-}" != "1" ]]; then
  if cluster_fleet_running; then
    log_err "the lab-cluster fleet (namespace $CLUSTER_FLEET_NS) is running on these datastores. Stop it first:"
    echo "  pnpm run infra:down -- --target lab" >&2
    exit 1
  fi
  rm -f "$LAB_FLEET_MARKER"
fi

# ---------------------------------------------------------------- fast path
# The common case: everything is already up. No lock, no kubectl, ~0.2s.
# `zitadel_seeded` is a file test and `login_ready` one local HTTP call, so
# adding L6 and L7 to this question costs almost nothing — and leaving the login
# out would let the fast path green-light a fleet whose sign-in button 404s.
# `dashboards_ready` is here for the narrower version of that: L3 is the only
# rung that applies the manifests, this path exits before it, so without the
# question a committed dashboard never reaches a lab that is already healthy.
# It degrades open — see lib.sh — so a Grafana that is merely slow costs nothing.
# `mongo_rs_ready` is here for the same reason: an uninitiated replica set
# answers every other probe and fails every transactional write — and so is
# `pg_databases_ready`: a Postgres without the `workflow` database answers every
# probe and fails the flow engine at boot.
if all_probes_green && mongo_rs_ready && pg_databases_ready && login_ready && dashboards_ready && zitadel_seeded; then
  log_ok "local infra healthy ($(probed_labels))"
  exit 0
fi

require_tools || exit 1
acquire_heal_lock || exit 1

# Someone else may have healed while we queued on the lock.
if all_probes_green && mongo_rs_ready && pg_databases_ready && login_ready && dashboards_ready && zitadel_seeded; then
  log_ok "local infra healthy (healed by a parallel task)"
  exit 0
fi

# ---------------------------------------------------------------- L1 cluster
state="$(minikube_state)"
case "$state" in
  Running) ;;
  Drifted)
    # The cluster is up and its NodePorts are published; only the local context
    # is stale (Docker Desktop restarted and moved the apiserver's host port).
    # Rewriting kubeconfig takes milliseconds, so try it before anything that
    # touches the cluster itself.
    log_heal "minikube: kubeconfig points at a stale apiserver -> updating context"
    fix_kubeconfig
    if ! kubectl get nodes >/dev/null 2>&1; then
      log_heal "minikube: context updated but the API server is still down -> starting"
      minikube start --ports "$MINIKUBE_PORTS"
    fi
    ;;
  Stopped)
    log_heal "minikube: Stopped -> starting"
    minikube start --ports "$MINIKUBE_PORTS"
    ;;
  *)
    log_heal "minikube: no cluster -> creating"
    start_minikube
    ;;
esac

if ! kubectl get nodes >/dev/null 2>&1; then
  # Last resort before giving up: the context can also drift while the ladder is
  # mid-heal, and a wrong endpoint looks exactly like a dead apiserver.
  fix_kubeconfig
fi

if ! kubectl get nodes >/dev/null 2>&1; then
  log_err "minikube is Running but the API server is not answering."
  echo "  minikube update-context                  # if kubectl points at a stale port" >&2
  echo "  minikube logs --file=/tmp/minikube.log   # then inspect" >&2
  reset_hint
  exit 1
fi

# ---------------------------------------------------------------- L2 mapping
# Cheap, driver-specific pre-check. Catches a cluster created by a plain
# `minikube start` before we spend three minutes waiting on rollouts.
missing="$(missing_host_ports)"
if [[ -n "$missing" ]]; then
  log_err "NodePorts not published by the minikube container:$missing"
  echo "  The cluster was created without --ports, so nothing reaches 127.0.0.1." >&2
  echo "  Only fixable by recreating the cluster:" >&2
  reset_hint
  exit 1
fi

# ---------------------------------------------------------------- L3 workloads
# Reconcile unconditionally, not just when a deployment is missing: `kubectl
# apply -k` is idempotent, and "the deployment exists" says nothing about it
# matching the manifests in git. A committed change — a readinessProbe, an image
# bump — would otherwise never reach a cluster that already had the old object,
# so the ladder would keep healing a workload the repo no longer describes.
# Only ever reached off the fast path, so the healthy boot pays nothing.
log_heal "reconciling workloads with the manifests"
bash "$DIR/apply.sh"

# L3's product, checked rather than assumed. Warns and continues: a dashboard is
# an operator convenience, so it must not stop a fleet from booting — but a
# provisioning that is genuinely broken has to name itself here, or it sends
# every future ensure down this slow path with nothing on screen to say why.
wait_for_dashboards

# ---------------------------------------------------------------- L4 rollout
restarted=0
for spec in "${PORT_SPECS[@]}"; do
  deploy="$(spec_deploy "$spec")"
  deploy_ready "$deploy" && continue

  reason="$(deploy_reason "$deploy")"
  log_heal "$deploy: not Ready${reason:+ ($reason)} -> waiting for rollout"

  if kubectl -n "$NS" rollout status "deploy/$deploy" --timeout="$ROLLOUT_TIMEOUT" >/dev/null 2>&1; then
    continue
  fi

  # One restart, and only one: a wedged pod (CrashLoopBackOff after a hard kill,
  # a stale lock in a data dir) usually comes back clean. A second failure means
  # the data is bad, which is reset's job, not ensure's.
  log_heal "$deploy: rollout timed out -> restarting pod once"
  kubectl -n "$NS" delete pod -l "app=$deploy" --ignore-not-found >/dev/null 2>&1 || true
  restarted=1
  if ! kubectl -n "$NS" rollout status "deploy/$deploy" --timeout="$ROLLOUT_TIMEOUT" >/dev/null 2>&1; then
    log_err "$deploy did not become Ready after a restart."
    kubectl -n "$NS" get pods -l "app=$deploy" 2>/dev/null || true
    echo "  kubectl -n $NS logs -l app=$deploy --tail=50" >&2
    reset_hint
    exit 1
  fi
done
[[ "$restarted" -eq 1 ]] && log "restarted pods are Ready"

# ---------------------------------------------------------------- L5 probes
if ! wait_for_probes; then
  # Every deployment Ready but the sockets stay shut: the pods are fine and the
  # host cannot reach them. On non-docker drivers this is how port-mapping drift
  # surfaces, since L2 could not answer directly.
  if all_deploys_ready; then
    log_err "all deployments are Ready but their NodePorts are unreachable from 127.0.0.1."
    echo "  The cluster is almost certainly missing its --ports mapping." >&2
    reset_hint
    exit 1
  fi

  log_err "datastores did not become reachable in time."
  for spec in "${PORT_SPECS[@]}"; do
    label="$(spec_label "$spec")"; port="$(spec_port "$spec")"
    probe_datastore "$label" "$port" || echo "  down: $label (:$port)" >&2
  done
  kubectl -n "$NS" get pods 2>/dev/null || true
  reset_hint
  exit 1
fi

# ------------------------------------------------------------- L5b mongo replica set
# After L5 because it needs mongod answering the wire protocol, and it cannot be
# a readinessProbe: `rs.initiate()` runs against a live pod, and L4 waits for
# Ready before anything can exec one, so a probe demanding a primary would wait
# on an init that is waiting on the probe.
if ! ensure_mongo_replica_set; then
  reset_hint
  exit 1
fi

# ------------------------------------------------------------- L5c postgres databases
# After L5 because it needs Postgres answering, for the reason L5b does.
if ! ensure_pg_databases; then
  reset_hint
  exit 1
fi

# ---------------------------------------------------------------- L6 hosted login
# After L5 because the token it mounts is minted by the core, and before L7
# because L7 is what points the instance at it.
if ! ensure_login; then
  reset_hint
  exit 1
fi

# ---------------------------------------------------------------- L7 zitadel seed
# Runs only once per instance revision, and only after L5: the seed talks to
# Zitadel's API, so it needs the instance actually serving rather than merely
# rolled out.
if ! seed_zitadel; then
  reset_hint
  exit 1
fi

log_ok "local infra healthy ($(probed_labels))"
exit 0
