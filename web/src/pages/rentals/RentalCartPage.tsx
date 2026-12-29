import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { fetchPayUStatus } from "../../api/payments";
import { fetchMyRentalBookings, reserveCartCheckout, startBookingPayment, type CustomerRentalBooking } from "../../api/rentals";
import { useAuth } from "../../auth/AuthContext";
import { LocationMapPicker } from "../../components/profile/LocationMapPicker";
import {
  clearWebRentalCart,
  readWebRentalCart,
  removeWebRentalCartLine,
  setWebRentalCartQuantity,
  type WebRentalCartLine
} from "./rentalCart";
import { readRentalPlace, writeRentalPlace } from "./rentalPlace";
import "./RentalsPortal.css";

const TIMES = ["6:00 AM", "7:00 AM", "8:00 AM", "9:00 AM", "10:00 AM", "11:00 AM", "12:00 PM", "1:00 PM", "2:00 PM", "3:00 PM", "4:00 PM", "5:00 PM", "6:00 PM"];

const PAYMENT_METHODS = [
  { id: "upi", title: "UPI", subtitle: "Google Pay, PhonePe, Paytm, BHIM", popular: true, marks: ["Paytm", "GPay", "PhonePe", "BHIM"] },
  { id: "card", title: "Credit / Debit Cards", subtitle: "Visa, Mastercard, RuPay", popular: false, marks: ["VISA", "MC", "RuPay"] },
  { id: "netbanking", title: "Net Banking", subtitle: "Major Indian banks", popular: false, marks: ["SBI", "HDFC", "ICICI"] },
  { id: "wallet", title: "Wallets", subtitle: "Supported wallets, subject to gateway availability", popular: false, marks: ["Paytm", "UPI"] }
] as const;

function rupee(n: number) {
  return "\u20B9" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function isEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function cartDateLabel(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : value;
}

function cartTimeLabel(minutes?: number) {
  if (minutes == null || !Number.isFinite(minutes)) return "";
  const hour = Math.floor(minutes / 60) % 24;
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

export function RentalCartPage() {
  const { token, user } = useAuth();
  const [params] = useSearchParams();
  const bookingId = Number(params.get("bookingId"));
  const isBookingPayment = Number.isFinite(bookingId) && bookingId > 0;
  const [bookingPayment, setBookingPayment] = useState<CustomerRentalBooking | null>(null);
  const [bookingLoading, setBookingLoading] = useState(false);
  const [lines, setLines] = useState<WebRentalCartLine[]>(() => readWebRentalCart());
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const savedPlace = readRentalPlace();
  const [place, setPlace] = useState(params.get("location") || savedPlace?.label || user?.locationLabel || "");
  const [lat, setLat] = useState<number | null>(() => {
    const value = Number(params.get("lat"));
    if (Number.isFinite(value)) return value;
    return savedPlace?.lat ?? user?.locationLat ?? null;
  });
  const [lng, setLng] = useState<number | null>(() => {
    const value = Number(params.get("lng"));
    if (Number.isFinite(value)) return value;
    return savedPlace?.lng ?? user?.locationLng ?? null;
  });
  const profileEmail = isEmail(user?.email || "") ? String(user?.email).trim() : "";
  const [payEmail, setPayEmail] = useState(profileEmail);
  const [mapOpen, setMapOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<(typeof PAYMENT_METHODS)[number]["id"] | "">("");
  const [busy, setBusy] = useState(false);
  const [redirectUrl, setRedirectUrl] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const subtotal = useMemo(() => lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0), [lines]);
  const needsFallbackDateTime = lines.some((line) => !line.date || !(line.startTime || line.startMinutes != null));
  const bookingAmount = Number(bookingPayment?.amount);
  const total = isBookingPayment ? (Number.isFinite(bookingAmount) ? bookingAmount : 0) : subtotal;

  useEffect(() => {
    if (!isBookingPayment || !token) return;
    let active = true;
    setBookingLoading(true);
    void fetchMyRentalBookings(token)
      .then(({ bookings }) => {
        if (active) setBookingPayment(bookings.find((booking) => booking.id === bookingId) || null);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Could not load this booking.");
      })
      .finally(() => {
        if (active) setBookingLoading(false);
      });
    return () => { active = false; };
  }, [bookingId, isBookingPayment, token]);

  useEffect(() => {
    if (profileEmail && !payEmail) setPayEmail(profileEmail);
  }, [payEmail, profileEmail]);

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setBusy(false);
        setRedirectUrl("");
        setDone("");
        setLines(readWebRentalCart());
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  useEffect(() => {
    const status = params.get("payu");
    const txnid = params.get("txnid");
    if (!token || !status || !txnid) return;
    let active = true;
    void (async () => {
      try {
        const result = await fetchPayUStatus(token, txnid);
        if (!active) return;
        if (result.payment.status === "refund_required" || status === "refund_initiated") {
          clearWebRentalCart();
          setLines([]);
          setError("Payment arrived after your reservation expired and the slot was taken. A refund has been initiated.");
          return;
        }
        if (result.payment.status !== "success") {
          setError("PayU did not complete the payment. Any temporary slot reservation has been released.");
          return;
        }
        clearWebRentalCart();
        if (active) {
          setLines([]);
          setDone("Payment verified server-side. Your booking is confirmed—open Rentals to view your Booking ID.");
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "The payment status could not be checked.");
      }
    })();
    return () => {
      active = false;
    };
  }, [params, token]);

  const clear = () => {
    clearWebRentalCart();
    setLines([]);
    setRedirectUrl("");
    setDone("");
  };

  const createBooking = async () => {
    if (!token) {
      setError("Sign in again to create this booking.");
      return;
    }
    if (isBookingPayment) {
      if (!bookingPayment) {
        setError("This booking could not be found. Return to Rentals and open it again.");
        return;
      }
      if (!paymentMethod) {
        setError("Choose a payment method.");
        return;
      }
      if (total < 1) {
        setError("The booking amount is not available for payment.");
        return;
      }
      const email = payEmail.trim();
      if (!isEmail(email)) {
        setError("Enter a valid email for PayU, such as name@gmail.com.");
        return;
      }
      setBusy(true);
      setError("");
      let isRedirecting = false;
      try {
        const started = await startBookingPayment(token, bookingPayment.id, {
          method: paymentMethod,
          returnUrl: `${window.location.origin}/rentals`,
          email,
          firstname: user?.fullName?.trim() || "Customer",
          phone: user?.phone || ""
        });
        isRedirecting = true;
        setRedirectUrl(started.startUrl);
        setDone("Redirecting to PayU checkout…");
        window.location.assign(started.startUrl);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not start payment.");
      } finally {
        if (!isRedirecting) setBusy(false);
      }
      return;
    }
    if (!lines.length || busy) return;
    if (needsFallbackDateTime && !date) {
      setError("Select a date.");
      return;
    }
    if (needsFallbackDateTime && !time) {
      setError("Select a time.");
      return;
    }
    if (place.trim().length < 3) {
      setError("Add the location for this booking.");
      return;
    }
    if (!paymentMethod) {
      setError("Choose a payment method.");
      return;
    }
    if (subtotal < 1) {
      setError("PayU needs a total of at least ₹1.");
      return;
    }
    const email = payEmail.trim();
    if (!isEmail(email)) {
      setError("Enter a valid email for PayU, such as name@gmail.com.");
      return;
    }
    setBusy(true);
    setError("");
    let isRedirecting = false;
    try {
      const reserved = await reserveCartCheckout(token, {
        items: lines.map((line) => ({
          listingId: line.listingId,
          date: line.date || date,
          startTime: line.startTime || time,
          endTime: line.endTime,
          startMinutes: line.startMinutes,
          endMinutes: line.endMinutes
        })),
        location: place.trim(),
        method: paymentMethod,
        returnUrl: `${window.location.origin}/rentals`,
        email,
        firstname: user?.fullName?.trim() || "Customer",
        phone: user?.phone || ""
      });
      if (!reserved.payment?.startUrl) {
        setError("Slots were reserved, but PayU checkout could not start. Open My Bookings to pay.");
        return;
      }
      isRedirecting = true;
      setRedirectUrl(reserved.payment.startUrl);
      setDone("Slots reserved. Redirecting to PayU checkout…");
      window.location.assign(reserved.payment.startUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reserve slots for checkout.");
    } finally {
      if (!isRedirecting) setBusy(false);
    }
  };

  return (
    <section className="cart-page">
      <header className="cart-page__bar">
        <Link className="cart-page__round" to="/rentals" aria-label="Back">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M15 18 9 12l6-6" />
          </svg>
        </Link>
        <h1>{isBookingPayment ? "Complete payment" : "My Cart"}</h1>
        {!isBookingPayment ? <button type="button" className="cart-page__round" onClick={clear} aria-label="Clear cart">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M4 7h16M9 7V5h6v2M8 7l1 13h6l1-13" />
          </svg>
        </button> : <span className="cart-page__round-spacer" aria-hidden />}
      </header>

      {done ? (
        <p className="cart-page__done">
          {done}
          {redirectUrl ? (
            <>
              {" "}
              <a href={redirectUrl}>Open PayU checkout</a>
              {" · "}
              <Link to="/rentals">My Bookings</Link>
            </>
          ) : null}
        </p>
      ) : null}
      {isBookingPayment && bookingLoading ? <p className="cart-page__empty">Loading booking details…</p> : null}
      {isBookingPayment && !bookingLoading && !bookingPayment && !done ? <p className="cart-page__empty">Booking not found. Return to Rentals and try again.</p> : null}
      {!isBookingPayment && lines.length === 0 && !done && !redirectUrl ? <p className="cart-page__empty">Your cart is empty.</p> : null}

      {!isBookingPayment ? lines.map((line) => {
        const key = line.lineId || line.listingId;
        return (
        <article key={key} className="cart-page__item">
          <div>
            <strong>{line.title}</strong>
            {line.date ? (
              <div className="cart-page__selected-slot">
                <span><small>Selected date</small><b>{cartDateLabel(line.date)}</b></span>
                <span><small>Selected time</small><b>{line.startTime || cartTimeLabel(line.startMinutes) || "Not set"}{(line.endTime || line.endMinutes != null) ? ` – ${line.endTime || cartTimeLabel(line.endMinutes)}` : ""}</b></span>
              </div>
            ) : null}
            <em>{rupee(line.unitPrice * line.quantity)}</em>
            <div className="cart-page__qty">
              <button
                type="button"
                aria-label={`Decrease ${line.title}`}
                onClick={() => setLines(setWebRentalCartQuantity(key, line.quantity - 1))}
              >
                −
              </button>
              <span>{line.quantity}</span>
              <button
                type="button"
                aria-label={`Increase ${line.title}`}
                onClick={() => setLines(setWebRentalCartQuantity(key, line.quantity + 1))}
              >
                +
              </button>
            </div>
          </div>
          {line.imageUrl ? <img src={line.imageUrl} alt="" /> : <span className="cart-page__photo" />}
          <button
            type="button"
            className="cart-page__round"
            onClick={() => setLines(removeWebRentalCartLine(key))}
            aria-label={`Remove ${line.title}`}
          >
            Remove
          </button>
        </article>
      );}) : bookingPayment ? (
        <article className="cart-page__booking-summary">
          <div className="cart-page__booking-summary-head">
            <span className="cart-page__booking-icon" aria-hidden>✓</span>
            <div><strong>{bookingPayment.title}</strong><small>Approved booking · Payment needed to confirm</small></div>
            <b>{rupee(total)}</b>
          </div>
          <div className="cart-page__booking-details">
            <span><small>Date &amp; time</small><strong>{bookingPayment.date || "Date not set"}{bookingPayment.time ? ` · ${bookingPayment.time}` : ""}</strong></span>
            <span><small>Service location</small><strong>{bookingPayment.location || "Location not set"}</strong></span>
          </div>
        </article>
      ) : null}

      {isBookingPayment && bookingPayment ? (
        <>
          <h2>Bill summary</h2>
          <div className="cart-page__receipt">
            <p><span>{bookingPayment.title}</span><b>{rupee(total)}</b></p>
            <p><span>Tax</span><b>{rupee(0)}</b></p>
            <p className="is-total"><span>Total Amount</span><b>{rupee(total)}</b></p>
          </div>
          <label className="cart-page__email">
            Email for PayU
            <input type="email" value={payEmail} onChange={(event) => setPayEmail(event.target.value)} placeholder="name@gmail.com" autoComplete="email" />
          </label>
          {!isEmail(payEmail) ? <p className="cart-page__email-hint">PayU needs an email. Your profile may have a mobile number there instead.</p> : null}
          <section className="cart-pay" aria-label="Choose payment method">
            <h2>Choose Payment Method</h2>
            <p>Select your preferred payment option</p>
            {PAYMENT_METHODS.map((method) => {
              const selected = paymentMethod === method.id;
              return (
                <button key={method.id} type="button" className={selected ? "cart-pay__option is-selected" : "cart-pay__option"} onClick={() => setPaymentMethod(method.id)} aria-pressed={selected}>
                  <span className="cart-pay__marks" aria-hidden>{method.marks.map((mark) => <span key={mark}>{mark}</span>)}</span>
                  <span className="cart-pay__copy"><strong>{method.title}</strong><small>{method.subtitle}</small></span>
                  {method.popular ? <em>Popular</em> : <span className="cart-pay__radio" />}
                </button>
              );
            })}
          </section>
          <p className="cart-page__disclaimer"><strong>*Disclaimer</strong> Your booking date, time and location are already set and cannot be changed during payment.</p>
          {error ? <p className="rentals-error">{error}</p> : null}
          <footer className="cart-page__footer">
            <p><span>Amount due</span><b>{rupee(total)}</b></p>
            <button type="button" onClick={() => void createBooking()} disabled={busy}>{busy ? "Opening PayU…" : "Pay and confirm booking"}</button>
          </footer>
        </>
      ) : lines.length > 0 ? (
        <>
          {needsFallbackDateTime ? <div className="cart-page__split">
            <label>
              <svg viewBox="0 0 24 24" aria-hidden>
                <rect x="4" y="5" width="16" height="15" rx="2" />
                <path d="M8 3v4M16 3v4M4 10h16" />
              </svg>
              <span>
                Date
                <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
              </span>
            </label>
            <label>
              <svg viewBox="0 0 24 24" aria-hidden>
                <circle cx="12" cy="12" r="8" />
                <path d="M12 8v5l3 2" />
              </svg>
              <span>
                Time
                <select value={time} onChange={(event) => setTime(event.target.value)}>
                  <option value="">Select</option>
                  {TIMES.map((slot) => (
                    <option key={slot} value={slot}>
                      {slot}
                    </option>
                  ))}
                </select>
              </span>
            </label>
          </div> : null}

          <button type="button" className="cart-page__location" onClick={() => setMapOpen(true)}>
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Z" />
              <circle cx="12" cy="10" r="2.2" />
            </svg>
            <span>
              Location
              <strong>{place || "Select on Google Maps"}</strong>
            </span>
          </button>
          <LocationMapPicker
            open={mapOpen}
            label={place}
            lat={lat}
            lng={lng}
            onClose={() => setMapOpen(false)}
            onSelect={(value) => {
              setPlace(value.label);
              setLat(value.lat);
              setLng(value.lng);
              writeRentalPlace({ label: value.label, lat: value.lat, lng: value.lng });
              setMapOpen(false);
            }}
          />

          <h2>Bill summary</h2>
          <div className="cart-page__receipt">
            {lines.map((line) => (
              <p key={`bill-${line.listingId}`}>
                <span>{line.quantity > 1 ? `${line.title} × ${line.quantity}` : line.title}</span>
                <b>{rupee(line.unitPrice * line.quantity)}</b>
              </p>
            ))}
            <p>
              <span>Tax</span>
              <b>{rupee(0)}</b>
            </p>
            <p className="is-total">
              <span>Total Amount</span>
              <b>{rupee(subtotal)}</b>
            </p>
          </div>

          <label className="cart-page__email">
            Email for PayU
            <input
              type="email"
              value={payEmail}
              onChange={(event) => setPayEmail(event.target.value)}
              placeholder="name@gmail.com"
              autoComplete="email"
            />
          </label>
          {!isEmail(payEmail) ? (
            <p className="cart-page__email-hint">PayU needs an email. Your profile may have a mobile number there instead.</p>
          ) : null}

          <section className="cart-pay" aria-label="Choose payment method">
            <h2>Choose Payment Method</h2>
            <p>Select your preferred payment option</p>
            {PAYMENT_METHODS.map((method) => {
              const selected = paymentMethod === method.id;
              return (
                <button
                  key={method.id}
                  type="button"
                  className={selected ? "cart-pay__option is-selected" : "cart-pay__option"}
                  onClick={() => setPaymentMethod(method.id)}
                  aria-pressed={selected}
                >
                  <span className="cart-pay__marks" aria-hidden>
                    {method.marks.map((mark) => (
                      <span key={mark}>{mark}</span>
                    ))}
                  </span>
                  <span className="cart-pay__copy">
                    <strong>{method.title}</strong>
                    <small>{method.subtitle}</small>
                  </span>
                  {method.popular ? <em>Popular</em> : <span className="cart-pay__radio" />}
                </button>
              );
            })}
          </section>

          <p className="cart-page__disclaimer">
            <strong>*Slot Reservation</strong>
            Items in your cart are not reserved yet. Clicking Proceed to Checkout revalidates availability and temporarily reserves all selected slots together for 15 minutes.
          </p>
          {error ? <p className="rentals-error">{error}</p> : null}

          <footer className="cart-page__footer">
            <p>
              <span>Sub Total</span>
              <b>{rupee(subtotal)}</b>
            </p>
            <button type="button" onClick={() => void createBooking()} disabled={busy}>
              {redirectUrl ? "Opening PayU…" : busy ? "Reserving & Opening PayU…" : "Proceed to Checkout"}
            </button>
          </footer>
        </>
      ) : null}
    </section>
  );
}
