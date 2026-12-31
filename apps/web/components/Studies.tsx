"use client";
import { useEffect, useState } from "react";
import { ArrowUpRight, Copy, Download, Printer, Plus } from "lucide-react";
import type { OfferSpec } from "@packages/contracts";
import {
  bases,
  kinds,
  periods,
  exampleStudy,
  onboardingStudy,
  type Study,
  type StudyInput,
  type StudySummary,
  type Verdict,
} from "@packages/studies";
import Validation from "./Validation";
import StudyEditor from "./StudyEditor";
import { api, Badge, Card, money, Notice } from "./ui";
import "../app/studies.css";

type Props = {
  id?: string;
  viewer: boolean;
  datasets: {
    id: string;
    name: string;
    categories: string[];
    synthetic: boolean;
  }[];
  offers: OfferSpec[];
  navigate: (path: string) => void;
};
const verdictLabels = {
  leader: "Maior compatibilidade",
  tie: "Empate",
  none: "Nenhuma atende",
  insufficient: "Dados insuficientes",
};
const fit = {
  compatible: "Compatível",
  incompatible: "Incompatível",
  insufficient: "Dados insuficientes",
};
const num = (n: number) =>
  n.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
const date = (t: string) =>
  new Date(t).toLocaleString("pt-BR", {
    dateStyle: "medium",
    timeStyle: "short",
  });
const verdict = (r: { verdict: Verdict; leaders: string[] }) =>
  [verdictLabels[r.verdict], ...r.leaders].join(" · ");
const blank: StudyInput = {
  kind: "digital",
  question: "",
  criteria: [],
  profiles: [],
  variants: [],
};

function download(study: Study) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(study, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "estudo-" + study.id + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Studies({
  id,
  viewer,
  datasets,
  offers,
  navigate,
}: Props) {
  const [history, setHistory] = useState<StudySummary[]>();
  const [study, setStudy] = useState<Study>();
  const [draft, edit] = useState<StudyInput>();
  const [error, setError] = useState("");
  const open = (key?: string) => navigate(key ? "/studies/" + key : "/studies");
  function start(input: StudyInput) {
    edit(input);
    window.scrollTo(0, 0);
  }
  useEffect(() => {
    let active = true;
    const load = async () => {
      if (id) {
        const s = await api<Study>("studies/" + id);
        if (active) setStudy(s);
      } else {
        const list = await api<StudySummary[]>("studies");
        if (active) setHistory(list);
      }
    };
    load().catch((e) => {
      if (active) setError(e.message);
    });
    return () => {
      active = false;
    };
  }, [id]);
  if (error)
    return (
      <Card>
        <p role="alert">{error}</p>
        <button onClick={() => open()}>Ver estudos</button>
      </Card>
    );
  if (draft && !viewer)
    return (
      <>
        <div className="page-heading">
          <div>
            <div className="eyebrow">
              ESTUDOS / {study ? "RETESTE" : "NOVO ESTUDO"}
            </div>
            <h1>{study ? "Revisar uma cópia" : "Comparar propostas"}</h1>
            <p>
              Use perfis agregados. Evite nomes de pessoas ou informações
              pessoais.
            </p>
          </div>
        </div>
        <StudyEditor
          initial={draft}
          offers={offers}
          datasets={datasets}
          cancel={() => edit(undefined)}
          onSave={async (input) => {
            const created = await api<Study>("studies", {
              input,
              reviewed: true,
              parentId: study?.id,
            });
            open(created.id);
          }}
        />
      </>
    );
  if (!study && !history)
    return (
      <Card>
        <p role="status">Carregando estudos…</p>
      </Card>
    );
  if (!study)
    return (
      <div className="studies">
        <div className="page-heading">
          <div>
            <div className="eyebrow">ESTUDOS / COMPATIBILIDADE</div>
            <h1>Qual proposta faz mais sentido?</h1>
            <p>
              Compare duas ou três alternativas com os mesmos perfis, critérios
              e limites de orçamento.
            </p>
          </div>
          {!viewer && (
            <button className="primary" onClick={() => start(blank)}>
              <Plus size={17} />
              Novo estudo
            </button>
          )}
        </div>
        {!viewer && (
          <Card className="study-example">
            <div>
              <div className="eyebrow">EXEMPLO FICTÍCIO · ASSINATURA</div>
              <h2>{exampleStudy.question}</h2>
              <p>
                Uma pessoa iniciante precisa de orientação. Já uma equipe
                precisa compartilhar o acesso. Descubra quando o plano mais
                barato deixa de atender.
              </p>
              <button onClick={() => start(exampleStudy)}>
                Usar exemplo de agenda <ArrowUpRight size={16} />
              </button>
            </div>
            <div className="study-pair">
              {exampleStudy.variants.map((v) => (
                <div key={v.name}>
                  <strong>{v.name}</strong>
                  <p>{v.description}</p>
                  <b>{money(v.price!)} / mês</b>
                </div>
              ))}
            </div>
          </Card>
        )}
        {!viewer && (
          <Card className="study-line">
            <div>
              <div className="eyebrow">PILOTO DE JORNADA · A/B</div>
              <h2>{onboardingStudy.question}</h2>
              <p>
                Mantenha o preço e a tarefa iguais. Compare o cadastro atual com
                um guia por etapas e teste a agenda no navegador.
              </p>
            </div>
            <button onClick={() => start(onboardingStudy)}>
              Criar piloto de jornada <ArrowUpRight size={16} />
            </button>
          </Card>
        )}
        <h2>Estudos salvos</h2>
        {!history?.length && (
          <Notice>
            Os estudos confirmados ficam aqui, com a versão usada e o resultado
            por perfil.
          </Notice>
        )}
        {history?.map((s) => (
          <Card key={s.id} className="study-line">
            <div>
              <Badge>{kinds[s.kind]}</Badge>{" "}
              <small>
                {date(s.createdAt)} {s.parentId ? " · Reteste" : ""}
              </small>
              <h3>{s.question}</h3>
              <span>
                {verdict(s)} · cobertura de {num(s.coverage)}%
              </span>
            </div>
            <button onClick={() => open(s.id)}>
              Ver relatório <ArrowUpRight size={16} />
            </button>
          </Card>
        ))}
      </div>
    );
  const { input, result } = study;
  return (
    <div className="studies report">
      <div className="actions no-print">
        <button onClick={() => open()}>← Estudos</button>
        {study.parentId && (
          <button onClick={() => open(study.parentId)}>Estudo de origem</button>
        )}
        {!viewer && (
          <>
            {input.profiles.length === 3 && input.variants.length === 2 && (
              <button onClick={() => navigate("/agents/" + study.id)}>
                Testar agenda A/B
              </button>
            )}
            <button onClick={() => download(study)}>
              <Download size={16} />
              Exportar JSON
            </button>
            <button onClick={() => window.print()}>
              <Printer size={16} />
              Imprimir / PDF
            </button>
            <button className="primary" onClick={() => start(input)}>
              <Copy size={16} />
              Revisar uma cópia
            </button>
          </>
        )}
      </div>
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            RELATÓRIO · {kinds[input.kind]} · {date(study.createdAt)}
          </div>
          <h1>{input.question}</h1>
          <p>
            {input.profiles.length} perfis · {input.variants.length}{" "}
            alternativas · {input.criteria.length} critérios · {result.version}
          </p>
        </div>
      </div>
      <Card className="study-summary">
        <div>
          <div className="eyebrow">HIPÓTESE PARA VALIDAÇÃO</div>
          <h2>{verdict(result)}</h2>
          <p>{result.recommendations[0]}</p>
        </div>
        <div>
          <strong>{num(result.coverage)}%</strong>
          <br />
          de cobertura por peso
          <br />
          <small>
            {num(result.comparableWeight)} de {num(result.totalWeight)}{" "}
            comparáveis
          </small>
        </div>
      </Card>
      <Card>
        <h2>Índice de compatibilidade</h2>
        <p>
          Escala de 0 a 100 entre os perfis comparáveis. O índice não prevê
          vendas ou conversão.
        </p>
        {result.ranking.map((r) => {
          const v = input.variants.find((x) => x.name === r.variant)!;
          return (
            <div className="study-rank" key={r.variant}>
              <div>
                <strong>{r.variant}</strong> ·{" "}
                {v.price === null
                  ? "Preço desconhecido"
                  : money(v.price) + " · " + periods[v.period]}
              </div>
              <strong>{r.score === null ? "—" : num(r.score)}</strong>
              <div aria-hidden="true" className="study-track">
                <div style={{ width: (r.score ?? 0) + "%" }} />
              </div>
              <small>
                Peso total por situação · compatível {num(r.compatibleWeight)} ·
                incompatível {num(r.incompatibleWeight)} · desconhecido{" "}
                {num(r.unknownWeight)}
              </small>
            </div>
          );
        })}
        {result.recommendations.slice(1).map((t) => (
          <p key={t}>{t}</p>
        ))}
      </Card>
      <h2>O que pesa para cada perfil</h2>
      {result.results.map((r, i) => {
        const p = input.profiles[i];
        return (
          <Card key={p.name}>
            <div className="section-title">
              <h3>
                {r.profile} · peso {num(r.weight)}
              </h3>
              <Badge>{verdict(r)}</Badge>
            </div>
            <p>{p.context}</p>
            <small>
              {bases[p.basis]} · {p.source || "Premissa de trabalho"}{" "}
              {p.budget !== null &&
                " · Teto " + money(p.budget) + " · " + periods[p.period]}{" "}
              {p.referencePrice != null &&
                " · Referência unitária " + money(p.referencePrice)}
            </small>
            <div className="study-evals">
              {r.evaluations.map((e) => (
                <section key={e.variant}>
                  <h3>
                    {e.variant} · {e.score === null ? "—" : num(e.score)}
                  </h3>
                  <Badge
                    tone={
                      e.status === "compatible"
                        ? "green"
                        : e.status === "incompatible"
                          ? "red"
                          : "amber"
                    }
                  >
                    {fit[e.status]}
                  </Badge>
                  <ul>
                    {e.reasons.map((t, j) => (
                      <li key={j}>{t}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </Card>
        );
      })}
      <Card>
        <h2>Método e limites</h2>
        <ul>
          {result.limitations.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <small>
          Estudo {study.id} · {result.version}
        </small>
      </Card>
      {!viewer && <Validation key={study.id} studyId={study.id} />}
    </div>
  );
}
