"use client";
import { useEffect, useState } from "react";
import { api, Card, Field } from "./ui";
import "../app/accounts.css";

const labels = { admin: "Administrador", analyst: "Analista", viewer: "Leitor" };
type Role = keyof typeof labels;
const eventLabels = {
  link: "Workspace vinculado",
  invite: "Convite criado",
  renew: "Convite renovado",
  accept: "Acesso confirmado",
  role: "Permissão alterada",
  remove: "Acesso revogado",
  login: "Sessão iniciada",
  logout: "Sessão encerrada",
  switch_in: "Entrou neste workspace",
  switch_out: "Trocou de workspace",
};
type AccessEvent = {
  action: keyof typeof eventLabels;
  at: string;
  reference: string;
  role: Role;
  previous: Role | null;
};
type Member = { email: string; role: Role; pending: boolean; expired: boolean };
type Account = {
  enabled: boolean;
  email?: string;
  role?: Role;
  organizations?: { id: string; name: string; role: Role; active: boolean }[];
  members?: Member[];
};

export default function Accounts({ workspace, owner }: { workspace?: string; owner?: boolean }) {
  const [status, setStatus] = useState<Account>();
  const [events, setEvents] = useState<AccessEvent[]>();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [role, setRole] = useState("viewer");
  const link = owner === true;
  useEffect(() => {
    let alive = true;
    api<Account>("accounts").then(result => {
      if (alive) setStatus(result);
    }).catch(() => {
      if (alive) setError("Não foi possível consultar o serviço de contas. Recarregue a página.");
    });
    return () => { alive = false; };
  }, []);

  async function submit(work: () => Promise<void>) {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await work();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function changeMember(address: string, permission: string) {
    await api("accounts/member", { email: address, role: permission });
    setEvents(undefined);
    setStatus(await api<Account>("accounts"));
    setNotice(permission === "remove" ? "Acesso revogado." : "Permissão salva.");
  }
  const messages = <>
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </>;
  if (!status?.enabled) return messages;
  if (!status.role && workspace !== undefined && !link) {
    return <Card className="accounts"><p role="alert">Sessão encerrada.</p>
      <button onClick={() => window.location.assign("/")}>Entrar novamente</button>
    </Card>;
  }
  if (!status.role) {
    const signIn = <>
      <h2>{link ? "Vincular e proteger este workspace" : "Entrar ou recuperar acesso"}</h2>
      <p>
        {link
          ? <>Após a confirmação, seu e-mail dará acesso de administrador a <strong>{workspace || "este workspace"}</strong>. A sessão antiga deixará de funcionar.</>
          : "Use um e-mail já vinculado ou autorizado pelo administrador."}
      </p>
      <form onSubmit={event => {
        event.preventDefault();
        void submit(async () => {
          if (!sent) {
            await api("accounts/code", { email, link });
            setSent(true);
          } else {
            await api("accounts/verify", { email, code, link });
            setCode("");
            window.location.assign("/");
          }
        });
      }}>
        <Field label="Seu e-mail">
          <input type="email" value={email} maxLength={254} autoComplete="email" required
            disabled={busy || sent} onChange={e => setEmail(e.target.value)} />
        </Field>
        {sent && <>
          <p role="status">Se este e-mail puder acessar o workspace, você receberá uma mensagem. Cole aqui o código ou copie o endereço do link sem abri-lo.</p>
          <Field label="Código ou link de uso único">
            <input type="password" value={code} maxLength={2048} autoComplete="one-time-code"
              required disabled={busy} onChange={e => setCode(e.target.value)} />
          </Field>
        </>}
        <div className="accounts-actions">
          <button className="primary" disabled={busy || !email.trim() || (sent && !code.trim())}>
            {busy ? "Aguarde…" : sent ? (link ? "Confirmar vínculo" : "Entrar") : "Receber código por e-mail"}
          </button>
          {sent && <button type="button" disabled={busy} onClick={() => {
            setCode(""); setSent(false); setError("");
          }}>Alterar e-mail ou pedir novo código</button>}
        </div>
      </form>
      {messages}
    </>;
    return link
      ? <Card className="accounts">{signIn}</Card>
      : <section className="accounts accounts-entry">{signIn}</section>;
  }

  return <Card className="accounts">
    <h2>Minha conta</h2>
    <p><strong>{status.email}</strong> · {labels[status.role]}</p>
    <div className="accounts-actions">
      <button disabled={busy} onClick={() => void submit(async () => {
        await api("accounts/logout", {});
        window.location.assign("/");
      })}>Sair desta sessão</button>
      {status.organizations?.filter(org => !org.active).map(org => (
        <button key={org.id} disabled={busy} onClick={() => void submit(async () => {
          await api("accounts/switch", { id: org.id });
          window.location.assign("/");
        })}>Abrir {org.name || "workspace"} · {labels[org.role]}</button>
      ))}
    </div>
    {status.role === "admin" && <>
      <h3>Gerenciar acessos</h3>
      <p>O leitor consulta relatórios. O analista também importa dados e executa estudos e simulações.
        Somente o administrador pode gerenciar acessos ou excluir o workspace.</p>
      <p>Avise a pessoa para entrar com este e-mail em até 7 dias. O código será enviado quando ela solicitar acesso. Limite de 20 membros.</p>
      <form className="accounts-member" onSubmit={event => {
        event.preventDefault();
        void submit(async () => {
          await changeMember(email, role);
          setEmail("");
        });
      }}>
        <Field label="E-mail do membro">
          <input type="email" value={email} autoComplete="off" required maxLength={254}
            disabled={busy} onChange={e => setEmail(e.target.value)} />
        </Field>
        <Field label="Permissão">
          <select value={role} disabled={busy} onChange={e => setRole(e.target.value)}>
            <option value="viewer">Leitor</option>
            <option value="analyst">Analista</option>
          </select>
        </Field>
        <button className="primary" disabled={busy || !email.trim()}>Salvar acesso</button>
      </form>
      {status.members?.map(m => <div key={m.email} className="accounts-member">
        <div><strong>{m.email}</strong>
          <small>{labels[m.role]}{m.expired ? " · prazo encerrado" : m.pending ? " · aguardando entrada" : ""}</small>
        </div>
        {m.role !== "admin" && <>
          <button disabled={busy} onClick={() => { setEmail(m.email); setRole(m.role); setNotice("Edite a permissão no formulário acima."); }}>
            Editar
          </button>
          <button disabled={busy} onClick={() => {
            if (window.confirm("Revogar o acesso de " + m.email + " e encerrar suas sessões neste workspace?"))
              void submit(async () => {
                await changeMember(m.email, "remove");
                if (email === m.email) setEmail("");
              });
          }}>Revogar</button>
        </>}
      </div>)}
      <h3>Histórico de acesso</h3>
      <p>Os 50 eventos mais recentes deste workspace. Cada vínculo recebe um identificador aleatório, válido apenas aqui.</p>
      <div className="accounts-actions">
        <button disabled={busy} onClick={() => void submit(async () => {
          const result = await api<{events: AccessEvent[]}>("accounts/events");
          setEvents(result.events);
        })}>{events ? "Atualizar histórico" : "Ver histórico de acesso"}</button>
        {events && <button disabled={busy} onClick={() => setEvents(undefined)}>Ocultar histórico</button>}
      </div>
      {events?.length === 0 && <p role="status">Nenhum evento registrado até agora.</p>}
      {events?.map((event, index) => (
        <div className="accounts-member" key={event.at + index}>
          <div>
            <strong>{eventLabels[event.action]}</strong>
            <small>Vínculo {event.reference} · {event.previous && labels[event.previous] + " → "}{labels[event.role]}</small>
          </div>
          <time dateTime={event.at}>{new Date(event.at).toLocaleString("pt-BR")}</time>
        </div>
      ))}
    </>}
    {messages}
  </Card>;
}
