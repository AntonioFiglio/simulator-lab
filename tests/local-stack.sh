#!/usr/bin/env bash
# Keeps all test configuration and CLI output outside the tracked Supabase directory.
set -euo pipefail
umask 077
root="$PWD"
stack="$root/.simula/local-suite"
case "${1:-}" in
 start)
  mkdir -p "$stack/supabase/migrations"
  cp tests/supabase-test.toml "$stack/supabase/config.toml"
  cp supabase/migrations/*.sql "$stack/supabase/migrations/"
  cd "$stack"
  supabase start -x realtime,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor > start.log 2>&1 || { echo "Check .simula/local-suite/start.log privately"; exit 1; }
  supabase status -o env 2>status.log | node -e '
   const {parseEnv}=require("node:util");
   const fs=require("node:fs");
   const cfg=parseEnv(fs.readFileSync(0,"utf8"));
   if(cfg.API_URL!=="http://127.0.0.1:57451" || !cfg.ANON_KEY || !cfg.SERVICE_ROLE_KEY) throw Error("Local test keys unavailable");
   const out={SUPABASE_URL:cfg.API_URL,SUPABASE_ANON_KEY:cfg.ANON_KEY,SUPABASE_SECRET_KEY:cfg.SERVICE_ROLE_KEY,SIMULA_LOCAL_SUPABASE:true};
   fs.writeFileSync("test.env",Object.entries(out).map(([k,v])=>k+"="+v+"\n").join(""),{mode:0o600});
  '
  supabase migration up --local >> start.log 2>&1 || { echo "Check local migration log";exit 1; }
  docker exec -i supabase_db_simula-local-suite psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$root/tests/retention.sql"
  echo "Local test database ready"
  ;;
 stop)
  cd "$stack"
  supabase stop
  ;;
 *) echo "Usage: bash tests/local-stack.sh start|stop"; exit 1 ;;
esac
