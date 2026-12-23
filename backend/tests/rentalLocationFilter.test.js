const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MAX_RENTAL_RADIUS_KM,
  EARTH_RADIUS_KM,
  haversineDistanceKm,
  filterAndSortListingsByDistance,
  parseMaxRadiusKm,
  parseCoord
} = require("../src/rentalLocationFilter");

/** Compute a destination coordinate at an exact distance (km) and bearing (deg) using spherical formula. */
function pointAtDistanceKm(latDeg, lngDeg, distanceKm, bearingDeg = 90) {
  const lat1 = (latDeg * Math.PI) / 180;
  const lng1 = (lngDeg * Math.PI) / 180;
  const bearing = (bearingDeg * Math.PI) / 180;
  const d = distanceKm / EARTH_RADIUS_KM;

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(bearing)
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
    );

  return {
    lat: (lat2 * 180) / Math.PI,
    lng: (lng2 * 180) / Math.PI
  };
}

test("haversineDistanceKm accurately measures 5 km, 9 km, exact 10 km, and >10 km points across global regions", () => {
  const origins = [
    { name: "Karimnagar, India", lat: 18.4386, lng: 79.1288 },
    { name: "Des Moines, USA", lat: 41.5868, lng: -93.625 },
    { name: "London, UK", lat: 51.5074, lng: -0.1278 },
    { name: "Equator / Nairobi, Kenya", lat: -1.2921, lng: 36.8219 },
    { name: "Prime Meridian (0, 0)", lat: 0, lng: 0 }
  ];

  for (const origin of origins) {
    for (const targetKm of [5, 9, 10, 10.05, 10.5, 15]) {
      const p = pointAtDistanceKm(origin.lat, origin.lng, targetKm, 45);
      const measured = haversineDistanceKm(origin.lat, origin.lng, p.lat, p.lng);
      assert.ok(measured != null, `Expected valid distance for ${origin.name}`);
      assert.ok(
        Math.abs(measured - targetKm) < 1e-4,
        `${origin.name}: expected ${targetKm} km, got ${measured}`
      );
    }
  }
});

test("filterAndSortListingsByDistance shows <=10 km (0, 5, 9, exact 10 km) and hides >10 km regardless of inflated listing radius", () => {
  const userOrigin = { lat: 18.4386, lng: 79.1288 }; // Karimnagar
  const makeRow = (id, title, distKm, radiusKm = 10) => {
    const pt = distKm == null ? { lat: null, lng: null } : pointAtDistanceKm(userOrigin.lat, userOrigin.lng, distKm, 60);
    return {
      id,
      title,
      category: "Equipment",
      channel: "Rental",
      status: "approved",
      locationLat: pt.lat,
      locationLng: pt.lng,
      radiusKm,
      createdAt: "2026-12-22T10:00:00.000Z"
    };
  };

  const dataset = [
    makeRow(1, "Same Spot Tractor", 0, 10),
    makeRow(2, "Nearby 5km Pump", 5, 10),
    makeRow(3, "Nearby 9km Sprayer", 9, 10),
    makeRow(4, "Exact 10km Harvester", 10, 10),
    makeRow(5, "Just Outside 10.05km Drone", 10.05, 10),
    makeRow(6, "Outside 10.5km Rotavator", 10.5, 10),
    makeRow(7, "Inflated Radius 12km Tractor", 12, 50), // Provider set 50 km, must STILL be excluded (> 10 km)
    makeRow(8, "Smaller Radius 7km Labour", 7, 5), // Provider set 5 km max, 7 km away must be excluded
    makeRow(9, "Missing Coordinates Listing", null, 10) // Missing coords must be excluded
  ];

  const visible = filterAndSortListingsByDistance(dataset, userOrigin.lat, userOrigin.lng, MAX_RENTAL_RADIUS_KM);
  assert.deepEqual(
    visible.map((r) => r.id),
    [1, 2, 3, 4]
  );
  assert.deepEqual(
    visible.map((r) => r.distanceKm),
    [0, 5, 9, 10]
  );
  // Ensure internal coordinates are not leaked when formatted for public response
  for (const row of visible) {
    assert.equal(row.locationLat, undefined);
    assert.equal(row.locationLng, undefined);
    assert.ok(row.distanceKm <= 10);
  }
});

test("travel simulation: listings refresh strictly within 10 km when user moves from City A to City B globally", () => {
  const karimnagar = { lat: 18.4386, lng: 79.1288 };
  const chillangi = { lat: 17.1636, lng: 82.063 };
  const desMoines = { lat: 41.5868, lng: -93.625 };

  const kPoint4 = pointAtDistanceKm(karimnagar.lat, karimnagar.lng, 4, 30);
  const cPoint8 = pointAtDistanceKm(chillangi.lat, chillangi.lng, 8, 120);
  const usPoint10 = pointAtDistanceKm(desMoines.lat, desMoines.lng, 10, 210);
  const usPoint11 = pointAtDistanceKm(desMoines.lat, desMoines.lng, 11, 210);

  const globalDb = [
    { id: 101, title: "Karimnagar Tractor", locationLat: kPoint4.lat, locationLng: kPoint4.lng, radiusKm: 10, createdAt: "2026-12-20T00:00:00Z" },
    { id: 102, title: "Chillangi Water Pump", locationLat: cPoint8.lat, locationLng: cPoint8.lng, radiusKm: 10, createdAt: "2026-12-20T00:00:00Z" },
    { id: 103, title: "Iowa Exact 10km Combine", locationLat: usPoint10.lat, locationLng: usPoint10.lng, radiusKm: 10, createdAt: "2026-12-20T00:00:00Z" },
    { id: 104, title: "Iowa Far 11km Combine", locationLat: usPoint11.lat, locationLng: usPoint11.lng, radiusKm: 25, createdAt: "2026-12-20T00:00:00Z" }
  ];

  // Step 1: User at Karimnagar
  const atKarimnagar = filterAndSortListingsByDistance(globalDb, karimnagar.lat, karimnagar.lng);
  assert.deepEqual(atKarimnagar.map((x) => x.id), [101]);

  // Step 2: User travels to Chillangi
  const atChillangi = filterAndSortListingsByDistance(globalDb, chillangi.lat, chillangi.lng);
  assert.deepEqual(atChillangi.map((x) => x.id), [102]);

  // Step 3: User travels globally to Iowa, USA
  const atIowa = filterAndSortListingsByDistance(globalDb, desMoines.lat, desMoines.lng);
  assert.deepEqual(atIowa.map((x) => x.id), [103]);
  assert.equal(atIowa[0].distanceKm, 10);
});

test("parseMaxRadiusKm and parseCoord guard bounds including valid 0,0 coordinates", () => {
  assert.equal(parseMaxRadiusKm(undefined), 10);
  assert.equal(parseMaxRadiusKm(50), 10);
  assert.equal(parseMaxRadiusKm(5), 5);
  assert.equal(parseMaxRadiusKm(-2), 10);
  assert.equal(parseCoord(0, 90), 0);
  assert.equal(parseCoord("", 90), null);
  assert.equal(parseCoord(95, 90), null);
  assert.equal(parseCoord(-181, 180), null);
});
