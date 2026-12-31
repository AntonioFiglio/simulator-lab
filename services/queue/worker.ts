import { setTimeout as sleep } from "node:timers/promises";
import { isQueueEnabled, runOne } from "./index";

async function main() {
  if (!isQueueEnabled()) throw Error("Fila desativada.");
  const once = process.argv.includes("--once");
  let stopping = false;
  process.once("SIGINT", () => { stopping = true; });
  process.once("SIGTERM", () => { stopping = true; });
  do {
    try {
      const claimed = await runOne();
      if (once) console.log(claimed ? "Tentativa processada." : "Nenhuma tarefa disponível.");
      else if (!claimed && !stopping) await sleep(1500);
    } catch {
      if (once) throw Error("Fila indisponível.");
      console.error("Fila indisponível. Nova tentativa em 5 segundos.");
      if (!stopping) await sleep(5000);
    }
  } while (!once && !stopping);
}

main().catch(() => {
  console.error("Confira o modo de fila, a configuração e a migração do Supabase.");
  process.exitCode = 1;
});
