import { Link } from "react-router-dom";
import type { ProviderJourney } from "./useProviderJourney";
import "./ProviderPromoBanner.css";

export function ProviderPromoBanner({ journey }: { journey: ProviderJourney }) {
  const action =
    journey.kind === "not_submitted"
      ? "Get started"
      : journey.kind === "pending"
        ? "View status"
        : journey.kind === "rejected"
          ? "Update details"
          : journey.kind === "approved"
            ? "Open dashboard"
            : "Manage listings";

  return (
    <div className="provider-banners">
      <Link className="provider-banners__card" to={journey.to}>
        <span className="provider-banners__icon" aria-hidden>
          <svg viewBox="0 0 24 24">
            <path d="M3 10.5 12 3l9 7.5" />
            <path d="M5.5 9.5V21h13V9.5M9.5 21v-7h5v7" />
          </svg>
        </span>
        <span className="provider-banners__copy">
          <small>Rental provider</small>
          <strong>{journey.rentalsTitle}</strong>
          <em>{journey.rentalsDetail}</em>
        </span>
        <span className="provider-banners__action">
          <span>{action}</span><b aria-hidden>›</b>
        </span>
      </Link>
    </div>
  );
}
