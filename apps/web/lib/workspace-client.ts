// Lives only in the current page. Never persist session identifiers or share
// scopes between tabs: an old draft must not follow a workspace switch.
let scope: string | undefined;
let reloading = false;
let bus: BroadcastChannel | undefined;
const channel = "simula:session";

export function workspaceHeaders(): Record<string, string> {
  return scope ? { "X-Simula-Scope": scope } : {};
}

export function setWorkspaceScope(value?: string) {
  scope = value;
}

function reload() {
  if (reloading || typeof window === "undefined") return;
  reloading = true;
  window.location.reload();
}

export function handleWorkspaceError(status: number, data: { code?: string }) {
  if (data.code === "workspace_changed" || (status === 401 && scope && data.code !== "invalid_code")) reload();
}

export function notifySessionChange() {
  if (typeof window === "undefined") return;
  if (bus) {
    bus.postMessage("changed");
  } else {
    try { window.localStorage.setItem(channel, String(Date.now())); } catch { /* storage disabled */ }
  }
}

export function watchSessionChanges() {
  bus = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(channel) : undefined;
  if (bus) bus.onmessage = reload;
  const onStorage = (e: StorageEvent) => { if (e.key === channel) reload(); };
  const onShow = (e: PageTransitionEvent) => { if (e.persisted) reload(); };
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", onShow);
  return () => {
    bus?.close();
    bus = undefined;
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", onShow);
  };
}
