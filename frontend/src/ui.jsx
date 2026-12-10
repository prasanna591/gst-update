/* eslint-disable react-refresh/only-export-components -- shared hooks + components live here */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, X } from "lucide-react";
import { useConfirm } from "./confirmContext";

/* ---------- Shared modal: Esc, focus management, unsaved-changes guard ---------- */

let modalDepth = 0;

function focusables(root) {
  return [...root.querySelectorAll(
    'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )].filter((el) => el.offsetParent !== null || el === document.activeElement);
}

export function Modal({ open, onClose, title, subtitle, children, actions, wide = false, className = "", dirty = false }) {
  const askConfirm = useConfirm();
  const sectionRef = useRef(null);
  const closingRef = useRef(false);

  const requestClose = useCallback(async () => {
    if (closingRef.current) return;
    if (dirty) {
      const ok = await askConfirm({
        title: "Discard changes?",
        message: "You have unsaved changes in this form. Close without saving?",
        confirmLabel: "Discard changes",
      });
      if (!ok) return;
    }
    closingRef.current = true;
    onClose?.();
  }, [dirty, onClose, askConfirm]);

  useEffect(() => {
    if (!open) return undefined;
    closingRef.current = false;
    const myDepth = ++modalDepth;
    const previouslyFocused = document.activeElement;
    const root = sectionRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKey = (event) => {
      if (event.key === "Escape") {
        if (myDepth !== modalDepth) return; // a newer modal is on top
        event.preventDefault();
        requestClose();
      } else if (event.key === "Tab" && root) {
        const items = focusables(root);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey, true);

    const timer = setTimeout(() => {
      const preferred = root?.querySelector("[data-autofocus]")
        || root?.querySelector("input:not([type=hidden]), textarea, select");
      (preferred || root?.querySelector("button"))?.focus?.();
    }, 30);

    return () => {
      document.removeEventListener("keydown", onKey, true);
      modalDepth -= 1;
      clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        previouslyFocused.focus();
      }
    };
  }, [open, requestClose]);

  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={() => requestClose()}>
      <section
        className={`modal${wide ? " wide" : ""}${className ? ` ${className}` : ""}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={sectionRef}
      >
        {(title || subtitle) && (
          <div className="modal-heading">
            <div>
              {title && <h2>{title}</h2>}
              {subtitle && <p>{subtitle}</p>}
            </div>
            <button className="icon-btn" onClick={() => requestClose()} aria-label="Close dialog" title="Close"><X /></button>
          </div>
        )}
        {children}
        {actions && <div className="modal-actions">{actions}</div>}
      </section>
    </div>
  );
}

/** True when a controlled form value differs from when it was opened. */
export function useDirty(form, active) {
  const [snapshot, setSnapshot] = useState("");
  const wasActive = useRef(false);
  useEffect(() => {
    if (active && !wasActive.current) {
      wasActive.current = true;
      setSnapshot(JSON.stringify(form ?? ""));
    }
    if (!active) wasActive.current = false;
  }, [active, form]);
  return Boolean(active) && JSON.stringify(form ?? "") !== snapshot;
}

/* ---------- Shared toast notifications ---------- */

const ToastContext = createContext(() => {});

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const dismiss = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);
  // Accepts notify(type, message) or notify({ type, text|message }, undoFn?)
  const notify = useCallback((typeOrObj, messageOrUndo) => {
    let type;
    let message;
    let undoFn;
    if (typeOrObj && typeof typeOrObj === "object") {
      type = typeOrObj.type;
      message = typeOrObj.text || typeOrObj.message;
      undoFn = messageOrUndo;
    } else {
      type = typeOrObj;
      message = messageOrUndo;
    }
    if (!message) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((list) => [...list.slice(-3), { id, type, message, undoFn }]);
    setTimeout(() => dismiss(id), 3500);
  }, [dismiss]);

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast ${toast.type}`}>
            {toast.type === "success" ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
            <span>{toast.message}</span>
            {typeof toast.undoFn === "function" && (
              <button
                className="toast-undo"
                onClick={async () => { dismiss(toast.id); await toast.undoFn(); }}
              >
                Undo
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

/* ---------- Shared loading skeleton ---------- */

export function SkeletonRows({ count = 3 }) {
  return (
    <div className="table-wrap" aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <div className="skeleton-row" key={i}>
          <div className="sk circle" />
          <div className="sk" style={{ width: "22%" }} />
          <div className="sk" style={{ width: "26%" }} />
          <div className="sk" style={{ width: "16%" }} />
        </div>
      ))}
    </div>
  );
}

/* ---------- Shared pagination ---------- */

export const PAGE_SIZE = 25;

/** Slice items for pagination; resets to page 1 whenever deps change. */
export function usePaged(items, page, pageSize = PAGE_SIZE) {
  const totalPages = Math.max(1, Math.ceil((items?.length || 0) / pageSize));
  const safePage = Math.min(page, totalPages);
  return {
    rows: (items || []).slice((safePage - 1) * pageSize, safePage * pageSize),
    totalPages,
    page: safePage,
    from: items?.length ? (safePage - 1) * pageSize + 1 : 0,
    to: Math.min(items?.length || 0, safePage * pageSize),
  };
}

export function Pager({ page, totalPages, onChange, label = "rows" }) {
  if (totalPages <= 1) return null;
  return (
    <div className="pager">
      <span className="pager-info">{label}</span>
      <div className="pager-btns">
        <button className="text-btn" disabled={page <= 1} onClick={() => onChange(1)}>First</button>
        <button className="text-btn" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button>
        <span className="pager-page">Page {page} of {totalPages}</span>
        <button className="text-btn" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>Next</button>
        <button className="text-btn" disabled={page >= totalPages} onClick={() => onChange(totalPages)}>Last</button>
      </div>
    </div>
  );
}
