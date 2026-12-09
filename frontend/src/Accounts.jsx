import { useCallback, useEffect, useState } from "react";
import { IndianRupee, TrendingUp, TrendingDown, Wallet, Plus, Pencil, Trash2, X, RefreshCw, CheckCircle2, AlertCircle } from "lucide-react";
import api from "./api";
import { useConfirm } from "./confirmContext";

const CATEGORIES = ["Auditor fee", "Rent", "Salary", "Utilities", "Software", "Office supplies", "Travel", "Tax/Govt", "Marketing", "Maintenance", "Other"];
const METHODS = ["Cash", "UPI", "Bank transfer", "Cheque", "Card", "Other"];
const empty = { category: "Other", description: "", amount: "", expense_date: new Date().toLocaleDateString("en-CA"), method: "Cash", auditor_id: "", reference: "", notes: "" };
const inr = (n) => `INR ${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmt = (d) => d ? new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

export default function Accounts() {
  const askConfirm = useConfirm();
  const [summary, setSummary] = useState(null);
  const [expenses, setExpenses] = useState([]);
  const [auditors, setAuditors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);
  const [editId, setEditId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const [filters, setFilters] = useState({ from_date: "", to_date: "", category: "" });

  const notify = useCallback((type, message) => { setToast({ type, message }); setTimeout(() => setToast(null), 3500); }, []);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = {};
      if (filters.from_date) params.from_date = filters.from_date;
      if (filters.to_date) params.to_date = filters.to_date;
      const expenseParams = { ...params };
      if (filters.category) expenseParams.category = filters.category;
      const [s, e, a] = await Promise.all([api.get("/api/accounts/summary", { params }), api.get("/api/accounts/expenses", { params: expenseParams }), api.get("/api/auditors/")]);
      setSummary(s.data); setExpenses(e.data); setAuditors(a.data);
    } catch { notify("error", "Could not load income/expense data."); }
    finally { setLoading(false); }
  }, [filters, notify]);
  useEffect(() => { load(); }, [load]);

  function openNew() { setEditId(null); setForm(empty); }
  function openEdit(row) {
    setEditId(row.id);
    setForm({ category: row.category || "Other", description: row.description || "", amount: String(row.amount ?? ""), expense_date: row.expense_date || "", method: row.method || "Cash", auditor_id: row.auditor_id ? String(row.auditor_id) : "", reference: row.reference || "", notes: row.notes || "" });
  }
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  async function save(e) {
    e.preventDefault(); setSaving(true);
    try {
      const payload = { ...form, amount: Number(form.amount), auditor_id: form.auditor_id ? Number(form.auditor_id) : null, reference: form.reference.trim() || null, notes: form.notes.trim() || null, description: form.description.trim() };
      if (editId) await api.put(`/api/accounts/expenses/${editId}`, payload);
      else await api.post("/api/accounts/expenses", payload);
      notify("success", editId ? "Expense updated." : "Expense added.");
      setForm(null); await load();
    } catch (err) { const d = err.response?.data?.detail; notify("error", typeof d === "string" ? d : "Could not save expense."); }
    finally { setSaving(false); }
  }

  async function remove(row) {
    const ok = await askConfirm({ title: "Delete expense?", message: `${row.description} (${inr(row.amount)}) will be deleted.`, confirmLabel: "Delete" });
    if (!ok) return;
    try { await api.delete(`/api/accounts/expenses/${row.id}`); notify("success", "Expense deleted."); load(); }
    catch { notify("error", "Could not delete expense."); }
  }

  const cards = [
    { label: "Income (received)", value: inr(summary?.income_total), note: `${summary?.income_count || 0} client payment(s)`, icon: TrendingUp, tone: "green", card: "c-green" },
    { label: "Expenses", value: inr(summary?.expense_total), note: `${summary?.expense_count || 0} expense(s)`, icon: TrendingDown, tone: "orange", card: "c-gold" },
    { label: "Net", value: inr(summary?.net_total), note: (summary?.net_total || 0) >= 0 ? "Profit / surplus" : "Loss / deficit", icon: Wallet, tone: "blue", card: "" },
  ];

  return (
    <div className="page-content">
      <div className="page-actions-bar">
        <button className="primary-btn" onClick={openNew}><Plus size={18} /> Add expense</button>
        <button className="icon-btn" onClick={load} title="Refresh"><RefreshCw size={18} /></button>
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
        <div className="panel-heading">
          <div><h2>Income & expense summary</h2><p>Income is calculated from client fees actually received. Expenses include auditor fees and other costs.</p></div>
        </div>
        <div className="toolbar">
          <label>From <input type="date" value={filters.from_date} onChange={(e) => setFilters({ ...filters, from_date: e.target.value })} /></label>
          <label>To <input type="date" value={filters.to_date} onChange={(e) => setFilters({ ...filters, to_date: e.target.value })} /></label>
          <label>Category
            <select value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
              <option value="">All categories</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
        <div className="detail-grid" style={{ marginBottom: 16 }}>
          <div><strong>Expense by category</strong>
            {(summary?.expense_by_category || []).length === 0 ? <p className="muted">No expenses in this period.</p> : (
              <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
                {summary.expense_by_category.map((r) => <li key={r.category}>{r.category}: {inr(r.amount)}</li>)}
              </ul>
            )}
          </div>
          <div><strong>Recent income (client fees received)</strong>
            {(summary?.recent_income || []).length === 0 ? <p className="muted">No received client payments yet.</p> : (
              <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
                {summary.recent_income.map((r) => <li key={r.id}>{fmt(r.paid_date)} — {r.client_name}: {inr(r.amount)} ({r.purpose})</li>)}
              </ul>
            )}
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading"><div><h2>Expenses</h2><p>Track auditor fees, rent, salary, software, taxes and any other expense.</p></div></div>
        {expenses.length === 0 ? (
          <div className="empty-state"><div className="empty-icon"><IndianRupee size={26} /></div><h3>No expenses yet</h3><p>Add auditor payments or other business expenses.</p><button className="primary-btn" onClick={openNew}><Plus size={18} /> Add expense</button></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Auditor</th><th>Method</th><th>Amount</th><th>Actions</th></tr></thead>
            <tbody>
              {expenses.map((row) => (
                <tr key={row.id}>
                  <td>{fmt(row.expense_date)}</td>
                  <td><span className="chip chip-blue">{row.category}</span></td>
                  <td><strong>{row.description}</strong>{row.reference ? <div className="muted">Ref: {row.reference}</div> : null}{row.notes ? <div className="muted">{row.notes}</div> : null}</td>
                  <td>{row.auditor_name || "—"}</td>
                  <td>{row.method}</td>
                  <td className="money">{inr(row.amount)}</td>
                  <td><div className="row-actions">
                    <button className="icon-btn sm" title="Edit" onClick={() => openEdit(row)}><Pencil size={15} /></button>
                    <button className="icon-btn sm danger" title="Delete" onClick={() => remove(row)}><Trash2 size={15} /></button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>

      {form && (
        <div className="modal-backdrop" onClick={() => setForm(null)}>
          <section className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-heading"><div><h2>{editId ? "Edit expense" : "Add expense"}</h2><p>Record any business expense, including auditor fees.</p></div><button className="icon-btn" onClick={() => setForm(null)}><X /></button></div>
            <form onSubmit={save}>
              <div className="form-grid">
                <label>Category
                  <select value={form.category} onChange={(e) => set("category", e.target.value)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
                </label>
                <label>Amount (INR) * <input required type="number" min="0.01" step="0.01" value={form.amount} onChange={(e) => set("amount", e.target.value)} /></label>
                <label className="full-width">Description * <input required value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="e.g. Auditor monthly fee / Office rent / Software subscription" /></label>
                <label>Date * <input required type="date" value={form.expense_date} onChange={(e) => set("expense_date", e.target.value)} /></label>
                <label>Method <select value={form.method} onChange={(e) => set("method", e.target.value)}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select></label>
                <label>Auditor (optional)
                  <select value={form.auditor_id} onChange={(e) => { set("auditor_id", e.target.value); if (e.target.value && form.category === "Other") set("category", "Auditor fee"); }}>
                    <option value="">No auditor</option>
                    {auditors.map((a) => <option key={a.id} value={a.id}>{a.name}{a.firm_name ? ` (${a.firm_name})` : ""}</option>)}
                  </select>
                </label>
                <label>Reference <input value={form.reference} onChange={(e) => set("reference", e.target.value)} placeholder="Bill/UTR/cheque no." /></label>
                <label className="full-width">Notes <textarea rows="2" value={form.notes} onChange={(e) => set("notes", e.target.value)} /></label>
              </div>
              <div className="modal-actions">
                <button type="button" className="secondary-btn" onClick={() => setForm(null)}>Cancel</button>
                <button type="submit" className="primary-btn" disabled={saving}>{saving ? "Saving..." : "Save expense"}</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {toast && <div className={`toast ${toast.type}`} role="status">{toast.type === "success" ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}{toast.message}</div>}
    </div>
  );
}
