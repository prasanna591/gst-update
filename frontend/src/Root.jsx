import { useEffect, useState } from "react";
import App from "./App";
import Login from "./Login";
import Setup from "./Setup";
import api from "./api";
import { useAuth } from "./authContext";

export default function Root() {
  const { user, checking } = useAuth();
  const [needsSetup, setNeedsSetup] = useState(null);
  const [setupError, setSetupError] = useState("");

  useEffect(() => {
    if (user) return;
    let cancelled = false;
    const load = async (attempt = 0) => {
      try {
        const r = await api.get("/api/setup/status");
        if (!cancelled) { setNeedsSetup(r.data.needs_setup); setSetupError(""); }
      } catch {
        if (cancelled) return;
        if (attempt < 20) setTimeout(() => load(attempt + 1), 1500);
        else setSetupError("Cannot reach the local service. Close other apps using port 8077 and restart GST Office.");
      }
    };
    load();
    return () => { cancelled = true; };
  }, [user]);

  if (checking || (!user && needsSetup === null && !setupError)) {
    return <div className="boot-screen">Loading...</div>;
  }
  if (!user && setupError) {
    return <div className="boot-screen" style={{ padding: 24, textAlign: "center" }}>{setupError}</div>;
  }
  if (!user && needsSetup) {
    // Reloading re-checks the session: the setup response signs the new
    // admin in (cookie), so they land straight in the app. If anything
    // failed, this falls back to the login screen.
    return <Setup onDone={() => window.location.reload()} />;
  }
  if (!user) return <Login />;
  return <App />;
}