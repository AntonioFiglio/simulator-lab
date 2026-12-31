import { z } from "zod";
import {
  replayBooking,
  fixtureStateSchema,
  type TrialRun,
} from "../../packages/agent-runtime";

function sandbox() {
  if (process.env.SIMULA_PARTNER_MODE !== "true") return;
  const port = process.env.SIMULA_PARTNER_PORT ?? "";
  const token = process.env.SIMULA_PARTNER_TOKEN ?? "";
  if (
    !/^\d{4,5}$/.test(port) ||
    Number(port) < 1024 ||
    Number(port) > 65535 ||
    !/^[a-zA-Z0-9._~-]{32,256}$/.test(token)
  )
    return;
  return { base: "http://127.0.0.1:" + port, token };
}
export function partnerEnabled() {
  return !!sandbox();
}

async function request(
  run: TrialRun,
  command?: "service" | "availability" | "booking",
) {
  const config = sandbox();
  if (
    !config ||
    run.target !== "partner" ||
    !z.string().uuid().safeParse(run.id).success ||
    !["A", "B"].includes(run.variant)
  )
    throw Error("Sandbox indisponível.");
  const base =
    config.base + "/sandbox/booking-v1/" + run.id + "/" + run.variant + "/";
  const response = await fetch(base + (command ?? "state"), {
    method: command ? "PUT" : "GET",
    redirect: "error",
    cache: "no-store",
    headers: {
      Authorization: "Bearer " + config.token,
      "Content-Type": "application/json",
      ...(command ? { "Idempotency-Key": run.id + "-" + command } : {}),
    },
    signal: AbortSignal.timeout(4000),
    // No profile, observation, arbitrary text, real customer or URL crosses
    // the boundary. Only the three enumerated demo operations are allowed.
    body: command
      ? JSON.stringify({
          sandbox: true,
          guided: run.guided,
          ...{
            service: { service: "Consulta", duration: 30 },
            availability: { availability: "09:00" },
            booking: { customer: "Cliente fictício", time: "09:00" },
          }[command],
        })
      : undefined,
  });
  if (!response.ok) throw Error("Sandbox recusou a operação.");
  return response;
}

export async function mirrorSubmission(run: TrialRun) {
  const event = run.events.at(-1);
  if (event?.action.type !== "click" || event.result !== "ok") return;
  const before = replayBooking(run.events.slice(0, -1));
  const state = replayBooking(run.events);
  if (before.service !== state.service) await request(run, "service");
  if (before.availability !== state.availability)
    await request(run, "availability");
  if (before.bookings.length !== state.bookings.length)
    await request(run, "booking");
}

export async function partnerState(run: TrialRun) {
  const response = await request(run);
  const envelope = z
    .object({
      sandbox: z.literal(true),
      id: z.literal(run.id),
      variant: z.literal(run.variant),
      state: fixtureStateSchema,
    })
    .strict()
    .parse(await response.json());
  return envelope.state;
}
