// Feature keys a Staff account may be restricted to (mirrors FEATURE_KEYS in
// backend/app/schemas.py). Admins always have full access; a Staff user with
// features === null also has every feature.
export const FEATURES = [
  ["clients", "Clients"],
  ["auditors", "Auditors"],
  ["services", "Services"],
  ["filings", "GST filings"],
  ["fees", "Fees"],
  ["invoices", "Invoices"],
  ["tasks", "Tasks"],
  ["dates", "Calendar & important dates"],
  ["accounts", "Income & expense"],
  ["reports", "Reports"],
  ["documents", "Documents"],
];

export const FEATURE_LABELS = Object.fromEntries(FEATURES);

export function userCan(user, feature) {
  if (!user) return false;
  if (user.role === "Admin") return true;
  if (!user.features) return true;
  return user.features.includes(feature);
}

const PATH_FEATURES = {
  "/calendar": "dates",
  "/dates": "dates",
  "/tasks": "tasks",
  "/auditors": "auditors",
  "/services": "services",
  "/filings": "filings",
  "/fees": "fees",
  "/invoices": "invoices",
  "/documents": "documents",
  "/reports": "reports",
  "/accounts": "accounts",
};

export function featureForPath(pathname) {
  if (pathname.startsWith("/clients")) return "clients";
  return PATH_FEATURES[pathname] || null;
}

export function describeFeatures(user) {
  if (!user) return "—";
  if (user.role === "Admin") return "Full access (Admin)";
  if (!user.features) return "All features";
  if (!user.features.length) return "No features";
  return user.features.map((f) => FEATURE_LABELS[f] || f).join(", ");
}
