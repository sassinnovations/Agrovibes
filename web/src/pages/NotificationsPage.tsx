import { useEffect, useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { decideProviderBooking, fetchProviderBookings } from "../api/providerKyc";
import { fetchMyRentalBookings } from "../api/rentals";
import type { SocialPostActivityNotification } from "../api/social";
import { useNotificationPanel } from "../context/NotificationPanelContext";
import { NotificationList } from "../components/notifications/NotificationList";
import "./NotificationsPage.css";

export function NotificationsPage() {
  const { token } = useAuth();
  const [bookingStatuses, setBookingStatuses] = useState<Record<number, string>>({});
  const [paymentDueAt, setPaymentDueAt] = useState<Record<number, string | null>>({});
  const {
    items,
    followBackIds,
    respond,
    followBack,
    dismiss,
    activityLabel,
    loadNotifications
  } = useNotificationPanel();

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  useEffect(() => {
    if (!token) return;
    const hasBookingRequests = items.some((item) => item.kind === "live" && (item.entry as SocialPostActivityNotification).type === "rental_booking_created");
    const hasPaymentNotices = items.some((item) => item.kind === "live" && (item.entry as SocialPostActivityNotification).type === "rental_booking_payment_due");
    if (!hasBookingRequests && !hasPaymentNotices) return;
    let active = true;
    const refreshStatuses = async () => {
      const requests: Promise<void>[] = [];
      if (hasBookingRequests) requests.push(fetchProviderBookings(token).then(({ bookings }) => {
        if (active) setBookingStatuses((current) => ({ ...current, ...Object.fromEntries((bookings || []).map((booking) => [Number(booking.id), String(booking.status || "").toLowerCase()])) }));
      }));
      if (hasPaymentNotices) requests.push(fetchMyRentalBookings(token).then(({ bookings }) => {
        if (!active) return;
        setBookingStatuses((current) => ({ ...current, ...Object.fromEntries((bookings || []).map((booking) => [Number(booking.id), String(booking.status || "").toLowerCase()])) }));
        setPaymentDueAt(Object.fromEntries((bookings || []).map((booking) => [Number(booking.id), booking.paymentDueAt || null])));
      }));
      await Promise.allSettled(requests);
    };
    void refreshStatuses();
    const timer = window.setInterval(() => void refreshStatuses(), 10000);
    return () => { active = false; window.clearInterval(timer); };
  }, [items, token]);

  const decideRentalBooking = async (_entry: SocialPostActivityNotification, bookingId: number, status: "approved" | "rejected") => {
    if (!token) throw new Error("Please sign in again to manage this booking.");
    await decideProviderBooking(token, bookingId, status);
    dismiss(_entry);
    await loadNotifications();
  };

  return (
    <div className="notifications-page">
      <header className="notifications-page__head">
        <p className="notifications-page__eyebrow">YOUR CROPVIBE ACTIVITY</p>
        <div className="notifications-page__heading">
          <div><h1>Notifications</h1><p>Booking requests, payment reminders, and updates in one place.</p></div>
          <span className="notifications-page__count">{items.length} updates</span>
        </div>
      </header>
      <NotificationList
        items={items}
        followBackIds={followBackIds}
        onRespond={respond}
        onFollowBack={followBack}
        onDismiss={dismiss}
        activityLabel={activityLabel}
        onBookingDecision={decideRentalBooking}
        bookingStatuses={bookingStatuses}
        paymentDueAt={paymentDueAt}
      />
    </div>
  );
}
