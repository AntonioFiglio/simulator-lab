"use client";
import { useEffect, useState, useRef } from "react";
import {
  trialTokenLimit,
  isTrialInterruption,
  type AgentBudget,
  type TrialRun,
} from "@packages/agent-runtime";
import type { StudySummary } from "@packages/studies";
import { api, Card, Field, Notice, count, money } from "./ui";
type Mode = {
  runs: TrialRun[];
  enabled: boolean;
  partnerEnabled?: boolean;
  studyTokenLimit?: number;
  budget?: AgentBudget;
};
export default function Agents({
  studyId = "",
  studiesEnabled = true,
}: {
  studyId?: string;
  studiesEnabled?: boolean;
}) {
  const [state, setState] = useState<Mode>({ runs: [], enabled: false });
  const { runs, enabled, budget } = state;
  const [studies, setStudies] = useState<StudySummary[]>([]);
  const [selected, setSelected] = useState(studyId);
  const [controls, setControls] = useState(true);
  const [repetitions, setRepetitions] = useState(2);
  const [partner, setPartner] = useState(false);
  const [credential, setCredential] = useState<{
    token: string;
    expiresAt: string;
  }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, load] = useState(0);
  const mounted = useRef(true);
  const active = runs.filter(
    (r) => r.status === "ready" || r.status === "running",
  );
  const n = repetitions * 6 * (controls ? 2 : 1);
  const reservation = runs
    .filter((r) => r.studyId === selected)
    .reduce(
      (sum, r) =>
        sum +
        (r.claimedAt
          ? Math.max(r.tokens, r.tokenLimit ?? trialTokenLimit)
          : r.tokens),
      0,
    );
  const available = Math.max(0, (state.studyTokenLimit ?? 0) - reservation);
  const visible = selected ? runs.filter((r) => r.studyId === selected) : runs;
  const proposed = selected ? n : 6;
  const estimate =
    budget?.runReserveBRL == null
      ? null
      : (Math.round(budget.runReserveBRL * 100) * proposed) / 100;
  const blocked =
    !!budget?.blocked ||
    (estimate !== null &&
      ((budget?.workspaceLimitBRL != null &&
        Math.round(((budget.workspaceReservedBRL ?? 0) + estimate) * 100) >
          Math.round(budget.workspaceLimitBRL * 100)) ||
        (!!selected &&
          budget?.studyLimitBRL != null &&
          Math.round(
            ((budget.studyReservedBRL[selected] ?? 0) + estimate) * 100,
          ) > Math.round(budget.studyLimitBRL * 100))));
  const completed = visible.filter(
    (r) => r.status === "completed" || r.status === "failed",
  );
  useEffect(() => {
    mounted.current = true;
    if (studiesEnabled)
      api<StudySummary[]>("studies")
        .then((list) => {
          if (mounted.current)
            setStudies(
              list.filter(
                (s) =>
                  s.profiles === 3 &&
                  s.variants === 2 &&
                  s.bookingContrast !== false,
              ),
            );
        })
        .catch((e) => setError(e.message));
    return () => {
      mounted.current = false;
    };
  }, [studiesEnabled]);
  useEffect(() => {
    let cancelled = false;
    api<Mode>("agents")
      .then((data) => {
        if (!cancelled) setState(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [revision]);
  useEffect(() => {
    if (!active.length || busy) return;
    const t = setTimeout(() => load((v) => v + 1), 3000);
    return () => clearTimeout(t);
  }, [state, busy, active.length]);
  async function action(path: string, body: unknown = {}) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const data = await api("agents/" + path, body);
      if (path === "access") setCredential(data);
      else if (path === "batch") setCredential(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      load((v) => v + 1);
      setBusy(false);
    }
  }
  return (
    <section>
      <h1>Agentes — piloto</h1>
      <p>
        Uma agenda fictícia, três perfis e duas versões. A missão é configurar
        um serviço e confirmar uma reserva. O resultado não estima conversão.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="section-title">
        <strong>
          {enabled
            ? "Modo habilitado"
            : "Modo desativado · resultados preservados"}
        </strong>
        <button onClick={() => load((v) => v + 1)}>Atualizar resultados</button>
      </div>
      <Card>
        {studies.length > 0 && (
          <Field label="Estudo com três perfis e duas alternativas">
            <select
              value={selected}
              onChange={(e) => {
                setSelected(e.target.value);
                setCredential(undefined);
              }}
            >
              <option value="">
                Piloto padrão · visualizar todos os resultados
              </option>
              {studies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.question} · {s.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </Field>
        )}
        {selected && (
          <Notice>
            A agenda testa apenas o critério Orientação inicial. Marque Sim em
            uma versão e Não na outra. Preços, outras funções e textos da
            proposta não são testados pelo navegador.
          </Notice>
        )}
        {enabled && (
          <div>
            {blocked && !active.length && (
              <Notice>
                Configuração de custo inválida ou saldo insuficiente. Revise a
                tarifa e os limites antes de iniciar.
              </Notice>
            )}
            {estimate === null ? (
              <p>
                Sem tarifa de referência. Confira o orçamento no provedor antes
                de executar.
              </p>
            ) : (
              <p>
                Reserva estimada de {money(estimate)} para {proposed}{" "}
                tentativas.
                {selected &&
                  budget?.studyLimitBRL != null &&
                  " Limite do estudo de " + money(budget.studyLimitBRL) + "."}
                {budget?.workspaceLimitBRL != null &&
                  " Espaço com " +
                    money(budget.workspaceReservedBRL ?? 0) +
                    " reservados de " +
                    money(budget.workspaceLimitBRL) +
                    "."}{" "}
                O provedor determina o custo final.
              </p>
            )}
          </div>
        )}
        {enabled &&
          (selected ? (
            <div className="form-stack">
              <Field label="Repetições por perfil e versão">
                <select
                  value={repetitions}
                  onChange={(e) => setRepetitions(Number(e.target.value))}
                >
                  <option value="1">Uma</option>
                  <option value="2">Duas</option>
                </select>
              </Field>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={controls}
                  onChange={(e) => setControls(e.target.checked)}
                />
                Incluir o mesmo número de controles genéricos
              </label>
              {state.partnerEnabled && (
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={partner}
                    onChange={(e) => setPartner(e.target.checked)}
                  />
                  Verificar a reserva no ambiente de teste autorizado
                </label>
              )}
              <p>
                Teto do lote de {count(n * trialTokenLimit)} tokens. Saldo do
                estudo de {count(available)} tokens. Cada tentativa iniciada
                reserva no mínimo {count(trialTokenLimit)} tokens.
              </p>
              <button
                className="primary"
                disabled={
                  busy ||
                  blocked ||
                  !!active.length ||
                  n * trialTokenLimit > available ||
                  !studies.some((s) => s.id === selected)
                }
                onClick={() =>
                  action("batch", {
                    studyId: selected,
                    repetitions,
                    controls,
                    target: partner ? "partner" : "fixture",
                  })
                }
              >
                Preparar {n} execuções
              </button>
            </div>
          ) : (
            <button
              disabled={busy || blocked || !!active.length}
              onClick={() => action("batch")}
            >
              Preparar seis execuções
            </button>
          ))}
        {!!active.length && (
          <p>
            {active.length} execuções abertas no espaço. Finalize ou cancele o
            lote antes de iniciar outro.
          </p>
        )}
        {selected && (
          <button onClick={() => setSelected("")}>
            Exibir todas as execuções
          </button>
        )}
        {enabled &&
          active.some(
            (r) => r.batchId && (!selected || selected === r.studyId),
          ) && (
            <>
              <button disabled={busy} onClick={() => action("access")}>
                {credential
                  ? "Substituir credencial"
                  : "Gerar credencial do executor"}
              </button>
              {credential && (
                <div>
                  <Field label="SIMULA_AGENT_TOKEN · use somente no executor privado">
                    <input
                      readOnly
                      value={credential.token}
                      onFocus={(e) => e.target.select()}
                    />
                  </Field>
                  <p>
                    Expira em{" "}
                    {new Date(credential.expiresAt).toLocaleString("pt-BR")}. A
                    emissão revoga a credencial anterior.
                  </p>
                  <button onClick={() => setCredential(undefined)}>
                    Ocultar credencial
                  </button>
                </div>
              )}
            </>
          )}
      </Card>
      {selected && completed.length > 0 && (
        <Card>
          <h2>Jornadas encerradas no estudo</h2>
          <div className="study-evals">
            {[false, true].map((control) => {
              const group = completed.filter((r) => !!r.control === control);
              if (!group.length) return null;
              const valid = group.filter((r) => !isTrialInterruption(r));
              return (
                <section key={String(control)}>
                  <h3>{control ? "Controle genérico" : "Perfis sintéticos"}</h3>
                  <p>
                    {valid.filter((r) => r.evaluation?.success).length} de{" "}
                    {valid.length} conclusões verificadas ·{" "}
                    {group.length - valid.length} interrupções técnicas ou por
                    limite
                  </p>
                  {(["A", "B"] as const).map((v) => {
                    const version = valid.filter((r) => r.variant === v);
                    return (
                      <p key={v}>
                        {v} ·{" "}
                        {version.filter((r) => r.evaluation?.success).length} de{" "}
                        {version.length} verificadas
                      </p>
                    );
                  })}
                  <small>
                    {count(group.reduce((s, r) => s + r.tokens, 0))} tokens
                    registrados
                  </small>
                </section>
              );
            })}
          </div>
          <p>
            As conclusões consideram as tentativas avaliáveis. Cancelamentos,
            falhas técnicas e limites do executor ficam fora da comparação.
          </p>
        </Card>
      )}
      <p>
        O executor dedicado processa as tarefas preparadas. As ações e
        resultados aparecem abaixo.
      </p>
      <div
        className="table-wrap"
        tabIndex={0}
        aria-label="Execuções dos agentes"
        role="region"
      >
        <table>
          <thead>
            <tr>
              <th>Perfil / variante</th>
              <th>Status</th>
              <th>Resultado</th>
              <th>Consumo</th>
              <th>Ações e evidências</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.id}>
                <td>
                  {r.persona.id} / {r.variantName ?? r.variant}
                  {r.studyId && (
                    <p>
                      {r.control ? "Controle" : "Perfil"} · repetição{" "}
                      {r.repetition} · {r.guided ? "com guia" : "sem guia"}
                    </p>
                  )}
                  <small>
                    {r.version} ·{" "}
                    {r.target === "partner" ? "sandbox" : "agenda local"}
                  </small>
                </td>
                <td>
                  {r.status} {r.outcome}
                </td>
                <td>
                  {r.evaluation
                    ? r.evaluation.success
                      ? "Objetivo verificado"
                      : "Objetivo não verificado"
                    : "Aguardando avaliação"}
                  {r.error && <p>{r.error}</p>}
                </td>
                <td>
                  {count(r.tokens)} tokens
                  <p>
                    {r.model ?? "Modelo pendente"}{" "}
                    {r.durationMs !== undefined &&
                      "· " + (r.durationMs / 1000).toFixed(1) + " s"}
                  </p>
                </td>
                <td>
                  {["ready", "running"].includes(r.status) && (
                    <button
                      disabled={busy}
                      onClick={() => void action(r.id + "/cancel")}
                    >
                      Cancelar
                    </button>
                  )}
                  <details>
                    <summary>{r.events.length} ações</summary>
                    <ol>
                      {r.events.map((e) => (
                        <li key={e.step}>
                          <pre
                            style={{
                              whiteSpace: "pre-wrap",
                              overflowWrap: "anywhere",
                              maxWidth: "25rem",
                            }}
                          >
                            {JSON.stringify(e.action)}
                          </pre>
                          <p>{e.result}</p>
                          <details>
                            <summary>Observação</summary>
                            <pre
                              style={{
                                whiteSpace: "pre-wrap",
                                overflowWrap: "anywhere",
                                maxWidth: "25rem",
                              }}
                            >
                              {e.observation}
                            </pre>
                          </details>
                          {e.screenshot && (
                            <a
                              className="button"
                              href={
                                "/api/agents/" + r.id + "/capture/" + e.step
                              }
                              target="_blank"
                              rel="noreferrer"
                            >
                              Abrir captura {e.step}
                            </a>
                          )}
                        </li>
                      ))}
                    </ol>
                    <pre
                      style={{
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                        maxWidth: "25rem",
                      }}
                    >
                      {JSON.stringify(r.evaluation?.checks, null, 2)}
                    </pre>
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
