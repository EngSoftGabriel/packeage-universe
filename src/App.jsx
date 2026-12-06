import { useEffect, useMemo, useRef, useState } from "react";
import { createWorker } from "tesseract.js";

const emptyForm = {
  resident: "",
  sender: "",
  trackingCode: "",
  receivedBy: "",
  receivedAt: new Date().toISOString().slice(0, 16),
  status: "pending",
  deliveredAt: "",
  notes: "",
};

const dateFormatter = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateFormatter.format(date);
}

async function readApiResponse(response) {
  if (response.status === 204) return null;
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new Error("O servidor não respondeu pela API. Inicie o backend com npm run dev e confira o arquivo .env.");
  }
  try {
    return await response.json();
  } catch {
    throw new Error("A API retornou uma resposta inválida. Tente novamente.");
  }
}

function extractText(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const tracking = text.match(/\b[A-Z]{2}\d{8,12}[A-Z]{0,2}\b|\b\d{10,14}\b/i);
  const residentLine = lines.find((line) => /(?:destinat[aá]rio|para|morador)\s*[:\-]/i.test(line));
  const senderLine = lines.find((line) => /(?:remetente|de|origem)\s*[:\-]/i.test(line));
  const getValue = (line) => line?.replace(/^.*?(?:destinat[aá]rio|morador|para|remetente|origem|de)\s*[:\-]\s*/i, "").trim() || "";
  return {
    resident: getValue(residentLine),
    sender: getValue(senderLine),
    trackingCode: tracking?.[0] || "",
  };
}

function App() {
  const [packages, setPackages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [period, setPeriod] = useState("daily");
  const [dialog, setDialog] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [photo, setPhoto] = useState(null);
  const [photoPreview, setPhotoPreview] = useState("");
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [installHelp, setInstallHelp] = useState(false);
  const photoInput = useRef(null);
  const [currentHour, setCurrentHour] = useState(() => new Date().getHours());
  const greeting = currentHour < 4 || currentHour >= 18
    ? "Boa noite"
    : currentHour < 12 ? "Bom dia" : "Boa tarde";

  async function loadPackages() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/packages");
      if (response.status === 401) {
        setAuthenticated(false);
        setPackages([]);
        setLoginError("Sua sessão expirou. Faça login novamente.");
        throw new Error("Sua sessão expirou. Faça login novamente.");
      }
      if (!response.ok) throw new Error("Não foi possível carregar as encomendas.");
      setPackages(await readApiResponse(response));
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    async function checkSession() {
      try {
        const response = await fetch("/api/auth/session");
        if (response.ok) {
          const session = await readApiResponse(response);
          if (!session?.authenticated) throw new Error("Não foi possível verificar sua sessão.");
          setAuthenticated(true);
          await loadPackages();
        } else if (response.status !== 401) {
          throw new Error("Não foi possível verificar sua sessão.");
        }
      } catch {
        if (active) setLoginError("Não foi possível conectar ao servidor. Verifique se o app está disponível.");
      } finally {
        if (active) setAuthChecking(false);
      }
    }
    checkSession();
    const clock = window.setInterval(() => setCurrentHour(new Date().getHours()), 60_000);
    const handleInstall = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    window.addEventListener("beforeinstallprompt", handleInstall);
    return () => {
      active = false;
      window.clearInterval(clock);
      window.removeEventListener("beforeinstallprompt", handleInstall);
    };
  }, []);

  const visiblePackages = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("pt-BR");
    return packages.filter((entry) => {
      const matchesFilter = filter === "all" || entry.status === filter;
      const matchesQuery = !normalizedQuery || [entry.resident, entry.sender, entry.trackingCode, entry.receivedBy]
        .join(" ").toLocaleLowerCase("pt-BR").includes(normalizedQuery);
      return matchesFilter && matchesQuery;
    });
  }, [packages, query, filter]);

  const today = new Date().toDateString();
  const receivedToday = packages.filter((entry) => new Date(entry.receivedAt || entry.createdAt).toDateString() === today).length;
  const awaiting = packages.filter((entry) => entry.status === "pending").length;
  const deliveredToday = packages.filter((entry) => entry.status === "delivered" && new Date(entry.deliveredAt).toDateString() === today).length;

  function openForm(entry = null) {
    setEditing(entry);
    setForm(entry ? { ...emptyForm, ...entry, receivedAt: entry.receivedAt?.slice(0, 16) || emptyForm.receivedAt, deliveredAt: entry.deliveredAt?.slice(0, 16) || "" } : { ...emptyForm });
    setPhoto(null);
    setPhotoPreview(entry?.photoUrl || "");
    setDialog(true);
    setError("");
  }

  function closeForm() {
    setDialog(false);
    setEditing(null);
    setPhoto(null);
    setPhotoPreview("");
  }

  function handlePhoto(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setPhoto(file);
    setPhotoPreview(URL.createObjectURL(file));
    setError("");
  }

  async function scanPhoto() {
    if (!photo && !photoPreview) {
      photoInput.current?.click();
      return;
    }
    const image = photo || photoPreview;
    setScanning(true);
    setError("");
    try {
      const worker = await createWorker("por+eng");
      const { data } = await worker.recognize(image);
      await worker.terminate();
      const found = extractText(data.text);
      setForm((current) => ({ ...current, ...Object.fromEntries(Object.entries(found).filter(([, value]) => value)) }));
      if (!found.resident && !found.sender && !found.trackingCode) {
        setError("Não identifiquei os campos automaticamente. Você pode preenchê-los manualmente.");
      }
    } catch {
      setError("Não foi possível ler os dados da imagem. Confira a conexão e preencha os campos manualmente.");
    } finally {
      setScanning(false);
    }
  }

  async function submitForm(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const body = new FormData();
      Object.entries(form).forEach(([key, value]) => body.append(key, value || ""));
      if (photo) body.append("photo", photo);
      const response = await fetch(editing ? `/api/packages/${editing.id}` : "/api/packages", {
        method: editing ? "PUT" : "POST",
        body,
      });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result?.error || "Não foi possível salvar a encomenda.");
      await loadPackages();
      closeForm();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  async function updateStatus(entry, status) {
    const body = new FormData();
    Object.entries({ ...entry, status, deliveredAt: status === "delivered" ? new Date().toISOString() : "" })
      .forEach(([key, value]) => body.append(key, value || ""));
    try {
      const response = await fetch(`/api/packages/${entry.id}`, { method: "PUT", body });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result.error || "Não foi possível atualizar o status.");
      setPackages((current) => current.map((item) => item.id === entry.id ? result : item));
    } catch (statusError) {
      setError(statusError.message);
    }
  }

  async function deletePackage(entry) {
    if (!window.confirm(`Apagar a encomenda de ${entry.resident}? Esta ação não pode ser desfeita.`)) return;
    try {
      const response = await fetch(`/api/packages/${entry.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Não foi possível apagar a encomenda.");
      setPackages((current) => current.filter((item) => item.id !== entry.id));
    } catch (deleteError) {
      setError(deleteError.message);
    }
  }

  async function login(event) {
    event.preventDefault();
    setLoginSubmitting(true);
    setLoginError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: loginUsername, password: loginPassword }),
      });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result.error || "Não foi possível entrar.");
      setAuthenticated(true);
      setLoginPassword("");
      await loadPackages();
    } catch (loginRequestError) {
      setLoginError(loginRequestError.message);
    } finally {
      setLoginSubmitting(false);
    }
  }

  async function logout() {
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("Não foi possível encerrar a sessão.");
      setAuthenticated(false);
      setPackages([]);
      setError("");
      setLoginUsername("");
      setLoginPassword("");
      setLoginError("");
    } catch (logoutError) {
      setError(logoutError.message);
    }
  }

  function downloadReport() {
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    if (period === "weekly") {
      start.setDate(now.getDate() - ((now.getDay() + 6) % 7));
      end.setTime(start.getTime());
      end.setDate(start.getDate() + 6);
      end.setHours(23, 59, 59, 999);
    }
    if (period === "monthly") {
      start.setDate(1);
      end.setMonth(start.getMonth() + 1, 0);
      end.setHours(23, 59, 59, 999);
    }
    const rows = packages.filter((entry) => {
      const received = new Date(entry.receivedAt || entry.createdAt);
      return received >= start && received <= end;
    });
    const columns = ["Morador", "Remetente", "Código de rastreio", "Porteiro que recebeu", "Recebida em", "Status", "Entregue em", "Observações"];
    const csvRows = [columns, ...rows.map((entry) => [
      entry.resident, entry.sender, entry.trackingCode, entry.receivedBy, formatDate(entry.receivedAt),
      entry.status === "delivered" ? "Entregue" : "Aguardando retirada", formatDate(entry.deliveredAt), entry.notes,
    ])];
    const csv = `\uFEFF${csvRows.map((row) => row.map((value) => `"${String(value || "").replace(/"/g, '""')}"`).join(";")).join("\r\n")}`;
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `package-universe-${period}-${now.toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function installApp() {
    if (!installPrompt) {
      setInstallHelp(true);
      return;
    }
    await installPrompt.prompt();
    setInstallPrompt(null);
  }

  if (authChecking) {
    return <main className="auth-loading"><span className="brand-mark">P</span><p>Verificando acesso...</p></main>;
  }

  if (!authenticated) {
    return (
      <main className="login-screen">
        <section className="login-card">
          <a className="brand login-brand" href="#" aria-label="Package Universe">
            <span className="brand-mark" aria-hidden="true">P</span>
            <span>Package <strong>Universe</strong></span>
          </a>
          <div className="login-heading"><p className="eyebrow">ACESSO RESTRITO</p><h1>Entre na sua conta</h1><p className="muted">Faça login para gerenciar as encomendas.</p></div>
          <form onSubmit={login} className="login-form">
            <label>Usuário<input required autoComplete="username" autoCapitalize="none" spellCheck="false" value={loginUsername} onChange={(event) => setLoginUsername(event.target.value)} placeholder="Digite seu usuário" /></label>
            <label>Senha<input required type="password" autoComplete="current-password" value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} placeholder="Digite sua senha" /></label>
            {loginError && <div className="error-banner" role="alert">{loginError}</div>}
            <button className="button button-primary login-submit" disabled={loginSubmitting}>{loginSubmitting ? "Entrando..." : "Entrar"}</button>
          </form>
          <p className="login-footer"><span className="secure-dot" /> Acesso protegido</p>
        </section>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="Package Universe, início">
          <span className="brand-mark" aria-hidden="true">P</span>
          <span>Package <strong>Universe</strong></span>
        </a>
        <div className="header-actions">
          <button className="button button-outline install-button" onClick={installApp}>
            <span aria-hidden="true">↓</span> Baixar app
          </button>
          <button className="button button-outline logout-button" onClick={logout}>Sair</button>
        </div>
      </header>

      <main className="main-content">
        <section className="welcome-row">
          <div>
            <p className="eyebrow">CONTROLE DE ENCOMENDAS</p>
            <h1>{greeting}! <span aria-hidden="true">{greeting === "Boa noite" ? "☾" : "☀"}</span></h1>
            <p className="muted">Tudo organizado para deixar seu trabalho mais ágil.</p>
          </div>
          <button className="button button-primary new-package" onClick={() => openForm()}>
            <span aria-hidden="true">＋</span> Registrar encomenda
          </button>
        </section>

        <section className="stat-grid" aria-label="Resumo de encomendas">
          <article className="stat-card">
            <span className="stat-icon">▣</span><span className="stat-label">Recebidas hoje</span>
            <strong>{receivedToday}</strong><span className="stat-foot">Encomendas registradas</span>
          </article>
          <article className="stat-card">
            <span className="stat-icon amber">◷</span><span className="stat-label">Aguardando retirada</span>
            <strong>{awaiting}</strong><span className="stat-foot">No condomínio agora</span>
          </article>
          <article className="stat-card">
            <span className="stat-icon blue">✓</span><span className="stat-label">Entregues hoje</span>
            <strong>{deliveredToday}</strong><span className="stat-foot">Já estão com os moradores</span>
          </article>
        </section>

        <section className="content-card">
          <div className="section-heading">
            <div><h2>Encomendas</h2><p className="muted">Consulte e atualize as entregas recebidas.</p></div>
            <div className="report-actions">
              <label className="select-wrap">
                <span className="sr-only">Período do relatório</span>
                <select value={period} onChange={(event) => setPeriod(event.target.value)}>
                  <option value="daily">Relatório diário</option><option value="weekly">Relatório semanal</option><option value="monthly">Relatório mensal</option>
                </select>
              </label>
              <button className="button button-outline report-button" onClick={downloadReport}><span aria-hidden="true">⇩</span> Baixar relatório</button>
            </div>
          </div>

          <div className="toolbar">
            <label className="search-box">
              <span aria-hidden="true">⌕</span>
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar morador, remetente ou código..." />
            </label>
            <div className="filter-tabs" role="group" aria-label="Filtrar encomendas">
              {[["all", "Todas"], ["pending", "Aguardando"], ["delivered", "Entregues"]].map(([value, label]) => (
                <button key={value} className={filter === value ? "filter-tab active" : "filter-tab"} onClick={() => setFilter(value)}>{label}</button>
              ))}
            </div>
          </div>

          {error && !dialog && <div className="error-banner" role="alert">{error}<button onClick={() => setError("")} aria-label="Fechar aviso">×</button></div>}
          {loading ? <div className="empty-state">Carregando encomendas...</div> : visiblePackages.length === 0 ? (
            <div className="empty-state"><span className="empty-icon">▣</span><strong>Nenhuma encomenda por aqui</strong><span>Registre uma entrega para começar a organizar seu dia.</span><button className="button button-primary" onClick={() => openForm()}>Registrar encomenda</button></div>
          ) : (
            <div className="table-scroll">
              <table>
                <thead><tr><th>Morador / destinatário</th><th>Remetente</th><th>Recebida em</th><th>Porteiro</th><th>Status</th><th>Ações</th></tr></thead>
                <tbody>
                  {visiblePackages.map((entry) => (
                    <tr key={entry.id}>
                      <td><div className="resident-cell">{entry.photoUrl ? <img src={entry.photoUrl} alt="" /> : <span className="avatar">{entry.resident.charAt(0).toUpperCase()}</span>}<div><strong>{entry.resident}</strong><small>{entry.trackingCode || "Sem código de rastreio"}</small></div></div></td>
                      <td>{entry.sender}</td><td>{formatDate(entry.receivedAt || entry.createdAt)}</td><td>{entry.receivedBy || "—"}</td>
                      <td><span className={`status-pill ${entry.status}`}>{entry.status === "delivered" ? "Entregue" : "Aguardando"}</span></td>
                      <td><div className="row-actions">
                        {entry.status === "pending" && <button className="action-button mark-delivered" onClick={() => updateStatus(entry, "delivered")} title="Marcar como entregue">✓</button>}
                        <button className="action-button" onClick={() => openForm(entry)} title="Editar encomenda">✎</button>
                        <button className="action-button delete-action" onClick={() => deletePackage(entry)} title="Apagar encomenda">×</button>
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <footer className="footer-note"><span className="secure-dot" /> Seus registros ficam organizados e acessíveis nesta instalação.</footer>
      </main>

      {dialog && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && closeForm()}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="form-title">
            <div className="modal-heading"><div><p className="eyebrow">{editing ? "ATUALIZAR REGISTRO" : "NOVO REGISTRO"}</p><h2 id="form-title">{editing ? "Editar encomenda" : "Registrar encomenda"}</h2></div><button className="close-button" onClick={closeForm} aria-label="Fechar">×</button></div>
            <form onSubmit={submitForm}>
              <div className="photo-panel">
                {photoPreview ? <img className="photo-preview" src={photoPreview} alt="Prévia da encomenda" /> : <div className="photo-placeholder"><span>▧</span><strong>Fotografe a etiqueta</strong><small>Os dados lidos podem ser corrigidos antes de salvar.</small></div>}
                <input ref={photoInput} type="file" accept="image/*" capture="environment" onChange={handlePhoto} hidden />
                <div className="photo-actions"><button type="button" className="button button-outline" onClick={() => photoInput.current?.click()}>{photoPreview ? "Trocar foto" : "Tirar / escolher foto"}</button><button type="button" className="button button-light" onClick={scanPhoto} disabled={scanning}>{scanning ? "Lendo etiqueta..." : "Ler dados da foto"}</button></div>
              </div>
              <div className="form-grid">
                <label>Morador / destinatário *<input required value={form.resident} onChange={(event) => setForm({ ...form, resident: event.target.value })} placeholder="Ex.: Ana Souza" /></label>
                <label>Remetente / transportadora *<input required value={form.sender} onChange={(event) => setForm({ ...form, sender: event.target.value })} placeholder="Ex.: Correios" /></label>
                <label>Código de rastreio<input value={form.trackingCode} onChange={(event) => setForm({ ...form, trackingCode: event.target.value })} placeholder="Opcional" /></label>
                <label>Porteiro que recebeu<input value={form.receivedBy} onChange={(event) => setForm({ ...form, receivedBy: event.target.value })} placeholder="Opcional" /></label>
                <label>Data e hora do recebimento<input type="datetime-local" value={form.receivedAt} onChange={(event) => setForm({ ...form, receivedAt: event.target.value })} /></label>
                <label>Status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value, deliveredAt: event.target.value === "pending" ? "" : form.deliveredAt || new Date().toISOString().slice(0, 16) })}><option value="pending">Aguardando retirada</option><option value="delivered">Entregue ao morador</option></select></label>
                {form.status === "delivered" && <label>Data e hora da entrega<input type="datetime-local" value={form.deliveredAt} onChange={(event) => setForm({ ...form, deliveredAt: event.target.value })} /></label>}
                <label className="full-width">Observações<textarea rows="2" value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} placeholder="Detalhes úteis sobre a encomenda (opcional)" /></label>
              </div>
              {error && <div className="error-banner" role="alert">{error}</div>}
              <div className="modal-footer"><span>* Campos obrigatórios</span><div><button type="button" className="button button-outline" onClick={closeForm}>Cancelar</button><button className="button button-primary" disabled={saving}>{saving ? "Salvando..." : editing ? "Salvar alterações" : "Salvar encomenda"}</button></div></div>
            </form>
          </section>
        </div>
      )}

      {installHelp && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setInstallHelp(false)}><section className="modal install-modal" role="dialog" aria-modal="true" aria-labelledby="install-title"><div className="modal-heading"><div><p className="eyebrow">TENHA O APP SEMPRE À MÃO</p><h2 id="install-title">Adicionar à tela inicial</h2></div><button className="close-button" onClick={() => setInstallHelp(false)} aria-label="Fechar">×</button></div><p className="muted">O Package Universe pode ser instalado como um app no celular, sem precisar de uma loja.</p><div className="install-instructions"><strong>Android</strong><span>Abra o menu ⋮ do navegador e toque em <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.</span><strong>iPhone / iPad</strong><span>No Safari, toque em <b>Compartilhar</b> ↑ e depois em <b>Adicionar à Tela de Início</b>.</span></div><button className="button button-primary full-button" onClick={() => setInstallHelp(false)}>Entendi</button></section></div>}
    </div>
  );
}

export default App;
