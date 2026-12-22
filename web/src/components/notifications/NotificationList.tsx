import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import type { SocialNotificationItem, SocialPostActivityNotification } from "../../api/social";
import { UserAvatar } from "../messages/UserAvatar";
import "./NotificationList.css";

export type NotificationFeedItem = {
  key: string;
  kind: string;
  createdAt: string;
  entry: SocialNotificationItem | SocialPostActivityNotification;
};

type Props = {
  items: NotificationFeedItem[];
  followBackIds: Record<number, "none" | "pending" | "accepted">;
  onRespond: (entry: SocialNotificationItem, action: "accept" | "decline") => void;
  onFollowBack: (actorId: number) => void;
  onDismiss: (entry: SocialNotificationItem | SocialPostActivityNotification) => void;
  activityLabel: (entry: SocialPostActivityNotification) => string;
  onBookingDecision: (entry: SocialPostActivityNotification, bookingId: number, status: "approved" | "rejected") => Promise<void>;
  bookingStatuses: Record<number, string>;
  paymentDueAt: Record<number, string | null>;
};

function rentalBookingId(entry: SocialPostActivityNotification) {
  const direct = Number(entry.bookingId);
  if (Number.isFinite(direct) && direct > 0) return direct;
  try {
    const parsed = JSON.parse(String(entry.commentExcerpt || "")) as { kind?: string; bookingId?: number };
    const id = Number(parsed.bookingId);
    return parsed.kind === "rental_booking" && Number.isFinite(id) && id > 0 ? id : null;
  } catch { return null; }
}

const DECIDED_BOOKINGS_KEY = "cropvibe.web.decidedRentalBookings";

function readDecidedBookingIds(): number[] {
  try {
    const ids = JSON.parse(localStorage.getItem(DECIDED_BOOKINGS_KEY) || "[]") as unknown;
    return Array.isArray(ids) ? ids.map(Number).filter((id) => Number.isFinite(id) && id > 0) : [];
  } catch { return []; }
}

function relativeTimeLabel(iso: string) {
  const ts = Date.parse(iso || "");
  if (!Number.isFinite(ts)) return "";
  const diff = Math.max(0, Date.now() - ts);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

import { webProfilePath } from "../../utils/profilePath";

function profilePath(actorId: number, viewerId?: number | null) {
  return webProfilePath(actorId, viewerId);
}

function postPath(entry: SocialPostActivityNotification) {
  const type = String(entry.type || "");
  if (
    type === "provider_kyc_approved" ||
    type.startsWith("rental_listing") ||
    type.includes("listing")
  ) {
    return "/provider";
  }
  if (type === "provider_kyc_rejected" || type === "provider_kyc_submitted") return type === "provider_kyc_submitted" ? "/" : "/provider/join";
  if (type.startsWith("rental_booking") || type.includes("booking")) return "/rentals";
  if (type === "weather_alert") return "/weather";
  const excerpt = String(entry.commentExcerpt || "");
  if (/listing (submitted|approved)|was sent for approval/i.test(excerpt)) return "/provider";
  if (/new booking|booking (approved|declined)/i.test(excerpt)) return "/rentals";
  const postId = Number(entry.postId);
  if (!Number.isFinite(postId) || postId <= 0) return profilePath(entry.actorId);
  if (entry.postIsReel || String(entry.type || "").startsWith("live_")) return `/watch/${postId}`;
  return `/profile/${entry.actorId}`;
}

function postThumb(entry: SocialPostActivityNotification) {
  return String(entry.postThumbnailUrl || entry.postImageUrl || "").trim() || null;
}

export function NotificationList({
  items,
  followBackIds,
  onRespond,
  onFollowBack,
  onDismiss,
  activityLabel,
  onBookingDecision,
  bookingStatuses,
  paymentDueAt
}: Props) {
  const [now, setNow] = useState(Date.now);
  const [busyBookingId, setBusyBookingId] = useState<number | null>(null);
  const [bookingActionState, setBookingActionState] = useState<Record<string, { done?: boolean; error?: string }>>({});
  const [decidedBookingIds, setDecidedBookingIds] = useState<number[]>(readDecidedBookingIds);

  useEffect(() => {
    const decided = Object.entries(bookingStatuses)
      .filter(([, status]) => !["held", "pending"].includes(status))
      .map(([id]) => Number(id));
    if (!decided.length) return;
    setDecidedBookingIds((current) => {
      const next = Array.from(new Set([...current, ...decided]));
      try { localStorage.setItem(DECIDED_BOOKINGS_KEY, JSON.stringify(next)); } catch { /* ignore storage limits */ }
      return next;
    });
  }, [bookingStatuses]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);
  if (items.length === 0) {
    return <p className="notification-list__empty">No notifications yet.</p>;
  }

  return (
    <div className="notification-list">
      {items.map((item) => {
        const n = item.entry;
        const actorId = Number(n.actorId);
        const actorName = n.actorName || "Someone";
        const avatarUrl = "actorAvatarUrl" in n ? n.actorAvatarUrl : null;
        const toProfile = profilePath(actorId);

        if (item.kind === "pending") {
          const req = n as SocialNotificationItem;
          return (
            <div key={item.key} className="notification-list__row">
              {toProfile ? (
                <Link to={toProfile} className="notification-list__avatar-link">
                  <UserAvatar uri={avatarUrl} name={actorName} size={44} />
                </Link>
              ) : (
                <UserAvatar uri={avatarUrl} name={actorName} size={44} />
              )}
              <div className="notification-list__body">
                <p>
                  <strong>{actorName}</strong> requested to follow you
                </p>
                <time>{relativeTimeLabel(item.createdAt)}</time>
                <div className="notification-list__actions">
                  <button type="button" className="notification-list__accept" onClick={() => void onRespond(req, "accept")}>
                    Accept
                  </button>
                  <button type="button" className="notification-list__decline" onClick={() => void onRespond(req, "decline")}>
                    Decline
                  </button>
                </div>
              </div>
            </div>
          );
        }

        if (item.kind === "accepted") {
          const acc = n as SocialNotificationItem;
          return (
            <div key={item.key} className="notification-list__row">
              {toProfile ? (
                <Link to={toProfile} className="notification-list__avatar-link">
                  <UserAvatar uri={avatarUrl} name={actorName} size={44} />
                </Link>
              ) : (
                <UserAvatar uri={avatarUrl} name={actorName} size={44} />
              )}
              <div className="notification-list__body">
                <p>
                  <strong>{acc.actorName}</strong> accepted your follow request
                </p>
                <time>{relativeTimeLabel(item.createdAt)}</time>
              </div>
              <button type="button" className="notification-list__dismiss" onClick={() => onDismiss(acc)}>
                Dismiss
              </button>
            </div>
          );
        }

        if (item.kind === "new_follow") {
          const follow = n as SocialNotificationItem;
          const fb = followBackIds[follow.actorId] || "none";
          return (
            <div key={item.key} className="notification-list__row">
              {toProfile ? (
                <Link to={toProfile} className="notification-list__avatar-link">
                  <UserAvatar uri={avatarUrl} name={actorName} size={44} />
                </Link>
              ) : (
                <UserAvatar uri={avatarUrl} name={actorName} size={44} />
              )}
              <div className="notification-list__body">
                <p>
                  <strong>{follow.actorName}</strong> started following you
                </p>
                <time>{relativeTimeLabel(item.createdAt)}</time>
              </div>
              <div className="notification-list__actions">
                {fb === "accepted" ? (
                  <span className="notification-list__pill">Following</span>
                ) : fb === "pending" ? (
                  <span className="notification-list__pill">Requested</span>
                ) : (
                  <button type="button" className="notification-list__follow-back" onClick={() => void onFollowBack(follow.actorId)}>
                    Follow back
                  </button>
                )}
              </div>
            </div>
          );
        }

        const act = n as SocialPostActivityNotification;
        const thumb = postThumb(act);
        const bookingId = rentalBookingId(act);
        const bookingRequest = act.type === "rental_booking_created";
        const paymentDue = act.type === "rental_booking_payment_due";
        const paymentStatus = bookingId ? String(bookingStatuses[bookingId] || "").toLowerCase() : "";
        const explicitDue = bookingId ? Date.parse(paymentDueAt[bookingId] || "") : NaN;
        const noticeTime = Date.parse(act.createdAt || "");
        const paymentDeadline = Number.isFinite(explicitDue) ? explicitDue : (Number.isFinite(noticeTime) ? noticeTime + 30 * 60 * 1000 : null);
        const paymentExpired = paymentDue && (paymentStatus === "expired" || (paymentStatus === "payment_pending" && paymentDeadline != null && paymentDeadline <= now) || (!paymentStatus && paymentDeadline != null && paymentDeadline <= now));
        const paymentAlreadyComplete = paymentDue && ["confirmed", "completed", "paid"].includes(paymentStatus);
        const paymentNoLongerDue = paymentDue && Boolean(paymentStatus) && paymentStatus !== "payment_pending" && !paymentExpired && !paymentAlreadyComplete;
        const canPay = paymentDue && !paymentExpired && !paymentAlreadyComplete && !paymentNoLongerDue;
        const dest = bookingRequest
          ? `/provider/rental?tab=bookings${bookingId ? `&bookingId=${bookingId}` : ""}`
          : paymentDue
            ? "/rentals#recent-rentals-bookings"
            : postPath(act);
        const paymentCheckout = bookingId ? `/rentals/cart?bookingId=${bookingId}` : "/rentals#recent-rentals-bookings";
        const decideBooking = async (status: "approved" | "rejected") => {
          if (!bookingId) return;
          setBusyBookingId(bookingId);
          setBookingActionState((current) => ({ ...current, [item.key]: {} }));
          try {
            await onBookingDecision(act, bookingId, status);
            setDecidedBookingIds((current) => {
              const next = Array.from(new Set([...current, bookingId]));
              try { localStorage.setItem(DECIDED_BOOKINGS_KEY, JSON.stringify(next)); } catch { /* ignore storage limits */ }
              return next;
            });
            setBookingActionState((current) => ({ ...current, [item.key]: { done: true } }));
          } catch (error) {
            const message = error instanceof Error ? error.message : "Could not update the booking.";
            const alreadyDecided = /no longer waiting|already (approved|rejected|decided|updated)|not pending/i.test(message);
            if (alreadyDecided) {
              setDecidedBookingIds((current) => {
                const next = Array.from(new Set([...current, bookingId]));
                try { localStorage.setItem(DECIDED_BOOKINGS_KEY, JSON.stringify(next)); } catch { /* ignore storage limits */ }
                return next;
              });
            }
            setBookingActionState((current) => ({
              ...current,
              [item.key]: alreadyDecided ? { done: true } : { error: message }
            }));
          }
          finally { setBusyBookingId(null); }
        };
        const bookingState = bookingActionState[item.key];
        const currentBookingStatus = bookingId ? bookingStatuses[bookingId] : undefined;
        const alreadyDecided = decidedBookingIds.includes(bookingId || -1) || (currentBookingStatus ? !["held", "pending"].includes(currentBookingStatus) : false);
        return (
          <div key={item.key} className={`notification-list__row notification-list__row--${bookingRequest ? "booking" : paymentDue ? "payment" : "activity"}`}>
            {toProfile ? (
              <Link to={toProfile} className="notification-list__avatar-link">
                <UserAvatar uri={avatarUrl} name={actorName} size={44} />
              </Link>
            ) : (
              <UserAvatar uri={avatarUrl} name={actorName} size={44} />
            )}
            <div className="notification-list__body">
              {dest ? (
                <Link to={dest} className="notification-list__copy">
                  {paymentExpired
                    ? "Payment time expired. The 30-minute window to pay for this booking has ended."
                    : paymentAlreadyComplete
                      ? "Payment received. This booking is confirmed."
                      : paymentNoLongerDue
                        ? "This booking is no longer awaiting payment. Check its latest status in Rentals."
                        : activityLabel(act)}
                </Link>
              ) : (
                <p>{activityLabel(act)}</p>
              )}
              <time>{relativeTimeLabel(item.createdAt)}</time>
              {bookingState?.error ? <p className="notification-list__error" role="alert">{bookingState.error}</p> : null}
              {bookingState?.done || alreadyDecided ? <p className="notification-list__done">This booking has already been updated. Review it in bookings.</p> : null}
              {bookingRequest ? (
                <div className="notification-list__actions">
                  <Link className="notification-list__open" to={dest || "/provider/rental?tab=bookings"}>Open bookings</Link>
                  {bookingId && !bookingState?.done && !alreadyDecided ? <>
                    <button type="button" className="notification-list__accept" disabled={busyBookingId === bookingId} onClick={() => void decideBooking("approved")}>{busyBookingId === bookingId ? "Updating…" : "Approve"}</button>
                    <button type="button" className="notification-list__decline" disabled={busyBookingId === bookingId} onClick={() => void decideBooking("rejected")}>Reject</button>
                  </> : null}
                </div>
              ) : null}
              {canPay ? <div className="notification-list__actions"><Link className="notification-list__pay" to={paymentCheckout}>Pay now <span aria-hidden="true">→</span></Link></div> : null}
            </div>
            {!bookingRequest && !paymentDue && thumb && dest ? (
              <Link to={dest} className="notification-list__thumb">
                <img src={thumb} alt="" />
              </Link>
            ) : !bookingRequest && !paymentDue ? (
              <button type="button" className="notification-list__dismiss" onClick={() => onDismiss(act)}>
                Dismiss
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
