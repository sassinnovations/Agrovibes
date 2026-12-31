import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../auth/AuthContext";
import { fetchProviderKycStatus, fetchProviderListings, type ProviderListing } from "../../api/providerKyc";
import { listingImage } from "./listingImages";
import { ProviderAvailabilityModal } from "./ProviderAvailabilityModal";
import { listingStatusText } from "./providerStatus";
import { usePullToRefresh } from "./usePullToRefresh";

export function ProviderListingsPage() {
  const { token } = useAuth();
  const [rows, setRows] = useState<ProviderListing[]>([]);
  const [status, setStatus] = useState("not_submitted");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [channel, setChannel] = useState("all");
  const [listingStatus, setListingStatus] = useState("all");
  const [availListing, setAvailListing] = useState<ProviderListing | null>(null);
  const pageRef = useRef<HTMLElement>(null);

  const load = async () => {
    if (!token) return;
    try {
      const [kyc, listed] = await Promise.all([fetchProviderKycStatus(token), fetchProviderListings(token)]);
      setStatus(kyc.status);
      setRows(listed.listings || []);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load listings.");
    }
  };

  const pull = usePullToRefresh(pageRef, load);
  const visibleRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      const matchesText = !needle || [row.title, row.category, row.channel].join(" ").toLowerCase().includes(needle);
      const matchesChannel = channel === "all" || row.channel === channel;
      const matchesStatus = listingStatus === "all" || String(row.status).toLowerCase() === listingStatus;
      return matchesText && matchesChannel && matchesStatus;
    });
  }, [rows, search, channel, listingStatus]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <section className="provider-panel" ref={pageRef}>
      <div className={`provider-pull${pull.open ? " is-open" : ""}`}>{pull.open ? pull.label : ""}</div>
      <header className="provider-listings__head">
        <div><span className="provider-rental__eyebrow">Listing management</span><h1>Your listings</h1><p>Review approval status, update details, and keep your inventory current.</p></div>
        <Link className="provider-btn" to="/provider/listings/new">+ New listing</Link>
      </header>
      <div className="provider-listings__stats"><article><span>Total listings</span><strong>{rows.length}</strong></article><article><span>Approved</span><strong>{rows.filter((row) => String(row.status).toLowerCase() === "approved").length}</strong></article><article><span>In review</span><strong>{rows.filter((row) => String(row.status).toLowerCase() === "pending").length}</strong></article><article><span>Needs attention</span><strong>{rows.filter((row) => String(row.status).toLowerCase() === "rejected").length}</strong></article></div>
      {status !== "approved" ? (
        <p className="provider-note">
          {status === "rejected"
            ? "Admin rejected your KYC. Verify Aadhaar again. A business also needs PAN or GST."
            : "Admin review is required before your listings go live to customers."}
        </p>
      ) : null}
      {error ? <p className="provider-error">{error}</p> : null}
      <div className="provider-listing-filters">
        <input aria-label="Search listings" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search listings" />
        <select aria-label="Filter by channel" value={channel} onChange={(event) => setChannel(event.target.value)}><option value="all">All channels</option>{Array.from(new Set(rows.map((row) => row.channel))).filter(Boolean).map((item) => <option key={item} value={item}>{item}</option>)}</select>
        <select aria-label="Filter by status" value={listingStatus} onChange={(event) => setListingStatus(event.target.value)}><option value="all">All statuses</option><option value="approved">Approved</option><option value="pending">In review</option><option value="rejected">Needs attention</option><option value="unpublished">Unpublished</option></select>
      </div>
      <div className="provider-list provider-list--inventory">
        {visibleRows.map((row) => {
          const photo = row.imageUrl || listingImage(row.id);
          return (
            <article key={row.id} className="provider-card provider-inventory-card provider-listing-card">
              {photo ? <img className="provider-card__photo" src={photo} alt="" loading="lazy" /> : null}
              <div className="provider-listing-card__title"><strong>{row.title}</strong><em className={`provider-status-chip is-${String(row.status).toLowerCase()}`}>{listingStatusText(row.status)}</em></div>
              <span className="provider-listing-card__category">{row.category} · {row.channel}</span>
              {row.dailyRate != null ? <strong className="provider-inventory-card__rate">₹{Math.round(Number(String(row.dailyRate).replace(/[^0-9.]/g, "")) || 0).toLocaleString("en-IN")}{row.rateUnit ? ` / ${row.rateUnit}` : ""}</strong> : null}
              {["rental", "services"].includes(String(row.channel || "rental").toLowerCase()) ? (
                <div className="provider-card__actions">
                  <button type="button" onClick={() => setAvailListing(row)}>Availability</button>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
      {visibleRows.length === 0 ? <div className="provider-empty"><strong>{rows.length ? "No listings match these filters" : "No listings yet"}</strong><span>{rows.length ? "Try a different search or filter." : "Start by creating your first listing."}</span>{rows.length === 0 ? <Link className="provider-btn" to="/provider/listings/new">Create a listing</Link> : null}</div> : null}
      {token && availListing ? (
        <ProviderAvailabilityModal
          token={token}
          listing={availListing}
          onClose={() => setAvailListing(null)}
        />
      ) : null}
    </section>
  );
}
