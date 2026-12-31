"use client";
import { useState } from "react";
import { ArrowRight, Database, Plus, X } from "lucide-react";
import {
  answers,
  bases,
  kinds,
  needs,
  periods,
  studySchema,
  type StudyInput,
  type StudyProfile,
  type StudyVariant,
} from "@packages/studies";
import type { OfferSpec } from "@packages/contracts";
import { api, Card, Field, money } from "./ui";
import "../app/study-editor.css";

type Props = {
  initial: StudyInput;
  offers: OfferSpec[];
  datasets: { id: string; name: string; categories: string[]; synthetic: boolean }[];
  onSave: (input: StudyInput) => Promise<void>;
  cancel: () => void;
};

const letter = (index: number) => "ABC"[index];

function blankVariant(criteria: string[]): StudyVariant {
  return {
    name: "", description: "", price: null, period: "unknown",
    audience: "", benefits: [], answers: criteria.map(() => "unknown"),
  };
}

function blankProfile(criteria: string[]): StudyProfile {
  return {
    name: "", context: "", source: "", basis: "assumption",
    weight: 1, budget: null, period: "unknown", needs: criteria.map(() => "ignore"),
  };
}

function prepare(initial: StudyInput): StudyInput {
  const criteria = initial.criteria.length ? initial.criteria : [""];
  const variants = initial.variants.map(v => ({
    ...v, answers: criteria.map((_, i) => v.answers[i] ?? "unknown"),
  }));
  while (variants.length < 2) variants.push(blankVariant(criteria));
  const profiles = initial.profiles.map(p => ({
    ...p, needs: criteria.map((_, i) => p.needs[i] ?? "ignore"),
  }));
  return { ...initial, criteria, variants, profiles: profiles.length ? profiles : [blankProfile(criteria)] };
}

function Options({ labels }: { labels: Record<string, string> }) {
  return Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>);
}

function Remove({ label, remove }: { label: string; remove: () => void }) {
  return <button type="button" aria-label={label} title={label} className="se-remove" onClick={remove}><X size={16} /></button>;
}

function Price({
  name, value, period, changeValue, changePeriod,
}: {
  name: string;
  value: number | null;
  period: StudyVariant["period"];
  changeValue: (n: number | null) => void;
  changePeriod: (p: StudyVariant["period"]) => void;
}) {
  return <div className="se-pair">
    <Field label={name}>
      <input type="number" min="0" max="1000000000" step="0.01" placeholder="Sem valor" value={value ?? ""}
        onChange={e => changeValue(e.target.value === "" ? null : e.target.valueAsNumber)} />
    </Field>
    <Field label="Periodicidade">
      <select value={period} onChange={e => changePeriod(e.target.value as StudyVariant["period"])}>
        <Options labels={periods} />
      </select>
    </Field>
  </div>;
}

function replace<T>(list: T[], index: number, value: T) {
  return list.map((item, i) => i === index ? value : item);
}

function without<T>(list: T[], index: number) {
  return list.filter((_, i) => i !== index);
}

function Variant({
  value, index, criteria, offers, change, remove,
}: {
  value: StudyVariant;
  index: number;
  criteria: string[];
  offers: OfferSpec[];
  change: (data: Partial<StudyVariant>) => void;
  remove?: () => void;
}) {
  const title = "Alternativa " + letter(index);
  return <fieldset className="se-item" aria-label={title}>
    <div className="se-row">
      <strong><span>{letter(index)}</span> Alternativa {letter(index)}</strong>
      {remove && <Remove label={"Remover alternativa " + letter(index)} remove={remove} />}
    </div>
    {!!offers.length && <Field label="Copiar de uma oferta revisada">
      <select value="" onChange={e => {
        const offer = offers.find(o => o.id === e.target.value);
        if (!offer) return;
        // A legacy offer has no structured billing period or verified answers.
        change({
          ...blankVariant(criteria),
          name: offer.title.slice(0, 100),
          description: offer.description.slice(0, 2000),
          price: offer.price,
          audience: offer.targetAudience ?? "",
          benefits: offer.statedBenefits,
        });
      }}>
        <option value="">Selecione para preencher esta opção</option>
        {offers.map(o => <option key={o.id} value={o.id}>{o.title} · {money(o.price)}</option>)}
      </select>
    </Field>}
    <Field label={"Nome da alternativa " + letter(index)}>
      <input value={value.name} required maxLength={100} placeholder="Ex.: Plano Essencial" onChange={e => change({ name: e.target.value })} />
    </Field>
    <Price name="Preço (R$)" value={value.price} period={value.period}
      changeValue={price => change({price})} changePeriod={period => change({period})} />
    <details>
      <summary>Descrição, público e benefícios</summary>
      <Field label="Descrição">
        <textarea rows={2} maxLength={2000} value={value.description} onChange={e => change({ description: e.target.value })} />
      </Field>
      <Field label="Público">
        <input value={value.audience} maxLength={300} onChange={e => change({ audience: e.target.value })} />
      </Field>
      <Field label="Benefícios (um por linha)">
        <textarea rows={2} value={value.benefits.join("\n")} onChange={e => change({ benefits: e.target.value.split("\n") })} />
      </Field>
    </details>
    <div className="se-checks">
      {criteria.map((criterion, c) => <Field key={c} label={criterion || "Critério " + (c + 1)}>
        <select value={value.answers[c]} onChange={e => change({ answers: replace(value.answers, c, e.target.value as StudyVariant["answers"][number]) })}>
          <Options labels={answers} />
        </select>
      </Field>)}
    </div>
  </fieldset>;
}

function Profile({
  value, index, criteria, change, remove,
}: {
  value: StudyProfile;
  index: number;
  criteria: string[];
  change: (data: Partial<StudyProfile>) => void;
  remove?: () => void;
}) {
  const title = "Perfil " + (index + 1);
  // An imported transaction cannot certify an edited preference or limit.
  function hypothesis(data: Partial<StudyProfile>) {
    change(value.referenceCategory && value.basis === "observed"
      ? { ...data, basis: "assumption" } : data);
  }
  return <fieldset className="se-item" aria-label={title}>
    <div className="se-row">
      <strong><span>{index + 1}</span> {title}</strong>
      {remove && <Remove label={"Remover perfil " + (index + 1)} remove={remove} />}
    </div>
    <Field label={"Nome do perfil " + (index + 1)}>
      <input required maxLength={100} placeholder="Ex.: Equipe em viagem" value={value.name} onChange={e => change({ name: e.target.value })} />
    </Field>
    <div className="se-pair">
      <Field label="Origem">
        <select value={value.basis} onChange={e => change({ basis: e.target.value as StudyProfile["basis"] })}>
          <Options labels={bases} />
        </select>
      </Field>
      <Field label="Peso relativo">
        <input type="number" required min="0.000001" max="1000000" step="any" value={value.weight || ""}
          onChange={e => hypothesis({ weight: Number(e.target.value) })} />
      </Field>
    </div>
    <Field label="Fonte">
      <textarea rows={2} placeholder="Indique a base, pesquisa ou hipótese" required={value.basis !== "assumption"} maxLength={300}
        value={value.source} onChange={e => change({ source: e.target.value })} />
    </Field>
    <Field label="Contexto de uso">
      <textarea rows={2} placeholder="Qual é o objetivo desse perfil?" maxLength={500} value={value.context}
        onChange={e => hypothesis({ context: e.target.value })} />
    </Field>
    <Price name="Teto (R$)" value={value.budget} period={value.period}
      changeValue={budget => hypothesis({budget})} changePeriod={period => hypothesis({period})} />
    {value.referencePrice != null && <div className="se-reference">
      <p><b>{money(value.referencePrice)} por unidade</b> · {value.referenceCategory}<br/>
        {value.budget == null ? "Referência histórica para preços unitários." : "O teto informado substitui a referência."}
      </p>
      <button type="button" className="text-button" onClick={() => change({ referencePrice: null })}>Desvincular preço</button>
    </div>}
    <div className="se-checks">
      {criteria.map((criterion, c) => <Field key={c} label={criterion || "Critério " + (c + 1)}>
        <select value={value.needs[c]} onChange={e => hypothesis({ needs: replace(value.needs, c, e.target.value as StudyProfile["needs"][number]) })}>
          <Options labels={needs} />
        </select>
      </Field>)}
    </div>
  </fieldset>;
}

export default function StudyEditor({initial, offers, datasets, onSave, cancel}: Props) {
  const [study, setStudy] = useState(() => prepare(initial));
  const [reviewed, setReviewed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [datasetId, setDatasetId] = useState(datasets.at(-1)?.id ?? "");
  const [category, setCategory] = useState("");
  const [pending, setPending] = useState<StudyProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const dataset = datasets.find(d => d.id === datasetId);
  const { criteria, profiles, variants } = study;
  const reviewedOffers = offers.filter(o => o.humanReviewed);
  function edit(data: Partial<StudyInput>) {
    setReviewed(false);
    setError("");
    setStudy({ ...study, ...data });
    setPending([]);
    setImportMessage("");
  }
  function removeCriterion(index: number) {
    edit({
      criteria: without(criteria, index),
      variants: variants.map(v => ({ ...v, answers: without(v.answers, index) })),
      profiles: profiles.map(p => ({ ...p, needs: without(p.needs, index) })),
    });
  }
  async function loadProfiles() {
    setLoading(true);
    setImportMessage("");
    try {
      const result = await api<StudyProfile[]>("studies/profiles", {datasetId, category, criteria});
      setPending(result);
      if (!result.length) setImportMessage("Não há perfis identificados nessa categoria. Use outro grupo ou crie seus próprios perfis.");
    } catch (cause) {
      setImportMessage((cause as Error).message);
    } finally {
      setLoading(false);
    }
  }
  async function compare() {
    if (saving || loading || !reviewed) return;
    const parsed = studySchema.safeParse({
      ...study,
      variants: variants.map(v => ({ ...v, benefits: v.benefits.map(b => b.trim()).filter(Boolean) })),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const prefix = issue.path[0] === "profiles" ? "Perfis" : issue.path[0] === "variants" ? "Alternativas" : "Pergunta e critérios";
      const message = issue.code === "custom" ? issue.message :
        issue.path.includes("benefits") ? "Use até 20 benefícios com no máximo 400 caracteres cada." :
        "Revise campos em branco, limites e nomes repetidos.";
      setError(prefix + " · " + message);
      return;
    }
    setSaving(true);
    try { await onSave(parsed.data); }
    catch (cause) { setError((cause as Error).message); }
    finally { setSaving(false); }
  }

  return <form className="study-editor" onSubmit={e => { e.preventDefault(); void compare(); }}>
    <fieldset disabled={saving || loading}>
      <Card>
        <h2><span className="se-index">01</span> O que você quer decidir?</h2>
        <Field label="Pergunta do estudo">
          <input required maxLength={400} placeholder="Ex.: Qual plano atende melhor a uma equipe em viagem?" value={study.question}
            onChange={e => edit({ question: e.target.value })} />
        </Field>
        <div className="form-grid">
          <Field label="Tipo de estudo">
            <select value={study.kind} onChange={e => edit({ kind: e.target.value as StudyInput["kind"] })}>
              <Options labels={kinds} />
            </select>
          </Field>
          <Field label="Categoria (opcional)">
            <input maxLength={100} value={study.category ?? ""} placeholder="Ex.: Agendamento" onChange={e => edit({ category: e.target.value })} />
          </Field>
        </div>
        <h3>Critérios comuns às alternativas</h3>
        <p>Escreva uma característica por linha, como “Acesso offline”. Cada alternativa indica se a oferece e cada perfil define se precisa dela.</p>
        {criteria.map((text, index) => <div className="se-criterion" key={index}>
          <span>{String(index+1).padStart(2, "0")}</span>
          <input aria-label={"Critério " + (index+1)} required maxLength={100} value={text} placeholder="Ex.: Acesso offline"
            onChange={e => edit({ criteria: replace(criteria, index, e.target.value) })} />
          {criteria.length > 1 && <Remove label={"Remover critério " + (index + 1)} remove={() => removeCriterion(index)} />}
        </div>)}
        {criteria.length < 12 && <button type="button" className="se-add" onClick={() => edit({
          criteria: [...criteria, ""],
          variants: variants.map(v => ({...v, answers: [...v.answers, "unknown"]})),
          profiles: profiles.map(p => ({...p, needs: [...p.needs, "ignore"]})),
        })}><Plus size={16}/> Adicionar critério</button>}
      </Card>
      <Card>
        <h2><span className="se-index">02</span> Quais são as alternativas?</h2>
        <p>Escolha duas ou três opções. Traduza os benefícios em respostas aos critérios. O texto livre serve de contexto. Deixe preços desconhecidos em branco.</p>
        {!!reviewedOffers.length && <p className="se-tip">Copiar uma oferta substitui os campos da alternativa. Revise a periodicidade e as respostas antes de comparar.</p>}
        <div className="se-grid">
          {variants.map((v, i) => <Variant key={i} value={v} index={i} criteria={criteria} offers={reviewedOffers}
            change={patch => edit({ variants: replace(variants, i, { ...v, ...patch }) })}
            remove={variants.length > 2 ? () => edit({variants: without(variants, i)}) : undefined} />)}
        </div>
        {variants.length < 3 && <button type="button" className="se-add" onClick={() => edit({ variants: [...variants, blankVariant(criteria)] })}>
          <Plus size={16}/> Adicionar alternativa C
        </button>}
      </Card>
      <Card>
        <h2><span className="se-index">03</span> Quem vai avaliar?</h2>
        <p>Use perfis sem dados pessoais. O peso determina a participação de cada perfil no índice. Um critério impeditivo elimina opções que tenham essa característica.</p>
        {datasets.length > 0 && <details className="se-import">
          <summary><Database size={16}/> Usar segmentos de uma base de compras</summary>
          <p>A importação agrega preços unitários por segmento e categoria. Você poderá revisar os pesos e complementar as necessidades como hipóteses.</p>
          <div className="form-grid">
            <Field label="Base de compras">
              <select value={datasetId} onChange={e => {
                setDatasetId(e.target.value); setCategory(""); setPending([]); setImportMessage("");
              }}>
                {datasets.map(d => <option key={d.id} value={d.id}>{d.name}{d.synthetic ? " · Fictícia" : ""}</option>)}
              </select>
            </Field>
            <Field label="Categoria da base">
              <select value={category} onChange={e => {setCategory(e.target.value); setPending([]); setImportMessage("");}}>
                <option value="">Selecione uma categoria</option>
                {dataset?.categories.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
          </div>
          <button type="button" disabled={!dataset || !category || loading || criteria.some(c => !c.trim())} onClick={() => void loadProfiles()}>
            {loading ? "Consultando…" : "Consultar segmentos"}
          </button>
          {criteria.some(c => !c.trim()) && <p>Preencha os critérios na primeira etapa.</p>}
          {!dataset?.categories.length && <p>Essa base não tem categorias identificadas.</p>}
          <div role="status">
            {importMessage}
            {!!pending.length && <>
              <p>{pending.map(p => p.name + " (" + p.weight + ")").join(" · ")}</p>
              <button type="button" className="primary" onClick={() => edit({ profiles: pending, category })}>Substituir perfis e categoria</button>
            </>}
          </div>
        </details>}
        <div className="se-grid">
          {profiles.map((p, i) => <Profile key={i} value={p} index={i} criteria={criteria}
            change={patch => edit({ profiles: replace(profiles, i, { ...p, ...patch }) })}
            remove={profiles.length > 1 ? () => edit({profiles: without(profiles, i)}) : undefined} />)}
        </div>
        {profiles.length < 12 && <button type="button" className="se-add" onClick={() => edit({ profiles: [...profiles, blankProfile(criteria)] })}>
          <Plus size={16}/> Adicionar perfil
        </button>}
      </Card>
      <Card className="se-save">
        <div>
          <h2>Revisão final</h2>
          <p>{variants.length} alternativas · {profiles.length} {profiles.length === 1 ? "perfil" : "perfis"} · {variants.length * profiles.length} avaliações locais</p>
          <label className="checkbox">
            <input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />
            Revisei os critérios, as fontes e as alternativas.
          </label>
          {error && <p role="alert" className="error">{error}</p>}
        </div>
        <div className="se-actions">
          <button type="button" onClick={cancel}>Cancelar</button>
          <button className="primary" disabled={!reviewed || saving || loading} type="submit">
            {saving ? "Salvando…" : "Comparar alternativas"}<ArrowRight size={16}/>
          </button>
        </div>
      </Card>
    </fieldset>
  </form>;
}
