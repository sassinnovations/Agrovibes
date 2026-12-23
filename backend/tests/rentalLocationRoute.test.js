const test = require("node:test");
const assert = require("node:assert/strict");
const { EARTH_RADIUS_KM, handleGetRentalListings } = require("../src/rentalLocationFilter");

function pointAtDistanceKm(latDeg, lngDeg, distanceKm, bearingDeg = 90) {
  const lat1 = (latDeg * Math.PI) / 180;
  const lng1 = (lngDeg * Math.PI) / 180;
  const bearing = (bearingDeg * Math.PI) / 180;
  const d = distanceKm / EARTH_RADIUS_KM;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(bearing));
  const lng2 =
    lng1 + Math.atan2(Math.sin(bearing) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: (lat2 * 180) / Math.PI, lng: (lng2 * 180) / Math.PI };
}

function makeRes() {
  const out = { statusCode: 200, body: null };
  return {
    out,
    status(code) {
      out.statusCode = code;
      return this;
    },
    json(payload) {
      out.body = payload;
      return this;
    }
  };
}

test("handleGetRentalListings enforces 10 km SQL cap, requireLocation, and dynamic location changes", async () => {
  const karimnagar = { lat: 18.4386, lng: 79.1288 };
  const chillangi = { lat: 17.1636, lng: 82.063 };

  const fixtures = [
    { id: 1, title: "Karimnagar 5km Tractor", status: "approved", ...pointAtDistanceKm(karimnagar.lat, karimnagar.lng, 5), radiusKm: 10, createdAt: "2026-12-22T09:00:00Z" },
    { id: 2, title: "Karimnagar 9km Pump", status: "approved", ...pointAtDistanceKm(karimnagar.lat, karimnagar.lng, 9), radiusKm: 10, createdAt: "2026-12-22T08:00:00Z" },
    { id: 3, title: "Karimnagar Exact 10km Harvester", status: "approved", ...pointAtDistanceKm(karimnagar.lat, karimnagar.lng, 10), radiusKm: 10, createdAt: "2026-12-22T07:00:00Z" },
    { id: 4, title: "Karimnagar 10.5km Drone", status: "approved", ...pointAtDistanceKm(karimnagar.lat, karimnagar.lng, 10.5), radiusKm: 10, createdAt: "2026-12-22T06:00:00Z" },
    { id: 5, title: "Karimnagar 15km Radius50", status: "approved", ...pointAtDistanceKm(karimnagar.lat, karimnagar.lng, 15), radiusKm: 50, createdAt: "2026-12-22T05:00:00Z" },
    { id: 6, title: "Chillangi 4km Sprayer", status: "approved", ...pointAtDistanceKm(chillangi.lat, chillangi.lng, 4), radiusKm: 10, createdAt: "2026-12-22T04:00:00Z" }
  ];

  const sqlCalls = [];
  const deps = {
    ensureProviderListingsTable: async () => {},
    query: async (sql, params) => {
      sqlCalls.push({ sql, params });
      return {
        rows: fixtures.map((f) => ({
          id: f.id,
          title: f.title,
          category: "Equipment",
          channel: "Rental",
          status: f.status,
          imageUrl: null,
          dailyRate: 500,
          rateUnit: "Day",
          createdAt: f.createdAt,
          locationLabel: "Test Farm",
          locationLat: f.lat,
          locationLng: f.lng,
          radiusKm: f.radiusKm,
          distanceKm: null,
          providerUserId: 99,
          providerName: "Provider"
        }))
      };
    }
  };

  // 1. Missing coordinates with requireLocation=1 returns empty + locationRequired
  const resNoLoc = makeRes();
  await handleGetRentalListings({ query: { requireLocation: "1" }, user: { userId: 7 } }, resNoLoc, deps);
  assert.equal(resNoLoc.out.statusCode, 200);
  assert.equal(resNoLoc.out.body.locationRequired, true);
  assert.deepEqual(resNoLoc.out.body.listings, []);
  assert.equal(sqlCalls.length, 0);

  // 2. At Karimnagar with inflated ?radiusKm=50 -> capped strictly to 10 km; returns 5, 9, exact 10 km
  const resK = makeRes();
  await handleGetRentalListings(
    { query: { lat: String(karimnagar.lat), lng: String(karimnagar.lng), radiusKm: "50" }, user: { userId: 7 } },
    resK,
    deps
  );
  assert.equal(resK.out.statusCode, 200);
  assert.equal(resK.out.body.radiusKm, 10);
  assert.equal(sqlCalls[0].params[3], 10);
  assert.match(sqlCalls[0].sql, /LEAST\(COALESCE\(l\.radius_km, 10\), \$4::float8\)/);
  assert.deepEqual(
    resK.out.body.listings.map((l) => l.id),
    [1, 2, 3]
  );
  assert.deepEqual(
    resK.out.body.listings.map((l) => l.distanceKm),
    [5, 9, 10]
  );

  // 3. Travel to Chillangi -> returns Chillangi 4 km item only
  const resC = makeRes();
  await handleGetRentalListings(
    { query: { lat: String(chillangi.lat), lng: String(chillangi.lng), radiusKm: "10" }, user: { userId: 7 } },
    resC,
    deps
  );
  assert.equal(resC.out.statusCode, 200);
  assert.deepEqual(
    resC.out.body.listings.map((l) => l.id),
    [6]
  );
  assert.equal(resC.out.body.listings[0].distanceKm, 4);
});
