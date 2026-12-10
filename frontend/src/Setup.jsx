import { useEffect, useRef, useState } from "react";
import {
  Eye,
  EyeOff,
  UserPlus,
  AlertCircle,
  Check,
  Users,
  CalendarDays,
  ShieldCheck,
} from "lucide-react";
import { useBranding } from "./brandingContext";
import api, { apiErrorMessage } from "./api";
import "./Setup.css";

function strength(pw) {
  let score = 0;
  if (pw.length >= 8) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw) || pw.length >= 12) score++;
  return score;
}

const LABELS = ["Too short", "Weak", "Fair", "Good", "Strong"];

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

export default function Setup({ onDone }) {
  const branding = useBranding();
  const [form, setForm] = useState({
    setup_token: "",
    full_name: "",
    email: "",
    password: "",
    confirm: "",
  });
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState("");
  const [driveMsg, setDriveMsg] = useState("");
  const [driveUrl, setDriveUrl] = useState("");
  const [setupTokenPath, setSetupTokenPath] = useState("");
  const [isLocalSetup, setIsLocalSetup] = useState(false);
  const [driveConfigured, setDriveConfigured] = useState(null);
  const [gClientId, setGClientId] = useState("");
  const [gClientSecret, setGClientSecret] = useState("");
  const [savingConfig, setSavingConfig] = useState(false);
  const drivePoll = useRef(null);

  useEffect(() => {
    api.get("/api/setup/status")
      .then((res) => {
        if (res.data?.needs_setup) {
          setIsLocalSetup(Boolean(res.data.local));
          if (typeof res.data.setup_token_path === "string") setSetupTokenPath(res.data.setup_token_path);
          if (typeof res.data.setup_token === "string" && res.data.setup_token) {
            setForm((f) => ({ ...f, setup_token: res.data.setup_token }));
          }
        }
      })
      .catch(() => {});
    api.get("/api/sync/status")
      .then((res) => setDriveConfigured(Boolean(res.data?.configured)))
      .catch(() => {});
    return () => clearInterval(drivePoll.current);
  }, []);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  async function saveGoogleConfig() {
    if (!gClientId.trim() || !gClientSecret.trim()) {
      setDriveMsg("Enter both the Google Client ID and Client Secret from your first laptop's Google setup (or Google Cloud Console).");
      return;
    }
    setSavingConfig(true);
    try {
      const r = await api.post("/api/sync/setup/google-config", {
        setup_token: form.setup_token.trim(),
        client_id: gClientId.trim(),
        client_secret: gClientSecret.trim(),
      });
      if (r.data?.configured) {
        setDriveConfigured(true);
        setGClientSecret("");
        setDriveMsg("Google credentials saved on this laptop. Now choose Restore from Google Drive below.");
      } else {
        setDriveMsg("Those credentials don't look complete — check them and try again.");
      }
    } catch (err) {
      setDriveMsg(await apiErrorMessage(err, "Could not save the Google credentials."));
    } finally {
      setSavingConfig(false);
    }
  }
  const score = form.password ? strength(form.password) : 0;
  const matches = Boolean(form.confirm && form.password === form.confirm);

  async function restoreFromDrive() {
    clearInterval(drivePoll.current);
    setDriveMsg("Sign in to Google in your browser...");
    try {
      const result = await api.post("/api/sync/setup/connect", {
        setup_token: form.setup_token.trim(),
      });
      const url = safeGoogleAuthUrl(result.data?.url);
      if (url) setDriveUrl(url);
      let checks = 0;
      drivePoll.current = setInterval(async () => {
        checks += 1;
        if (checks > 120) {
          clearInterval(drivePoll.current);
          setDriveMsg("Google sign-in timed out. Please try again.");
          return;
        }
        let s;
        try {
          s = (await api.get("/api/sync/status")).data;
        } catch {
          clearInterval(drivePoll.current);
          setDriveMsg("Could not check Google sign-in status.");
          return;
        }
        if (s.configured !== undefined) setDriveConfigured(Boolean(s.configured));
        if (s.error) {
          clearInterval(drivePoll.current);
          setDriveMsg(s.error);
          return;
        }
        if (!s.connected) return;
        clearInterval(drivePoll.current);
        setDriveMsg("Loading your data...");
        try {
          await api.post("/api/sync/setup/pull", {
            setup_token: form.setup_token.trim(),
          });
          window.location.reload();
        } catch (e) {
          const d = e.response?.data?.detail;
          setDriveMsg(typeof d === "string" ? d : "Could not load the data.");
        }
      }, 2500);
    } catch (err) {
      setDriveMsg(await apiErrorMessage(err, "Could not start Google sign-in."));
    }
  }

  async function submit(e) {
    e.preventDefault();
    setError("");

    if (form.password.length < 8) {
      return setError("Password must be at least 8 characters.");
    }

    if (form.password !== form.confirm) {
      return setError("Passwords do not match.");
    }

    setSaving(true);

    try {
      const res = await api.post("/api/setup/admin", {
        setup_token: form.setup_token.trim(),
        full_name: form.full_name.trim(),
        email: form.email.trim(),
        password: form.password,
      });
      setRecoveryKey(res.data.recovery_key);
    } catch (err) {
      setError(await apiErrorMessage(err, "Could not create the account. Please check the details."));
    } finally {
      setSaving(false);
    }
  }

  if (recoveryKey) {
    return (
      <div className="setup-page" style={{ gridTemplateColumns: "1fr" }}>
        <main className="setup-main">
          <div className="setup-card" style={{ textAlign: "center" }}>
            <h2>Save your recovery key</h2>
            <p className="setup-sub">
              If you forget your password and have no internet, this key is the only way back in.
              Write it down and keep it safe. It is shown only once.
            </p>
            <div style={{ fontFamily: "monospace", fontSize: 24, letterSpacing: 2, padding: 16,
                          background: "#f1f5f9", borderRadius: 12, marginBottom: 16 }}>
              {recoveryKey}
            </div>
            <button className="setup-btn" onClick={onDone}>I have saved it, continue</button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="setup-page">

<aside className="setup-brand">
  <div className="setup-brand-top">
    <div className="setup-logo">{branding.logo ? <img src={branding.logo} alt="" /> : branding.name.charAt(0).toUpperCase()}</div>
    <div className="setup-brand-name">
      <strong>{branding.name}</strong>
      <small>{branding.tagline}</small>
    </div>
  </div>

  <div className="setup-brand-message">
    <h1>Every client and every GST deadline in one place.</h1>
    <ul className="setup-brand-points">
      <li>
        <Users size={18} />
        <span>Client and auditor records</span>
      </li>
      <li>
        <CalendarDays size={18} />
        <span>Filing status and due dates</span>
      </li>
      <li>
        <ShieldCheck size={18} />
        <span>Secure, role-based access</span>
      </li>
    </ul>
  </div>

  <small className="setup-foot">Authorised staff only.</small>
</aside>


      <main className="setup-main">
        <form className="setup-card" onSubmit={submit}>
          <div className="setup-icon">
            <UserPlus size={22} />
          </div>

          <h2>Create administrator account</h2>
          <p className="setup-sub">
            This is a one-time setup. You will use these details to sign in
            and to add your staff.
          </p>

          {!isLocalSetup ? (
            <label className="sf">
              <span>Setup token</span>
              <input
                value={form.setup_token}
                onChange={(e) => set("setup_token", e.target.value)}
                placeholder="Enter the token shown on this laptop"
                autoComplete="off"
                required
              />
              {setupTokenPath && <small>Find the setup token in {setupTokenPath}.</small>}
            </label>
          ) : (
            <p className="setup-note">First-time setup on this device. Create the admin account and save the recovery key shown next.</p>
          )}

          <label className="sf">
            <span>Full name</span>
            <input
              value={form.full_name}
              onChange={(e) => set("full_name", e.target.value)}
              placeholder="e.g. Ramesh Kumar"
              autoFocus
              required
            />
          </label>

          <label className="sf">
            <span>Email address</span>
            <input
              type="email"
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
              placeholder="you@example.com"
              autoComplete="username"
              required
            />
            <small>You will sign in with this email.</small>
          </label>

          <label className="sf">
            <span>Password</span>
            <div className="sf-pw">
              <input
                type={show ? "text" : "password"}
                value={form.password}
                onChange={(e) => set("password", e.target.value)}
                placeholder="At least 8 characters"
                autoComplete="new-password"
                required
              />
              <button
                type="button"
                className="sf-eye"
                onClick={() => setShow(!show)}
                aria-label={show ? "Hide password" : "Show password"}
              >
                {show ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            {form.password && (
              <div className="meter">
                <div className="meter-bars">
                  {[1, 2, 3, 4].map((i) => (
                    <i
                      key={i}
                      className={i <= score ? `on s${score}` : ""}
                    />
                  ))}
                </div>
                <small>{LABELS[score]}</small>
              </div>
            )}
          </label>

          <label className="sf">
            <span>Confirm password</span>
            <div className="sf-pw">
              <input
                type={show ? "text" : "password"}
                value={form.confirm}
                onChange={(e) => set("confirm", e.target.value)}
                placeholder="Re-enter the password"
                autoComplete="new-password"
                required
              />
              {matches && <Check size={18} className="sf-ok" />}
            </div>
          </label>

          {error && (
            <div className="setup-error" role="alert">
              <AlertCircle size={16} />
              {error}
            </div>
          )}

          <button className="setup-btn" disabled={saving}>
            {saving ? "Creating account..." : "Create account and continue"}
          </button>
          {driveConfigured === false && (
            <>
              <p className="setup-note" style={{ marginTop: 4 }}>
                This laptop doesn&apos;t have Google sign-in set up yet. Paste the same Client ID and Secret you used on your first laptop (Settings → Google sign-in setup there, or Google Cloud Console), save, then restore below.
              </p>
              <label className="sf">
                <span>Google Client ID</span>
                <input value={gClientId} onChange={(e) => setGClientId(e.target.value)} placeholder="xxxx.apps.googleusercontent.com" autoComplete="off" />
              </label>
              <label className="sf">
                <span>Google Client Secret</span>
                <input type="password" value={gClientSecret} onChange={(e) => setGClientSecret(e.target.value)} placeholder="Paste the client secret" autoComplete="off" />
              </label>
              <button type="button" className="secondary-btn" style={{ width: "100%", marginBottom: 10 }} disabled={savingConfig} onClick={saveGoogleConfig}>
                {savingConfig ? "Saving..." : "Save Google credentials on this laptop"}
              </button>
            </>
          )}
          <button type="button" className="secondary-btn" style={{ width: "100%", marginTop: 10 }} onClick={restoreFromDrive}>
            Already used this app? Restore from Google Drive
          </button>
          <p className="setup-note">Restore loads your business data and, if account sharing was on, your sign-in accounts too — so you can sign in here with the same email and password.</p>
          {driveMsg && <p className="setup-note">{driveMsg}</p>}
          {driveUrl && (
            <p className="setup-note">
              <a href={driveUrl} target="_blank" rel="noreferrer">Open Google sign-in manually</a>
            </p>
          )}
        </form>
      </main>
    </div>
  );
}