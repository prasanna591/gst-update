import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { IndianRupee, TrendingUp, TrendingDown, Wallet, Plus, Pencil, Trash2, X, RefreshCw, CheckCircle2, AlertCircle, Download, BarChart3, Search } from "lucide-react";
import api from "./api";
import { downloadXlsx } from "./excel";
import { useConfirm } from "./confirmContext";

const CATEGORIES = ["Auditor fee", "Rent", "Salary", "Utilities", "Software", "Office supplies", "Travel", "Tax/Govt", "Marketing", "Maintenance", "Other"];
const METHODS = ["Cash", "UPI", "Bank transfer", "Cheque", "Card", "Other"];
const empty = { category: "Other", description: "", amount: "", expense_date: new Date().toLocaleDateString("en-CA"), method: "Cash", auditor_id: "", reference: "", notes: "" };
const inr = (n) => `INR ${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmt = (d) => d ? new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const iso = (d) => d.toLocaleDateString("en-CA");
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const startOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);

const PRESETS = [
  ["thisMonth", "This month"],
  ["lastMonth", "Last month"],
  ["thisQuarter", "This quarter"],
  ["lastQuarter", "Last quarter"],
  ["thisFY", "This financial year"],
  ["lastFY", "Last financial year"],
  ["all", "All time"],
  ["custom", "Custom"],
];

function presetRange(preset) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  switch (preset) {
    case "thisMonth":
      return { from: iso(startOfMonth(today)), to: iso(today) };
    case "lastMonth": {
      const s = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      return { from: iso(s), to: iso(addDays(startOfMonth(today), -1)) };
    }
    case "thisQuarter": {
      const q = Math.floor(today.getMonth() / 3) * 3;
      return { from: iso(new Date(today.getFullYear(), q, 1)), to: iso(today) };
    }
    case "lastQuarter": {
      const q = Math.floor(today.getMonth() / 3) * 3;
      const s = new Date(today.getFullYear(), q - 3, 1);
      const e = new Date(today.getFullYear(), q, 1);
      return { from: iso(s), to: iso(addDays(e, -1)) };
    }
    case "thisFY": {
      const fy = today.getMonth() >= 3 ? new Date(today.getFullYear(), 3, 1) : new Date(today.getFullYear() - 1, 3, 1);
      return { from: iso(fy), to: iso(today) };
    }
    case "lastFY": {
      const fy = today.getMonth() >= 3 ? new Date(today.getFullYear() - 1, 3, 1) : new Date(today.getFullYear() - 2, 3, 1);
      return { from: iso(fy), to: iso(new Date(fy.getFullYear() + 1, 3, 0)) };
    }
    default:
      return { from: "", to: "" };
  }
}

function prevRange(from, to, preset) {
  if (!from || !to) return null;
  const f = new Date(from + "T00:00:00");
  const t = new Date(to + "T00:00:00");
  if (preset === "thisFY" || preset === "lastFY") {
    return {
      from: iso(new Date(f.getFullYear() - 1, f.getMonth(), f.getDate())),
      to: iso(new Date(t.getFullYear() - 1, t.getMonth(), t.getDate())),
    };
  }
  const len = Math.round((t - f) / 86400000) + 1;
  const prevTo = addDays(f, -1);
  return { from: iso(addDays(prevTo, -(len - 1))), to: iso(prevTo) };
}

function DeltaChip({ current, previous, invert = false }) {
  if (previous === null || previous === undefined || !previous) return null;
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  if (Math.abs(pct) < 0.5) return <span className="delta-chip flat">±0% vs previous</span>;
  const good = invert ? pct < 0 : pct > 0;
  return (
    <span className={`delta-chip ${good ? "good" : "bad"}`} title="Compared with the previous equivalent period">
      {pct > 0 ? "▲" : "▼"} {Math.abs(pct).toFixed(0)}% vs previous
    </span>
  );
}

export default function Accounts() {
  const askConfirm = useConfirm();
  const navigate = useNavigate();
  const [summary, setSummary] = useState(null);
  const [prevSummary, setPrevSummary] = useState(null);
  const [expenses, setExpenses] = useState([]);
  const [fees, setFees] = useState([]);
  const [auditors, setAuditors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);
  const [editId, setEditId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const [preset, setPreset] = useState("thisMonth");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState(() => ({ ...presetRange("thisMonth"), category: "" }));

  const notify = useCallback((type, message) => { setToast({ type, message }); setTimeout(() => setToast(null), 3500); }, []);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = {};
      if (filters.from_date) params.from_date = filters.from_date;
      if (filters.to_date) params.to_date = filters.to_date;
      const expenseParams = { ...params };
      if (filters.category) expenseParams.category = filters.category;
      const prev = prevRange(filters.from_date, filters.to_date, preset);
      const calls = [
        api.get("/api/accounts/summary", { params }),
        api.get("/api/accounts/expenses", { params: expenseParams }),
        api.get("/api/auditors/"),
        api.get("/api/fees/"),
      ];
      if (prev) calls.push(api.get("/api/accounts/summary", { params: { from_date: prev.from, to_date: prev.to } }));
      const [s, e, a, f, p] = await Promise.all(calls);
      setSummary(s.data); setExpenses(e.data); setAuditors(a.data); setFees(f.data || []);
      setPrevSummary(p?.data || null);
    } catch { notify("error", "Could not load income/expense data."); }
    finally { setLoading(false); }
  }, [filters, preset, notify]);
  useEffect(() => { load(); }, [load]);

  function applyPreset(next) {
    setPreset(next);
    if (next !== "custom") {
      const r = presetRange(next);
      setFilters((cur) => ({ ...cur, ...r }));
    }
  }
  function setDate(key, value) {
    setPreset("custom");
    setFilters((cur) => ({ ...cur, [key]: value }));
  }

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

  const paidInPeriod = useMemo(
    () => (fees || [])
      .filter((f) => Number(f.paid_amount || 0) > 0 && f.paid_date
        && (!filters.from_date || f.paid_date >= filters.from_date)
        && (!filters.to_date || f.paid_date <= filters.to_date))
      .sort((a, b) => b.paid_date.localeCompare(a.paid_date) || b.id - a.id),
    [fees, filters.from_date, filters.to_date],
  );

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return expenses;
    return expenses.filter((e) => [e.description, e.reference, e.category, e.auditor_name, e.notes]
      .some((v) => String(v || "").toLowerCase().includes(q)));
  }, [expenses, search]);
  const filteredExpenseTotal = filteredExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);

  function downloadCsv() {
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [["Type", "Date", "Category / Client", "Description", "Method", "Amount"].map(esc).join(",")];
    paidInPeriod.forEach((f) => lines.push(["Income", f.paid_date, f.client_name || "", f.purpose || "", "", f.paid_amount].map(esc).join(",")));
    filteredExpenses.forEach((e) => lines.push(["Expense", e.expense_date || "", e.category, e.description, e.method, e.amount].map(esc).join(",")));
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `income-expenses-${filters.from_date || "all"}-to-${filters.to_date || "all"}.csv`;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    try { anchor.click(); } finally { anchor.remove(); URL.revokeObjectURL(url); }
  }

  function downloadExcel() {
    const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
    downloadXlsx(`income-expenses-${filters.from_date || "all"}-to-${filters.to_date || "all"}.xlsx`, [
      {
        name: "Summary",
        rows: [
          ["Income & Expense"],
          ["Period", presetLabel],
          ["From", filters.from_date || "All"],
          ["To", filters.to_date || "All"],
          [],
          ["Income received", round2(income)],
          ["Expenses", round2(expenseTotal)],
          ["Net", round2(net)],
          ["Savings margin", margin === null ? "" : `${margin.toFixed(1)}%`],
          [],
          ["Monthly trend (last 12 months)"],
          ["Month", "Income", "Expenses", "Net"],
          ...monthly.map((m) => [m.label, round2(m.income), round2(m.expenses), round2(Number(m.income || 0) - Number(m.expenses || 0))]),
        ],
      },
      {
        name: "Income",
        rows: [
          ["Date", "Client", "Purpose", "Amount received"],
          ...paidInPeriod.map((f) => [f.paid_date || "", f.client_name || "", f.purpose || "", round2(f.paid_amount)]),
        ],
      },
      {
        name: "Expenses",
        rows: [
          ["Date", "Category", "Description", "Auditor", "Method", "Reference", "Amount"],
          ...filteredExpenses.map((e) => [e.expense_date || "", e.category || "", e.description || "", e.auditor_name || "", e.method || "", e.reference || "", round2(e.amount)]),
        ],
      },
    ]);
  }

  const presetLabel = PRESETS.find(([value]) => value === preset)?.[1] || "Custom";
  const income = summary?.income_total || 0;
  const expenseTotal = summary?.expense_total || 0;
  const net = summary?.net_total || 0;
  const margin = income > 0 ? (net / income) * 100 : null;

  const cards = [
    { label: "Income received", value: inr(income), note: `${summary?.income_count || 0} client payment(s)`, icon: TrendingUp, tone: "green", card: "c-green", delta: <DeltaChip current={income} previous={prevSummary?.income_total} /> },
    { label: "Expenses", value: inr(expenseTotal), note: `${summary?.expense_count || 0} expense(s)`, icon: TrendingDown, tone: "orange", card: "c-gold", delta: <DeltaChip current={expenseTotal} previous={prevSummary?.expense_total} invert /> },
    { label: "Net", value: inr(net), note: net >= 0 ? "Profit / surplus" : "Loss / deficit", icon: Wallet, tone: "blue", card: "", delta: <DeltaChip current={net} previous={prevSummary?.net_total} /> },
    { label: "Savings margin", value: margin === null ? "—" : `${margin.toFixed(1)}%`, note: "Net ÷ income received", icon: IndianRupee, tone: "violet", card: "c-violet", delta: null },
  ];

  const monthly = summary?.monthly || [];
  const trendMax = Math.max(0, ...monthly.flatMap((m) => [Number(m.income || 0), Number(m.expenses || 0)]));
  const trendEmpty = monthly.every((m) => !Number(m.income || 0) && !Number(m.expenses || 0));
  const categories = summary?.expense_by_category || [];
  const topClients = summary?.income_by_client || [];

  return (
    <div className="page-content">
      <div className="page-actions-bar">
        <button className="secondary-btn" onClick={() => navigate("/reports", { state: { section: "financial" } })}><BarChart3 size={16} /> Financial report</button>
        <button className="secondary-btn" onClick={downloadCsv} disabled={loading}><Download size={16} /> Download CSV</button>
        <button className="secondary-btn" onClick={downloadExcel} disabled={loading}><Download size={16} /> Download Excel</button>
        <button className="icon-btn" onClick={load} title="Refresh"><RefreshCw size={18} /></button>
        <button className="primary-btn" onClick={openNew}><Plus size={18} /> Add expense</button>
      </div>

      <section className="stats-grid">
        {cards.map(({ label, value, note, icon: Icon, tone, card, delta }) => (
          <article className={`stat-card ${card}`} key={label}>
            <div className="stat-top"><span>{label}</span><div className={`stat-icon ${tone}`}><Icon /></div></div>
            <strong>{loading ? "…" : value}</strong>
            <small>{note} {delta}</small>
          </article>
        ))}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div><h2>Income &amp; expense</h2><p>Income is client fees actually received. Pick a period to compare — amounts below the cards use the same period.</p></div>
        </div>
        <div className="tabs fin-presets" role="tablist" aria-label="Period">
          {PRESETS.map(([value, label]) => (
            <button key={value} role="tab" aria-selected={preset === value} className={preset === value ? "on" : ""} onClick={() => applyPreset(value)}>{label}</button>
          ))}
        </div>
        <div className="toolbar fin-toolbar">
          <label>From <input type="date" value={filters.from_date} onChange={(e) => setDate("from_date", e.target.value)} /></label>
          <label>To <input type="date" value={filters.to_date} onChange={(e) => setDate("to_date", e.target.value)} /></label>
          <label>Expense category
            <select value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
              <option value="">All categories</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <span className="muted fin-period-note">Period: {presetLabel}{filters.from_date ? ` · ${fmt(filters.from_date)} – ${fmt(filters.to_date)}` : ""}</span>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div><h2>Cash-flow trend</h2><p>Money in vs money out, month by month (last 12 months).</p></div>
          <div className="trend-legend">
            <span><i className="lg-income" /> Income</span>
            <span><i className="lg-expense" /> Expenses</span>
          </div>
        </div>
        {trendEmpty && !loading ? (
          <p className="empty-state-inline">No income or expenses in the last 12 months yet.</p>
        ) : (
          <div className="trend-chart" role="img" aria-label="Monthly income and expenses chart">
            {monthly.map((m) => (
              <div className="trend-col" key={m.month} title={`${m.label} — Income ${inr(m.income)} · Expenses ${inr(m.expenses)} · Net ${inr(Number(m.income || 0) - Number(m.expenses || 0))}`}>
                <div className="trend-bars">
                  <div className="trend-bar income" style={{ height: trendMax ? `${Math.max(Number(m.income || 0) > 0 ? 3 : 0, (Number(m.income || 0) / trendMax) * 100)}%` : 0 }} />
                  <div className="trend-bar expense" style={{ height: trendMax ? `${Math.max(Number(m.expenses || 0) > 0 ? 3 : 0, (Number(m.expenses || 0) / trendMax) * 100)}%` : 0 }} />
                </div>
                <span className="trend-month">{m.label.split(" ")[0]} {String(m.label.split(" ")[1] || "").slice(2)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="dash-grid">
        <section className="panel">
          <div className="panel-heading"><div><h2>Where the money goes</h2><p>Expenses by category · {presetLabel.toLowerCase()}.</p></div></div>
          {categories.length === 0 ? (
            <p className="empty-state-inline">No expenses in this period.</p>
          ) : (
            <div className="bar-list">
              {categories.map((r) => (
                <div className="bar-row" key={r.category}>
                  <span className="bar-name" title={r.category}>{r.category}</span>
                  <div className="bar-track"><div className="bar-fill gold" style={{ width: `${categories[0].amount ? Math.max(2, (Number(r.amount || 0) / Number(categories[0].amount)) * 100) : 0}%` }} /></div>
                  <span className="bar-val">{inr(r.amount)}{expenseTotal > 0 && <span className="bar-pct">{((Number(r.amount || 0) / expenseTotal) * 100).toFixed(0)}%</span>}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-heading"><div><h2>Top income clients</h2><p>Fees received by client · {presetLabel.toLowerCase()}.</p></div></div>
          {topClients.length === 0 ? (
            <p className="empty-state-inline">No income received in this period.</p>
          ) : (
            <div className="bar-list">
              {topClients.map((r) => (
                <div className="bar-row" key={r.client_id}>
                  <span className="bar-name" title={r.client_name}>{r.client_name}</span>
                  <div className="bar-track"><div className="bar-fill" style={{ width: `${topClients[0].amount ? Math.max(2, (Number(r.amount || 0) / Number(topClients[0].amount)) * 100) : 0}%` }} /></div>
                  <span className="bar-val">{inr(r.amount)}{income > 0 && <span className="bar-pct">{((Number(r.amount || 0) / income) * 100).toFixed(0)}%</span>}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="panel">
        <div className="panel-heading">
          <div><h2>Recent income</h2><p>Client fee payments received in the selected period.</p></div>
          <span className="muted">{paidInPeriod.length} payment(s) · {inr(paidInPeriod.reduce((s, f) => s + Number(f.paid_amount || 0), 0))}</span>
        </div>
        {paidInPeriod.length === 0 ? (
          <p className="empty-state-inline">No client payments received in this period.</p>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Date</th><th>Client</th><th>Purpose</th><th>Amount received</th></tr></thead>
            <tbody>
              {paidInPeriod.slice(0, 10).map((f) => (
                <tr key={f.id}>
                  <td>{fmt(f.paid_date)}</td>
                  <td><strong>{f.client_name || "—"}</strong></td>
                  <td>{f.purpose || "—"}</td>
                  <td className="money">{inr(f.paid_amount)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        {paidInPeriod.length > 10 && <p className="table-footer">Showing the latest 10 of {paidInPeriod.length} payments.</p>}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div><h2>Expenses</h2><p>Track auditor fees, rent, salary, software, taxes and any other expense.</p></div>
          <div className="search-box">
            <Search size={18} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search description, reference, auditor..." />
          </div>
        </div>
        {expenses.length === 0 ? (
          <div className="empty-state"><div className="empty-icon"><IndianRupee size={26} /></div><h3>No expenses yet</h3><p>Add auditor payments or other business expenses.</p><button className="primary-btn" onClick={openNew}><Plus size={18} /> Add expense</button></div>
        ) : filteredExpenses.length === 0 ? (
          <p className="empty-state-inline">No expenses match your search.</p>
        ) : (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Auditor</th><th>Method</th><th>Amount</th><th>Actions</th></tr></thead>
              <tbody>
                {filteredExpenses.map((row) => (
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
            <p className="table-footer">{filteredExpenses.length} expense(s) shown · Total {inr(filteredExpenseTotal)}</p>
          </>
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
