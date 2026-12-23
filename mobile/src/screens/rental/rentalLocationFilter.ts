export const MAX_RENTAL_RADIUS_KM = 10;
const EARTH_RADIUS_KM = 6371;
const DISTANCE_EPSILON_KM = 1e-6;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function isValidCoord(value: unknown, maxAbs: number): boolean {
  if (value == null || value === "") return false;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) <= maxAbs;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number | null {
  if (!isValidCoord(lat1, 90) || !isValidCoord(lng1, 180) || !isValidCoord(lat2, 90) || !isValidCoord(lng2, 180)) {
    return null;
  }
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_KM * c;
}

/**
 * Client defense-in-depth filter ensuring only listings within <= 10 km (and <= listing's radiusKm)
 * appear when the user's location is active, sorted nearest-first.
 */
export function filterRentalsWithinRadius<
  T extends { distanceKm?: number | string | null; radiusKm?: number | string | null; createdAt?: string }
>(rows: T[], maxRadiusKm = MAX_RENTAL_RADIUS_KM): T[] {
  const capRadius = Math.min(MAX_RENTAL_RADIUS_KM, Math.max(0.1, Number(maxRadiusKm) || MAX_RENTAL_RADIUS_KM));
  const filtered = rows.filter((row) => {
    if (row.distanceKm == null || row.distanceKm === "") return false;
    const dist = Number(row.distanceKm);
    if (!Number.isFinite(dist) || dist < 0) return false;
    const listingRadRaw = Number(row.radiusKm);
    const listingRadius =
      Number.isFinite(listingRadRaw) && listingRadRaw > 0
        ? Math.min(MAX_RENTAL_RADIUS_KM, listingRadRaw)
        : MAX_RENTAL_RADIUS_KM;
    const effective = Math.min(capRadius, listingRadius);
    return dist <= effective + DISTANCE_EPSILON_KM;
  });

  return filtered.slice().sort((a, b) => {
    const da = Number(a.distanceKm);
    const db = Number(b.distanceKm);
    if (da !== db) return da - db;
    return Date.parse(b.createdAt || "") - Date.parse(a.createdAt || "");
  });
}
