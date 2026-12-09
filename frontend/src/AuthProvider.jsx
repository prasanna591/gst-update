import { useEffect, useState } from "react";
import { AuthContext } from "./authContext";
import api from "./api";

const LEGACY_TOKEN_KEY = "gst_token";

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);

  function logout() {
    setUser(null);
  }

  useEffect(() => {
    localStorage.removeItem(LEGACY_TOKEN_KEY);
    api
      .get("/api/auth/me")
      .then((res) => setUser(res.data))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    const id = api.interceptors.response.use(
      (res) => res,
      (err) => {
        const url = err.config?.url || "";
        const detail = err.response?.data?.detail;
        if (err.response?.status === 401 && !url.includes("/api/auth/login")) {
          setUser(null);
        }
        if (
          err.response?.status === 403 &&
          typeof detail === "string" &&
          detail.includes("Staff access is currently disabled")
        ) {
          setUser(null);
        }
        return Promise.reject(err);
      }
    );
    return () => api.interceptors.response.eject(id);
  }, []);

  async function login(email, password) {
    const res = await api.post("/api/auth/login", { email, password });
    const nextUser = res.data.user || (await api.get("/api/auth/me")).data;
    setUser(nextUser);
  }

  async function loginWithUser(nextUser) {
    if (nextUser) {
      setUser(nextUser);
      return;
    }
    const res = await api.get("/api/auth/me");
    setUser(res.data);
  }

  return (
    <AuthContext.Provider value={{ user, checking, login, loginWithUser, logout }}>
      {children}
    </AuthContext.Provider>
  );
}
