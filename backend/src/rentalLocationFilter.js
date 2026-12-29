const EARTH_RADIUS_KM = 6371;
const MAX_RENTAL_RADIUS_KM = 10;
const DISTANCE_EPSILON_KM = 1e-6;

function parseCoord(value, max) {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > max) return null;
  return n;
}

function parseMaxRadiusKm(value) {
  if (value == null || value === "") return MAX_RENTAL_RADIUS_KM;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return MAX_RENTAL_RADIUS_KM;
  return Math.min(MAX_RENTAL_RADIUS_KM, n);
}

function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  const la1 = parseCoord(lat1, 90);
  const ln1 = parseCoord(lng1, 180);
  const la2 = parseCoord(lat2, 90);
  const ln2 = parseCoord(lng2, 180);
  if (la1 == null || ln1 == null || la2 == null || ln2 == null) return null;

  const dLat = toRadians(la2 - la1);
  const dLng = toRadians(ln2 - ln1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(la1)) * Math.cos(toRadians(la2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_KM * c;
}

/**
 * Enforce strict 10 km location radius filtering and nearest-first sorting.
 * Rejects any listing without valid coordinates or beyond effective radius when nearLat/nearLng is active.
 */
function filterAndSortListingsByDistance(rows, nearLat, nearLng, requestedRadiusKm = MAX_RENTAL_RADIUS_KM) {
  const list = Array.isArray(rows) ? rows : [];
  const capRadius = parseMaxRadiusKm(requestedRadiusKm);
  if (nearLat == null || nearLng == null) {
    return list;
  }

  const matched = [];
  for (const row of list) {
    const rowLat = parseCoord(row.locationLat, 90);
    const rowLng = parseCoord(row.locationLng, 180);
    const exactDist =
      rowLat != null && rowLng != null
        ? haversineDistanceKm(nearLat, nearLng, rowLat, rowLng)
        : Number.isFinite(Number(row.distanceKm))
          ? Number(row.distanceKm)
          : null;

    if (exactDist == null || !Number.isFinite(exactDist)) continue;
    const listingRadius = parseMaxRadiusKm(row.radiusKm);
    const effectiveRadius = Math.min(capRadius, listingRadius);
    if (exactDist > effectiveRadius + DISTANCE_EPSILON_KM) continue;

    const { locationLat: _lat, locationLng: _lng, ...publicRow } = row;
    matched.push({
      ...publicRow,
      radiusKm: effectiveRadius,
      distanceKm: Math.round(exactDist * 100) / 100
    });
  }

  matched.sort((a, b) => {
    const da = Number(a.distanceKm);
    const db = Number(b.distanceKm);
    if (da !== db) return da - db;
    return Date.parse(b.createdAt || "") - Date.parse(a.createdAt || "");
  });
  return matched;
}

async function handleGetRentalListings(req, res, { query, ensureProviderListingsTable, ensureListingProofTables, pauseExpiredListings }) {
  try {
    const viewerId = Number(req.user?.userId);
    const userId = Number.isFinite(viewerId) && viewerId > 0 ? viewerId : 0;
    const nearLat = parseCoord(req.query?.lat, 90);
    const nearLng = parseCoord(req.query?.lng, 180);
    const maxRadiusKm = parseMaxRadiusKm(req.query?.radiusKm);
    const requireLocation = String(req.query?.requireLocation || "").trim() === "1";
    if (requireLocation && (nearLat == null || nearLng == null)) {
      res.json({ listings: [], radiusKm: maxRadiusKm, locationRequired: true });
      return;
    }
    await ensureProviderListingsTable();
    if (typeof ensureListingProofTables === "function") {
      await ensureListingProofTables();
    }
    if (typeof pauseExpiredListings === "function") {
      try {
        await pauseExpiredListings();
      } catch (_error) {
        // Listing reads should still succeed if the expiry sweep cannot run.
      }
    }
    const haversineSql = `(
      6371 * 2 * asin(sqrt(
        LEAST(1.0, GREATEST(0.0,
          power(sin(radians(COALESCE(l.location_lat, u.location_lat) - $2::float8) / 2), 2) +
          cos(radians($2::float8)) * cos(radians(COALESCE(l.location_lat, u.location_lat))) *
          power(sin(radians(COALESCE(l.location_lng, u.location_lng) - $3::float8) / 2), 2)
        ))
      ))
    )`;
    const result = await query(
      `
      SELECT
        l.id,
        l.title,
        l.category,
        l.channel,
        l.status,
        l.image_url AS "imageUrl",
        l.daily_rate AS "dailyRate",
        l.rate_unit AS "rateUnit",
        COALESCE(l.booking_mode, 'instant') AS "bookingMode",
        l.created_at AS "createdAt",
        COALESCE(NULLIF(l.location_label, ''), NULLIF(u.location_label, '')) AS "locationLabel",
        COALESCE(l.location_lat, u.location_lat) AS "locationLat",
        COALESCE(l.location_lng, u.location_lng) AS "locationLng",
        LEAST(COALESCE(l.radius_km, 10), $4::float8) AS "radiusKm",
        CASE
          WHEN $2::float8 IS NULL OR $3::float8 IS NULL OR COALESCE(l.location_lat, u.location_lat) IS NULL OR COALESCE(l.location_lng, u.location_lng) IS NULL THEN NULL
          ELSE ROUND(${haversineSql}::numeric, 2)
        END AS "distanceKm",
        l.user_id AS "providerUserId",
        COALESCE(u.full_name, 'Provider') AS "providerName",
        EXISTS (
          SELECT 1 FROM listing_proof_packets p
          WHERE p.listing_id = l.id AND p.status = 'verified'
        ) AS verified
      FROM provider_listings l
      LEFT JOIN learn_users u ON u.id = l.user_id
      WHERE lower(COALESCE(l.status, '')) NOT IN ('unpublished', 'rejected')
        AND (lower(COALESCE(l.status, '')) = 'approved' OR l.user_id = $1)
        AND (
          $2::float8 IS NULL
          OR $3::float8 IS NULL
          OR (
            COALESCE(l.location_lat, u.location_lat) IS NOT NULL
            AND COALESCE(l.location_lng, u.location_lng) IS NOT NULL
            AND ${haversineSql} <= (LEAST(COALESCE(l.radius_km, 10), $4::float8) + 1e-6)
          )
        )
      ORDER BY
        CASE WHEN $2::float8 IS NULL OR $3::float8 IS NULL THEN 0 ELSE ${haversineSql} END ASC,
        l.created_at DESC
      LIMIT 100
      `,
      [userId, nearLat, nearLng, maxRadiusKm]
    );
    const listings = filterAndSortListingsByDistance(result.rows, nearLat, nearLng, maxRadiusKm).map(
      ({ locationLat: _lat, locationLng: _lng, verified, ...row }) => ({
        ...row,
        verified: verified === true || verified === "t" || verified === "true"
      })
    );
    res.json({ listings, radiusKm: Math.min(MAX_RENTAL_RADIUS_KM, maxRadiusKm) });
  } catch (error) {
    res.status(500).json({ message: "Failed to load rentals", error: error?.message || String(error) });
  }
}

module.exports = {
  EARTH_RADIUS_KM,
  MAX_RENTAL_RADIUS_KM,
  DISTANCE_EPSILON_KM,
  parseCoord,
  parseMaxRadiusKm,
  haversineDistanceKm,
  filterAndSortListingsByDistance,
  handleGetRentalListings
};
