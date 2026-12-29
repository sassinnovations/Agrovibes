const STORAGE_KEY = "cropvibe.rental.cart.v1";
const CART_CHANGED_EVENT = "cropvibe:rental-cart-changed";

export function getWebRentalCartCount() {
  return readWebRentalCart().reduce((total, line) => {
    const quantity = Number(line.quantity);
    return total + (Number.isFinite(quantity) ? Math.max(0, Math.floor(quantity)) : 0);
  }, 0);
}

export function subscribeWebRentalCart(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) onChange();
  };
  window.addEventListener(CART_CHANGED_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CART_CHANGED_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export type WebRentalCartLine = {
  lineId?: string;
  listingId: string;
  title: string;
  category: string;
  unitPrice: number;
  rateUnit?: string;
  quantity: number;
  imageUrl?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  startMinutes?: number;
  endMinutes?: number;
  durationHours?: number;
  bookingMode?: "instant" | "request";
};

function makeLineId(line: WebRentalCartLine) {
  return line.lineId || `${line.listingId}:${line.date || ""}:${line.startMinutes ?? line.startTime ?? ""}:${line.endMinutes ?? line.endTime ?? ""}`;
}

export function readWebRentalCart(): WebRentalCartLine[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as WebRentalCartLine[]) : [];
    return Array.isArray(parsed)
      ? parsed.map((item) => ({ ...item, lineId: makeLineId(item) }))
      : [];
  } catch {
    return [];
  }
}

export function writeWebRentalCart(lines: WebRentalCartLine[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
  window.dispatchEvent(new Event(CART_CHANGED_EVENT));
}

export function addWebRentalCart(line: WebRentalCartLine) {
  const current = readWebRentalCart();
  const normalized: WebRentalCartLine = { ...line, lineId: makeLineId(line) };
  const existing = current.find((item) => makeLineId(item) === normalized.lineId);
  const next = existing
    ? current.map((item) =>
        makeLineId(item) === normalized.lineId
          ? { ...item, ...normalized, imageUrl: normalized.imageUrl || item.imageUrl }
          : item
      )
    : [normalized, ...current];
  writeWebRentalCart(next);
  return next;
}

export function clearWebRentalCart() {
  writeWebRentalCart([]);
}

export function removeWebRentalCartLine(lineIdOrListingId: string) {
  const next = readWebRentalCart().filter(
    (item) => item.lineId !== lineIdOrListingId && item.listingId !== lineIdOrListingId
  );
  writeWebRentalCart(next);
  return next;
}

export function setWebRentalCartQuantity(lineIdOrListingId: string, quantity: number) {
  const count = Math.max(0, Math.floor(Number(quantity) || 0));
  const next =
    count <= 0
      ? readWebRentalCart().filter((item) => item.lineId !== lineIdOrListingId && item.listingId !== lineIdOrListingId)
      : readWebRentalCart().map((item) =>
          item.lineId === lineIdOrListingId || item.listingId === lineIdOrListingId ? { ...item, quantity: count } : item
        );
  writeWebRentalCart(next);
  return next;
}
