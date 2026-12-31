"use client";

import { useState, type FormEvent } from "react";
import {
  actions,
  issueKey,
  nextSlots,
  outcomes,
  type Issue,
  type ValidationState,
} from "../../../packages/validation";
import { api, Badge, Card, Field, money, Notice } from "./ui";

const repeatOptions = {unknown:"Ainda não informado",declined:"Sem interesse",requested:"Novo estudo solicitado",repurchased:"Recompra confirmada pela equipe"};
const methods = { profiles: "Perfis sintéticos", control: "Controle genérico" } as const;
const keys = ["profiles", "control"] as const;
const value = (n: number | null) => (n === null ? "Sem dado" : money(n));
const when = (date: string) => new Date(date).toLocaleString("pt-BR");
const issueList = (issues: Issue[]) => issues.map(issueKey).join(", ") || "Nenhum";

function issues(text: string) {
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const fields = line.split("|").map((v) => v.trim());
      if (fields.length !== 2 || fields.some((v) => !v))
        throw Error("Use uma etapa e um tipo por linha, separados por |.");
      return { stage: fields[0], type: fields[1] };
    });
}

function Amount({
  name,
  label,
  required = false,
}: {
  name: string;
  label: string;
  required?: boolean;
}) {
  return (
    <Field label={label + " (R$)"}>
      <input
        name={name}
        type="number"
        min="0"
        max="1000000000"
        step="0.01"
        required={required}
        placeholder={required ? "" : "Sem dado"}
      />
    </Field>
  );
}

function Registration() {
  return (
    <>
      <p>
        Registre as previsões antes de acompanhar pessoas. Use a mesma tarefa, versões e teto de
        custo nos dois métodos.
      </p>
      <Field label="Tarefa e estado final que comprova a conclusão">
        <input
          name="task"
          required
          minLength={3}
          maxLength={300}
          placeholder="Criar reserva e conferir o número de confirmação"
        />
      </Field>
      <Field label="Versões de A, B e dos executores">
        <input name="versions" required maxLength={180} />
      </Field>
      <Amount name="budget" label="Teto por método" required />
      <p>
        Informe os resultados das execuções externas. Use até três alertas por método, por ordem de
        prioridade. Escreva um por linha no formato <b>etapa | tipo</b>.
      </p>
      <div className="study-evals">
        {keys.map((key) => (
          <section key={key}>
            <h3>{methods[key]}</h3>
            <Field label="Conclusões verificadas de 12">
              <input name={key + "Completed"} type="number" required min="0" max="12" />
            </Field>
            <Field label="Falhas técnicas de 12">
              <input name={key + "Technical"} type="number" required min="0" max="12" />
            </Field>
            <Amount name={key + "Cost"} label="Custo das 12 execuções" />
            <Field label="Alertas prioritários">
              <textarea
                name={key + "Alerts"}
                rows={3}
                maxLength={400}
                placeholder="cadastro | instrução ausente"
              />
            </Field>
          </section>
        ))}
      </div>
      <p>
        <label>
          <input type="checkbox" required name="balanced" /> Conferi as 12 tentativas com perfis (3
          perfis × A/B × 2) e as 12 genéricas (6 por alternativa) sob os mesmos limites.
        </label>
      </p>
      <button className="primary">Congelar protocolo e sortear sessões</button>
    </>
  );
}

function Report({ state }: { state: ValidationState }) {
  const { report: r, followup: f } = state;
  if (!r) return null;
  return (
    <>
      <h3>Comparação exploratória</h3>
      <p>
        {r.humanSessions} sessões válidas · {12 - r.humanSessions} falhas técnicas ·{" "}
        {r.humanIssues.length} dificuldades distintas.
      </p>
      <h3>Observações por alternativa</h3>
      <div className="study-evals">
        {r.byVariant.map(v => <section key={v.variant}>
          <h3>{v.variant}</h3>
          <p>{v.completed} conclusões de {v.valid} sessões válidas · {v.blocked} bloqueios · {v.technical} falhas técnicas</p>
          {!v.issues.length ? <p>Sem dificuldades registradas.</p> : <ul>
            {v.issues.map(i => <li key={issueKey(i.issue)}>{issueKey(i.issue)} · {i.count} de {v.valid}</li>)}
          </ul>}
        </section>)}
      </div>
      {!r.comparable && (
        <Notice>
          Comparação inconclusiva por falha técnica ou custo desconhecido. Os valores abaixo
          descrevem apenas os dados disponíveis.
        </Notice>
      )}
      <p>
        Um alerta conta uma vez se a mesma etapa e o mesmo tipo apareceram em alguma sessão válida.
        A amostra não permite inferir causalidade nem prever vendas.
      </p>
      <div className="study-evals">
        {keys.map((key) => {
          const m = r[key];
          return (
            <section key={key}>
              <h3>{methods[key]}</h3>
              <b>
                {m.alerts.length
                  ? `${m.confirmed.length} de ${m.alerts.length} alertas confirmados`
                  : "Nenhum alerta registrado"}
              </b>
              <p>
                {m.completed} conclusões · {m.technical} falhas técnicas de 12
              </p>
              <p>Alertas em ordem de prioridade · {issueList(m.alerts)}</p>
              <p>Confirmados · {issueList(m.confirmed)}</p>
              <p>Sem confirmação · {issueList(m.unconfirmed)}</p>
              <p>Omissões · {issueList(m.omitted)}</p>
              <p className="no-print">Custo informado · {value(m.cost)}</p>
              <p className="no-print">Por alerta confirmado · {value(m.costPerFinding)}</p>
            </section>
          );
        })}
      </div>
      <h3 className="no-print">Acompanhamento comercial</h3>
      {f ? (
        <>
          <p>
            Mudanças adotadas · {r.adopted} · Retestes · {r.retested} · {when(f.savedAt)}
          </p>
          <p className="no-print">Continuidade · {repeatOptions[f.repeat??"unknown"]}</p>
          {f.decisions.map((d) => (
            <p key={issueKey(d.issue)}>
              {issueKey(d.issue)} · {actions[d.status]} {d.reason && " · "+d.reason}
            </p>
          ))}
          <p className="no-print">
            Operação · {value(f.operations)} · Custo direto total · {value(r.directCost)}
          </p>
          <p className="no-print">
            Venda · {value(f.sale)} · Margem direta ·{" "}
            {r.marginPercent === null ? "Sem dado" : r.marginPercent.toLocaleString("pt-BR") + "%"}
          </p>
        </>
      ) : (
        <div className="no-print">
          <p>
            Registre uma única vez, após decidir sobre as mudanças e conferir os retestes. Deixe
            valores desconhecidos em branco.
          </p>
          {r.confirmed.map((i, index) => (
            <div key={issueKey(i)}><Field label={issueKey(i)}>
              <select name={"action" + index} required defaultValue="">
                <option disabled value="">
                  Escolha o resultado
                </option>
                {Object.entries(actions).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Motivo da decisão e evidência do reteste"><input name={"reason"+index} maxLength={300} placeholder="Sem dados pessoais"/></Field></div>
          ))}
          <Field label="Continuidade comercial"><select name="repeat">{Object.entries(repeatOptions).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Field>
          <Amount name="operations" label="Demais custos diretos, incluindo trabalho humano" />
          <Amount name="sale" label="Valor de venda do estudo" />
          <button className="primary">Salvar acompanhamento</button>
        </div>
      )}
    </>
  );
}

export default function Validation({ studyId }: { studyId: string }) {
  const [state, setState] = useState<ValidationState>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const protocol = state?.protocol;
  const remaining = protocol && nextSlots(protocol.slots, state?.observations ?? []);
  async function load(body?: unknown) {
    setBusy(true);
    setError("");
    try {
      setState(await api<ValidationState>("validation/" + studyId, body));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const cost = (name: string) => (text(name) === "" ? null : Number(text(name)));
    const method = (name: string) => ({
      completed: Number(text(name + "Completed")),
      technical: Number(text(name + "Technical")),
      alerts: issues(text(name + "Alerts")),
      cost: cost(name + "Cost"),
    });
    try {
      if (!protocol)
        return void load({
          action: "register",
          task: text("task"),
          versions: text("versions"),
          budget: cost("budget"),
          balanced: form.has("balanced"),
          profiles: method("profiles"),
          control: method("control"),
        });
      const { registrationId } = protocol;
      if (!state?.report)
        return void load({
          action: "observe",
          registrationId,
          slot: text("slot"),
          outcome: text("outcome"),
          issues: issues(text("issues")),
        });
      void load({
        action: "followup",
        registrationId,
        operations: cost("operations"),
        sale: cost("sale"),
        repeat: text("repeat"),
        decisions: state.report.confirmed.map((issue, i) => ({
          issue,
          status: text("action" + i),
          reason: text("reason"+i),
        })),
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Card className={state?.report ? "validation-report" : "no-print"}>
      <h2>Validação com pessoas</h2>
      {!state && (
        <p>
          Compare as dificuldades previstas com as de 12 novos participantes, sem dados pessoais.
        </p>
      )}
      {!state && (
        <button disabled={busy} onClick={() => void load()}>
          Abrir validação
        </button>
      )}
      {state && !state.eligible && (
        <Notice>Para este piloto, use uma cópia com três perfis e duas alternativas.</Notice>
      )}
      {state?.eligible && (
        <>
          <p className="no-print">
            <small>
              Dados declarados pela equipe. Evite nomes e identificadores. Cada registro é
              definitivo. Para alterar o protocolo, crie uma cópia do estudo.
            </small>
          </p>
          {protocol && (
            <>
              <Badge>{state.observations.length} de 12 sessões registradas</Badge>
              <p>
                <b>{protocol.task}</b>
              </p>
              <small>
                {protocol.versions} · <span className="no-print">{value(protocol.budget)} por método · </span>{protocol.version} ·{" "}
                {when(protocol.savedAt)}
              </small>
              <details className="no-print">
                <summary>Distribuição das sessões e registros</summary>
                <ul>
                  {protocol.slots.map((slot) => {
                    const o = state.observations.find((o) => o.slot === slot.id);
                    return (
                      <li key={slot.id}>
                        {slot.id} · {slot.profile} · {slot.variant} ·{" "}
                        {o
                          ? outcomes[o.outcome] +
                            " · " +
                            issueList(o.issues) +
                            " · " +
                            when(o.savedAt)
                          : "Pendente"}
                      </li>
                    );
                  })}
                </ul>
              </details>
            </>
          )}
          <form onSubmit={submit} key={protocol ? state.observations.length : "register"}>
            <fieldset disabled={busy} style={{ minWidth: 0, margin: 0, padding: 0, border: 0 }}>
              {!protocol ? (
                <Registration />
              ) : state.report ? (
                <Report state={state} />
              ) : (
                <>
                  <p>
                    Use o próximo código sorteado para cada perfil. Cada pessoa testa só uma
                    alternativa. Mantenha os alertas ocultos durante a coleta.
                  </p>
                  <Field label="Sessão anônima">
                    <select name="slot">
                      {remaining?.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.id} · {s.profile} · {s.variant}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Estado final observado">
                    <select name="outcome" required defaultValue="">
                      <option disabled value="">
                        Selecione o resultado
                      </option>
                      {Object.entries(outcomes).map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Dificuldades · uma por linha no formato etapa | tipo">
                    <textarea name="issues" rows={3} maxLength={1300} />
                  </Field>
                  <p>
                    Se houve bloqueio, informe a dificuldade. Em falhas técnicas, deixe a lista em
                    branco.
                  </p>
                  <button className="primary">Salvar sessão</button>
                </>
              )}
            </fieldset>
          </form>
        </>
      )}
      {busy && <p role="status">Carregando…</p>}
      {error && (
        <p role="alert">
          {error} {state && <button onClick={() => void load()}>Atualizar</button>}
        </p>
      )}
    </Card>
  );
}
