import { useEffect } from "react";
import { useAuth } from "../auth/AuthContext";
import { decideProviderBooking } from "../api/providerKyc";
import type { SocialPostActivityNotification } from "../api/social";
import { useNotificationPanel } from "../context/NotificationPanelContext";
import { NotificationList } from "../components/notifications/NotificationList";
import "./NotificationsPage.css";

export function NotificationsPage() {
  const { token } = useAuth();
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
      />
    </div>
  );
}
