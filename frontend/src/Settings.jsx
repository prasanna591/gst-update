import { useCallback, useEffect, useRef, useState } from "react";
import { Eye, EyeOff, AlertCircle, Cloud, CloudOff, CloudUpload, RefreshCw, ShieldCheck, FileText, Download, Mail, Save, Trash2, Star, BellRing, Monitor, Volume2, RotateCcw, Send, Building2, ImagePlus } from "lucide-react";
import api from "./api";
import { useToast } from "./ui";
import { useAuth } from "./authContext";
import { useBranding } from "./brandingContext";
import { useConfirm } from "./confirmContext";
import { loadNotificationPrefs, resetNotificationPrefs, saveNotificationPrefs } from "./notificationPrefs";

function safeGoogleAuthUrl(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") return "";
    const host = parsed.hostname.toLowerCase();
    if (
      host === "accounts.google.com" &&
      (parsed.pathname.startsWith("/o/oauth2/") || parsed.pathname.startsWith("/oauth2/"))
    ) {
      return parsed.href;
    }
    if (host === "oauth2.googleapis.com" && parsed.pathname.startsWith("/token")) {
      return parsed.href;
    }
    return "";
  } catch {
    return "";
  }
}

export default function SettingsPage() {
  const { user, logout } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const notify = useToast();
  const [densityUi, setDensityUi] = useState(() => (localStorage.getItem("gst-density") === "compact" ? "compact" : "comfortable"));

  function applyDensity(mode) {
    localStorage.setItem("gst-density", mode);
    setDensityUi(mode);
    window.dispatchEvent(new Event("gst:density"));
  }

  async function submit(event) {
    event.preventDefault();

    if (next !== confirm) {
      return notify("error", "The new password and the confirmation do not match.");
    }

    setSaving(true);
    try {
      await api.post("/api/auth/change-password", {
        current_password: current,
        new_password: next,
      });
      setCurrent("");
      setNext("");
      setConfirm("");
      sessionStorage.setItem("gst_notice", "Password changed. Please sign in again.");
      logout();
    } catch (err) {
      const detail = err.response?.data?.detail;
      notify(
        "error",
        typeof detail === "string"
          ? detail
          : "Could not change the password. It needs 8 to 72 characters."
      );
    } finally {
      setSaving(false);
    }
  }

  const type = show ? "text" : "password";

  return (
    <div className="page-content">
      <p className="settings-lead">Account details, security, and administrator preferences.</p>

      <nav className="settings-nav" aria-label="Settings sections">
        <div className="tabs">
          {[
            ["settings-account", "Account"],
            ["settings-password", "Password"],
            ["settings-alerts", "Alerts"],
            ...(user?.role === "Admin" ? [
              ["settings-business", "Business"],
              ["settings-google", "Google sign-in"],
              ["settings-email", "Email"],
              ["settings-drive", "Drive sync"],
              ["settings-invoices", "Invoice templates"],
              ["settings-reminders", "Reminder rules"],
            ] : []),
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>

      <section className="settings-row">
        <div className="panel settings-anchor" id="settings-account">
          <div className="panel-heading">
            <div>
              <h2>Your account</h2>
              <p>Ask an administrator if any of these need to change.</p>
            </div>
          </div>
          <dl className="detail-grid settings-details">
            <div><dt>Full name</dt><dd>{user.full_name}</dd></div>
            <div><dt>Email</dt><dd>{user.email}</dd></div>
            <div><dt>Role</dt><dd>{user.role}</dd></div>
          </dl>
        </div>

        <form className="panel settings-anchor" id="settings-password" onSubmit={submit}>
          <div className="panel-heading">
            <div>
              <h2>Change password</h2>
              <p>Use at least 8 characters.</p>
            </div>
            <button
              type="button"
              className="icon-btn"
              title={show ? "Hide passwords" : "Show passwords"}
              onClick={() => setShow(!show)}
            >
              {show ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>

          <div className="form-grid settings-form">
            <label>
              Current password
              <input
                type={type}
                required
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
              />
            </label>
            <label>
              New password
              <input
                type={type}
                required
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
                value={next}
                onChange={(e) => setNext(e.target.value)}
              />
            </label>
            <label>
              Confirm new password
              <input
                type={type}
                required
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </label>
          </div>

          <div className="modal-actions">
            <button type="submit" className="primary-btn" disabled={saving}>
              {saving ? "Saving..." : "Change password"}
            </button>
          </div>
        </form>
      </section>

      <section className="panel" style={{ marginTop: 18 }}>
        <div className="panel-heading">
          <div>
            <h2>Appearance</h2>
            <p>Display density for this device. Shortcuts: Ctrl+K search, Esc closes dialogs, ? shows shortcut help.</p>
          </div>
        </div>
        <div className="gd-actions">
          <button type="button" className={densityUi === "comfortable" ? "primary-btn" : "secondary-btn"} onClick={() => applyDensity("comfortable")}>Comfortable</button>
          <button type="button" className={densityUi === "compact" ? "primary-btn" : "secondary-btn"} onClick={() => applyDensity("compact")}>Compact</button>
        </div>
      </section>

      <div id="settings-alerts" className="settings-anchor">
        <AlertPreferencesSection notify={notify} userId={user?.id} />
      </div>

      {user?.role === "Admin" && (
        <>
          <div className="settings-section-label">Administrator</div>
          <section className="settings-stack">
            <div id="settings-business" className="settings-anchor"><BrandingSection notify={notify} /></div>
            <div id="settings-google" className="settings-anchor"><OAuthConfigSection notify={notify} /></div>
            <div id="settings-email" className="settings-anchor"><EmailSettingsSection notify={notify} /></div>
            <div id="settings-drive" className="settings-anchor"><DriveSection notify={notify} /></div>
            <div id="settings-invoices" className="settings-anchor"><InvoiceTemplateSection notify={notify} /></div>
            <div id="settings-reminders" className="settings-anchor"><NotificationRulesSection notify={notify} /></div>
          </section>
        </>
      )}
    </div>
  );
}

function AlertPreferencesSection({ notify, userId }) {
  const [prefs, setPrefs] = useState(() => loadNotificationPrefs(userId));
  const [permission, setPermission] = useState(
    typeof Notification === "undefined" ? "unsupported" : Notification.permission
  );

  useEffect(() => {
    setPrefs(loadNotificationPrefs(userId));
  }, [userId]);

  useEffect(() => {
    const reload = (event) => setPrefs(event.detail || loadNotificationPrefs(userId));
    window.addEventListener("gst:notification-prefs-changed", reload);
    return () => window.removeEventListener("gst:notification-prefs-changed", reload);
  }, [userId]);

  function update(key, value) {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    saveNotificationPrefs(userId, next);
  }

  async function enableDesktop() {
    try {
      if (window.gstApi?.desktopNotify) {
        await window.gstApi.desktopNotify({ title: "GST Office", body: "Desktop notifications are on.", link: "/" });
      } else if (typeof Notification !== "undefined") {
        const result = await Notification.requestPermission();
        if (result !== "granted") {
          notify("error", "Desktop notification permission was not granted.");
          setPermission(result);
          return;
        }
      }
      setPermission("granted");
      notify("success", "Desktop notifications are enabled.");
    } catch {
      notify("error", "Desktop notifications could not be enabled.");
    }
  }

  function sendTest() {
    window.dispatchEvent(new CustomEvent("gst:test-notification", {
      detail: {
        id: `test-${Date.now()}`,
        title: "GST Office",
        body: "Test notification received. Your alerts are working.",
        kind: "Test",
        link: "/",
      },
    }));
    notify("success", "Test notification sent.");
  }

  function restoreDefaults() {
    setPrefs(resetNotificationPrefs(userId));
    notify("success", "Notification preferences restored to defaults.");
  }

  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h2><BellRing size={17} /> Alert preferences</h2>
          <p>Choose how new notifications reach you. These settings apply to this device.</p>
        </div>
      </div>
      <div className="form-grid settings-form">
        <label className="checkbox-field">
          <input type="checkbox" checked={prefs.popup} onChange={(event) => update("popup", event.target.checked)} />
          <span><strong>Pop-up alerts</strong><small>Show a notification card when something new arrives.</small></span>
        </label>
        <label className="checkbox-field">
          <input type="checkbox" checked={prefs.sound} onChange={(event) => update("sound", event.target.checked)} />
          <span><strong>Sound</strong><small>Play a short chime for new alerts.</small></span>
        </label>
        <label className="checkbox-field">
          <input type="checkbox" checked={prefs.desktop} onChange={(event) => update("desktop", event.target.checked)} />
          <span><strong>Desktop notifications</strong><small>Send alerts to Windows even when another tab is active.</small></span>
        </label>
        <label className="checkbox-field">
          <input type="checkbox" checked={prefs.quietHours} onChange={(event) => update("quietHours", event.target.checked)} />
          <span><strong>Quiet hours</strong><small>Pause pop-ups, sound, and desktop alerts during the selected window.</small></span>
        </label>
        <div className="template-fields">
          <label>
            Quiet from
            <input type="time" value={prefs.quietFrom} onChange={(event) => update("quietFrom", event.target.value)} disabled={!prefs.quietHours} />
          </label>
          <label>
            Quiet until
            <input type="time" value={prefs.quietTo} onChange={(event) => update("quietTo", event.target.value)} disabled={!prefs.quietHours} />
          </label>
        </div>
        <label>
          Maximum pop-ups on screen
          <select value={prefs.maxPopups} onChange={(event) => update("maxPopups", Number(event.target.value))}>
            {[1, 2, 3, 4, 5].map((count) => <option key={count} value={count}>{count}</option>)}
          </select>
        </label>
      </div>
      <div className="template-actions">
        <button className="primary-btn" onClick={sendTest}><Send size={15} /> Send test notification</button>
        {permission !== "granted" && permission !== "unsupported" && prefs.desktop && (
          <button className="secondary-btn" onClick={enableDesktop}><Monitor size={15} /> Enable desktop alerts</button>
        )}
        {prefs.desktop && <span className="settings-hint"><Volume2 size={14} /> Desktop alerts {permission === "granted" ? "ready" : "available"}</span>}
        <button className="text-btn" onClick={restoreDefaults}><RotateCcw size={14} /> Restore defaults</button>
      </div>
    </section>
  );
}

function BrandingSection({ notify }) {
  const branding = useBranding();
  const askConfirm = useConfirm();
  const fileRef = useRef(null);
  const [name, setName] = useState(branding.name);
  const [tagline, setTagline] = useState(branding.tagline);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setName(branding.name);
    setTagline(branding.tagline);
  }, [branding.name, branding.tagline]);

  async function saveProfile() {
    if (!name.trim()) {
      notify("error", "Enter a business or app name first.");
      return;
    }
    setBusy(true);
    try {
      await branding.update({ name: name.trim(), tagline: tagline.trim() });
      notify("success", "Business profile saved.");
    } catch (e) {
      const detail = e.response?.data?.detail;
      notify("error", typeof detail === "string" ? detail : "Could not save the business profile.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadLogo(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      await branding.uploadLogo(file);
      notify("success", "Logo uploaded and applied everywhere.");
    } catch (e) {
      const detail = e.response?.data?.detail;
      notify("error", typeof detail === "string" ? detail : "Could not upload that logo.");
    } finally {
      setBusy(false);
    }
  }

  async function removeLogo() {
    const ok = await askConfirm({
      title: "Remove logo?",
      message: "The logo will be removed from invoices, bills, reports and the app. This cannot be undone.",
      confirmLabel: "Remove logo",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await branding.removeLogo();
      notify("success", "Logo removed.");
    } catch {
      notify("error", "Could not remove the logo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel gd branding-section">
      <div className="gd-head">
        <div className="gd-logo"><Building2 size={22} /></div>
        <div>
          <h2>Business profile and logo</h2>
          <p>One profile for invoices, bills, reports and the app.</p>
        </div>
      </div>
      <div className="gd-body">
        <div className="branding-main">
          <div className="branding-preview">
            {branding.logo ? <img src={branding.logo} alt="Business logo" /> : <span>{branding.name.charAt(0).toUpperCase()}</span>}
            <small>App and report logo</small>
          </div>
          <div className="branding-fields form-grid">
            <label>
              Business / app name
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. GST Office" />
            </label>
            <label>
              Tagline
              <input value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder="e.g. Client management system" />
            </label>
          </div>
        </div>
        <div className="gd-actions branding-actions">
          <button className="primary-btn" onClick={saveProfile} disabled={busy}><Save size={15} /> Save profile</button>
          <button className="secondary-btn" onClick={() => fileRef.current?.click()} disabled={busy}><ImagePlus size={15} /> Upload logo</button>
          {branding.logo && <button className="secondary-btn danger" onClick={removeLogo} disabled={busy}><Trash2 size={15} /> Remove logo</button>}
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={uploadLogo} />
        </div>
        <p className="settings-hint">PNG, JPG, GIF or WebP up to 2 MB. The same logo is used on invoices, bills, reports and in the app.</p>
      </div>
    </section>
  );
}

function OAuthConfigSection({ notify }) {
  const askConfirm = useConfirm();
  const [config, setConfig] = useState(null);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get("/api/oauth/google/config");
      setConfig(r.data);
    } catch {
      notify("error", "Could not load Google sign-in setup.");
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const r = await api.put("/api/oauth/google/config", {
        client_id: clientId.trim(),
        client_secret: clientSecret.trim(),
      });
      setConfig(r.data);
      setClientId("");
      setClientSecret("");
      window.dispatchEvent(new Event("gst:oauth-changed"));
      notify("success", "Google sign-in credentials saved.");
    } catch (e) {
      const detail = e.response?.data?.detail;
      notify("error", typeof detail === "string" ? detail : "Could not save the credentials.");
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    const ok = await askConfirm({
      title: "Remove Google credentials?",
      message: "Google sign-in and Google Drive backup will be disabled until new credentials are saved.",
      confirmLabel: "Remove",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api.put("/api/oauth/google/config", { client_id: "", client_secret: "" });
      setConfig(r.data);
      setClientId("");
      setClientSecret("");
      window.dispatchEvent(new Event("gst:oauth-changed"));
      notify("success", "Google credentials removed.");
    } catch {
      notify("error", "Could not remove the credentials.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel gd">
      <div className="gd-head">
        <div className="gd-logo"><ShieldCheck size={22} /></div>
        <div>
          <h2>Google sign-in setup</h2>
          <p>Configure the OAuth client used by this installed app.</p>
        </div>
      </div>
      <div className="gd-body">
        <div className={`gd-status ${config?.configured ? "ok" : ""}`}>
          <div className="ico"><ShieldCheck size={20} /></div>
          <div className="txt">
            <strong>{config?.configured ? "Google sign-in is ready" : "Google sign-in is not configured"}</strong>
            <span>{config?.configured ? `Client ID ending in ${config.client_id_hint}` : "Save a Google OAuth client ID and secret to enable it."}</span>
          </div>
        </div>

        <ol className="gd-steps">
          <li><b>1</b><span>Create a <strong>Desktop app</strong> OAuth client in Google Cloud Console.</span></li>
          <li><b>2</b><span>Add both redirect URIs below to that OAuth client.</span></li>
          <li><b>3</b><span>Paste the client ID and secret here. They are stored in this user's private app data.</span></li>
        </ol>

        <div className="gd-grid">
          <div className="gd-cell"><small>Sign-in redirect URI</small><b>{config?.auth_redirect_uri || "Loading..."}</b></div>
          <div className="gd-cell"><small>Backup redirect URI</small><b>{config?.sync_redirect_uri || "Loading..."}</b></div>
        </div>

        <form className="settings-stack" onSubmit={save}>
          <label>
            Google client ID
            <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Paste client ID" autoComplete="off" />
          </label>
          <label>
            Google client secret
            <input type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} placeholder="Paste client secret" autoComplete="off" />
          </label>
          <div className="gd-actions">
            <button className="primary-btn" type="submit" disabled={busy || !clientId.trim() || !clientSecret.trim()}>
              <Save size={15} /> {busy ? "Saving..." : "Save credentials"}
            </button>
            <button className="secondary-btn danger" type="button" onClick={clear} disabled={busy || !config?.configured}>
              Remove
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

function EmailSettingsSection({ notify }) {
  const [form, setForm] = useState({ host: "smtp.gmail.com", port: 587, user: "", password: "", from_name: "GST Office" });
  const [passwordSet, setPasswordSet] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [testTo, setTestTo] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  async function load() {
    try {
      const r = await api.get("/api/settings/email");
      setForm((f) => ({ ...f, host: r.data.host || f.host, port: r.data.port || 587, user: r.data.user || "", from_name: r.data.from_name || "GST Office", password: "" }));
      setPasswordSet(Boolean(r.data.password_set));
      setConfigured(Boolean(r.data.configured));
      if (!testTo && r.data.user) setTestTo(r.data.user);
    } catch { /* keep defaults */ }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.post("/api/settings/email", { ...form, port: Number(form.port) });
      setPasswordSet(Boolean(r.data.password_set));
      setConfigured(Boolean(r.data.configured));
      setForm((f) => ({ ...f, password: "" }));
      notify("success", "Email settings saved.");
    } catch (err) {
      notify("error", err.response?.data?.detail || "Could not save email settings.");
    } finally { setBusy(false); }
  }

  async function sendTest() {
    const to = (testTo || form.user).trim();
    if (!to) return notify("error", "Enter an email address to test.");
    setBusy(true);
    try {
      await api.post("/api/settings/email/test", { to });
      notify("success", `Test email sent to ${to}.`);
    } catch (err) {
      notify("error", err.response?.data?.detail || "Could not send the test email.");
    } finally { setBusy(false); }
  }

  return (
    <section className="panel gd">
      <div className="gd-head">
        <div className="gd-logo"><Mail size={22} /></div>
        <div>
          <h2>Email sending (SMTP)</h2>
          <p>Used for invoice emails and password reset codes. For Gmail, use an App Password, not your account password.</p>
        </div>
      </div>
      <div className="gd-body">
        <form className="settings-stack" onSubmit={save}>
          <div className="form-grid">
            <label>SMTP server
              <input value={form.host} onChange={(e) => set("host", e.target.value)} placeholder="smtp.gmail.com" />
            </label>
            <label>Port
              <input type="number" min="1" max="65535" value={form.port} onChange={(e) => set("port", e.target.value)} />
            </label>
            <label>Username (email address)
              <input value={form.user} onChange={(e) => set("user", e.target.value)} placeholder="you@firm.com" autoComplete="off" />
            </label>
            <label>Password / App Password
              <input type="password" value={form.password} onChange={(e) => set("password", e.target.value)}
                placeholder={passwordSet ? "Saved — leave blank to keep" : "Paste SMTP password"} autoComplete="new-password" />
            </label>
            <label className="full-width">Sender name shown to recipients
              <input value={form.from_name} onChange={(e) => set("from_name", e.target.value)} placeholder="GST Office" />
            </label>
          </div>
          <div className="gd-actions">
            <button className="primary-btn" type="submit" disabled={busy}><Save size={15} /> Save settings</button>
            <span className="settings-hint">{configured ? "Email is configured." : "Not configured yet."}</span>
          </div>
        </form>
        <div className="form-grid" style={{ marginTop: 4 }}>
          <label className="full-width">Send a test email to
            <input type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="you@firm.com" />
          </label>
        </div>
        <div className="gd-actions">
          <button type="button" className="secondary-btn" disabled={busy || !configured} onClick={sendTest}>
            <Send size={15} /> Send test email
          </button>
          {!configured && <span className="settings-hint">Save the settings above first.</span>}
        </div>
      </div>
    </section>
  );
}

function DriveSection({ notify }) {
  const askConfirm = useConfirm();
  const [st, setSt] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [authUrl, setAuthUrl] = useState("");
  const poll = useRef(null);
  const backupFileRef = useRef(null);

  const load = async () => {
    try {
      const r = await api.get("/api/sync/status");
      setSt(r.data);
      setLoadError("");
      return r.data;
    } catch (e) {
      const d = e.response?.data?.detail;
      setLoadError(typeof d === "string" ? d : "Could not reach the sync service. Check that the app is running and try again.");
      return null;
    }
  };

  useEffect(() => {
    const timer = setTimeout(load, 0);
    window.addEventListener("gst:oauth-changed", load);
    return () => {
      clearTimeout(timer);
      clearInterval(poll.current);
      window.removeEventListener("gst:oauth-changed", load);
    };
  }, []);

  async function act(fn, ok) {
    setBusy(true);
    try {
      const result = await fn();
      const data = result?.data;
      if (data?.status === "error") {
        throw new Error(data.error || "Sync failed.");
      }
      if (data?.status === "conflict") {
        notify("error", "Two versions exist. Choose which one to keep.");
        await load();
        return;
      }
      if (ok) notify("success", ok);
      await load();
    } catch (e) {
      const d = e.response?.data?.detail;
      notify("error", typeof d === "string" ? d : e.message || "Failed. Please try again.");
    } finally { setBusy(false); }
  }

  function toggleAccounts(enabled) {
    act(
      () => api.post("/api/sync/accounts", { enabled }),
      enabled
        ? "Account sharing on — your accounts will sync with the backup."
        : "Account sharing off — accounts stay on this laptop.",
    );
  }

  async function downloadLocalBackup() {
    try {
      const r = await api.get("/api/backup/download", { responseType: "blob" });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = "gst-office-backup.zip";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify("success", "Local backup downloaded.");
    } catch {
      notify("error", "Could not create the local backup.");
    }
  }

  async function restoreLocalBackup(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const ok = await askConfirm({
      title: "Restore local backup?",
      message: "This replaces ALL current data on this laptop with the backup file. This cannot be undone. (Your backup zip comes from Download local backup.)",
      confirmLabel: "Restore backup",
    });
    if (!ok) return;
    const fd = new FormData();
    fd.append("file", file);
    try {
      await api.post("/api/backup/restore", fd, { headers: { "Content-Type": "multipart/form-data" } });
      notify("success", "Backup restored. Restarting…");
      setTimeout(() => window.location.reload(), 800);
    } catch (err) {
      notify("error", err.response?.data?.detail || "Could not restore the backup.");
    }
  }

  async function disconnectGoogle() {
    const ok = await askConfirm({
      title: "Disconnect Google?",
      message: "Syncing with this Google account will stop. Existing local data will be kept.",
      confirmLabel: "Disconnect",
    });
    if (ok) await act(() => api.post("/api/sync/disconnect"), "Disconnected.");
  }

  function connect() {
    act(async () => {
      const result = await api.post("/api/sync/connect");
      if (result.data?.url) setAuthUrl(safeGoogleAuthUrl(result.data.url));
      return result;
    }, "Finish the sign-in in your browser, then come back.");
    clearInterval(poll.current);
    let checks = 0;
    poll.current = setInterval(async () => {
      checks += 1;
      if (checks > 120) {
        clearInterval(poll.current);
        notify("error", "Google sign-in timed out. Please try again.");
        return;
      }
      const s = await load();
      if (s?.error) {
        clearInterval(poll.current);
        notify("error", s.error);
        return;
      }
      if (s?.connected) {
        clearInterval(poll.current);
        notify("success", "Google account connected.");
      }
    }, 2500);
  }

  if (!st) {
    return (
      <div className="panel gd">
        <div className="gd-head">
          <div className="gd-logo"><Cloud size={22} /></div>
          <div>
            <h2>Google Drive backup and sync</h2>
            <p>Keep your data safe and use it on more than one laptop.</p>
          </div>
        </div>
        <div className="gd-body">
          <div className="gd-status bad">
            <div className="ico"><CloudOff size={20} /></div>
            <div className="txt">
              <strong>Could not load sync status</strong>
              <span>{loadError || "Please check the app is running and try again."}</span>
            </div>
            <button className="secondary-btn" onClick={load}>Retry</button>
          </div>
        </div>
      </div>
    );
  }

  if (!st.supported) {
    return (
      <div className="panel gd">
        <div className="gd-head">
          <div className="gd-logo"><Cloud size={22} /></div>
          <div>
            <h2>Google Drive backup and sync</h2>
            <p>Keep your data safe and use it on more than one laptop.</p>
          </div>
        </div>
        <div className="gd-body">
          <div className="gd-status bad">
            <div className="ico"><CloudOff size={20} /></div>
            <div className="txt">
              <strong>Google Drive backup is not available in this build</strong>
              <span>Please update the app to the latest version.</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const state = st.error ? "bad" : !st.connected ? "" : st.pending ? "wait" : "ok";
  const title = st.error ? "Sync needs attention"
    : !st.connected ? "Not connected"
    : st.pending ? "Changes waiting to upload"
    : "Everything is backed up";
  const sub = st.error ? st.error
    : !st.connected ? (st.configured
      ? "Connect your Google account to turn on automatic backup."
      : "Google Drive backup is not configured. Save your Google OAuth credentials in Google sign-in setup above.")
    : st.email;
  const Icon = !st.connected ? CloudOff : state === "wait" ? CloudUpload : Cloud;

  return (
    <div className="panel gd">
      <div className="gd-head">
        <div className="gd-logo"><Cloud size={22} /></div>
        <div>
          <h2>Google Drive backup and sync</h2>
          <p>Keep your data safe and use it on more than one laptop.</p>
        </div>
      </div>

      <div className="gd-body">
        <div className={`gd-status ${state}`}>
          <div className="ico"><Icon size={20} /></div>
          <div className="txt">
            <strong>{title}</strong>
            <span>{sub}</span>
          </div>
          {!st.connected && (
            <button className="primary-btn" onClick={connect} disabled={busy || !st.configured}>
              Connect Google
            </button>
          )}
        </div>

        {st.connected ? (
          <>
            <div className="gd-grid">
              <div className="gd-cell"><small>Connected account</small><b>{st.email}</b></div>
              <div className="gd-cell"><small>Last sync</small><b>{st.last_sync || "Not yet"}</b></div>
              <div className="gd-cell"><small>Automatic sync</small><b>On, every 30 seconds</b></div>
              <div className="gd-cell"><small>Works offline</small><b>Yes, syncs when online</b></div>
            </div>
            <div className="gd-actions">
              <button className="primary-btn" disabled={busy}
                onClick={() => act(() => api.post("/api/sync/now"), "Sync finished.")}>
                <RefreshCw size={16} /> Sync now
              </button>
              <button className="secondary-btn" disabled={busy} onClick={disconnectGoogle}>
                Disconnect
              </button>
            </div>
            <label className="gd-accounts-toggle">
              <input
                type="checkbox"
                checked={Boolean(st.accounts_sync)}
                disabled={busy}
                onChange={(e) => toggleAccounts(e.target.checked)}
              />
              <span>
                <strong>Share sign-in accounts across my laptops</strong>
                <small>Admin and staff accounts travel with the backup, so you sign in with the same email and password on every laptop. Passwords stay hashed inside your private Drive backup. Turn this off to keep accounts on this laptop only.</small>
              </span>
            </label>
            <div className="gd-actions">
              <button className="secondary-btn" disabled={busy} onClick={downloadLocalBackup}>
                <Download size={16} /> Download local backup
              </button>
              <button className="secondary-btn" disabled={busy} onClick={() => backupFileRef.current?.click()}>
                Restore local backup…
              </button>
              <input ref={backupFileRef} type="file" accept=".zip,application/zip" hidden onChange={restoreLocalBackup} />
            </div>
            {st.history?.length > 0 && (
              <div className="gd-history">
                <strong>Recent sync activity</strong>
                <ul>
                  {st.history.slice(0, 5).map((h, i) => (
                    <li key={`${h.t}-${i}`}><span>{h.t}</span>{h.msg}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <ol className="gd-steps">
            <li><b>1</b><span>Click <strong>Connect Google</strong> and sign in with your Google account.</span></li>
            {authUrl && (
              <li><b>↗</b><span>If the browser did not open, <a href={authUrl} target="_blank" rel="noreferrer">open Google sign-in manually</a>.</span></li>
            )}
            <li><b>2</b><span>Your data is saved to your own Google Drive automatically.</span></li>
            <li><b>3</b><span>On another laptop, install the app and choose <strong>Restore from Google Drive</strong> on the first screen.</span></li>
          </ol>
        )}
      </div>

      <div className="gd-foot">
        <ShieldCheck size={16} />
        Only this app can see its backup. Your other Google Drive files are never accessed. Sign-in accounts sync with the backup when account sharing is on (above), so the same email and password works on your laptops.
      </div>
    </div>
  );
}

function InvoiceTemplateSection({ notify }) {
  const askConfirm = useConfirm();
  const [templates, setTemplates] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [name, setName] = useState("");
  const [config, setConfig] = useState(null);
  const [previewHtml, setPreviewHtml] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");

  function selectFrom(list) {
    const first = list.find((t) => t.is_default) || list[0];
    if (first) {
      setSelectedId(first.id);
      setName(first.name);
      setConfig(first.config);
    } else {
      setSelectedId(null);
      setName("");
      setConfig({});
    }
  }

  const load = useCallback(async () => {
    try {
      const [list, defaults] = await Promise.all([
        api.get("/api/invoices/templates"),
        api.get("/api/invoices/templates/default-config"),
      ]);
      setTemplates(list.data);
      setLoadError("");
      const first = list.data.find((t) => t.is_default) || list.data[0];
      if (first) {
        setSelectedId(first.id);
        setName(first.name);
        setConfig(first.config);
      } else {
        setConfig(defaults.data);
      }
    } catch (e) {
      const detail = e.response?.data?.detail;
      const message = typeof detail === "string" ? detail : "Could not load invoice templates.";
      setLoadError(message);
      notify("error", message);
    }
  }, [notify]);

  useEffect(() => { load(); }, [load]);

  function setField(field, value) {
    setConfig((prev) => ({ ...(prev || {}), [field]: value }));
  }

  function applyTemplate(id) {
    const selected = templates.find((t) => t.id === Number(id));
    if (!selected) return;
    setSelectedId(selected.id);
    setName(selected.name);
    setConfig(selected.config);
  }

  function newTemplate() {
    setSelectedId(null);
    setName("");
    setConfig((prev) => ({ ...(prev || {}), number_prefix: "INV" }));
    setPreviewHtml("");
  }

  async function save() {
    if (!name.trim()) {
      notify("error", "Give this template a name first.");
      return;
    }
    setBusy(true);
    try {
      const payload = { name: name.trim(), config };
      const saved = selectedId
        ? await api.put(`/api/invoices/templates/${selectedId}`, payload)
        : await api.post("/api/invoices/templates", payload);
      const list = await api.get("/api/invoices/templates");
      setTemplates(list.data);
      setSelectedId(saved.data.id);
      setName(saved.data.name);
      setConfig(saved.data.config);
      notify("success", "Invoice template saved.");
    } catch (e) {
      const detail = e.response?.data?.detail;
      notify("error", typeof detail === "string" ? detail : "Could not save the template.");
    } finally {
      setBusy(false);
    }
  }

  async function setDefault() {
    if (!selectedId) return;
    setBusy(true);
    try {
      const changed = await api.post(`/api/invoices/templates/${selectedId}/default`);
      const list = await api.get("/api/invoices/templates");
      setTemplates(list.data);
      setConfig(changed.data.config);
      notify("success", "Default invoice template updated.");
    } catch (e) {
      const detail = e.response?.data?.detail;
      notify("error", typeof detail === "string" ? detail : "Could not set the default template.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!selectedId) return;
    const ok = await askConfirm({
      title: "Delete invoice template?",
      message: "This invoice template will be removed.",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.delete(`/api/invoices/templates/${selectedId}`);
      const list = await api.get("/api/invoices/templates");
      setTemplates(list.data);
      selectFrom(list.data);
      setPreviewHtml("");
      notify("success", "Invoice template deleted.");
    } catch (e) {
      const detail = e.response?.data?.detail;
      notify("error", typeof detail === "string" ? detail : "Could not delete the template.");
    } finally {
      setBusy(false);
    }
  }

  async function preview() {
    setBusy(true);
    try {
      const result = await api.post("/api/invoices/templates/preview", config || {}, {
        responseType: "text",
      });
      setPreviewHtml(typeof result.data === "string" ? `${result.data}<script src="/preview-print.js"></script>` : "");
    } catch (e) {
      const detail = e.response?.data?.detail;
      notify("error", typeof detail === "string" ? detail : "Could not build the preview.");
    } finally {
      setBusy(false);
    }
  }

  if (!config) {
    return (
      <div className="panel gd">
        <div className="gd-head">
          <div className="gd-logo"><FileText size={22} /></div>
          <div><h2>Invoice templates</h2><p>Change the look, tax, numbering, and business details on client invoices.</p></div>
        </div>
        <div className="gd-body">
          <div className={`gd-status ${loadError ? "bad" : ""}`}>
            <div className="ico">{loadError ? <AlertCircle size={20} /> : <RefreshCw size={20} />}</div>
            <div className="txt">
              <strong>{loadError ? "Could not load invoice templates" : "Loading templates..."}</strong>
              <span>{loadError || "Fetching your saved invoice designs."}</span>
            </div>
            {loadError && <button className="secondary-btn" onClick={load}>Retry</button>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="panel gd">
      <div className="gd-head">
        <div className="gd-logo"><FileText size={22} /></div>
        <div>
          <h2>Invoice templates</h2>
          <p>Change the look, tax, numbering, and business details on client invoices.</p>
        </div>
      </div>

      <div className="gd-body">
        <div className="gd-grid template-top">
          <label>
            Saved templates
            <select value={selectedId ?? ""} onChange={(e) => applyTemplate(e.target.value)}>
              <option value="">New template</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.name}{t.is_default ? " (default)" : ""}</option>
              ))}
            </select>
          </label>
          <label>
            Template name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. GST invoice" />
          </label>
        </div>

        <div className="form-grid template-fields">
          <label>
            Business name
            <input value={config.business_name || ""} onChange={(e) => setField("business_name", e.target.value)} />
          </label>
          <label>
            Logo or tagline
            <input value={config.logo_text || ""} onChange={(e) => setField("logo_text", e.target.value)} placeholder="Optional" />
          </label>
          <label className="wide">
            Business address
            <textarea rows={2} value={config.address || ""} onChange={(e) => setField("address", e.target.value)} />
          </label>
          <label>
            Phone
            <input value={config.phone || ""} onChange={(e) => setField("phone", e.target.value)} />
          </label>
          <label>
            Email
            <input type="email" value={config.email || ""} onChange={(e) => setField("email", e.target.value)} />
          </label>
          <label>
            GSTIN
            <input value={config.gstin || ""} onChange={(e) => setField("gstin", e.target.value)} />
          </label>
          <label>
            Currency symbol
            <input value={config.currency || ""} onChange={(e) => setField("currency", e.target.value)} />
          </label>
          <label>
            Number prefix
            <input value={config.number_prefix || ""} onChange={(e) => setField("number_prefix", e.target.value)} />
          </label>
          <label>
            Accent colour
            <input type="color" value={config.accent_color || "#2563eb"} onChange={(e) => setField("accent_color", e.target.value)} />
          </label>
          <label>
            Tax percent
            <input type="number" min="0" max="100" step="0.01" value={config.tax_percent ?? 0}
              onChange={(e) => setField("tax_percent", Number(e.target.value))} />
          </label>
          <label className="wide checkbox-field">
            <input type="checkbox" checked={!!config.show_tax}
              onChange={(e) => setField("show_tax", e.target.checked)} />
            Show tax breakdown on invoices
          </label>
          <label className="wide">
            Bank details
            <textarea rows={3} value={config.bank_details || ""} onChange={(e) => setField("bank_details", e.target.value)} placeholder="Bank, account, IFSC" />
          </label>
          <label className="wide">
            Terms
            <textarea rows={3} value={config.terms || ""} onChange={(e) => setField("terms", e.target.value)} placeholder="Payment terms" />
          </label>
          <label className="wide">
            Footer message
            <textarea rows={2} value={config.footer || ""} onChange={(e) => setField("footer", e.target.value)} />
          </label>
        </div>

        <div className="modal-actions template-actions">
          <button className="primary-btn" onClick={save} disabled={busy}><Save size={16} /> Save template</button>
          <button className="secondary-btn" onClick={newTemplate} disabled={busy}>New</button>
          <button className="secondary-btn" onClick={setDefault} disabled={busy || !selectedId}><Star size={16} /> Set as default</button>
          <button className="secondary-btn" onClick={preview} disabled={busy}><Eye size={16} /> Preview</button>
          <button className="secondary-btn" onClick={remove} disabled={busy || !selectedId}><Trash2 size={16} /> Delete</button>
        </div>

        {previewHtml && (
          <div className="template-preview">
            <h3>Live preview</h3>
            <iframe title="Invoice preview" srcDoc={previewHtml} className="preview-frame" sandbox="allow-scripts allow-modals" />
          </div>
        )}
      </div>
    </div>
  );
}

function NotificationRulesSection({ notify }) {
  const askConfirm = useConfirm();
  const [rules, setRules] = useState([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get("/api/notifications/rules");
      setRules(response.data);
      setLoadError("");
    } catch (e) {
      const detail = e.response?.data?.detail;
      const message = typeof detail === "string" ? detail : "Could not load notification rules.";
      setLoadError(message);
      notify("error", message);
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => { load(); }, [load]);

  function change(index, field, value) {
    setRules((prev) => prev.map((rule, i) => i === index ? { ...rule, [field]: value } : rule));
  }

  async function save(rule) {
    setBusy(true);
    try {
      const result = await api.put(`/api/notifications/rules/${rule.kind}`, {
        label: rule.label,
        lead_days: Number(rule.lead_days),
        enabled: !!rule.enabled,
        include_overdue: !!rule.include_overdue,
        link: rule.link,
        notify_time: rule.notify_time || "09:00",
      });
      setRules((prev) => prev.map((item) => item.kind === rule.kind ? result.data : item));
      notify("success", `${rule.label} reminders updated.`);
    } catch (e) {
      const detail = e.response?.data?.detail;
      notify("error", typeof detail === "string" ? detail : "Could not save this rule.");
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    const ok = await askConfirm({
      title: "Restore default rules?",
      message: "Your custom reminder times and settings will be replaced with the defaults.",
      confirmLabel: "Restore",
      tone: "default",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const result = await api.post("/api/notifications/rules/reset");
      setRules(result.data);
      notify("success", "Default reminder rules restored.");
    } catch (e) {
      const detail = e.response?.data?.detail;
      notify("error", typeof detail === "string" ? detail : "Could not reset the rules.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel gd">
      <div className="gd-head">
        <div className="gd-logo"><BellRing size={22} /></div>
        <div>
          <h2>Reminder rules</h2>
          <p>Choose when reminders appear, how early they start, and where they link.</p>
        </div>
        <button className="secondary-btn" onClick={reset} disabled={busy}>Restore defaults</button>
      </div>

      <div className="gd-body rules-body">
        {loadError && (
          <div className="gd-status bad">
            <div className="ico"><AlertCircle size={20} /></div>
            <div className="txt">
              <strong>Could not load reminder rules</strong>
              <span>{loadError}</span>
            </div>
            <button className="secondary-btn" onClick={load}>Retry</button>
          </div>
        )}
        {loading && !loadError && <p className="settings-hint">Loading reminder rules...</p>}
        {!loading && !loadError && rules.length === 0 && (
          <p className="settings-hint">No reminder rules are configured yet.</p>
        )}
        {!loadError && rules.map((rule, index) => (
          <div className="form-grid rule-grid" key={rule.kind}>
            <div className="rule-name">
              <strong>{rule.label}</strong>
              <small>{rule.kind}</small>
            </div>
            <label>
              Days ahead
              <input type="number" min="0" max="365" value={rule.lead_days}
                onChange={(e) => change(index, "lead_days", e.target.value)} />
            </label>
            <label>
              Notify at
              <input type="time" value={rule.notify_time || "09:00"}
                onChange={(e) => change(index, "notify_time", e.target.value)} />
            </label>
            <label className="checkbox-field">
              <input type="checkbox" checked={!!rule.enabled}
                onChange={(e) => change(index, "enabled", e.target.checked)} />
              Enabled
            </label>
            <label className="checkbox-field">
              <input type="checkbox" checked={!!rule.include_overdue}
                onChange={(e) => change(index, "include_overdue", e.target.checked)} />
              Show overdue
            </label>
            <label>
              Link
              <input value={rule.link} onChange={(e) => change(index, "link", e.target.value)} />
            </label>
            <button className="secondary-btn" onClick={() => save(rule)} disabled={busy}>Save</button>
          </div>
        ))}
      </div>
    </div>
  );
}