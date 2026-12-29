import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { fetchMapsConfig } from "../../api/places";
import { useAuth } from "../../auth/AuthContext";
import {
  bookingStatusLabel,
  cancelRentalBooking,
  fetchMyRentalBookings,
  fetchPublicRentals,
  type PublicRentalListing,
  type CustomerRentalBooking
} from "../../api/rentals";
import { LocationMapPicker, reverseGeocodeLocation } from "../../components/profile/LocationMapPicker";
import { useProviderJourney } from "../../components/provider/useProviderJourney";
import { machinerySubForListing, portalCategoryForListing } from "./rentalCatalog";
import { readRentalPlace, writeRentalPlace } from "./rentalPlace";
import { clearWebRentalCart, getWebRentalCartCount, subscribeWebRentalCart } from "./rentalCart";
import "./RentalsPortal.css";

const SHORTCUTS = [
  { id: "machinery", label: "Equipment Rentals", icon: "tractor" },
  { id: "land", label: "Land Rentals", icon: "sprout" },
  { id: "labour", label: "Farm Services", icon: "person" },
  { id: "drone", label: "Drone Services", icon: "drone" }
] as const;

const EXPLORE = [
  { id: "tractors", categoryId: "machinery", title: "Tractors", image: "/rentals/red-tractor.png" },
  { id: "harvesters", categoryId: "machinery", title: "Harvesters", image: "/rentals/harvester.png" },
  { id: "implements", categoryId: "machinery", title: "Implements", image: "/rentals/implement.png" },
  { id: "drones", categoryId: "drone", title: "Drones", image: "/rentals/drone.png" }
];

function ShortcutIcon({ name }: { name: (typeof SHORTCUTS)[number]["icon"] }) {
  if (name === "sprout") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden>
        <path d="M12 21V11" />
        <path d="M12 13c0-4 2.5-7 7-8-1 5-4 8-7 8Z" />
        <path d="M12 15c0-3-2-5.5-6-6.5 1 4 3.2 6.5 6 6.5Z" />
      </svg>
    );
  }
  if (name === "person") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden>
        <circle cx="12" cy="8" r="3" />
        <path d="M6.5 19c.8-2.6 2.8-4 5.5-4s4.7 1.4 5.5 4" />
      </svg>
    );
  }
  if (name === "drone") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden>
        <circle cx="6" cy="7" r="2.2" />
        <circle cx="18" cy="7" r="2.2" />
        <circle cx="6" cy="17" r="2.2" />
        <circle cx="18" cy="17" r="2.2" />
        <path d="M8 8.2 10.2 10.5h3.6L16 8.2M8 15.8 10.2 13.5h3.6L16 15.8" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M4 16.5h16M6.5 16.5v-4h11v4M8 12.5 10 8h4l2 4.5" />
      <path d="M7.5 16.5a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Zm9 0a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Z" />
    </svg>
  );
}

function minutesLeft(iso?: string | null, now = Date.now()) {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now;
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.ceil(ms / 60000));
}

export function RentalsPortalPage() {
  const { token, user } = useAuth();
  const journey = useProviderJourney(token);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const savedPlace = readRentalPlace();
  const [location, setLocation] = useState(savedPlace?.label || user?.locationLabel?.trim() || "Finding current location…");
  const [lat, setLat] = useState<number | null>(savedPlace?.lat ?? user?.locationLat ?? null);
  const [lng, setLng] = useState<number | null>(savedPlace?.lng ?? user?.locationLng ?? null);
  const locationManuallyChanged = useRef(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [query, setQuery] = useState("");
  const cartCount = useSyncExternalStore(subscribeWebRentalCart, getWebRentalCartCount, () => 0);
  const [listings, setListings] = useState<PublicRentalListing[] | null>(null);
  const [bookings, setBookings] = useState<CustomerRentalBooking[]>([]);
  const [clock, setClock] = useState(Date.now());
  const [payError, setPayError] = useState("");
  const [payNotice, setPayNotice] = useState("");

  useEffect(() => {
    if (!navigator.geolocation) {
      if (!savedPlace?.label && !user?.locationLabel?.trim()) setLocation("Location unavailable — choose an area");
      return;
    }
    let active = true;
    const handlePos = (position: GeolocationPosition) => {
      const nextLat = position.coords.latitude;
      const nextLng = position.coords.longitude;
      if (active && !locationManuallyChanged.current) {
        setLocation("Current location");
        setLat(nextLat);
        setLng(nextLng);
        writeRentalPlace({ label: "Current location", lat: nextLat, lng: nextLng });
      }
      void fetchMapsConfig(token)
        .catch(() => ({ key: "" }))
        .then((cfg) => reverseGeocodeLocation(nextLat, nextLng, cfg?.key))
        .then((label) => {
          if (!active || locationManuallyChanged.current) return;
          setLocation(label);
          setLat(nextLat);
          setLng(nextLng);
          writeRentalPlace({ label, lat: nextLat, lng: nextLng });
        });
    };
    const handleFail = () => {
      if (active && !locationManuallyChanged.current && !savedPlace?.label && !user?.locationLabel?.trim()) {
        setLocation("Location unavailable — choose an area");
      }
    };
    navigator.geolocation.getCurrentPosition(
      handlePos,
      (err) => {
        if (err.code === 1) {
          handleFail();
          return;
        }
        navigator.geolocation.getCurrentPosition(handlePos, handleFail, {
          enableHighAccuracy: false,
          timeout: 8000,
          maximumAge: 60000
        });
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
    return () => { active = false; };
  // Read saved/profile values once when the Rentals page opens; current location takes priority when available.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let active = true;
    setListings(null);
    fetchPublicRentals(token, { lat, lng })
      .then((data) => {
        if (active) setListings((data.listings || []).filter((row) => String(row.status || "").toLowerCase() === "approved"));
      })
      .catch(() => {
        if (active) setListings(null);
      });
    return () => { active = false; };
  }, [token, lat, lng]);

  const listingCounts = useMemo(() => {
    if (!listings) return null;
    const counts: Record<string, number> = {};
    for (const row of listings) {
      const category = portalCategoryForListing(row.category, row.title);
      counts[category] = (counts[category] || 0) + 1;
      if (category === "machinery") {
        const sub = machinerySubForListing(row.category, row.title);
        counts[sub] = (counts[sub] || 0) + 1;
      }
    }
    return counts;
  }, [listings]);

  const countBadge = (id: string) => listingCounts ? (
    <b className="rentals-listing-count" aria-label={`${listingCounts[id] || 0} listings`}>
      {listingCounts[id] || 0}
    </b>
  ) : null;

  const reloadBookings = async () => {
    if (!token) return;
    try {
      const data = await fetchMyRentalBookings(token);
      setBookings(data.bookings || []);
    } catch {
      setBookings([]);
    }
  };

  useEffect(() => {
    if (!token) return;
    let active = true;
    void fetchMyRentalBookings(token)
      .then((data) => {
        if (active) setBookings(data.bookings || []);
      })
      .catch(() => {
        if (active) setBookings([]);
      });
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    const status = params.get("payu");
    if (!status) return;
    if (status === "success") {
      clearWebRentalCart();
      setPayNotice("Payment verified. Your booking is confirmed.");
      void reloadBookings();
    } else if (status === "refund_initiated") {
      clearWebRentalCart();
      setPayError("Your payment arrived after the reservation expired and the slot was taken. A refund has been initiated.");
      void reloadBookings();
    } else {
      setPayError("Payment did not complete. Temporary slot reservations have been released.");
      void reloadBookings();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const handleCancelBooking = async (bookingId: number) => {
    if (!token || !window.confirm("Cancel this booking and release the slot?")) return;
    try {
      await cancelRentalBooking(token, bookingId);
      setPayNotice("Booking cancelled and slot released.");
      void reloadBookings();
    } catch (err) {
      setPayError(err instanceof Error ? err.message : "Could not cancel this booking.");
    }
  };

  const cards = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return EXPLORE;
    return EXPLORE.filter((item) => item.title.toLowerCase().includes(needle));
  }, [query]);
  const place = (categoryId: string, sub?: string) => {
    const params = new URLSearchParams();
    if (location && !["Add location", "Finding current location…", "Current location", "Location unavailable — choose an area"].includes(location)) {
      params.set("location", location);
    }
    if (lat != null && lng != null) {
      params.set("lat", String(lat));
      params.set("lng", String(lng));
    }
    if (sub) params.set("sub", sub);
    const search = params.toString();
    return `/rentals/${categoryId}${search ? `?${search}` : ""}`;
  };

  const hasPaymentDue = bookings.some((row) => {
    const st = String(row.status || "").toLowerCase();
    return (st === "payment_pending" || st === "reserved") && minutesLeft(row.reservationExpiresAt || row.paymentDueAt, clock) !== 0;
  });
  const bookingCounts = {
    pending: bookings.filter((row) => String(row.status || "").toLowerCase() === "held").length,
    confirmed: bookings.filter((row) => ["confirmed", "approved"].includes(String(row.status || "").toLowerCase())).length,
    payment: bookings.filter((row) => {
      const st = String(row.status || "").toLowerCase();
      return (st === "payment_pending" || st === "reserved") && minutesLeft(row.reservationExpiresAt || row.paymentDueAt, clock) !== 0;
    }).length,
    completed: bookings.filter((row) => String(row.status || "").toLowerCase() === "completed").length,
    expired: bookings.filter((row) => {
      const status = String(row.status || "").toLowerCase();
      return status === "expired" || ((status === "payment_pending" || status === "reserved") && minutesLeft(row.reservationExpiresAt || row.paymentDueAt, clock) === 0);
    }).length,
    declined: bookings.filter((row) => ["rejected", "declined", "cancelled", "payment_failed"].includes(String(row.status || "").toLowerCase())).length
  };

  useEffect(() => {
    if (!hasPaymentDue) return;
    const timer = window.setInterval(() => setClock(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, [hasPaymentDue]);

  return (
    <section className="rentals-portal">
      <header className="rentals-top">
        <label className="rentals-search" aria-label="Search rental categories">
          <svg viewBox="0 0 24 24" aria-hidden>
            <circle cx="11" cy="11" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
          <input
            id="rentals-payment-email"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search tractors, harvesters, sprayers, land..."
          />
        </label>
        <button type="button" className="rentals-portal__location" onClick={() => setMapOpen(true)}>
          <span className="rentals-pin" aria-hidden>
            <svg viewBox="0 0 24 24">
              <path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Z" />
              <circle cx="12" cy="10" r="2.2" />
            </svg>
          </span>
          <span>
            <span className="rentals-portal__kicker">Your area</span>
            <span className="rentals-portal__location-value">{location}</span>
          </span>
        </button>
        <Link className="rentals-cart" to={place("cart")} aria-label={`Cart, ${cartCount} ${cartCount === 1 ? "item" : "items"}`}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M6 6h15l-1.5 9h-12L5 3H2" />
            <circle cx="9" cy="20" r="1.4" />
            <circle cx="18" cy="20" r="1.4" />
          </svg>
          {cartCount > 0 ? <span className="rentals-cart__count" aria-hidden="true">{cartCount > 99 ? "99+" : cartCount}</span> : null}
        </Link>
        <Link className="rentals-provider" to={journey.to}>Become a Provider</Link>
      </header>
      <LocationMapPicker
        open={mapOpen}
        label={location === "Add location" ? "" : location}
        lat={lat}
        lng={lng}
        onClose={() => setMapOpen(false)}
        onSelect={(value) => {
          locationManuallyChanged.current = true;
          setLocation(value.label);
          setLat(value.lat);
          setLng(value.lng);
          writeRentalPlace({ label: value.label, lat: value.lat, lng: value.lng });
          setMapOpen(false);
        }}
      />

      <Link className="rentals-hero" to={place("machinery")}>
        <img src="/rentals/hero-tractor.png" alt="" />
        <span className="rentals-hero__content">
          <small className="rentals-hero__eyebrow">Rent farm equipment</small>
          <strong>
            Find the Right Equipment
            <br />
            for <em>Your Farm</em>
          </strong>
          <small>Rent tractors, harvesters, tools and more from trusted providers near you.</small>
          <b>Browse Equipment <span aria-hidden>→</span></b>
        </span>
        <span className="rentals-hero__trust" aria-label="Rental benefits">
          <span><b aria-hidden>✓</b> Verified Providers</span>
          <span><b aria-hidden>↗</b> Real-time Availability</span>
          <span><b aria-hidden>♡</b> In-app Support</span>
        </span>
      </Link>

      <div className="rentals-section-head rentals-section-head--start">
        <div>
          <h2>Popular equipment</h2>
          <p>Choose a category to explore rentals near you.</p>
        </div>
        <Link to={place("all")}>View all <span aria-hidden>→</span></Link>
      </div>
      {cards.length === 0 ? <p className="rentals-note">No rentals match that search.</p> : null}
      <div className="rentals-photos">
        {cards.map((item) => (
          <Link
            key={item.id}
            className="rentals-photo"
            to={place(item.categoryId, item.categoryId === "machinery" ? item.id : undefined)}
          >
            <img src={item.image} alt="" />
            <span className="rentals-photo__label"><strong>{item.title}</strong>{countBadge(item.categoryId === "machinery" ? item.id : item.categoryId)}</span>
          </Link>
        ))}
      </div>

      <div className="rentals-section-head rentals-section-head--other">
        <div><h2>More ways to rent</h2><p>Browse land, farm services, and specialist equipment.</p></div>
      </div>
      <div className="rentals-shortcuts">
        {SHORTCUTS.map((item) => (
          <Link key={item.id} className="rentals-shortcut" to={place(item.id)}>
            <ShortcutIcon name={item.icon} />
            <span>{item.label}</span>
            {countBadge(item.id)}
          </Link>
        ))}
      </div>

      <section className="rentals-bookings" id="recent-rentals-bookings">
        <div className="rentals-bookings__head">
          <div className="rentals-bookings__title">
            <span aria-hidden>▦</span>
            <div><h2>My Bookings</h2><p>Track your current and past bookings</p></div>
          </div>
          <span className="rentals-bookings__total">{bookings.length} total</span>
        </div>
        <div className="rentals-booking-stats" aria-label="Booking status summary">
          <div className="is-pending"><b>{bookingCounts.pending}</b><span>Awaiting approval</span></div>
          <div className="is-confirmed"><b>{bookingCounts.confirmed}</b><span>Confirmed</span></div>
          <div className="is-payment"><b>{bookingCounts.payment}</b><span>Payment due</span></div>
          <div className="is-completed"><b>{bookingCounts.completed}</b><span>Completed</span></div>
          <div className="is-expired"><b>{bookingCounts.expired}</b><span>Expired</span></div>
          <div className="is-declined"><b>{bookingCounts.declined}</b><span>Declined</span></div>
        </div>
        <div className="rentals-section-head rentals-bookings__recent-head">
          <h3>Recent bookings</h3>
        </div>
      {payError ? <p className="rentals-error">{payError}</p> : null}
      {payNotice ? <p className="rentals-note">{payNotice}</p> : null}
      {bookings.length === 0 ? (
        <p className="rentals-note">Use Book Now on a listing to request a slot. Approved bookings show a 30-minute Pay button here.</p>
      ) : (
        <div className="rentals-list">
          {bookings.map((booking) => {
            const status = String(booking.status || "").toLowerCase();
            const dueIso = booking.reservationExpiresAt || booking.paymentDueAt;
            const left = minutesLeft(dueIso, clock);
            const isPayableStatus = status === "payment_pending" || status === "reserved";
            const paymentExpired = isPayableStatus && left === 0;
            const statusClass = paymentExpired ? "expired" : status.replace(/[^a-z0-9_-]/g, "-");
            const amount = Number(booking.amount);
            const canCancel = !paymentExpired && ["reserved", "held", "payment_pending"].includes(status);
            return (
              <article key={booking.id} className={`rentals-card rentals-booking-card is-${statusClass}`}>
                <div className="rentals-booking-card__head">
                  <div>
                    {booking.bookingCode ? <small style={{ color: "#c9ff35", fontWeight: 700, fontSize: 11 }}>{booking.bookingCode}</small> : null}
                    <h3>{booking.title}</h3>
                  </div>
                  <span className="rentals-booking-card__status">
                    {paymentExpired ? "Expired" : status === "held" ? "Awaiting approval" : bookingStatusLabel(booking.status)}
                  </span>
                </div>
                <div className="rentals-booking-card__meta">
                  <span>{booking.date || "Date not set"}{booking.time ? ` · ${booking.time}` : ""}</span>
                  {booking.location ? <span>{booking.location}</span> : null}
                </div>
                {Number.isFinite(amount) && amount > 0 ? (
                  <strong className="rentals-booking-card__amount">₹{Math.round(amount).toLocaleString("en-IN")}</strong>
                ) : null}
                {isPayableStatus && !paymentExpired ? (
                  <div className="rentals-booking-card__payment">
                    <span>{left != null ? `Pay within ${left} min` : "Payment is due"}</span>
                    <button type="button" onClick={() => navigate(`/rentals/cart?bookingId=${booking.id}`)}>
                      Pay now
                    </button>
                  </div>
                ) : null}
                {canCancel ? (
                  <button type="button" style={{ background: "transparent", color: "#ffaaaa", border: "1px solid rgba(255,170,170,.25)", borderRadius: 10, padding: "6px 10px", fontSize: 12, cursor: "pointer" }} onClick={() => void handleCancelBooking(booking.id)}>
                    Cancel &amp; release slot
                  </button>
                ) : null}
                {paymentExpired ? <p className="rentals-booking-card__expired">Payment window ended. Slot has been released.</p> : null}
              </article>
            );
          })}
        </div>
      )}
      </section>
    </section>
  );
}
