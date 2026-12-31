import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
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

const categoryIcons: Record<string, string> = {
  drivers: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 9c0-5 3.5-7 8-7s8 2 8 7",
  drone: "M8 8 16 16M16 8 8 16M5 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm14 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM5 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm14 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  machinery: "M3 16h18M6 16v-5h10l3 5M9 11l2-5h5l1 5M7 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm11 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  land: "M3 18c5-5 13-5 18 0M3 22c5-5 13-5 18 0M12 13V6M12 9c-4 0-6-2-7-6 5 0 7 3 7 6Zm0 2c0-4 3-7 8-8-1 5-4 8-8 8Z",
  labour: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-5 4-7 8-7s8 2 8 7",
  soil: "M9 3h6M10 3v7L4 20h16l-6-10V3M7 15h10",
  transplanting: "M12 21V10M12 13C7 13 5 10 4 5c5 0 8 3 8 8Zm0 2c0-5 3-8 8-10-1 6-4 10-8 10Z",
  warehouse: "M3 10 12 3l9 7v11H3ZM8 21V12h8v9M8 16h8"
};

function listingPrice(row: PublicRentalListing) {
  const value = Number(String(row.dailyRate ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(value) && value > 0 ? value : null;
}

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
  const [params, setParams] = useSearchParams();
  const routeLocation = useLocation();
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
  const [bookEndTime, setBookEndTime] = useState("");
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

  const allFilter = params.get("filter") || "all";
  const allQuery = params.get("q") || "";
  const maxPrice = params.get("maxPrice") || "";
  const sort = params.get("sort") || "nearest";
  const updateFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (!value || (key === "filter" && value === "all") || (key === "sort" && value === "nearest")) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    rows.forEach((row) => {
      const key = portalCategoryForListing(row.category, row.title);
      counts[key] = (counts[key] || 0) + 1;
    });
    return counts;
  }, [rows]);

  const listings = useMemo(() => {
    if (!category) {
      const needle = allQuery.trim().toLowerCase();
      return rows.filter((row) => {
        if (allFilter !== "all" && portalCategoryForListing(row.category, row.title) !== allFilter) return false;
        if (needle && ![row.title, row.category, row.providerName, row.locationLabel].some((value) => value?.toLowerCase().includes(needle))) return false;
        const price = listingPrice(row);
        return !maxPrice || (price != null && price <= Number(maxPrice));
      }).sort((a, b) => {
        if (sort === "price") return (listingPrice(a) ?? Infinity) - (listingPrice(b) ?? Infinity);
        if (sort === "newest") return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
        const distance = (row: PublicRentalListing) => row.distanceKm == null || row.distanceKm === "" ? Infinity : Number(row.distanceKm);
        return distance(a) - distance(b);
      });
    }
    return rows.filter((row) => {
      if (portalCategoryForListing(row.category, row.title) !== category.id) return false;
      if (category.id === "machinery" && machinerySub) {
        return machinerySubForListing(row.category, row.title) === machinerySub;
      }
      return true;
    });
  }, [category, machinerySub, rows, allFilter, allQuery, maxPrice, sort]);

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
    setBookEndTime("");
    setBookRow(row);
  };

  const selectedRange = useMemo(() => {
    if (!bookTime || !slots.length) return null;
    const startIdx = slots.findIndex((s) => s.time === bookTime);
    if (startIdx < 0) return null;
    const startSlot = slots[startIdx];
    const endIdx = bookEndTime
      ? slots.findIndex((s) => (s.endTime || s.time) === bookEndTime && (s.startMinutes ?? 0) >= (startSlot.startMinutes ?? 0))
      : startIdx;
    const resolvedEndIdx = endIdx >= startIdx ? endIdx : startIdx;
    const endSlot = slots[resolvedEndIdx];
    const startMin = startSlot.startMinutes ?? 360;
    const endMin = endSlot.endMinutes ?? startMin + 60;
    const durationHours = Math.max(0.5, Number(((endMin - startMin) / 60).toFixed(2)));
    const baseRate = Number(String(bookRow?.dailyRate ?? "").replace(/[^0-9.]/g, "")) || 0;
    const unit = String(bookRow?.rateUnit || "").toLowerCase();
    const isHourly = unit.includes("hour") || unit === "hr" || unit === "hrs";
    const price = isHourly ? Math.max(1, Math.round(baseRate * durationHours)) : Math.round(baseRate);
    return {
      startTime: startSlot.startTime || startSlot.time,
      endTime: endSlot.endTime || endSlot.time,
      startMinutes: startMin,
      endMinutes: endMin,
      durationHours,
      price
    };
  }, [bookEndTime, bookRow?.dailyRate, bookRow?.rateUnit, bookTime, slots]);

  const endOptions = useMemo(() => {
    if (!bookTime || !slots.length) return [];
    const startIdx = slots.findIndex((s) => s.time === bookTime);
    if (startIdx < 0) return [];
    const contiguous: RentalSlot[] = [];
    for (let i = startIdx; i < slots.length; i += 1) {
      const slot = slots[i];
      if (!slot.available || isSlotPast(bookDate, slot.time, clock)) break;
      if (i > startIdx) {
        const prevEnd = slots[i - 1].endMinutes;
        if (prevEnd != null && slot.startMinutes != null && slot.startMinutes !== prevEnd) break;
      }
      contiguous.push(slot);
    }
    return contiguous;
  }, [bookDate, bookTime, clock, slots]);

  const addSelectedToCart = () => {
    if (!bookRow || !selectedRange) return;
    if (isDatePast(bookDate)) {
      setError("Past dates cannot be booked. Choose today or a future date.");
      return;
    }
    if (isSlotPast(bookDate, selectedRange.startTime)) {
      setError("That time has already passed. Choose a later available time.");
      return;
    }
    addWebRentalCart({
      listingId: String(bookRow.id),
      title: bookRow.title,
      category: bookRow.category,
      unitPrice: selectedRange.price,
      rateUnit: bookRow.rateUnit || undefined,
      quantity: 1,
      imageUrl: bookRow.imageUrl || undefined,
      date: bookDate,
      startTime: selectedRange.startTime,
      endTime: selectedRange.endTime,
      startMinutes: selectedRange.startMinutes,
      endMinutes: selectedRange.endMinutes,
      durationHours: selectedRange.durationHours,
      bookingMode: String(bookRow.bookingMode || "instant").toLowerCase() === "request" ? "request" : "instant"
    });
    setNotice(`${bookRow.title} (${bookDate}, ${selectedRange.startTime} – ${selectedRange.endTime}) added to cart. Slots are reserved at checkout.`);
    setBookRow(null);
    navigate(`/rentals/cart${search}`);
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
        time: selectedRange ? selectedRange.startTime : bookTime,
        startTime: selectedRange?.startTime,
        endTime: selectedRange?.endTime,
        location: location === "Add location" ? "" : location
      });
      setNotice(`${bookRow.title} requested for ${bookDate} (${selectedRange ? `${selectedRange.startTime} – ${selectedRange.endTime}` : bookTime}). The provider will approve or reject.`);
      setBookRow(null);
      navigate("/rentals");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The booking was not saved.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className={category ? "rentals-portal" : "rentals-portal rentals-all"}>
      <Link className="rentals-back" to={category ? `/rentals/all${typeof routeLocation.state?.allRentalsSearch === "string" && routeLocation.state.allRentalsSearch.startsWith("?") ? routeLocation.state.allRentalsSearch : search}` : `/rentals${search}`}>
        Back
      </Link>
      {category ? <h2>
        {category
          ? machinerySub === "tractors"
            ? "Tractors"
            : machinerySub === "harvesters"
              ? "Harvesters"
              : machinerySub === "implements"
                ? "Implements"
                : category.title
          : "All rentals"}
      </h2> : (
        <header className="rentals-all__header">
          <div>
            <span className="rentals-all__kicker">Rental marketplace</span>
            <h1>Explore all rentals</h1>
            <p>Find equipment and farm services from providers near you.</p>
          </div>
          <div className="rentals-all__location">
            <span>Selected area</span>
            <strong>{location}</strong>
          </div>
        </header>
      )}
      {category ? <p className="rentals-category-intro">{category ? category.blurb : `Showing approved rentals near ${location}. Choose an item to see its rate and request a time.`}</p> : null}
      {error ? <p className="rentals-error">{error}</p> : null}
      {notice ? <p className="rentals-note">{notice}</p> : null}

      {!category ? (
        <>
          <div className="rentals-all__section-title"><h2>Browse categories</h2><span>Open a category</span></div>
          <div className="rentals-all__categories" aria-label="Rental categories">
            <button type="button" className={allFilter === "all" ? "is-active" : ""} aria-pressed={allFilter === "all"} onClick={() => updateFilter("filter", "all")}>
              <span className="rentals-all__icon" aria-hidden>▦</span><span>All categories</span><b>{loading ? "–" : rows.length}</b>
            </button>
            {RENTAL_CATEGORIES.map((item) => (
              <Link key={item.id} to={`/rentals/${item.id}${search}`} state={{ allRentalsSearch: `?${params.toString()}` }}>
                <span className="rentals-all__icon" aria-hidden><svg viewBox="0 0 24 24"><path d={categoryIcons[item.id]} /></svg></span>
                <span>{item.title}</span><b>{loading ? "–" : categoryCounts[item.id] || 0}</b>
              </Link>
            ))}
          </div>
          <div className="rentals-all__filters">
            <label>Search rentals<input value={allQuery} onChange={(e) => updateFilter("q", e.target.value)} placeholder="Search equipment or provider" /></label>
            <label>Category<select value={allFilter} onChange={(e) => updateFilter("filter", e.target.value)}>
              <option value="all">All categories</option>
              {RENTAL_CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select></label>
            <label>Maximum price<select value={maxPrice} onChange={(e) => updateFilter("maxPrice", e.target.value)}>
              <option value="">Any price</option>
              {[500, 1000, 2500, 5000].map((price) => <option key={price} value={price}>₹{price.toLocaleString("en-IN")}</option>)}
            </select></label>
            <label>Sort by<select value={sort} onChange={(e) => updateFilter("sort", e.target.value)}>
              <option value="nearest">Nearest first</option><option value="price">Lowest price</option><option value="newest">Newest first</option>
            </select></label>
          </div>
          <div className="rentals-all__section-title">
            <h2>Available listings</h2><span>{loading ? "Loading…" : `${listings.length} found`}</span>
          </div>
          {(allQuery || allFilter !== "all" || maxPrice || sort !== "nearest") ? <button type="button" className="rentals-all__reset" onClick={() => {
            const next = new URLSearchParams(params);
            ["q", "filter", "maxPrice", "sort"].forEach((key) => next.delete(key));
            setParams(next, { replace: true });
          }}>Clear filters</button> : null}
        </>
      ) : null}

      {loading ? <p className="rentals-note">Loading approved listings…</p> : null}
      {!loading && listings.length === 0 ? (
        <p className="rentals-note">
          {!category && (allQuery || allFilter !== "all" || maxPrice)
            ? "No listings match these filters. Try clearing them or changing your search."
            : "No approved listings in your area yet. Listings appear when you are within the provider’s service radius."}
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
            {row.verified ? <span className="rentals-card__verified">Verified</span> : null}
            <div className="rentals-card__meta">
              {row.providerName ? <span>Provider · {row.providerName}</span> : null}
              {row.locationLabel ? <span>{row.locationLabel}</span> : null}
              {row.distanceKm != null && row.distanceKm !== "" ? <span>{row.distanceKm} km away</span> : null}
            </div>
            <div className="rentals-card__rate">{rateLabel(row)}</div>
            {Number(row.providerUserId) > 0 && Number(row.providerUserId) === Number(user?.id) ? (
              <p className="rentals-note">This is your listing. You can book other providers only.</p>
            ) : (
              <div className="rentals-card__row">
                <button type="button" disabled={busyId === row.id} onClick={() => openBookNow(row)}>
                  Select Date &amp; Add to Cart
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
              <span>Select start time</span>
              {slotsLoading ? <p className="rentals-note">Loading slots…</p> : null}
              {isDatePast(bookDate) ? <p className="rentals-note">This date has passed. Select today or a future date to see bookable times.</p> : null}
              {!bookDate && dateEntry ? <p className="rentals-note">Enter a valid date as DD-MM-YYYY to view available times.</p> : null}
              {!slotsLoading && bookDate && slots.length === 0 ? <p className="rentals-note">No slots available for this date.</p> : null}
              <div className="rentals-book-sheet__slot-grid">
                {slots.map((slot) => (
                  <button
                    key={slot.time}
                    type="button"
                    className={`${bookTime === slot.time ? "is-selected" : ""}${isSlotPast(bookDate, slot.time, clock) ? " is-past" : ""}`}
                    disabled={!bookDate || !slot.available || isDatePast(bookDate) || isSlotPast(bookDate, slot.time, clock)}
                    onClick={() => {
                      setBookTime(slot.time);
                      setBookEndTime(slot.endTime || slot.time);
                    }}
                  >
                    {slot.time}
                  </button>
                ))}
              </div>
            </div>
            {endOptions.length > 0 ? (
              <label className="rentals-book-sheet__field">
                <span>End time</span>
                <select value={bookEndTime} onChange={(e) => setBookEndTime(e.target.value)}>
                  {endOptions.map((slot) => (
                    <option key={slot.endTime || slot.time} value={slot.endTime || slot.time}>
                      {slot.endTime || slot.time}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {selectedRange ? (
              <p className="rentals-note">
                <strong>{selectedRange.startTime} – {selectedRange.endTime}</strong> ({selectedRange.durationHours} {selectedRange.durationHours === 1 ? "hr" : "hrs"}) · Estimated price: <strong>₹{selectedRange.price.toLocaleString("en-IN")}</strong>
              </p>
            ) : null}
            <p className="rentals-note">
              {String(bookRow.bookingMode || "instant").toLowerCase() === "request"
                ? "This listing uses Request Booking. Submitting holds the slot until the provider approves."
                : "Adding to cart does not reserve the slot yet. All cart slots are temporarily reserved together when you proceed to checkout."}
            </p>
            <div className="rentals-card__row">
              <button type="button" onClick={() => setBookRow(null)}>
                Cancel
              </button>
              {String(bookRow.bookingMode || "instant").toLowerCase() === "request" ? (
                <button type="button" disabled={busyId === bookRow.id || !selectedRange} onClick={() => void submitBookNow()}>
                  {busyId === bookRow.id ? "Submitting…" : "Submit booking request"}
                </button>
              ) : (
                <button type="button" disabled={!selectedRange} onClick={addSelectedToCart}>
                  Add to Cart
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
