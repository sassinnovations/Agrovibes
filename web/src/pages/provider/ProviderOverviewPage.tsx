import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../auth/AuthContext";
import { fetchProviderKycStatus, fetchProviderListings, isProviderBankReady } from "../../api/providerKyc";
import { readSavedBank } from "./ProviderBankPage";

export function ProviderOverviewPage() {
  const { token } = useAuth();
  const [status, setStatus] = useState("not_submitted");
  const [approvedListings, setApprovedListings] = useState(0);
  const [bankReady, setBankReady] = useState(() => Boolean(readSavedBank()?.accountNumber));
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) return;
    let active = true;
    const load = async () => {
      try {
        const [kyc, listed] = await Promise.all([fetchProviderKycStatus(token), fetchProviderListings(token)]);
        if (!active) return;
        const approvedCount = (listed.listings || []).filter((row) => row.status === "approved").length;
        setStatus(kyc.status);
        setApprovedListings(approvedCount);
        // Treat existing approved listings as bank-ready so a cleared browser doesn't re-prompt.
        setBankReady(
          isProviderBankReady(kyc, readSavedBank()?.accountNumber) || approvedCount > 0 || (listed.listings || []).length > 0
        );
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Could not load provider setup.");
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  const approved = status === "approved";
  const bookingsOn = approved && bankReady && approvedListings > 0;
  const canAddBank = approved && !bankReady;
  const bankDone = approved && bankReady;
  const completedSteps = [approved, approved, bankDone, bookingsOn].filter(Boolean).length;

  const steps = [
    {
      title: "Provider Registration",
      detail: "Individual / Business → DigiLocker → Admin approval",
      done: approved
    },
    {
      title: "Provider Dashboard Unlocked",
      detail: "Provider can add tractors and other equipment",
      done: approved
    },
    {
      title: "Add Bank Account (One Time)",
      detail: bankDone ? "Bank account verified." : "Account number, IFSC, and account holder name.",
      done: bankDone
    },
    {
      title: "Online Bookings Enabled",
      detail: bookingsOn ? "For approved equipment with availability" : "For approved equipment, after the bank account is saved",
      done: bookingsOn
    }
  ];

  return (
    <section className="provider-panel provider-overview">
      <header className="provider-overview__head">
        <div>
          <span className="provider-overview__eyebrow">Provider workspace</span>
          <h1>Overview</h1>
          <p>Track your setup and get your rental business ready for bookings.</p>
        </div>
        <span className={`provider-overview__status is-${status}`}>{status.replace(/_/g, " ")}</span>
      </header>
      <div className="provider-overview__progress">
        <div><strong>Setup progress</strong><span>{completedSteps} of {steps.length} complete</span></div>
        <div className="provider-overview__progress-track"><span style={{ width: `${(completedSteps / steps.length) * 100}%` }} /></div>
      </div>
      <div className="provider-flow">
      {steps.map((step) => {
        const openBank = canAddBank && step.title.startsWith("Add Bank Account");
        const bankTo = "/provider/bank";
        return openBank ? (
            <Link key={step.title} to={bankTo} className="provider-flow__card is-action">
              <span className="provider-flow__icon" aria-hidden>{step.done ? "✓" : "→"}</span>
              <span className="provider-flow__copy">
                <strong>{step.title}</strong>
                <span>{step.detail}</span>
              </span>
            </Link>
          ) : (
            <article key={step.title} className={`provider-flow__card${step.done ? " is-done" : ""}`}>
              <span className="provider-flow__icon" aria-hidden>{step.done ? "✓" : "○"}</span>
              <span className="provider-flow__copy">
                <strong>{step.title}</strong>
                <span>{step.detail}</span>
              </span>
            </article>
        );
      })}
      </div>

      {!approved ? (
        <Link className="provider-flow__link" to={status === "pending" ? "/" : "/provider/join"}>
          {status === "pending" ? "Back to CropVibe feed" : status === "rejected" ? "Review and submit again" : "Continue registration"}
        </Link>
      ) : null}
      {error ? <p className="provider-error">{error}</p> : null}
    </section>
  );
}
