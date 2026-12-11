import { useEffect, useState } from "react";
import { Navigate, Outlet } from "react-router-dom";
import { fetchProviderKycStatus, fetchProviderListings, isProviderBankReady } from "../../api/providerKyc";
import { useAuth } from "../../auth/AuthContext";
import { readSavedBank } from "./ProviderBankPage";

export function RequireProviderBank() {
  const { token } = useAuth();
  const [gate, setGate] = useState<"loading" | "allow" | "bank" | "overview">("loading");

  useEffect(() => {
    if (readSavedBank()?.accountNumber) {
      setGate("allow");
      return;
    }
    if (!token) {
      setGate("overview");
      return;
    }
    let active = true;
    void (async () => {
      try {
        const kyc = await fetchProviderKycStatus(token);
        if (!active) return;
        if (isProviderBankReady(kyc)) {
          setGate("allow");
          return;
        }
        if (String(kyc.status).toLowerCase() !== "approved") {
          setGate("overview");
          return;
        }
        // Already listed equipment — don't block dashboard if browser storage was cleared.
        const listed = await fetchProviderListings(token).catch(() => ({ listings: [] as unknown[] }));
        if (!active) return;
        setGate((listed.listings || []).length > 0 ? "allow" : "bank");
      } catch {
        if (active) setGate("overview");
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  if (gate === "loading") return <p className="provider-note">Loading…</p>;
  if (gate === "bank") return <Navigate to="/provider/bank" replace />;
  if (gate === "overview") return <Navigate to="/provider" replace />;
  return <Outlet />;
}
