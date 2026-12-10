import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Plus,
  Pencil,
  Trash2,
  Cake,
  Building2,
  Sparkles,
  AlarmClock,
  Bell,
  MessageCircle,
  CalendarDays,
  CalendarClock,
  CalendarRange,
  Search,
  Copy,
  Check,
  Users,
} from "lucide-react";
import api, { apiErrorMessage } from "./api";
import DetailCard from "./DetailCard";
import Calendar from "./Calendar";
import { Modal, useDirty } from "./ui";
import { useConfirm } from "./confirmContext";

const KINDS = ["Registration", "Company Start", "Anniversary", "Deadline", "Custom"];
const REPEAT_FREQUENCIES = ["None", "Every N days", "Monthly", "Yearly"];
const empty = { title: "", kind: "Registration", event_date: "", repeat_frequency: "Yearly", repeat_interval: 7, client_id: "", notes: "" };
const ICONS = { Birthday: Cake, Registration: Building2, "Company Start": Building2, Anniversary: Sparkles, Festival: Sparkles, Deadline: AlarmClock, Custom: Bell };

const fmt = (s) => new Date(s + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const weekday = (s) => new Date(s + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long" });
const repeatLabel = (i) => {
  const frequency = i.repeat_frequency || (i.repeat_yearly ? "Yearly" : "None");
  if (frequency === "Every N days") return `Every ${i.repeat_interval || 7} days`;
  if (frequency === "Monthly") return "Every month";
  if (frequency === "Yearly") return "Every year";
  return "One time";
};
const wishLabel = (i) => {
  if (i.kind === "Birthday") return "WhatsApp birthday wish";
  if (i.kind === "Festival") return "WhatsApp festival wish";
  if (i.kind === "Company Start") return "WhatsApp company start wish";
  return "WhatsApp wish";
};

// Mirror of the backend wa.me normalization: digits only, Indian 10-digit
// and leading-zero numbers get the 91 country code, 10–15 digits required.
function normalizePhone(phone) {
  if (!phone) return null;
  let digits = String(phone).replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = `91${digits.slice(1)}`;
  else if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}
const digitsOf = (i) => i?.whatsapp_phone || normalizePhone(i?.phone);
const canWish = (i) => Boolean(digitsOf(i));

function applyTemplate(tpl, item, nameOverride) {
  const name = nameOverride ?? item?.client_name ?? "";
  return tpl
    .replaceAll("{{name}}", name)
    .replaceAll("{{festival}}", item?.festival || item?.title || "")
    .replaceAll("{{title}}", item?.title || "");
}
function templateFor(kind, item, nameOverride) {
  try {
    const saved = localStorage.getItem(`waTpl:${kind}`);
    if (saved) return applyTemplate(saved, item, nameOverride);
  } catch { /* storage unavailable */ }
  return null;
}

function when(days) {
  if (days < 0) return { text: `${-days} day${days === -1 ? "" : "s"} ago`, cls: "past" };
  if (days === 0) return { text: "Today", cls: "today" };
  if (days === 1) return { text: "Tomorrow", cls: "soon" };
  if (days <= 7) return { text: `In ${days} days`, cls: "soon" };
  if (days <= 30) return { text: `In ${days} days`, cls: "near" };
  return { text: `In ${days} days`, cls: "far" };
}

export default function ImportantDates({ initialView } = {}) {
  const askConfirm = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedRange = searchParams.get("range");
  const [view, setView] = useState(initialView === "calendar" || searchParams.get("view") === "calendar" ? "calendar" : "list");

  function changeView(next) {
    setView(next);
    setSearchParams(next === "calendar" ? { view: "calendar" } : {}, { replace: true });
  }
  const [items, setItems] = useState([]);
  const [clients, setClients] = useState([]);
  const [tab, setTab] = useState(requestedRange === "14" ? "14" : requestedRange === "all" ? "All" : "30");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState(null);
  const [editId, setEditId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [wish, setWish] = useState(null);
  const [copiedKey, setCopiedKey] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const formDirty = useDirty(form, Boolean(form));
  const wishDirty = useDirty(wish, Boolean(wish));

  const set = (k, v) => setForm((x) => ({ ...x, [k]: v }));

  async function load() {
    try {
      const [d, c] = await Promise.all([api.get("/api/reminders/dates"), api.get("/api/clients/")]);
      setItems(d.data); setClients(c.data); setLoading(false);
    } catch (err) {
      setError(await apiErrorMessage(err, "Could not load dates."));
      setLoading(false);
    }
  }
  useEffect(() => { load(); }, []);

  const todayN = items.filter((i) => i.days === 0).length;
  const weekN = items.filter((i) => i.days >= 0 && i.days <= 7).length;
  const fourteenN = items.filter((i) => i.days >= 0 && i.days <= 14).length;
  const monthN = items.filter((i) => i.days >= 0 && i.days <= 30).length;

  const q = search.toLowerCase();
  const shown = items
    .filter((i) => tab === "All" || (tab === "14" ? i.days >= 0 && i.days <= 14 : i.days >= 0 && i.days <= 30))
    .filter((i) => [i.title, i.kind, i.client_name].some((v) => (v || "").toLowerCase().includes(q)));

  const cards = [
    { label: "Today", value: todayN, note: todayN ? "Needs your attention" : "Nothing today", icon: AlarmClock, tone: "orange", card: "c-gold" },
    { label: "Next 7 days", value: weekN, note: "Coming this week", icon: CalendarClock, tone: "violet", card: "c-violet" },
    { label: "Next 30 days", value: monthN, note: "Coming this month", icon: CalendarRange, tone: "blue", card: "" },
    { label: "All dates", value: items.length, note: "Including birthdays", icon: CalendarDays, tone: "green", card: "c-green" },
  ];

  function openNew() { setEditId(null); setForm(empty); setError(""); }
  function openEdit(i) {
    setEditId(i.id); setError("");
    setForm({ title: i.title, kind: i.kind, event_date: i.event_date,
              repeat_frequency: i.repeat_frequency || (i.repeat_yearly ? "Yearly" : "None"),
              repeat_interval: i.repeat_interval || 7,
              client_id: i.client_id ? String(i.client_id) : "", notes: i.notes || "" });
  }
  async function save(e) {
    e.preventDefault(); setError("");

    const body = { title: form.title.trim(), kind: form.kind, event_date: form.event_date,
                   repeat_frequency: form.repeat_frequency,
                   repeat_interval: form.repeat_frequency === "Every N days" ? Number(form.repeat_interval) : null,
                   client_id: form.client_id ? Number(form.client_id) : null,
                   notes: form.notes.trim() || null };
    try {
      if (editId) await api.put(`/api/reminders/dates/${editId}`, body);
      else await api.post("/api/reminders/dates", body);
      setForm(null); load();
    } catch (err) {
      const d = err.response?.data?.detail;
      setError(typeof d === "string" ? d : "Please check the details.");
    }
  }
  const remove = async (i) => {
    const ok = await askConfirm({
      title: "Delete important date?",
      message: `"${i.title}" will be deleted.`,
      confirmLabel: "Delete",
    });
    if (!ok) return;
    try {
      await api.delete(`/api/reminders/dates/${i.id}`);
      load();
    } catch (err) {
      const d = err.response?.data?.detail;
      setError(typeof d === "string" ? d : "Could not delete this date.");
    }
  };

  function openWish(i) {
    setError("");
    const text = templateFor(i.kind, i) || i.whatsapp_message || "";
    setWish({ item: i, group: null, text, saveTpl: false });
  }

  function openGroupWish(group) {
    setError("");
    const sample = group.clients[0] || {};
    const text = templateFor("Festival", sample, "everyone")
      || `Warm wishes to you and your family on ${group.festival}. May it bring happiness and prosperity.`;
    setWish({ item: null, group, text, saveTpl: false });
  }

  function sendWishNow() {
    if (!wish) return;
    const text = wish.text.trim();
    if (!text) { setError("Please write a wish message first."); return; }
    const kind = wish.group ? "Festival" : wish.item.kind;
    let url;
    if (wish.group) {
      // No number: WhatsApp opens its chat picker so the user can choose a
      // group, broadcast list or individual contact.
      url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    } else {
      const digits = digitsOf(wish.item);
      if (!digits) { setError("Add a valid phone number to this client to send a WhatsApp wish."); return; }
      url = `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
    }
    if (wish.saveTpl) {
      let tpl = text;
      if (!wish.group && wish.item.client_name) tpl = tpl.split(wish.item.client_name).join("{{name}}");
      try { localStorage.setItem(`waTpl:${kind}`, tpl); } catch { /* storage unavailable */ }
    }
    setWish(null);
    window.open(url, "_blank", "noopener,noreferrer");
  }

  async function copyNumbers(group) {
    const numbers = [...new Set(group.clients.map((c) => digitsOf(c)).filter(Boolean))];
    if (!numbers.length) { setError("No valid phone numbers in this group yet."); return; }
    try {
      await navigator.clipboard.writeText(numbers.join(", "));
      setCopiedKey(`${group.festival}|${group.date}`);
      setTimeout(() => setCopiedKey(""), 2000);
    } catch {
      setError("Could not copy numbers automatically — please copy them from each client.");
    }
  }

  // Festivals in the next 7 days, grouped so clients of that religion can be
  // wished together (group chat / broadcast) or one by one.
  const festivalGroups = (() => {
    const map = new Map();
    for (const i of items) {
      if (i.kind !== "Festival" || i.days < 0 || i.days > 7) continue;
      const key = `${i.festival}|${i.date}`;
      if (!map.has(key)) {
        map.set(key, { festival: i.festival, religion: i.religion || "—", date: i.date, days: i.days, clients: [] });
      }
      map.get(key).clients.push(i);
    }
    return [...map.values()].sort((a, b) => a.days - b.days);
  })();

  return (
    <div className="page-content">
      <div className="tabs dates-view-toggle" role="tablist" aria-label="Dates view">
        <button role="tab" aria-selected={view === "list"} className={view === "list" ? "on" : ""} onClick={() => changeView("list")}>List</button>
        <button role="tab" aria-selected={view === "calendar"} className={view === "calendar" ? "on" : ""} onClick={() => changeView("calendar")}>Calendar</button>
      </div>

      {view === "calendar" ? (
        <Calendar />
      ) : (
      <>
      <div className="page-actions-bar">
        <button className="primary-btn" onClick={openNew}><Plus size={18} /> Add date</button>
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

      {festivalGroups.map((group) => (
        <section className="panel festival-panel" key={`${group.festival}|${group.date}`}>
          <div className="festival-head">
            <div className="kind-ico k-festival"><Sparkles size={18} /></div>
            <div>
              <h2>{group.festival} wishes</h2>
              <p>{group.religion} clients · {fmt(group.date)} · {when(group.days).text} · {group.clients.length} client{group.clients.length === 1 ? "" : "s"}</p>
            </div>
            <div className="festival-actions">
              <button className="secondary-btn" onClick={() => copyNumbers(group)}>
                {copiedKey === `${group.festival}|${group.date}` ? <><Check size={15} /> Numbers copied</> : <><Copy size={15} /> Copy numbers</>}
              </button>
              <button className="primary-btn" onClick={() => openGroupWish(group)}>
                <Users size={16} /> Send to WhatsApp group
              </button>
            </div>
          </div>
          <div className="festival-clients">
            {group.clients.map((c) => (
              <span className="festival-chip" key={c.key}>
                {c.client_name}
                <button
                  className="icon-btn sm"
                  title={canWish(c) ? wishLabel(c) : "Client phone number missing or invalid"}
                  onClick={() => openWish(c)}
                  disabled={!canWish(c)}
                  aria-label={`${wishLabel(c)} to ${c.client_name}`}
                >
                  <MessageCircle size={14} />
                </button>
              </span>
            ))}
          </div>
          <p className="muted festival-hint">“Send to WhatsApp group” opens WhatsApp’s chat picker — choose a group or broadcast list there. “Copy numbers” copies all client numbers for a new broadcast list.</p>
        </section>
      ))}

      <section className="panel">
        <div className="panel-tools">
          <div className="tabs">
            <button className={tab === "14" ? "on" : ""} onClick={() => setTab("14")}>Next 14 days ({fourteenN})</button>
            <button className={tab === "30" ? "on" : ""} onClick={() => setTab("30")}>Next 30 days ({monthN})</button>
            <button className={tab === "All" ? "on" : ""} onClick={() => setTab("All")}>All dates ({items.length})</button>
          </div>
          <div className="search-box">
            <Search size={18} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, type or client..." />
          </div>
        </div>
        <p className="page-note">Client birthdays are added automatically from each client&apos;s date of birth. Use the Calendar tab above to see everything by month.</p>
        {error && !form && <p role="alert">{error}</p>}

        {!loading && shown.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon"><CalendarDays size={26} /></div>
            <h3>{items.length === 0 ? "No dates yet" : "Nothing in this view"}</h3>
            <p>{items.length === 0 ? "Add a registration date, anniversary or reminder." : "Try All dates or a different search."}</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>When</th><th>Date</th><th>What</th><th>Type</th><th>Client</th><th>Actions</th></tr></thead>
              <tbody>

                {shown.map((i) => {
                  const w = when(i.days);
                  const Icon = ICONS[i.kind] || Bell;
                  const k = i.kind.toLowerCase();
                  return (
                    <tr key={i.key} className={`clickable-row ${i.days === 0 ? "row-today" : ""}`} onClick={() => setDetail(i)}>
                      <td><span className={`when ${w.cls}`}>{w.text}</span></td>
                      <td className="date-cell"><strong>{fmt(i.date)}</strong><small>{weekday(i.date)}</small></td>
                      <td>
                        <div className="what-cell">
                          <div className={`kind-ico k-${k}`}><Icon size={18} /></div>
                          <div>
                            <strong>{i.title}</strong>
                            <small>{repeatLabel(i)}</small>
                          </div>
                        </div>
                      </td>
                      <td><span className={`pill pill-${k}`}>{i.kind}</span></td>
                      <td>{i.client_name || <span className="muted">—</span>}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="row-actions">
                          {i.client_id && (
                            <button
                              className="icon-btn sm"
                              title={canWish(i) ? wishLabel(i) : "Client phone number missing or invalid"}
                              onClick={() => openWish(i)}
                              disabled={!canWish(i)}
                            >
                              <MessageCircle size={15} />
                            </button>
                          )}
                          {i.source === "custom" ? (
                            <>
                              <button className="icon-btn sm" title="Edit" aria-label="Edit" onClick={() => openEdit(i)}><Pencil size={15} /></button>
                              <button className="icon-btn sm" title="Delete" aria-label="Delete" onClick={() => remove(i)}><Trash2 size={15} /></button>
                            </>
                          ) : !i.client_id ? <span className="muted">Automatic</span> : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

          </div>
        )}
        {shown.length > 0 && <p className="table-footer">Showing {shown.length} of {items.length} dates</p>}
      </section>

      {form && (
        <Modal
          open
          onClose={() => setForm(null)}
          title={editId ? "Edit date" : "Add important date"}
          subtitle="You will be reminded before this date."
          dirty={formDirty}
        >
            <form onSubmit={save}>
              <div className="form-grid">
                <label className="full-width">What *
                  <input required autoFocus value={form.title} onChange={(e) => set("title", e.target.value)}
                         placeholder="e.g. ABC Traders company anniversary" /></label>
                <label>Type
                  <select value={form.kind} onChange={(e) => set("kind", e.target.value)}>
                    {KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
                <label>Date *
                  <input required type="date" value={form.event_date} onChange={(e) => set("event_date", e.target.value)} /></label>
                <label className="full-width">Client (optional)
                  <select value={form.client_id} onChange={(e) => set("client_id", e.target.value)}>
                    <option value="">No client</option>
                    {clients.map((c) => <option key={c.id} value={c.id}>{c.client_name}</option>)}</select></label>
                <label>Repeat
                  <select value={form.repeat_frequency} onChange={(e) => set("repeat_frequency", e.target.value)}>
                    {REPEAT_FREQUENCIES.map((frequency) => <option key={frequency}>{frequency}</option>)}
                  </select>
                </label>
                {form.repeat_frequency === "Every N days" && (
                  <label>Repeat every
                    <span className="inline-number">
                      <input
                        type="number"
                        min="1"
                        max="3650"
                        value={form.repeat_interval}
                        onChange={(e) => set("repeat_interval", e.target.value)}
                      />
                      days
                    </span>
                  </label>
                )}

                <label className="full-width">Notes
                  <textarea rows="2" value={form.notes} onChange={(e) => set("notes", e.target.value)} /></label>
              </div>
              {error && <p role="alert" style={{ color: "#b91c1c" }}>{error}</p>}
              <div className="modal-actions">
                <button type="button" className="secondary-btn" onClick={() => setForm(null)}>Cancel</button>
                <button type="submit" className="primary-btn">Save</button>
              </div>
            </form>
        </Modal>
      )}

      {wish && (
        <Modal
          open
          onClose={() => setWish(null)}
          title={wish.group ? `Send ${wish.group.festival} wish` : wishLabel(wish.item)}
          subtitle={wish.group
            ? `WhatsApp will open its chat picker — choose the ${wish.group.religion} client group or broadcast list.`
            : `To ${wish.item.client_name} (${wish.item.phone || "no phone number"})`}
          className="wish-modal"
          dirty={wishDirty}
        >
            <div className="form-grid">
              <label className="full-width">Wish message
                <textarea rows="4" autoFocus value={wish.text} onChange={(e) => setWish({ ...wish, text: e.target.value })} />
              </label>
            </div>
            {!wish.group && !canWish(wish.item) && (
              <p className="muted wish-hint">This client has no valid phone number. Add one on the client form to enable WhatsApp.</p>
            )}
            <label className="wish-tpl">
              <input
                type="checkbox"
                checked={wish.saveTpl}
                onChange={(e) => setWish({ ...wish, saveTpl: e.target.checked })}
              />
              Save as my default template for {wish.group ? "Festival" : wish.item.kind} wishes
            </label>
            {error && <p role="alert">{error}</p>}
            <div className="modal-actions">
              <button type="button" className="secondary-btn" onClick={() => setWish(null)}>Cancel</button>
              <button type="button" className="primary-btn" onClick={sendWishNow} disabled={!wish.group && !canWish(wish.item)}>
                <MessageCircle size={16} /> {wish.group ? "Open WhatsApp group" : "Send via WhatsApp"}
              </button>
            </div>
        </Modal>
      )}

      <DetailCard
        detail={detail ? {
          title: detail.title,
          subtitle: `${repeatLabel(detail)} A� ${detail.client_name || "No client"}`,
          rows: [
            ["Type", detail.kind],
            ["Date", fmt(detail.date)],
            ["Weekday", weekday(detail.date)],
            ["When", when(detail.days).text],
            ["Repeat", repeatLabel(detail)],
            ["Client", detail.client_name || "—"],
            ["Phone", detail.phone || "—"],
            ["Source", detail.source === "birthday" ? "Client birthday" : detail.source === "festival" ? "Religion festival" : "Custom mark"],
          ],
          note: [detail.notes, detail.whatsapp_message ? `WhatsApp message: ${detail.whatsapp_message}` : null].filter(Boolean).join("\n") || null,
        } : null}
        onClose={() => setDetail(null)}
        actions={detail ? (
          <div className="row-actions">
            {detail.client_id && (
              <button className="secondary-btn" onClick={() => { setDetail(null); openWish(detail); }} disabled={!canWish(detail)}>
                <MessageCircle size={15} /> {wishLabel(detail)}
              </button>
            )}
            {detail.source === "custom" && (
              <button className="primary-btn" onClick={() => { openEdit(detail); setDetail(null); }}>Edit date</button>
            )}
          </div>
        ) : null}
      />
      </>
      )}
    </div>
  );
}
