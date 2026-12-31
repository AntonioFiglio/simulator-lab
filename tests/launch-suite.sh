#!/usr/bin/env bash
# Run from the repository root against a disposable, dedicated Supabase stack.
set -euo pipefail
umask 077
root="$PWD"
envfile="${SIMULA_TEST_ENV:-$root/.simula/local-suite/test.env}"
[[ -f "$envfile" ]] || { echo "Missing local test environment" >&2; exit 1; }
# Import only local Supabase parameters. No provider configuration is needed.
unset OPENAI_API_KEY OFFER_AI_URL OFFER_AI_MODEL OFFER_AI_KEY SIMULA_SESSION SIMULA_AGENT_TOKEN SIMULA_ENCRYPTION_KEY SUPABASE_SERVICE_ROLE_KEY SUPABASE_URL SUPABASE_SECRET_KEY SUPABASE_ANON_KEY SIMULA_LOCAL_SUPABASE
settings="$(node - "$envfile" <<'JS'
const fs = require("node:fs");
const {parseEnv}=require("node:util");
const cfg=parseEnv(fs.readFileSync(process.argv[2],"utf8"));
if(cfg.SUPABASE_URL!=="http://127.0.0.1:57451" || cfg.SIMULA_LOCAL_SUPABASE!=="true") throw Error("Local test stack required");
for(const k of ["SUPABASE_URL","SUPABASE_SECRET_KEY","SUPABASE_ANON_KEY","SIMULA_LOCAL_SUPABASE"]){
 const v=cfg[k];
 if(!v||!/^[a-zA-Z0-9.:/_-]+$/.test(v))throw Error("Missing or invalid "+k);
 console.log(k+"="+v);
}
JS
)"
while IFS= read -r setting; do export "$setting"; done <<< "$settings"
unset settings
[[ "${SUPABASE_URL:-}" == http://127.0.0.1:57451 && "${SIMULA_LOCAL_SUPABASE:-}" == true && -n "${SUPABASE_SECRET_KEY:-}" && -n "${SUPABASE_ANON_KEY:-}" ]]
[[ ! -e apps/web/.env.local && ! -e apps/web/.env && ! -e apps/web/.env.production.local && ! -e apps/web/.env.production ]] || { echo "Use a clean checkout without provider credentials" >&2; exit 1; }
export NEXT_TELEMETRY_DISABLED=1 SIMULA_AGENT_MODE=true SIMULA_QUEUE_MODE=false SIMULA_ACCOUNTS=true
# Fixed fictional tariff and limits to test the cost controls without a provider.
export SIMULA_AGENT_MAX_BRL_PER_MILLION=10 SIMULA_AGENT_STUDY_LIMIT_BRL=2.88 SIMULA_AGENT_WORKSPACE_LIMIT_BRL=3 SIMULA_CAPTURE_DAYS=7
export SIMULA_STUDIES_DISABLED=false SIMULA_PARTNER_MODE=false SIMULA_AGENT_STUDY_TOKEN_LIMIT=288000
export SIMULA_BASE_URL=http://127.0.0.1:3007 SIMULA_AGENT_ARTIFACTS_DIR="$root/.simula/launch/artifacts"
mkdir -p .simula/launch
proof="$(mktemp -d "$root/.simula/launch/suite-XXXXXX")"
mkdir "$proof/.simula"
ln -s "$root/apps" "$proof/apps"
server=""
stop_server() {
  if [[ -n "$server" ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" || true
    server=""
  fi
}
trap stop_server EXIT
start_server() {
  node -e 'const s=require("node:net").createServer();s.listen(3007,"127.0.0.1",()=>s.close())'
  node node_modules/next/dist/bin/next start apps/web --hostname 127.0.0.1 --port 3007 >"$proof/server-$SIMULA_AGENT_MODE-$SIMULA_QUEUE_MODE.log" 2>&1 &
  server=$!
  for _ in {1..40}; do
    kill -0 "$server"
    if curl -fsS "$SIMULA_BASE_URL" -o /dev/null 2>/dev/null; then return; fi
    sleep 0.25
  done
  echo "Server did not start" >&2
  exit 1
}
run_test() {
  echo "Checking $1"
  node --conditions=react-server --import tsx "$root/tests/$1.ts"
}
run_test accounts-live
run_test uploads-live
run_test profile-pages-live
SIMULA_QUEUE_MODE=true run_test queue-live
start_server
for spec in accounts-smoke uploads-smoke upload-limits-live study-smoke validation-smoke launch-smoke journey-smoke;do
  run_test "$spec"
done
(cd "$proof" && run_test live-smoke && run_test study-rollback)
stop_server
export SIMULA_AGENT_MODE=false SIMULA_STUDIES_DISABLED=true
start_server
(cd "$proof" && run_test live-ui && run_test ui-smoke && run_test study-rollback)
# Clean up only the session created for this run's restart test.
(cd "$proof" && node <<'JS'
const fs=require("node:fs");
const headers={Cookie:"simula_session="+fs.readFileSync(".simula/session","utf8").trim(),"Content-Type":"application/json"};
async function call(path,post=false){
 const r=await fetch(process.env.SIMULA_BASE_URL+"/api/"+path,{headers,method:post?"POST":"GET",body:post?"{}":undefined});
 if(!r.ok) throw Error(path+" "+r.status);
 return r.json();
}
(async()=>{
 const {runs}=await call("agents");
 for(const r of runs)if(r.status==="ready") await call("agents/"+r.id+"/cancel",true);
 await call("privacy/delete",true);
 fs.unlinkSync(".simula/session");
})().catch(e=>{console.error(e);process.exitCode=1});
JS
)
stop_server
export SIMULA_QUEUE_MODE=true SIMULA_STUDIES_DISABLED=false
start_server
run_test queue-smoke
stop_server
echo "PASS local integration suite"
