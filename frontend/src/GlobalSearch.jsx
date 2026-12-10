import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Search, X, User, FileText, IndianRupee, ArrowUpRight } from "lucide-react";
import api from "./api";
import { useAuth } from "./authContext";
import { featureForPath, userCan } from "./features";
import "./App.css";

const ICONS = { client: User, filing: FileText, fee: IndianRupee };

const ACTIONS = [
  { label: "Go to Dashboard", to: "/" },
  { label: "Clients — all clients", to: "/clients" },
  { label: "Add client", to: "/clients" },
  { label: "GST filings", to: "/filings" },
  { label: "Fees & payments", to: "/fees" },
  { label: "Add fee", to: "/fees" },
  { label: "Invoices", to: "/invoices" },
  { label: "Tasks", to: "/tasks" },
  { label: "Calendar", to: "/calendar" },
  { label: "Important dates & festivals", to: "/dates" },
  { label: "Income & expense", to: "/accounts" },
  { label: "Financial report", to: "/reports", state: { section: "financial" } },
  { label: "Reports", to: "/reports" },
  { label: "Documents", to: "/documents" },
  { label: "Auditors", to: "/auditors" },
  { label: "Services", to: "/services" },
  { label: "Settings", to: "/settings" },
  { label: "User management", to: "/users", adminOnly: true },
];

export default function GlobalSearch() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const inputRef = useRef(null);

  const q = query.trim().toLowerCase();
  const actionMatches = q
    ? ACTIONS.filter((a) => a.label.toLowerCase().includes(q)
      && (a.adminOnly ? user?.role === "Admin" : userCan(user, featureForPath(a.to))))
    : [];

  const search = useCallback(async (term) => {
    if (!term.trim()) {
      setResults([]);
      setOpen(false);
      return;
    }
    try {
      const r = await api.get("/api/search", { params: { q: term } });
      const matched = r.data?.results || [];
      setResults(matched);
      setOpen(true);
    } catch {
      setResults([]);
      setOpen(true);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => search(query), 250);
    return () => clearTimeout(t);
  }, [query, search]);

  useEffect(() => {
    const handleClick = (e) => {
      if (inputRef.current && !inputRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.querySelector("input")?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="global-search" ref={inputRef}>
      <div className="gs-input">
        <Search size={14} />
        <input
          className="gs-field"
          placeholder="Search clients, filings, fees&hellip;"
          title="Search (Ctrl+K)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") { setOpen(false); e.currentTarget.blur(); } }}
          onFocus={() => { if (query.trim()) setOpen(true); }}
        />
        {!query.trim() && <span className="gs-kbd">Ctrl+K</span>}
        {query.trim() && (
          <button className="gs-clear" onClick={() => { setQuery(""); setResults([]); setOpen(false); }}>
            <X size={12} />
          </button>
        )}
      </div>
      {open && (results.length > 0 || actionMatches.length > 0) && (
        <div className="gs-dropdown">
          {actionMatches.length > 0 && (
            <>
              <div className="gs-actions-label">Actions</div>
              {actionMatches.map((action) => (
                <button
                  key={action.label}
                  className="gs-item"
                  onClick={() => {
                    setQuery("");
                    setResults([]);
                    setOpen(false);
                    navigate(action.to, action.state ? { state: action.state } : undefined);
                  }}
                >
                  <ArrowUpRight size={14} style={{ marginRight: 8, color: "#64748b" }} />
                  <span>{action.label}</span>
                </button>
              ))}
              {results.length > 0 && <div className="gs-actions-label">Records</div>}
            </>
          )}
          {results.map((item) => {
            const Icon = ICONS[item.type] || User;
            return (
              <button
                key={`${item.type}-${item.id}`}
                className="gs-item"
                onClick={() => {
                  setQuery("");
                  setResults([]);
                  setOpen(false);
                  navigate(item.link || "/clients");
                }}
              >
                <Icon size={14} style={{ marginRight: 8, color: "#64748b" }} />
                <span>{item.title}</span>
                {item.subtitle ? <small>{item.subtitle}</small> : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
