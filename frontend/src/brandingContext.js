import { createContext, useContext } from "react";

export const BrandingContext = createContext(null);

export function useBranding() {
  return useContext(BrandingContext) || { name: "GST Office", tagline: "Client management system", logo: "", reload: () => {} };
}
