import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../auth/AuthContext";
import {
  decideProviderBooking,
  deleteProviderListing,
  fetchProviderBookings,
  fetchProviderKycStatus,
  fetchProviderListings,
  updateProviderListing,
  type ProviderBooking,
  type ProviderListing
} from "../../api/providerKyc";
import { listingImage } from "./listingImages";
import { listingStatusText } from "./providerStatus";
import { usePullToRefresh } from "./usePullToRefresh";

type Tab = "inventory" | "bookings" | "payments" | "reports";

export function ProviderRentalPage() {
  const { token } = useAuth();
  const [tab, setTab] = useState<Tab>("inventory");
  const [listings, setListings] = useState<ProviderListing[]>([]);
  const [bookings, setBookings] = useState<ProviderBooking[]>([]);
  const [status, setStatus] = useState("not_submitted");
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editRate, setEditRate] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const pageRef = useRef<HTMLElement>(null);

  const load = async () => {
    if (!token) return;
    try {
      const [kyc, listed, booked] = await Promise.all([
        fetchProviderKycStatus(token),
        fetchProviderListings(token),
        fetchProviderBookings(token)
      ]);
      setStatus(kyc.status);
      setListings((listed.listings || []).filter((row) => String(row.channel || "Rental").toLowerCase() === "rental"));
      setBookings(booked.bookings || []);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load rentals.");
    }
  };

  const pull = usePullToRefresh(pageRef, load);

  const removeListing = async (id: number) => {
    if (!token || !window.confirm("Delete this listing?")) return;
    setBusyId(id);
    try {
      await deleteProviderListing(token, id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the listing.");
    } finally {
      setBusyId(null);
    }
  };

  const saveListing = async (id: number) => {
    if (!token || editTitle.trim().length < 2) return;
    setBusyId(id);
    try {
      await updateProviderListing(token, id, { title: editTitle.trim(), dailyRate: editRate.trim() || undefined });
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the listing.");
    } finally {
      setBusyId(null);
    }
  };

  const decide = async (id: number, status: "approved" | "rejected") => {
    if (!token) return;
    setBusyId(id);
    try {
      const result = await decideProviderBooking(token, id, status);
      const nextStatus = result.booking?.status || (status === "approved" ? "payment_pending" : "rejected");
      setBookings((rows) => rows.map((row) => (row.id === id ? { ...row, status: nextStatus } : row)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the booking.");
    } finally {
      setBusyId(null);
    }
  };

  useEffect(() => {
    void load();
    // Reload whenever the signed-in provider changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <section className="provider-panel" ref={pageRef}>
      <div className={`provider-pull${pull.open ? " is-open" : ""}`}>{pull.open ? pull.label : ""}</div>
      <div className="provider-subtabs" role="tablist">
        {(
          [
            ["inventory", "Inventory"],
            ["bookings", "Bookings"],
            ["payments", "Payments"],
            ["reports", "Reports"]
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" className={tab === id ? "is-active" : ""} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {error ? <p className="provider-error">{error}</p> : null}
      {status !== "approved" ? (
        <p className="provider-note">Registration is {status.replace(/_/g, " ")}. Listings go live after admin approval.</p>
      ) : null}

      {tab === "inventory" ? (
        listings.length === 0 ? (
          <p>Your rental listings will appear here after you publish one.</p>
        ) : (
          <div className="provider-list">
            {listings.map((row) => {
              const photo = row.imageUrl || listingImage(row.id);
              const amount = Number(String(row.dailyRate ?? "").replace(/[^0-9.]/g, ""));
              return (
                <article key={row.id} className="provider-card">
                  {photo ? <img className="provider-card__photo" src={photo} alt="" /> : <div className="provider-card__photo provider-card__photo--empty" />}
                  <strong>{row.title}</strong>
                  <span>
                    {row.category} · {row.channel}
                  </span>
                  <em>{listingStatusText(row.status)}</em>
                  <span>{amount > 0 ? `₹${Math.round(amount).toLocaleString("en-IN")}${row.rateUnit ? ` / ${row.rateUnit}` : ""}` : "Rate not set"}</span>
                  {editingId === row.id ? (
                    <div className="provider-card__actions">
                      <input value={editTitle} onChange={(event) => setEditTitle(event.target.value)} />
                      <input value={editRate} onChange={(event) => setEditRate(event.target.value)} inputMode="decimal" placeholder="Rate" />
                      <button type="button" disabled={busyId === row.id} onClick={() => void saveListing(row.id)}>Save</button>
                      <button type="button" onClick={() => setEditingId(null)}>Cancel</button>
                    </div>
                  ) : (
                    <div className="provider-card__actions">
                      <button type="button" disabled={busyId === row.id} onClick={() => void removeListing(row.id)}>Delete</button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(row.id);
                          setEditTitle(row.title);
                          setEditRate(row.dailyRate == null ? "" : String(row.dailyRate));
                        }}
                      >
                        Edit
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )
      ) : null}

      {tab === "bookings" ? (
        bookings.length === 0 ? (
          <p>Customer bookings will appear here.</p>
        ) : (
          <div className="provider-list">
            {bookings.map((row) => {
              const status = String(row.status || "pending").toLowerCase();
              const awaiting = status === "held" || status === "pending";
              const statusLabel =
                status === "held"
                  ? "Awaiting your decision"
                  : status === "payment_pending"
                    ? "Waiting for customer payment"
                    : status === "confirmed"
                      ? "Confirmed"
                      : status === "expired"
                        ? "Expired"
                        : status
                          ? status.charAt(0).toUpperCase() + status.slice(1)
                          : "Pending";
              return (
              <article key={row.id} className="provider-card">
                <strong>{row.title}</strong>
                <span>
                  {row.customerName || "Customer"}
                  {row.customerPhone ? ` · ${row.customerPhone}` : ""}
                </span>
                <span>
                  {row.date || "Date not set"}
                  {row.time ? ` · ${row.time}` : ""}
                  {` · ${row.location || "Location not set"}`}
                </span>
                {row.note ? <span>{row.note}</span> : null}
                <em>{statusLabel}</em>
                {awaiting ? (
                  <div className="provider-card__actions">
                    <button type="button" disabled={busyId === row.id} onClick={() => void decide(row.id, "rejected")}>Reject</button>
                    <button type="button" disabled={busyId === row.id} onClick={() => void decide(row.id, "approved")}>Approve</button>
                  </div>
                ) : null}
              </article>
              );
            })}
          </div>
        )
      ) : null}

      {tab === "payments" ? (
        bookings.length === 0 ? (
          <p>Payments for your bookings will appear here.</p>
        ) : (
          <div className="provider-list">
            {bookings.map((row) => {
              const amount = Number(String(row.amount ?? "").replace(/[^0-9.]/g, ""));
              return (
                <article key={row.id} className="provider-card">
                  <strong>{row.title}</strong>
                  <span>
                    {row.customerName || "Customer"} · {row.date || "Date not set"}
                  </span>
                  <em>{amount > 0 ? `₹${Math.round(amount).toLocaleString("en-IN")}${row.rateUnit ? ` / ${row.rateUnit}` : ""}` : "Rate not set"}</em>
                </article>
              );
            })}
          </div>
        )
      ) : null}
      {tab === "reports" ? <p>Performance and rental reports will appear here.</p> : null}
    </section>
  );
}
