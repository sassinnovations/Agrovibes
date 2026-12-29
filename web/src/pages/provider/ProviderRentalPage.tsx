import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../../auth/AuthContext";
import {
  decideProviderBooking,
  deleteProviderListing,
  fetchProviderBookings,
  fetchProviderKycStatus,
  fetchProviderListingAvailability,
  fetchProviderListings,
  saveProviderListingAvailability,
  updateProviderListing,
  type ProviderAvailabilityRule,
  type ProviderBlackout,
  type ProviderBooking,
  type ProviderListing
} from "../../api/providerKyc";
import { fetchListingProofRequirements, resubmitListingProofs } from "../../api/listingProofs";
import { emptyProofDraft, ListingProofFields, proofGap, type ListingProofDraft, type ListingProofRequirements } from "./ListingProofFields";
import { listingImage } from "./listingImages";
import { listingStatusText } from "./providerStatus";
import { usePullToRefresh } from "./usePullToRefresh";

type Tab = "inventory" | "bookings" | "payments" | "reports";
type BookingFilter = "all" | "awaiting" | "payment" | "confirmed" | "closed";

const TAB_ITEMS: Array<{ id: Tab; label: string; help: string }> = [
  { id: "inventory", label: "Inventory", help: "Your rental listings" },
  { id: "bookings", label: "Bookings", help: "Requests from customers" },
  { id: "payments", label: "Payments", help: "Payment status by booking" },
  { id: "reports", label: "Reports", help: "Activity from your inventory" }
];

function normalizedStatus(status?: string | null) {
  return String(status || "pending").trim().toLowerCase();
}

function isAwaiting(status: string) {
  return status === "held" || status === "pending";
}

function isConfirmed(status: string) {
  return status === "confirmed" || status === "approved";
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function statusLabel(status: string) {
  if (status === "reserved") return "Temporarily reserved";
  if (status === "held" || status === "pending") return "Awaiting your decision";
  if (status === "payment_pending") return "Waiting for customer payment";
  if (isConfirmed(status)) return "Confirmed and paid";
  if (status === "rejected" || status === "declined") return "Declined";
  if (status === "payment_failed") return "Payment failed";
  if (status === "cancelled") return "Cancelled";
  if (status === "refund_required") return "Refund initiated";
  if (status === "expired") return "Expired";
  return status ? status.charAt(0).toUpperCase() + status.slice(1) : "Pending";
}

function amountValue(value?: string | number | null) {
  const amount = Number(String(value ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(amount) ? amount : 0;
}

function money(value: number) {
  return `₹${Math.round(value).toLocaleString("en-IN")}`;
}

function bookingMatchesListing(booking: ProviderBooking, listing: ProviderListing) {
  if (booking.listingId) return String(booking.listingId) === String(listing.id);
  return booking.title.trim().toLowerCase().startsWith(listing.title.trim().toLowerCase());
}

export function ProviderRentalPage() {
  const { token } = useAuth();
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => searchParams.get("tab") === "bookings" ? "bookings" : "inventory");
  const [listings, setListings] = useState<ProviderListing[]>([]);
  const [bookings, setBookings] = useState<ProviderBooking[]>([]);
  const [status, setStatus] = useState("not_submitted");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [bookingFilter, setBookingFilter] = useState<BookingFilter>("all");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editRate, setEditRate] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [availListing, setAvailListing] = useState<ProviderListing | null>(null);
  const [availLoading, setAvailLoading] = useState(false);
  const [availSaving, setAvailSaving] = useState(false);
  const [availNotice, setAvailNotice] = useState("");
  const [availMode, setAvailMode] = useState<"instant" | "request">("instant");
  const [availRules, setAvailRules] = useState<ProviderAvailabilityRule[]>([]);
  const [availBlackouts, setAvailBlackouts] = useState<ProviderBlackout[]>([]);
  const [newBlackoutStart, setNewBlackoutStart] = useState("");
  const [newBlackoutEnd, setNewBlackoutEnd] = useState("");
  const [newBlackoutReason, setNewBlackoutReason] = useState("");
  const pageRef = useRef<HTMLElement>(null);
  const [proofListing, setProofListing] = useState<ProviderListing | null>(null);
  const [proofDraft, setProofDraft] = useState<ListingProofDraft>(emptyProofDraft());
  const [proofRequirements, setProofRequirements] = useState<ListingProofRequirements | null>(null);

  const load = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [kyc, listed, booked] = await Promise.all([
        fetchProviderKycStatus(token),
        fetchProviderListings(token),
        fetchProviderBookings(token)
      ]);
      setStatus(kyc.status);
      const rentalListings = (listed.listings || []).filter((row) => String(row.channel || "Rental").toLowerCase() === "rental");
      setListings(rentalListings);
      setBookings((booked.bookings || []).filter((booking) => rentalListings.some((listing) => bookingMatchesListing(booking, listing))));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load rentals.");
    } finally {
      setLoading(false);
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

  const openAvailability = async (listing: ProviderListing) => {
    if (!token) return;
    setAvailListing(listing);
    setAvailLoading(true);
    setAvailNotice("");
    setError("");
    try {
      const { availability } = await fetchProviderListingAvailability(token, listing.id);
      setAvailMode(availability.bookingMode === "request" ? "request" : "instant");
      setAvailRules(availability.weeklyRules || []);
      setAvailBlackouts(availability.blackouts || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load availability.");
    } finally {
      setAvailLoading(false);
    }
  };

  const toggleWeekday = (weekday: number) => {
    setAvailRules((prev) => {
      const hasDay = prev.some((r) => r.weekday === weekday);
      if (!hasDay) {
        return [...prev, { weekday, startTime: "06:00", endTime: "18:00", slotDurationMinutes: 60, enabled: true }];
      }
      const anyEnabled = prev.some((r) => r.weekday === weekday && r.enabled);
      return prev.map((r) => (r.weekday === weekday ? { ...r, enabled: !anyEnabled } : r));
    });
  };

  const addTimeWindow = (weekday: number) => {
    setAvailRules((prev) => [
      ...prev,
      { weekday, startTime: "14:00", endTime: "18:00", slotDurationMinutes: 60, enabled: true }
    ]);
  };

  const updateRule = (index: number, patch: Partial<ProviderAvailabilityRule>) => {
    setAvailRules((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const removeRule = (index: number) => {
    setAvailRules((prev) => prev.filter((_, i) => i !== index));
  };

  const addBlackout = () => {
    if (!newBlackoutStart) return;
    const endDate = newBlackoutEnd && newBlackoutEnd >= newBlackoutStart ? newBlackoutEnd : newBlackoutStart;
    setAvailBlackouts((prev) => [
      ...prev,
      { startDate: newBlackoutStart, endDate, reason: newBlackoutReason.trim() || "Maintenance" }
    ]);
    setNewBlackoutStart("");
    setNewBlackoutEnd("");
    setNewBlackoutReason("");
  };

  const saveAvailability = async () => {
    if (!token || !availListing) return;
    setAvailSaving(true);
    setAvailNotice("");
    setError("");
    try {
      const { availability } = await saveProviderListingAvailability(token, availListing.id, {
        bookingMode: availMode,
        weeklyRules: availRules,
        blackouts: availBlackouts
      });
      setAvailMode(availability.bookingMode);
      setAvailRules(availability.weeklyRules);
      setAvailBlackouts(availability.blackouts);
      setAvailNotice("Availability saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save availability.");
    } finally {
      setAvailSaving(false);
    }
  };

  const decide = async (id: number, next: "approved" | "rejected") => {
    if (!token) return;
    setBusyId(id);
    try {
      const result = await decideProviderBooking(token, id, next);
      const nextStatus = result.booking?.status || (next === "approved" ? "payment_pending" : "rejected");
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

  useEffect(() => {
    if (searchParams.get("tab") === "bookings") setTab("bookings");
    const bookingId = searchParams.get("bookingId");
    if (!bookingId || loading) return;
    window.requestAnimationFrame(() => document.querySelector(`[data-booking-id="${CSS.escape(bookingId)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }, [loading, searchParams]);

  const counts = useMemo(() => ({
    inventory: listings.length,
    available: listings.filter((row) => String(row.status).toLowerCase() === "approved").length,
    awaiting: bookings.filter((row) => isAwaiting(normalizedStatus(row.status))).length,
    payment: bookings.filter((row) => normalizedStatus(row.status) === "payment_pending").length,
    confirmed: bookings.filter((row) => isConfirmed(normalizedStatus(row.status))).length
  }), [listings, bookings]);

  const visibleBookings = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return bookings.filter((row) => {
      const status = normalizedStatus(row.status);
      const matchesFilter =
        bookingFilter === "all" ||
        (bookingFilter === "awaiting" && isAwaiting(status)) ||
        (bookingFilter === "payment" && status === "payment_pending") ||
        (bookingFilter === "confirmed" && isConfirmed(status)) ||
        (bookingFilter === "closed" && ["expired", "rejected", "declined"].includes(status));
      const text = [row.title, row.customerName, row.customerPhone, row.location, row.date].join(" ").toLowerCase();
      return matchesFilter && (!needle || text.includes(needle));
    });
  }, [bookings, bookingFilter, search]);

  const paymentRows = useMemo(
    () => bookings.filter((row) => ["payment_pending", "confirmed", "approved", "expired"].includes(normalizedStatus(row.status))),
    [bookings]
  );
  const paidAmount = bookings.reduce((sum, row) => isConfirmed(normalizedStatus(row.status)) ? sum + amountValue(row.amount) : sum, 0);
  const dueAmount = bookings.reduce((sum, row) => normalizedStatus(row.status) === "payment_pending" ? sum + amountValue(row.amount) : sum, 0);

  const reportRows = useMemo(() => listings.map((listing) => {
    const related = bookings.filter((booking) => bookingMatchesListing(booking, listing));
    const confirmed = related.filter((booking) => isConfirmed(normalizedStatus(booking.status)));
    return {
      listing,
      bookings: related.length,
      awaiting: related.filter((booking) => isAwaiting(normalizedStatus(booking.status))).length,
      payment: related.filter((booking) => normalizedStatus(booking.status) === "payment_pending").length,
      confirmed: confirmed.length,
      paidAmount: confirmed.reduce((sum, booking) => sum + amountValue(booking.amount), 0)
    };
  }), [listings, bookings]);
  const reportMaxBookings = Math.max(1, ...reportRows.map((row) => row.bookings));

  const tabHelp = TAB_ITEMS.find((item) => item.id === tab)?.help;

  return (
    <section className="provider-panel provider-rental" ref={pageRef}>
      <div className={`provider-pull${pull.open ? " is-open" : ""}`}>{pull.open ? pull.label : ""}</div>
      <header className="provider-rental__head">
        <div><span className="provider-rental__eyebrow">Rental workspace</span><h1>Manage your rentals</h1><p>{tabHelp} · Review activity and keep your listings up to date.</p></div>
        <Link className="provider-btn" to="/provider/listings/new">+ Create listing</Link>
      </header>

      <div className="provider-kpis">
        <article><span>Rental listings</span><strong>{counts.inventory}</strong><small>{counts.available} approved and live</small></article>
        <article><span>Awaiting your decision</span><strong>{counts.awaiting}</strong><small>Booking requests to review</small></article>
        <article><span>Payment due</span><strong>{counts.payment}</strong><small>{money(dueAmount)} pending</small></article>
        <article><span>Paid bookings</span><strong>{counts.confirmed}</strong><small>{money(paidAmount)} confirmed value</small></article>
      </div>

      <div className="provider-subtabs" role="tablist" aria-label="Rental management sections">
        {TAB_ITEMS.map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={tab === item.id ? "is-active" : ""} onClick={() => { setTab(item.id); setSearch(""); }}>
            {item.label}
          </button>
        ))}
      </div>
      {error ? <p className="provider-error">{error}</p> : null}
      {status !== "approved" ? <p className="provider-note">Registration is {status.replace(/_/g, " ")}. Listings go live after admin approval.</p> : null}
      {loading ? <div className="provider-empty"><strong>Loading rental workspace…</strong><span>Gathering your listings and booking activity.</span></div> : null}

      {!loading && tab === "inventory" ? (
        listings.length === 0 ? (
          <div className="provider-empty"><strong>Your inventory is empty</strong><span>Create your first rental listing to start receiving requests.</span><Link className="provider-btn" to="/provider/listings/new">Create a listing</Link></div>
        ) : (
          <div className="provider-list provider-list--inventory">
            {listings.map((row) => {
              const photo = row.imageUrl || listingImage(row.id);
              const amount = amountValue(row.dailyRate);
              return (
                <article key={row.id} className="provider-card provider-inventory-card">
                  {photo ? <img className="provider-card__photo" src={photo} alt="" /> : <div className="provider-card__photo provider-card__photo--empty" />}
                  {editingId === row.id ? (
                    <div className="provider-inventory-card__edit">
                      <label>Listing name<input value={editTitle} onChange={(event) => setEditTitle(event.target.value)} /></label>
                      <label>Rate<input value={editRate} onChange={(event) => setEditRate(event.target.value)} inputMode="decimal" placeholder="Rate" /></label>
                      <div className="provider-card__actions">
                        <button type="button" disabled={busyId === row.id} onClick={() => void saveListing(row.id)}>{busyId === row.id ? "Saving…" : "Save changes"}</button>
                        <button type="button" className="provider-btn--ghost" onClick={() => setEditingId(null)}>Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="provider-inventory-card__title"><strong>{row.title}</strong><em className={`provider-status-chip is-${String(row.status).toLowerCase()}`}>{listingStatusText(row.status)}</em></div>
                      <span>{row.category} · {row.channel}</span>
                      {row.proofStatus === "clearer_photo" || String(row.status).toLowerCase() === "paused" ? (
                        <span>{row.proofNote || "Admin asked for updated proofs before this listing can stay live."}</span>
                      ) : null}
                      <strong className="provider-inventory-card__rate">{amount > 0 ? `${money(amount)}${row.rateUnit ? ` / ${row.rateUnit}` : ""}` : "Rate not set"}</strong>
                      <div className="provider-card__actions">
                        {row.proofStatus === "clearer_photo" || String(row.status).toLowerCase() === "paused" ? (
                          <button
                            type="button"
                            onClick={() => {
                              setProofListing(row);
                              setProofDraft(emptyProofDraft());
                              if (token) {
                                void fetchListingProofRequirements(token, row.category, row.channel, row.title)
                                  .then((data) => setProofRequirements(data.requirements))
                                  .catch(() => setProofRequirements(null));
                              }
                            }}
                          >
                            Update proofs
                          </button>
                        ) : null}
                        <button type="button" disabled={busyId === row.id} onClick={() => void openAvailability(row)}>Availability</button>
                        <button type="button" disabled={busyId === row.id} onClick={() => { setEditingId(row.id); setEditTitle(row.title); setEditRate(row.dailyRate == null ? "" : String(row.dailyRate)); }}>Edit listing</button>
                        <button type="button" className="provider-btn--danger" disabled={busyId === row.id} onClick={() => void removeListing(row.id)}>{busyId === row.id ? "Working…" : "Delete"}</button>
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </div>
        )
      ) : null}

      {proofListing && token && tab === "inventory" ? (
        <div className="provider-listing__card">
          <ListingProofFields
            token={token}
            category={proofListing.category}
            channel={proofListing.channel}
            title={proofListing.title}
            draft={proofDraft}
            onChange={setProofDraft}
          />
          <button
            type="button"
            className="provider-btn"
            disabled={busyId === proofListing.id}
            onClick={() => {
              const gap = proofGap(proofRequirements, proofDraft);
              if (gap) {
                setError(gap);
                return;
              }
              setBusyId(proofListing.id);
              void resubmitListingProofs(token, proofListing.id, { fields: proofDraft.fields, files: proofDraft.files })
                .then(async () => {
                  setProofListing(null);
                  await load();
                })
                .catch((err) => setError(err instanceof Error ? err.message : "Proofs could not be resubmitted."))
                .finally(() => setBusyId(null));
            }}
          >
            Resubmit proofs
          </button>
        </div>
      ) : null}

      {!loading && tab === "bookings" ? (
        <>
          <div className="provider-booking-filters" role="group" aria-label="Filter booking requests">
            {([
              ["all", "All", bookings.length],
              ["awaiting", "Awaiting decision", counts.awaiting],
              ["payment", "Payment due", counts.payment],
              ["confirmed", "Confirmed", counts.confirmed],
              ["closed", "Closed", bookings.filter((row) => ["expired", "rejected", "declined"].includes(normalizedStatus(row.status))).length]
            ] as Array<[BookingFilter, string, number]>).map(([id, label, count]) => (
              <button key={id} type="button" className={bookingFilter === id ? "is-active" : ""} aria-pressed={bookingFilter === id} onClick={() => setBookingFilter(id)}>{label}<b>{count}</b></button>
            ))}
            <input aria-label="Search bookings" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search customer, listing or location" />
          </div>
          {visibleBookings.length === 0 ? (
            <div className="provider-empty"><strong>{bookings.length ? "No bookings match these filters" : "No booking requests yet"}</strong><span>{bookings.length ? "Try another status or search term." : "New requests from customers will appear here."}</span></div>
          ) : (
            <div className="provider-list">
              {visibleBookings.map((row) => {
                const bookingStatus = normalizedStatus(row.status);
                const awaiting = isAwaiting(bookingStatus);
                return (
                  <article key={row.id} data-booking-id={row.id} className="provider-card provider-booking-card">
                    <div className="provider-booking-card__head"><div><span className="provider-booking-card__eyebrow">Booking {row.bookingCode || `#${row.id}`}</span><strong>{row.title}</strong></div><em className={`provider-status-chip is-${bookingStatus}`}>{statusLabel(bookingStatus)}</em></div>
                    <div className="provider-booking-card__details">
                      <span><b>Customer</b>{row.customerName || "Customer"}{row.customerPhone ? ` · ${row.customerPhone}` : ""}</span>
                      <span><b>Date &amp; time</b>{row.date || "Date not set"}{row.time ? ` · ${row.time}` : ""}</span>
                      <span><b>Location</b>{row.location || "Location not set"}</span>
                      <span><b>Booking value</b>{amountValue(row.amount) > 0 ? money(amountValue(row.amount)) : "To be confirmed"}</span>
                    </div>
                    {row.note ? <p className="provider-booking-card__note">{row.note}</p> : null}
                    {awaiting ? <div className="provider-card__actions"><button type="button" className="provider-btn--danger" disabled={busyId === row.id} onClick={() => void decide(row.id, "rejected")}>Decline request</button><button type="button" disabled={busyId === row.id} onClick={() => void decide(row.id, "approved")}>{busyId === row.id ? "Updating…" : "Approve booking"}</button></div> : null}
                  </article>
                );
              })}
            </div>
          )}
        </>
      ) : null}

      {!loading && tab === "payments" ? (
        <>
          <div className="provider-section-intro"><h2>Payment activity</h2><p>Payment status is shown from each booking update.</p></div>
          <div className="provider-payment-summary"><article><span>Confirmed and paid</span><strong>{money(paidAmount)}</strong><small>{counts.confirmed} bookings</small></article><article><span>Awaiting customer payment</span><strong>{money(dueAmount)}</strong><small>{counts.payment} bookings</small></article></div>
          {paymentRows.length === 0 ? <div className="provider-empty"><strong>No payment activity yet</strong><span>Approved bookings and payment updates will appear here.</span></div> : (
            <div className="provider-list">
              {paymentRows.map((row) => {
                const paymentStatus = normalizedStatus(row.status);
                const paid = isConfirmed(paymentStatus);
                return <article key={row.id} className={`provider-card provider-payment-card is-${paymentStatus}`}><div className="provider-payment-card__head"><div><span className="provider-booking-card__eyebrow">{row.customerName || "Customer"} · {row.date || "Date not set"}</span><strong>{row.title}</strong></div><em className={`provider-status-chip is-${paymentStatus}`}>{paid ? "Paid" : statusLabel(paymentStatus)}</em></div><div className="provider-payment-card__amount"><span>{row.time || "Time not set"}{row.location ? ` · ${row.location}` : ""}</span><strong>{amountValue(row.amount) > 0 ? money(amountValue(row.amount)) : "Amount pending"}</strong></div></article>;
              })}
            </div>
          )}
        </>
      ) : null}

      {!loading && tab === "reports" ? (
        <>
          <div className="provider-section-intro"><h2>Rental performance</h2><p>Summary calculated from your current rental inventory and booking records.</p></div>
          <div className="provider-report-summary"><article><span>Inventory items</span><strong>{listings.length}</strong></article><article><span>Booking requests</span><strong>{bookings.length}</strong></article><article><span>Confirmed bookings</span><strong>{counts.confirmed}</strong></article><article><span>Confirmed value</span><strong>{money(paidAmount)}</strong></article></div>
          {listings.length === 0 ? <div className="provider-empty"><strong>No inventory to report</strong><span>Publish a rental listing to see booking activity by item.</span><Link className="provider-btn" to="/provider/listings/new">Create a listing</Link></div> : (
            <>
              <section className="provider-report-chart" aria-label="Booking requests by inventory item">
                <header><div><h3>Booking requests by item</h3><p>Compare customer interest across your rental inventory.</p></div><span>{bookings.length} total</span></header>
                <div className="provider-report-chart__axis"><span>0 requests</span><span>{reportMaxBookings} {reportMaxBookings === 1 ? "request" : "requests"}</span></div>
                <div className="provider-report-chart__rows">
                  {reportRows.map((report) => (
                    <div className="provider-report-chart__row" key={report.listing.id}>
                      <span className="provider-report-chart__name" title={report.listing.title}>{report.listing.title}</span>
                      <div className="provider-report-chart__track" role="img" aria-label={`${report.listing.title}: ${report.bookings} booking requests`}>
                        <span style={{ width: `${(report.bookings / reportMaxBookings) * 100}%` }} />
                      </div>
                      <b>{report.bookings}</b>
                    </div>
                  ))}
                </div>
                <p className="provider-report-chart__note">Each bar represents booking requests received for that inventory item.</p>
              </section>
              <div className="provider-report-table-wrap"><table className="provider-report-table"><thead><tr><th>Inventory item</th><th>Listing status</th><th>Requests</th><th>Awaiting</th><th>Payment due</th><th>Paid</th><th>Paid value</th></tr></thead><tbody>{reportRows.map((report) => <tr key={report.listing.id}><td><strong>{report.listing.title}</strong><small>{report.listing.category}</small></td><td><em className={`provider-status-chip is-${String(report.listing.status).toLowerCase()}`}>{listingStatusText(report.listing.status)}</em></td><td>{report.bookings}</td><td>{report.awaiting}</td><td>{report.payment}</td><td>{report.confirmed}</td><td>{money(report.paidAmount)}</td></tr>)}</tbody></table></div>
            </>
          )}
        </>
      ) : null}
      {availListing ? (
        <div className="provider-avail-modal" role="dialog" aria-modal="true" aria-label="Availability setup">
          <div className="provider-avail-modal__panel">
            <header className="provider-avail-modal__head">
              <div>
                <strong>Availability setup</strong>
                <small>{availListing.title}</small>
              </div>
              <button type="button" className="provider-btn--ghost" onClick={() => setAvailListing(null)}>Close</button>
            </header>
            {availLoading ? <p className="provider-note">Loading availability…</p> : (
              <>
                <div className="provider-avail-section">
                  <h3>Booking mode</h3>
                  <div className="provider-avail-modes">
                    <button type="button" className={availMode === "instant" ? "is-active" : ""} onClick={() => setAvailMode("instant")}>
                      <strong>Instant Booking</strong>
                      <small>Farmer pays &amp; confirms automatically</small>
                    </button>
                    <button type="button" className={availMode === "request" ? "is-active" : ""} onClick={() => setAvailMode("request")}>
                      <strong>Request Booking</strong>
                      <small>You approve before farmer pays</small>
                    </button>
                  </div>
                </div>

                <div className="provider-avail-section">
                  <h3>Recurring weekly availability</h3>
                  <div className="provider-avail-days">
                    {WEEKDAYS.map((dayLabel, dayIdx) => {
                      const dayRules = availRules
                        .map((rule, index) => ({ rule, index }))
                        .filter((item) => item.rule.weekday === dayIdx);
                      const enabled = dayRules.some((item) => item.rule.enabled);
                      return (
                        <div key={dayLabel} className={`provider-avail-day${enabled ? " is-enabled" : ""}`}>
                          <div className="provider-avail-day__head">
                            <label>
                              <input type="checkbox" checked={enabled} onChange={() => toggleWeekday(dayIdx)} />
                              <strong>{dayLabel}</strong>
                            </label>
                            {enabled ? (
                              <button type="button" className="provider-avail-add" onClick={() => addTimeWindow(dayIdx)}>+ Slot window</button>
                            ) : <small>Unavailable</small>}
                          </div>
                          {enabled ? (
                            <div className="provider-avail-windows">
                              {dayRules.filter((item) => item.rule.enabled).map(({ rule, index }) => (
                                <div key={index} className="provider-avail-window">
                                  <input type="time" value={rule.startTime} onChange={(e) => updateRule(index, { startTime: e.target.value })} />
                                  <span>to</span>
                                  <input type="time" value={rule.endTime} onChange={(e) => updateRule(index, { endTime: e.target.value })} />
                                  <select value={rule.slotDurationMinutes} onChange={(e) => updateRule(index, { slotDurationMinutes: Number(e.target.value) })}>
                                    <option value={30}>30 min slots</option>
                                    <option value={60}>60 min slots</option>
                                    <option value={120}>2 hr slots</option>
                                  </select>
                                  {dayRules.filter((item) => item.rule.enabled).length > 1 ? (
                                    <button type="button" className="provider-btn--danger" onClick={() => removeRule(index)}>×</button>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="provider-avail-section">
                  <h3>Blocked dates &amp; maintenance periods</h3>
                  <div className="provider-avail-blackout-form">
                    <input type="date" value={newBlackoutStart} onChange={(e) => setNewBlackoutStart(e.target.value)} aria-label="Start date" />
                    <input type="date" value={newBlackoutEnd} min={newBlackoutStart} onChange={(e) => setNewBlackoutEnd(e.target.value)} aria-label="End date" />
                    <input type="text" value={newBlackoutReason} onChange={(e) => setNewBlackoutReason(e.target.value)} placeholder="Reason (e.g. Maintenance)" />
                    <button type="button" onClick={addBlackout} disabled={!newBlackoutStart}>Block</button>
                  </div>
                  {availBlackouts.length > 0 ? (
                    <ul className="provider-avail-blackouts">
                      {availBlackouts.map((b, idx) => (
                        <li key={`${b.startDate}-${b.endDate}-${idx}`}>
                          <span><strong>{b.startDate}{b.endDate && b.endDate !== b.startDate ? ` → ${b.endDate}` : ""}</strong> · {b.reason || "Blocked"}</span>
                          <button type="button" className="provider-btn--danger" onClick={() => setAvailBlackouts((prev) => prev.filter((_, i) => i !== idx))}>Remove</button>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="provider-note">No blocked dates or maintenance periods set.</p>}
                </div>

                {availNotice ? <p className="provider-note">{availNotice}</p> : null}
                <div className="provider-card__actions">
                  <button type="button" className="provider-btn--ghost" onClick={() => setAvailListing(null)}>Close</button>
                  <button type="button" disabled={availSaving} onClick={() => void saveAvailability()}>
                    {availSaving ? "Saving…" : "Save availability"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
