"use client";
import { uploadFile } from "../lib/upload-client";
import { useState } from "react";
import { Upload, Check, ArrowRight, FlaskConical, FileSpreadsheet, ShieldCheck, Sparkles } from "lucide-react";
import { api, Card, Field, Notice, Badge, count } from "./ui";
import {
  ambiguityMessage,
  displayValue,
  interpretRow,
  type RawRow,
} from "@packages/ingestion/values";
import type { Dataset } from "@packages/contracts";

type Preview = {
  id: string;
  name: string;
  columns: string[];
  preview: RawRow[];
  total: number;
};


const fields: Record<string, string> = {
  customer_id: "Identificador do cliente (opcional)",
  order_id: "Identificador do pedido",
  purchased_at: "Data da compra",
  product: "Produto (nome ou ID)",
  quantity: "Quantidade",
  unit_price: "Preço unitário",
  category: "Categoria (opcional)",
};
export default function DataImport({
  datasets = [],
  refresh,
  navigate,
}: {
  datasets?: Pick<Dataset, "name" | "synthetic" | "importFormatVersion">[];
  refresh: () => Promise<void>;
  navigate: (s: string) => void;
}) {
  const [preview, setPreview] = useState<Preview>();
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [locale, setLocale] = useState("pt-BR");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [serverWarning, setServerWarning] = useState("");
  const older = datasets.filter((d) => !d.synthetic && !d.importFormatVersion);
  const sample = preview?.preview.map((row) => interpretRow(row, mapping, locale)) ?? [];
  const ambiguous = sample.some((r) => !r.issue && r.ambiguity) || !!serverWarning;
  const columns = Object.values(mapping).filter(Boolean);
  const missing = ["order_id", "purchased_at", "product", "quantity", "unit_price"]
    .filter((key) => !mapping[key]).map((key) => fields[key]);
  const mappingError = missing.length
    ? "Mapeie os campos obrigatórios — " + missing.join(", ") + "."
    : new Set(columns).size !== columns.length
      ? "Uma coluna não pode mapear dois campos."
      : "";
  function resetConfirmation() {
    setError("");
    setServerWarning("");
    setConfirmed(false);
  }
  async function load(file: File) {
    setBusy(true);
    setPreview(undefined);
    resetConfirmation();
    try {
      const p = await uploadFile<Preview>("file", file, (part, total) =>
        setProgress(part > total ? "" : `Enviando parte ${part} de ${total}…`),
      );
      setPreview(p);
      setMapping(
        Object.fromEntries(
          Object.keys(fields).map((k) => [
            k,
            p.columns.find(
              (c: string) =>
                c === k ||
                (k === "product" && ["product_name", "product_id"].includes(c)),
            ) ?? "",
          ]),
        ),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProgress("");
      setBusy(false);
    }
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">CONSUMER LAB / DADOS</div>
          <h1>O histórico é o ponto de partida.</h1>
          <p>Importe compras, confira as colunas e conheça sua população.</p>
        </div>
        <Badge tone="blue">Dados observados</Badge>
      </div>
      <div className="import-steps" aria-label="Etapas da importação">
        <span className="import-step active"><i>1</i> Enviar arquivo</span>
        <ArrowRight size={15} />
        <span className={`import-step ${preview ? "active" : ""}`}><i>2</i> Revisar colunas</span>
        <ArrowRight size={15} />
        <span className="import-step"><i>3</i> Gerar perfis</span>
      </div>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      {older.length > 0 && (
        <Notice>
          <strong>Confira os preços e quantidades das importações anteriores.</strong>{" "}
          {older.slice(0, 3).map((d) => d.name).join(", ")}
          {older.length > 3 ? ` e mais ${count(older.length - 3)}` : ""}.
          {" "}Versões anteriores podiam confundir o separador decimal com o de milhar.
          Se houver divergência, reenvie o arquivo original e confira a prévia.
          Uma nova base será criada e o histórico será preservado.
        </Notice>
      )}
      <Card className="import-upload-card">
        <label className="dropzone">
          <span className="upload-icon"><Upload size={25} /></span>
          <h2 aria-live="polite">
            {busy ? progress || "Analisando seu arquivo…" : "Adicione seu histórico de compras"}
          </h2>
          <p>CSV, XLSX ou XML <span>·</span> até 10 MB <span>·</span> 50.000 linhas</p>
          <input
            type="file"
            accept=".csv,.xlsx,.xml"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void load(file);
            }}
          />
          <span className="privacy-hint"><ShieldCheck size={15} /> Use apenas os dados necessários. Evite dados pessoais. Partes de envios acima de 4 MB são criptografadas e expiram em uma hora.</span>
        </label>
      </Card>
      {preview && (
        <>
          <Card>
            <div className="section-title">
              <div className="import-section-heading"><span className="section-icon"><FileSpreadsheet size={17} /></span><div><h2>Revise os dados encontrados</h2><small>Confirme como cada coluna deve ser interpretada.</small></div></div>
              <Badge tone="blue">{count(preview.total)} linhas</Badge>
            </div>
            <Field label="Formato dos valores e das datas">
              <select
                value={locale}
                disabled={busy}
                onChange={(e) => {
                  resetConfirmation();
                  setLocale(e.target.value);
                }}
              >
                <option value="pt-BR">Brasil — 1.234,56 · DD/MM/AAAA</option>
                <option value="en-US">
                  Internacional — 1,234.56 · MM/DD/AAAA
                </option>
              </select>
            </Field>
            <div className="form-grid mapping">
              {Object.entries(fields).map(([key, label]) => (
                <Field label={label} key={key}>
                  <select
                    value={mapping[key] ?? ""}
                    disabled={busy}
                    onChange={(e) => {
                      const column = e.target.value;
                      resetConfirmation();
                      setMapping((m) => ({ ...m, [key]: column }));
                    }}
                  >
                    <option value="">Não disponível</option>
                    {preview.columns.map((c: string) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
            <Notice>
              Sem identificador persistente, as transações serão agrupadas por
              categoria. Nenhuma identidade individual será inventada. IDs são
              pseudonimizados após a confirmação.
            </Notice>
          </Card>
          <Card>
            <h2>Prévia da importação <small className="filename-chip">{preview.name}</small></h2>
            <p className="hint">
              Primeiras {sample.length} de {count(preview.total)} linhas. Confira os valores que
              serão gravados, exibidos em formato brasileiro. O formato selecionado
              define a leitura das datas e dos números ambíguos.
            </p>
            {mappingError ? <Notice>{mappingError}</Notice> : (
              <div className="table-wrap">
                <table aria-label="Valores interpretados">
                  <thead>
                    <tr>
                      <th>Linha</th>
                      <th>Data</th>
                      <th>Quantidade</th>
                      <th>Preço unitário</th>
                      <th>Revisão</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sample.map((r, i) => (
                      <tr key={i}>
                        <td>{i + 2}</td>
                        <td>{r.purchasedAt?.split("-").reverse().join("/") ?? "—"}</td>
                        <td>{Number.isFinite(r.quantity) ? displayValue(r.quantity) : "—"}</td>
                        <td>{Number.isFinite(r.unitPrice) ? displayValue(r.unitPrice, true) : "—"}</td>
                        <td>{r.issue ? `Linha descartada por ${r.issue}` : r.ambiguity || "OK"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <details>
              <summary>Conferir colunas e valores originais</summary>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>{preview.columns.map((c) => <th key={c}>{c}</th>)}</tr>
                  </thead>
                  <tbody>
                    {preview.preview.map((r, i) => (
                      <tr key={i}>{preview.columns.map((c) => <td key={c}>{r[c]}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
            {!mappingError && ambiguous && (
              <Notice>
                <div role="alert">
                  {serverWarning || "Números ambíguos. Confira as duas leituras na coluna Revisão."}
                  {" "}O primeiro valor segue o formato selecionado. Se o arquivo misturar
                  formatos ambíguos, padronize a coluna e envie o arquivo novamente.
                </div>
                <label className="checkbox">
                  <input type="checkbox" checked={confirmed} disabled={busy}
                    onChange={(e) => setConfirmed(e.target.checked)} />
                  Confirmo o formato {locale === "pt-BR" ? "brasileiro" : "internacional"} para todos
                  os números ambíguos do arquivo.
                </label>
              </Notice>
            )}
            <button
              className="primary"
              disabled={busy || !!mappingError || (ambiguous && !confirmed)}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  await api("import/confirm", {
                    id: preview.id,
                    mapping,
                    locale,
                    confirmAmbiguous: ambiguous && confirmed,
                  });
                  await refresh();
                  navigate("/customers");
                } catch (e) {
                  const message = (e as Error).message;
                  if (message.startsWith(ambiguityMessage)) setServerWarning(message);
                  else setError(message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Check size={16} />
              Confirmar e gerar população
            </button>
          </Card>
        </>
      )}
      <div className="import-support-grid">
      <Card className="import-samples">
        <div className="import-section-heading"><span className="section-icon"><FileSpreadsheet size={17} /></span><div><h2>Experimente um arquivo</h2><small>Dados fictícios para conhecer o fluxo.</small></div></div>
        <div className="example-links">
          {["csv", "xlsx", "xml"].map((ext) => (
            <a
              className="button"
              key={ext}
              href={`/examples/historico.${ext}`}
              download
            >
              <DownloadIcon ext={ext} /> {ext.toUpperCase()}
            </a>
          ))}
        </div>
      </Card>
      <Card className="demo-card">
        <span className="demo-icon"><FlaskConical size={22} /></span>
        <div>
          <div className="demo-kicker"><Sparkles size={13} /> MODO DEMONSTRAÇÃO</div>
          <h2>Veja a população pronta</h2>
          <p>5.000 perfis de exemplo, identificados como fictícios.</p>
        </div>
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api("demo", {});
              await refresh();
              navigate("/customers");
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Carregar demo <ArrowRight size={16} />
        </button>
      </Card>
      </div>
    </>
  );
}

function DownloadIcon({ ext }: { ext: string }) {
  return <span className={`file-type-icon ${ext}`}>{ext === "xlsx" ? "X" : ext === "xml" ? "<" : "≡"}</span>;
}
