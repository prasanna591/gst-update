import { useEffect, useState } from "react";
import {
  Users, RefreshCw, AlertCircle, KeyRound, X, CheckCircle2, Search,
  ShieldCheck, UserCheck, UserX, Ban, RotateCcw, Plus,
} from "lucide-react";
import api from "./api";
import DetailCard from "./DetailCard";
import { FEATURES, describeFeatures } from "./features";
import { useAuth } from "./authContext";

function FeatureChecklist({ value, onChange }) {
  const all = value === null || value === undefined;
  const selected = all ? FEATURES.map(([key]) => key) : value;
  function toggle(key, checked) {
    const next = checked ? [...selected, key] : selected.filter((k) => k !== key);
    onChange(next.length === FEATURES.length ? null : next);
  }
  return (
    <div className="feat-box">
      <label className="feat-all">
        <input
          type="checkbox"
          checked={all}
          onChange={(e) => onChange(e.target.checked ? null : FEATURES.map(([key]) => key))}
        />
        All features
      </label>
      <div className="feat-grid">
        {FEATURES.map(([key, label]) => (
          <label key={key}>
            <input type="checkbox" checked={selected.includes(key)} onChange={(e) => toggle(key, e.target.checked)} />
            {label}
          </label>
        ))}
      </div>
      <small className="muted">Untick areas this staff member should not use. Changes apply on their next sign-in and sync to your other laptops.</small>
    </div>
  );
}

export default function UsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState(null);
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState(null);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [newUser, setNewUser] = useState({ full_name: "", email: "", password: "", role: "Staff", features: null });
  const [createError, setCreateError] = useState("");
  const [featTarget, setFeatTarget] = useState(null);
  const [featValue, setFeatValue] = useState(null);
  const [detail, setDetail] = useState(null);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const r = await api.get("/api/users/");
      setUsers(r.data);
    } catch (err) {
      setError(err.response?.data?.detail || "Could not load users.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load(); }, []);

  function notify(type, message) {
    setToast({ type, message });
    setTimeout(() => setToast(null), 3500);
  }

  async function submitReset(e) {
    e.preventDefault();
    if (pw.length < 8) return setModalError("Password must be at least 8 characters.");
    setBusy(true);
    setModalError("");
    try {
      await api.post(`/api/auth/admin-reset/${target.id}`, { new_password: pw });
      notify("success", `Password changed for ${target.full_name}.`);
      setTarget(null);
    } catch (err) {
      const d = err.response?.data?.detail;
      setModalError(typeof d === "string" ? d : "Could not change the password.");
    } finally {
      setBusy(false);
    }
  }

  async function submitCreate(e) {
    e.preventDefault();
    setCreateError("");
    if (newUser.password.length < 8) {
      return setCreateError("Password must be at least 8 characters.");
    }
    setBusy(true);
    try {
      await api.post("/api/users/", {
        full_name: newUser.full_name.trim(),
        email: newUser.email.trim(),
        password: newUser.password,
        role: newUser.role,
        features: newUser.role === "Staff" ? newUser.features : null,
      });
      notify("success", `${newUser.full_name.trim()} can now sign in.`);
      setAddOpen(false);
      setNewUser({ full_name: "", email: "", password: "", role: "Staff", features: null });
      await load();
    } catch (err) {
      const d = err.response?.data?.detail;
      setCreateError(typeof d === "string" ? d : "Could not create this user.");
    } finally {
      setBusy(false);
    }
  }

  async function saveFeatures(e) {
    e.preventDefault();
    if (!featTarget) return;
    setBusy(true);
    setModalError("");
    try {
      await api.put(`/api/users/${featTarget.id}`, {
        full_name: featTarget.full_name,
        role: featTarget.role,
        is_active: featTarget.is_active,
        features: featValue,
      });
      notify("success", `Features updated for ${featTarget.full_name}.`);
      setFeatTarget(null);
      await load();
    } catch (err) {
      const d = err.response?.data?.detail;
      setModalError(typeof d === "string" ? d : "Could not update features.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(u) {
    try {
      await api.put(`/api/users/${u.id}`, { full_name: u.full_name, role: u.role, is_active: !u.is_active });
      notify("success", `${u.full_name} ${u.is_active ? "disabled" : "enabled"}.`);
      await load();
    } catch (err) {
      const d = err.response?.data?.detail;
      notify("error", typeof d === "string" ? d : "Could not update this user.");
    }
  }

  const admins = users.filter((u) => u.role === "Admin").length;
  const disabled = users.filter((u) => !u.is_active).length;
  const q = search.toLowerCase();
  const shown = users.filter((u) => [u.full_name, u.email].some((v) => (v || "").toLowerCase().includes(q)));

  const cards = [
    { label: "Total users", value: users.length, note: "All accounts", icon: Users, tone: "blue", card: "" },
    { label: "Admins", value: admins, note: "Full access", icon: ShieldCheck, tone: "violet", card: "c-violet" },
    { label: "Staff", value: users.length - admins, note: "Limited by features", icon: UserCheck, tone: "green", card: "c-green" },
    { label: "Disabled", value: disabled, note: "Cannot sign in", icon: UserX, tone: "orange", card: "c-gold" },
  ];

  return (
    <div className="page-content">
      <div className="page-actions-bar">
        <button className="primary-btn" onClick={() => { setAddOpen(true); setCreateError(""); }}>
          <Plus size={18} /> Add user
        </button>
      </div>

      <section className="stats-grid">
        {cards.map(({ label, value, note, icon: Icon, tone, card }) => (
          <article className={`stat-card ${card}`} key={label}>
            <div className="stat-top"><span>{label}</span><div className={`stat-icon ${tone}`}><Icon /></div></div>
            <strong>{loading ? "…" : value}</strong>
            <small>{note}</small>
          </article>
        ))}
      </section>

      <section className="panel">
        <div className="panel-tools">
          <div className="search-box">
            <Search size={18} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or email..." />
          </div>
          <button className="icon-btn" onClick={load} title="Refresh"><RefreshCw size={18} /></button>
        </div>

        {loading ? <p className="task-empty">Loading users...</p>
          : error ? <p role="alert"><AlertCircle size={17} /> {error}</p>
          : shown.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon"><Users size={26} /></div>
              <h3>No matching users</h3><p>Try a different name or email.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>User</th><th>Role</th><th>Access</th><th>Status</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  {shown.map((u) => {
                    const mine = u.id === me?.id;
                    return (
                      <tr
                        key={u.id}
                        className="clickable-row"
                        onClick={() => setDetail({
                          title: u.full_name || "—",
                          subtitle: u.email || "—",
                          rows: [
                            ["Email", u.email],
                            ["Role", u.role || "—"],
                            ["Status", u.is_active ? "Active" : "Disabled"],
                            ["Features", describeFeatures(u)],
                            ["Account ID", u.id],
                            ["Current user", mine ? "Yes" : "No"],
                          ],
                        })}
                      >
                        <td>
                          <div className="person">
                            <div className={`avatar av-${u.id % 5}`}>{(u.full_name || "?").charAt(0).toUpperCase()}</div>
                            <div>
                              <strong>{u.full_name}{mine && <span className="you-tag">You</span>}</strong>
                              <small>{u.email}</small>
                            </div>
                          </div>
                        </td>
                        <td><span className={`pill ${u.role === "Admin" ? "pill-admin" : "pill-staff"}`}>{u.role}</span></td>
                        <td><span className="muted" title={describeFeatures(u)}>{u.role === "Admin" ? "Full access" : !u.features ? "All features" : u.features.length === 0 ? "No features" : `${u.features.length} feature${u.features.length === 1 ? "" : "s"}`}</span></td>
                        <td><span className={`badge ${u.is_active ? "badge-active" : "badge-inactive"}`}>{u.is_active ? "Active" : "Disabled"}</span></td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div className="row-actions">
                            {u.role === "Staff" && (
                              <button className="text-btn" onClick={() => { setFeatTarget(u); setFeatValue(u.features ?? null); setModalError(""); }}>
                                <ShieldCheck size={14} /> Features
                              </button>
                            )}
                            <button className="text-btn" onClick={() => { setTarget(u); setPw(""); setModalError(""); }}>
                              <KeyRound size={14} /> Reset password
                            </button>
                            {!mine && (
                              <button className={`text-btn ${u.is_active ? "danger" : "good"}`} onClick={() => toggleActive(u)}>
                                {u.is_active ? <><Ban size={14} /> Disable</> : <><RotateCcw size={14} /> Enable</>}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        <p className="table-footer">Showing {shown.length} of {users.length} users</p>
      </section>

      {target && (
        <div className="modal-backdrop" onClick={() => setTarget(null)}>
          <section className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-heading">
              <div>
                <h2>Reset password</h2>
                <p>Set a new password for {target.full_name} ({target.email}).</p>
              </div>
              <button className="icon-btn" onClick={() => setTarget(null)} title="Close"><X /></button>
            </div>
            <form onSubmit={submitReset}>
              <div className="form-grid">
                <label className="full-width">
                  New password (min 8 characters)
                  <input type="text" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus autoComplete="off" />
                </label>
              </div>
              {modalError && <p role="alert" style={{ color: "#b91c1c" }}>{modalError}</p>}
              <div className="modal-actions">
                <button type="button" className="secondary-btn" onClick={() => setTarget(null)}>Cancel</button>
                <button type="submit" className="primary-btn" disabled={busy}>{busy ? "Saving..." : "Change password"}</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {addOpen && (
        <div className="modal-backdrop" onClick={() => setAddOpen(false)}>
          <section className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-heading">
              <div>
                <h2>Add user</h2>
                <p>Create a sign-in account for a team member.</p>
              </div>
              <button className="icon-btn" onClick={() => setAddOpen(false)} title="Close"><X /></button>
            </div>
            <form onSubmit={submitCreate}>
              <div className="form-grid">
                <label className="full-width">
                  Full name
                  <input required value={newUser.full_name}
                    onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })} />
                </label>
                <label className="full-width">
                  Email
                  <input type="email" required value={newUser.email}
                    onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} />
                </label>
                <label>
                  Role
                  <select value={newUser.role}
                    onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}>
                    <option value="Staff">Staff (employee)</option>
                    <option value="Admin">Admin</option>
                  </select>
                </label>
                <label>
                  Password
                  <input type="text" required autoComplete="new-password" value={newUser.password}
                    onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} />
                </label>
                {newUser.role === "Staff" && (
                  <div className="full-width">
                    <span className="feat-title">Staff features</span>
                    <FeatureChecklist value={newUser.features} onChange={(v) => setNewUser({ ...newUser, features: v })} />
                  </div>
                )}
              </div>
              {createError && <p role="alert" style={{ color: "#b91c1c" }}>{createError}</p>}
              <div className="modal-actions">
                <button type="button" className="secondary-btn" onClick={() => setAddOpen(false)}>Cancel</button>
                <button type="submit" className="primary-btn" disabled={busy}>{busy ? "Creating..." : "Create user"}</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {featTarget && (
        <div className="modal-backdrop" onClick={() => setFeatTarget(null)}>
          <section className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-heading">
              <div>
                <h2>Staff features</h2>
                <p>Choose which areas {featTarget.full_name} can use. Takes effect on their next sign-in and syncs to your other laptops.</p>
              </div>
              <button className="icon-btn" onClick={() => setFeatTarget(null)} title="Close"><X /></button>
            </div>
            <form onSubmit={saveFeatures}>
              <FeatureChecklist value={featValue} onChange={setFeatValue} />
              {modalError && <p role="alert" style={{ color: "#b91c1c" }}>{modalError}</p>}
              <div className="modal-actions">
                <button type="button" className="secondary-btn" onClick={() => setFeatTarget(null)}>Cancel</button>
                <button type="submit" className="primary-btn" disabled={busy}>{busy ? "Saving..." : "Save features"}</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {toast && (
        <div className={`toast ${toast.type}`} role="status">
          {toast.type === "success" ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
          {toast.message}
        </div>
      )}

      <DetailCard detail={detail} onClose={() => setDetail(null)} />
    </div>
  );
}