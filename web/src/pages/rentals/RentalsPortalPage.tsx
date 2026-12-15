import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../../auth/AuthContext";
import {
  bookingStatusLabel,
  fetchMyRentalBookings,
  startBookingPayment,
  type CustomerRentalBooking
} from "../../api/rentals";
import { LocationMapPicker } from "../../components/profile/LocationMapPicker";
import { useProviderJourney } from "../../components/provider/useProviderJourney";
import { readRentalPlace, writeRentalPlace } from "./rentalPlace";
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

function isEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function minutesLeft(iso?: string | null) {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.ceil(ms / 60000));
}

export function RentalsPortalPage() {
  const { token, user } = useAuth();
  const journey = useProviderJourney(token);
  const [params] = useSearchParams();
  const savedPlace = readRentalPlace();
  const [location, setLocation] = useState(savedPlace?.label || user?.locationLabel?.trim() || "Add location");
  const [lat, setLat] = useState<number | null>(savedPlace?.lat ?? user?.locationLat ?? null);
  const [lng, setLng] = useState<number | null>(savedPlace?.lng ?? user?.locationLng ?? null);
  const [mapOpen, setMapOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [bookings, setBookings] = useState<CustomerRentalBooking[]>([]);
  const [payBusyId, setPayBusyId] = useState<number | null>(null);
  const [payError, setPayError] = useState("");
  const [payNotice, setPayNotice] = useState("");
  const profileEmail = isEmail(user?.email || "") ? String(user?.email).trim() : "";
  const [payEmail, setPayEmail] = useState(profileEmail);

  useEffect(() => {
    if (profileEmail && !payEmail) setPayEmail(profileEmail);
  }, [payEmail, profileEmail]);

  useEffect(() => {
    if (location !== "Add location") return;
    const saved = readRentalPlace();
    if (saved?.label) {
      setLocation(saved.label);
      setLat(saved.lat);
      setLng(saved.lng);
      return;
    }
    const profile = user?.locationLabel?.trim();
    if (!profile) return;
    setLocation(profile);
    setLat(user?.locationLat ?? null);
    setLng(user?.locationLng ?? null);
  }, [location, user?.locationLabel, user?.locationLat, user?.locationLng]);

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
      setPayNotice("Payment received. Your booking is confirmed.");
      void reloadBookings();
    } else {
      setPayError("Payment did not complete. You can try again while the payment window is open.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const cards = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return EXPLORE;
    return EXPLORE.filter((item) => item.title.toLowerCase().includes(needle));
  }, [query]);
  const place = (categoryId: string, sub?: string) => {
    const params = new URLSearchParams();
    if (location && location !== "Add location") params.set("location", location);
    if (lat != null && lng != null) {
      params.set("lat", String(lat));
      params.set("lng", String(lng));
    }
    if (sub) params.set("sub", sub);
    const search = params.toString();
    return `/rentals/${categoryId}${search ? `?${search}` : ""}`;
  };

  const payBooking = async (booking: CustomerRentalBooking) => {
    if (!token) return;
    const email = payEmail.trim();
    if (!isEmail(email)) {
      setPayError("Enter a valid email for PayU, such as name@gmail.com.");
      return;
    }
    setPayBusyId(booking.id);
    setPayError("");
    setPayNotice("");
    try {
      const started = await startBookingPayment(token, booking.id, {
        method: "upi",
        returnUrl: `${window.location.origin}/rentals`,
        email,
        firstname: user?.fullName?.trim() || "Customer",
        phone: user?.phone || ""
      });
      window.location.assign(started.startUrl);
    } catch (err) {
      setPayError(err instanceof Error ? err.message : "Could not start payment.");
      setPayBusyId(null);
    }
  };

  const hasPaymentDue = bookings.some((row) => String(row.status || "").toLowerCase() === "payment_pending");

  return (
    <section className="rentals-portal">
      <header className="rentals-top">
        <Link className="rentals-cart" to={place("cart")} aria-label="Cart">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M6 6h15l-1.5 9h-12L5 3H2" />
            <circle cx="9" cy="20" r="1.4" />
            <circle cx="18" cy="20" r="1.4" />
          </svg>
        </Link>
      </header>

      <div className="rentals-title-row">
        <div className="rentals-title">
          <h1>Rentals</h1>
          <p>Rent farm equipment, land and services near you</p>
        </div>
        <Link className="rentals-provider" to={journey.to}>
          Become a Provider
        </Link>
      </div>

      <button type="button" className="rentals-portal__location" onClick={() => setMapOpen(true)}>
        <span className="rentals-pin" aria-hidden>
          <svg viewBox="0 0 24 24">
            <path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Z" />
            <circle cx="12" cy="10" r="2.2" />
          </svg>
        </span>
        <span>
          <span className="rentals-portal__kicker">Your location</span>
          <span className="rentals-portal__location-value">{location}</span>
        </span>
      </button>
      <LocationMapPicker
        open={mapOpen}
        label={location === "Add location" ? "" : location}
        lat={lat}
        lng={lng}
        onClose={() => setMapOpen(false)}
        onSelect={(value) => {
          setLocation(value.label);
          setLat(value.lat);
          setLng(value.lng);
          writeRentalPlace({ label: value.label, lat: value.lat, lng: value.lng });
          setMapOpen(false);
        }}
      />

      <Link className="rentals-hero" to={place("machinery")}>
        <img src="/rentals/hero-tractor.png" alt="" />
        <span>
          <strong>
            Need Farm
            <br />
            <em>Equipment?</em>
          </strong>
          <small>Rent tractors, harvesters, tools and more from trusted providers near you.</small>
          <b>Explore Rentals →</b>
        </span>
      </Link>

      <div className="rentals-shortcuts">
        {SHORTCUTS.map((item) => (
          <Link key={item.id} className="rentals-shortcut" to={place(item.id)}>
            <ShortcutIcon name={item.icon} />
            {item.label}
          </Link>
        ))}
      </div>

      <label className="rentals-search">
        <svg viewBox="0 0 24 24" aria-hidden>
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4 4" />
        </svg>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search tractors, harvesters, sprayers, land..."
        />
      </label>

      <div className="rentals-section-head">
        <h2>Explore Categories</h2>
        <Link to={place("all")}>View All →</Link>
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
            <span>{item.title}</span>
          </Link>
        ))}
      </div>

      <div className="rentals-confidence">
        <strong>Book with Confidence</strong>
        <div>
          <span>Verified Providers</span>
          <span>Real-time Availability</span>
          <span>In-app Support</span>
        </div>
      </div>

      <div className="rentals-section-head">
        <h2>Your bookings</h2>
      </div>
      {payError ? <p className="rentals-error">{payError}</p> : null}
      {payNotice ? <p className="rentals-note">{payNotice}</p> : null}
      {hasPaymentDue ? (
        <label className="rentals-book-sheet__field">
          <span>Email for PayU</span>
          <input
            type="email"
            value={payEmail}
            onChange={(event) => setPayEmail(event.target.value)}
            placeholder="name@gmail.com"
            autoComplete="email"
          />
          {!isEmail(payEmail) ? (
            <span className="rentals-note">PayU needs an email. Your profile may have a phone number there instead.</span>
          ) : null}
        </label>
      ) : null}
      {bookings.length === 0 ? (
        <p className="rentals-note">Use Book Now on a listing to request a slot. Approved bookings show a 30-minute Pay button here.</p>
      ) : (
        <div className="rentals-list">
          {bookings.map((booking) => {
            const status = String(booking.status || "").toLowerCase();
            const left = minutesLeft(booking.paymentDueAt);
            const amount = Number(booking.amount);
            return (
              <article key={booking.id} className="rentals-card">
                <h3>{booking.title}</h3>
                <p>
                  {booking.date || "Date not set"}
                  {booking.time ? ` · ${booking.time}` : ""}
                  {booking.location ? ` · ${booking.location}` : ""}
                  {` · ${bookingStatusLabel(booking.status)}`}
                  {Number.isFinite(amount) && amount > 0 ? ` · ₹${Math.round(amount).toLocaleString("en-IN")}` : ""}
                </p>
                {status === "payment_pending" ? (
                  <div className="rentals-card__row">
                    <button type="button" disabled={payBusyId === booking.id} onClick={() => void payBooking(booking)}>
                      {payBusyId === booking.id ? "Opening PayU…" : left != null ? `Pay now (${left} min left)` : "Pay now"}
                    </button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
