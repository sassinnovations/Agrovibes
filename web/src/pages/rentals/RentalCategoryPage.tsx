import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  bookPublicRental,
  fetchPublicRentals,
  fetchRentalSlots,
  type PublicRentalListing,
  type RentalSlot
} from "../../api/rentals";
import { useAuth } from "../../auth/AuthContext";
import { machinerySubForListing, portalCategoryForListing, RENTAL_CATEGORIES, rentalCategoryById } from "./rentalCatalog";
import { addWebRentalCart } from "./rentalCart";
import { readRentalPlace, writeRentalPlace } from "./rentalPlace";
import "./RentalsPortal.css";

function rateLabel(row: PublicRentalListing) {
  const amount = Number(String(row.dailyRate ?? "").replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return "Rate on request";
  const unit = row.rateUnit?.trim();
  return `₹${Math.round(amount).toLocaleString("en-IN")}${unit ? ` / ${unit}` : ""}`;
}

function todayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function isDatePast(date: string) {
  return Boolean(date) && date < todayIso();
}

function formatDateForEntry(iso: string) {
  const [year, month, day] = iso.split("-");
  return year && month && day ? `${day}-${month}-${year}` : "";
}

function parseDateEntry(value: string) {
  const match = value.trim().match(/^(\d{2})[-/.](\d{2})[-/.](\d{4})$/);
  if (!match) return "";
  const [, day, month, year] = match;
  const candidate = new Date(Number(year), Number(month) - 1, Number(day));
  if (candidate.getFullYear() !== Number(year) || candidate.getMonth() !== Number(month) - 1 || candidate.getDate() !== Number(day)) return "";
  return `${year}-${month}-${day}`;
}

function calendarDays(month: Date) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = new Date(first);
  start.setDate(1 - first.getDay());
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    return { date, iso, inMonth: date.getMonth() === month.getMonth() };
  });
}

function isSlotPast(date: string, time: string, now = Date.now()) {
  if (date !== todayIso()) return false;
  const match = time.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return false;
  let hour = Number(match[1]) % 12;
  if (match[3].toUpperCase() === "PM") hour += 12;
  const slotDate = new Date();
  slotDate.setHours(hour, Number(match[2]), 0, 0);
  return slotDate.getTime() <= now;
}

export function RentalCategoryPage() {
  const { token, user } = useAuth();
  const navigate = useNavigate();
  const { categoryId = "all" } = useParams();
  const [params] = useSearchParams();
  const savedPlace = readRentalPlace();
  const location = params.get("location") || savedPlace?.label || user?.locationLabel?.trim() || "Add location";
  // `sub` is only meaningful for machinery. Ignore stale category filters that
  // may remain in copied/old links so they cannot label or narrow other pages.
  const machinerySub = categoryId === "machinery"
    ? String(params.get("sub") || "").trim().toLowerCase()
    : "";
  const nearLat = Number(params.get("lat"));
  const nearLng = Number(params.get("lng"));
  const lat = Number.isFinite(nearLat) ? nearLat : savedPlace?.lat ?? user?.locationLat;
  const lng = Number.isFinite(nearLng) ? nearLng : savedPlace?.lng ?? user?.locationLng;
  const search = (() => {
    const next = new URLSearchParams();
    if (location) next.set("location", location);
    if (lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
      next.set("lat", String(lat));
      next.set("lng", String(lng));
    }
    if (machinerySub) next.set("sub", machinerySub);
    const query = next.toString();
    return query ? `?${query}` : "";
  })();
  const category = categoryId === "all" ? null : rentalCategoryById(categoryId);
  const [rows, setRows] = useState<PublicRentalListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [bookRow, setBookRow] = useState<PublicRentalListing | null>(null);
  const [bookDate, setBookDate] = useState(todayIso());
  const [dateEntry, setDateEntry] = useState(formatDateForEntry(todayIso()));
  const [bookTime, setBookTime] = useState("");
  const [slots, setSlots] = useState<RentalSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [clock, setClock] = useState(Date.now());
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), 1);
  });

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!location || location === "Add location" || lat == null || lng == null) return;
    if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return;
    writeRentalPlace({ label: location, lat: Number(lat), lng: Number(lng) });
  }, [location, lat, lng]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchPublicRentals(token, { lat, lng })
      .then((data) => {
        if (!active) return;
        setRows((data.listings || []).filter((row) => String(row.status || "").toLowerCase() === "approved"));
        setError("");
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Could not load rentals.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, lat, lng]);

  useEffect(() => {
    if (!token || !bookRow || bookDate.length < 4) {
      setSlots([]);
      return;
    }
    let active = true;
    setSlotsLoading(true);
    fetchRentalSlots(token, bookRow.id, bookDate)
      .then((data) => {
        if (!active) return;
        setSlots(data.slots || []);
        setBookTime((prev) => {
          const stillOpen = (data.slots || []).some((slot) => slot.time === prev && slot.available);
          return stillOpen ? prev : "";
        });
      })
      .catch(() => {
        if (active) setSlots([]);
      })
      .finally(() => {
        if (active) setSlotsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, bookRow, bookDate]);

  const listings = useMemo(() => {
    if (!category) return rows;
    return rows.filter((row) => {
      if (portalCategoryForListing(row.category, row.title) !== category.id) return false;
      if (category.id === "machinery" && machinerySub) {
        return machinerySubForListing(row.category, row.title) === machinerySub;
      }
      return true;
    });
  }, [category, machinerySub, rows]);

  const openBookNow = (row: PublicRentalListing) => {
    if (!token) {
      setError("Sign in again to book this listing.");
      return;
    }
    if (Number(row.providerUserId) > 0 && Number(row.providerUserId) === Number(user?.id)) {
      setError("You cannot book your own listing.");
      return;
    }
    const amount = Number(String(row.dailyRate ?? "").replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(amount) || amount < 1) {
      setError("This listing needs a rate before it can be booked.");
      return;
    }
    setError("");
    setNotice("");
    setBookDate(todayIso());
    setDateEntry(formatDateForEntry(todayIso()));
    setBookTime("");
    setBookRow(row);
  };

  const submitBookNow = async () => {
    if (!token || !bookRow) return;
    if (bookDate.length < 4) {
      setError("Choose a date.");
      return;
    }
    if (isDatePast(bookDate)) {
      setBookTime("");
      setError("Past dates cannot be booked. Choose today or a future date.");
      return;
    }
    if (!bookTime) {
      setError("Choose an available time slot.");
      return;
    }
    if (isSlotPast(bookDate, bookTime)) {
      setBookTime("");
      setError("That time has already passed. Choose a later available time.");
      return;
    }
    setBusyId(bookRow.id);
    setError("");
    setNotice("");
    try {
      await bookPublicRental(token, {
        listingId: String(bookRow.id),
        date: bookDate,
        time: bookTime,
        location: location === "Add location" ? "" : location
      });
      setNotice(`${bookRow.title} requested for ${bookDate} at ${bookTime}. The provider will approve or reject.`);
      setBookRow(null);
      navigate("/rentals");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The booking was not saved.");
    } finally {
      setBusyId(null);
    }
  };

  const addToCart = (row: PublicRentalListing) => {
    const amount = Number(String(row.dailyRate ?? "").replace(/[^0-9.]/g, ""));
    addWebRentalCart({
      listingId: String(row.id),
      title: row.title,
      category: row.category,
      unitPrice: Number.isFinite(amount) && amount > 0 ? amount : 0,
      quantity: 1,
      imageUrl: row.imageUrl || undefined
    });
    navigate(`/rentals/cart${search}`);
  };

  return (
    <section className="rentals-portal">
      <Link className="rentals-back" to={category ? `/rentals/all${search}` : `/rentals${search}`}>
        Back
      </Link>
      <h2>
        {category
          ? machinerySub === "tractors"
            ? "Tractors"
            : machinerySub === "harvesters"
              ? "Harvesters"
              : machinerySub === "implements"
                ? "Implements"
                : category.title
          : "All rentals"}
      </h2>
      <p className="rentals-category-intro">{category ? category.blurb : `Showing approved rentals near ${location}. Choose an item to see its rate and request a time.`}</p>
      {error ? <p className="rentals-error">{error}</p> : null}
      {notice ? <p className="rentals-note">{notice}</p> : null}

      {!category ? (
        <div className="rentals-grid">
          {RENTAL_CATEGORIES.map((item) => (
            <Link
              key={item.id}
              className="rentals-tile"
              style={{ backgroundImage: `linear-gradient(180deg, transparent 30%, rgba(0,0,0,0.72)), url(${item.image})` }}
              to={`/rentals/${item.id}${search}`}
            >
              <span>{item.title}</span>
            </Link>
          ))}
        </div>
      ) : null}

      {loading ? <p className="rentals-note">Loading approved listings…</p> : null}
      {!loading && listings.length === 0 ? (
        <p className="rentals-note">
          No approved listings within your area yet. A listing appears here after admin approval, and only when you are inside the 5–10 km distance the provider posted.
        </p>
      ) : null}
      <div className="rentals-list">
        {listings.map((row) => (
          <article key={row.id} className="rentals-card">
            {(() => {
              const categoryId = portalCategoryForListing(row.category, row.title);
              const fallback = RENTAL_CATEGORIES.find((item) => item.id === categoryId)?.image;
              const src = row.imageUrl || fallback;
              if (!src) return null;
              return (
                <img
                  className={row.imageUrl ? "rentals-card__photo" : "rentals-card__photo rentals-card__photo--fit"}
                  src={src}
                  alt=""
                />
              );
            })()}
            <span className="rentals-card__eyebrow">{row.category || category?.title || "Farm rental"}</span>
            <strong>{row.title}</strong>
            <div className="rentals-card__meta">
              {row.providerName ? <span>Provider · {row.providerName}</span> : null}
              {row.locationLabel ? <span>{row.locationLabel}</span> : null}
              {row.distanceKm != null && row.distanceKm !== "" ? <span>{row.distanceKm} km away</span> : null}
            </div>
            <div className="rentals-card__rate">{rateLabel(row)}</div>
            {Number(row.providerUserId) === Number(user?.id) ? (
              <p className="rentals-note">This is your listing. You can book other providers only.</p>
            ) : (
              <div className="rentals-card__row">
                <button type="button" onClick={() => addToCart(row)}>
                  Add to Cart
                </button>
                <button type="button" disabled={busyId === row.id} onClick={() => openBookNow(row)}>
                  Book Now
                </button>
              </div>
            )}
          </article>
        ))}
      </div>

      {bookRow ? (
        <div className="rentals-book-sheet" role="dialog" aria-modal="true" aria-label="Book Now">
          <div className="rentals-book-sheet__panel">
            <header>
              <strong>Book Now</strong>
              <button type="button" className="rentals-book-sheet__close" onClick={() => setBookRow(null)} aria-label="Close">
                ×
              </button>
            </header>
            <p className="rentals-note">
              {bookRow.title} · {rateLabel(bookRow)}
            </p>
            <label className="rentals-book-sheet__field">
              <span>Date <small>Enter DD-MM-YYYY or choose from the calendar</small></span>
              <div className="rentals-book-sheet__date-controls">
                <input
                  type="text"
                  inputMode="numeric"
                  value={dateEntry}
                  placeholder="DD-MM-YYYY"
                  aria-label="Booking date in day, month, year format"
                  onChange={(event) => {
                    const value = event.target.value;
                    setDateEntry(value);
                    setBookDate(parseDateEntry(value));
                    setBookTime("");
                    setError("");
                  }}
                  onBlur={() => {
                    const parsed = parseDateEntry(dateEntry);
                    if (parsed) setDateEntry(formatDateForEntry(parsed));
                  }}
                />
                <button
                  type="button"
                  className="rentals-book-sheet__calendar-button"
                  aria-label="Open date calendar"
                  aria-expanded={calendarOpen}
                  onClick={() => setCalendarOpen((open) => !open)}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="16" rx="2"/><path d="M7.5 3v4M16.5 3v4M3.5 9.5h17"/></svg>
                </button>
                {calendarOpen ? (
                  <div className="rentals-calendar" role="dialog" aria-label="Choose booking date">
                    <div className="rentals-calendar__head">
                      <button type="button" aria-label="Previous month" disabled={calendarMonth.getFullYear() === new Date().getFullYear() && calendarMonth.getMonth() === new Date().getMonth()} onClick={() => setCalendarMonth((month) => new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
                      <strong>{calendarMonth.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</strong>
                      <button type="button" aria-label="Next month" onClick={() => setCalendarMonth((month) => new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
                    </div>
                    <div className="rentals-calendar__grid" role="grid">
                      {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((day) => <span key={day} className="rentals-calendar__weekday">{day}</span>)}
                      {calendarDays(calendarMonth).map(({ date, iso, inMonth }) => {
                        const disabled = iso < todayIso();
                        return <button key={iso} type="button" role="gridcell" aria-selected={bookDate === iso} className={`${inMonth ? "" : "is-outside"}${bookDate === iso ? " is-selected" : ""}`} disabled={disabled} onClick={() => { setBookDate(iso); setDateEntry(formatDateForEntry(iso)); setBookTime(""); setError(""); setCalendarOpen(false); }}>{date.getDate()}</button>;
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            </label>
            <div className="rentals-book-sheet__slots">
              <span>Available times</span>
              {slotsLoading ? <p className="rentals-note">Loading slots…</p> : null}
              {isDatePast(bookDate) ? <p className="rentals-note">This date has passed. Select today or a future date to see bookable times.</p> : null}
              {!bookDate && dateEntry ? <p className="rentals-note">Enter a valid date as DD-MM-YYYY to view available times.</p> : null}
              {!slotsLoading && bookDate && slots.length === 0 ? <p className="rentals-note">No slots for this date.</p> : null}
              <div className="rentals-book-sheet__slot-grid">
                {slots.map((slot) => (
                  <button
                    key={slot.time}
                    type="button"
                    className={`${bookTime === slot.time ? "is-selected" : ""}${isSlotPast(bookDate, slot.time, clock) ? " is-past" : ""}`}
                    disabled={!bookDate || !slot.available || isDatePast(bookDate) || isSlotPast(bookDate, slot.time, clock)}
                    onClick={() => setBookTime(slot.time)}
                  >
                    {slot.time}
                  </button>
                ))}
              </div>
            </div>
            <p className="rentals-note">Submitting holds this slot and notifies the provider. Payment is only after they approve (30 minutes).</p>
            <div className="rentals-card__row">
              <button type="button" onClick={() => setBookRow(null)}>
                Cancel
              </button>
              <button type="button" disabled={busyId === bookRow.id || !bookTime} onClick={() => void submitBookNow()}>
                {busyId === bookRow.id ? "Submitting…" : "Submit booking request"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
