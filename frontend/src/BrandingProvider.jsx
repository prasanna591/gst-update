import { useCallback, useEffect, useState } from "react";
import { BrandingContext } from "./brandingContext";
import api from "./api";

const FALLBACK = { name: "GST Office", tagline: "Client management system", logo: "" };

export function BrandingProvider({ children }) {
  const [branding, setBranding] = useState(FALLBACK);

  const reload = useCallback(async () => {
    try {
      const result = await api.get("/api/branding");
      setBranding({ ...FALLBACK, ...result.data });
    } catch {
      setBranding(FALLBACK);
    }
  }, []);

  useEffect(() => {
    reload();
    const changed = () => reload();
    window.addEventListener("gst:branding-changed", changed);
    return () => window.removeEventListener("gst:branding-changed", changed);
  }, [reload]);

  const update = async (payload) => {
    const result = await api.put("/api/branding", payload);
    setBranding({ ...FALLBACK, ...result.data });
    window.dispatchEvent(new CustomEvent("gst:branding-changed"));
    return result.data;
  };

  const uploadLogo = async (file) => {
    const form = new FormData();
    form.append("file", file);
    const result = await api.post("/api/branding/logo", form, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    setBranding({ ...FALLBACK, ...result.data });
    window.dispatchEvent(new CustomEvent("gst:branding-changed"));
    return result.data;
  };

  const removeLogo = async () => {
    const result = await api.delete("/api/branding/logo");
    setBranding({ ...FALLBACK, ...result.data });
    window.dispatchEvent(new CustomEvent("gst:branding-changed"));
    return result.data;
  };

  return (
    <BrandingContext.Provider value={{ ...branding, reload, update, uploadLogo, removeLogo }}>
      {children}
    </BrandingContext.Provider>
  );
}
