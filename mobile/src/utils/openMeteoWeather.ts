export type WeatherIconName = "sunny" | "partly-cloudy" | "cloudy" | "rain" | "storm" | "fog" | "snow";

export type WeatherPlace = {
  label: string;
  district?: string;
  lat: number;
  lng: number;
};

export type WeatherHour = {
  time: string;
  /** "3 PM", or "Wed 7\\n3 AM" when the slot crosses into the next day. */
  label: string;
  tempC: number;
  feelsC: number;
  icon: WeatherIconName;
  isDay: boolean;
};

export type WeatherDay = {
  date: string;
  weekday: string;
  /** Today, Yesterday, or a short weekday such as Wed. */
  dayLabel: string;
  day: string;
  tempC: number;
  tempMinC: number;
  rainChance: number;
  precipMm: number;
  windKmh: number;
  condition: string;
  summary: string;
  icon: WeatherIconName;
  nightIcon: WeatherIconName;
  hint: string;
  /** Short forecast paragraph, in the style of a weather site day summary. */
  description: string;
  hours: WeatherHour[];
};

export type WeatherReport = {
  location: WeatherPlace;
  updatedAt: string;
  updatedLabel: string;
  source: string;
  disclaimer: string;
  current: {
    tempC: number;
    rainChance: number;
    condition: string;
    icon: WeatherIconName;
  };
  days: WeatherDay[];
  alert: { title: string; body: string } | null;
};

export function isUsableLatLng(lat?: number | null, lng?: number | null): boolean {
  if (lat == null || lng == null) return false;
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return false;
  if (Math.abs(la) < 0.05 && Math.abs(ln) < 0.05) return false;
  return la >= -90 && la <= 90 && ln >= -180 && ln <= 180;
}

function wmoMeta(code: unknown): { condition: string; icon: WeatherIconName; summary: string } {
  const n = Number(code);
  if (n === 0) return { condition: "Clear", icon: "sunny", summary: "Clear" };
  if (n === 1) return { condition: "Mostly clear", icon: "partly-cloudy", summary: "Mostly clear" };
  if (n === 2) return { condition: "Partly cloudy", icon: "partly-cloudy", summary: "Partly cloudy" };
  if (n === 3) return { condition: "Overcast", icon: "cloudy", summary: "Overcast" };
  if (n <= 48) return { condition: "Fog", icon: "fog", summary: "Fog" };
  if (n <= 57) return { condition: "Drizzle", icon: "rain", summary: "Drizzle" };
  if (n <= 67) return { condition: "Rain", icon: "rain", summary: "Showers" };
  if (n <= 77) return { condition: "Snow", icon: "snow", summary: "Snow" };
  if (n <= 82) return { condition: "Showers", icon: "rain", summary: "Showers" };
  if (n <= 86) return { condition: "Snow showers", icon: "snow", summary: "Snow" };
  return { condition: "Thunderstorm", icon: "storm", summary: "Storm" };
}

function weekdayLabel(isoDate: string, timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone }).format(new Date(`${isoDate}T12:00:00`));
  } catch {
    return isoDate;
  }
}

function dayMonthLabel(isoDate: string, timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-IN", { day: "numeric", timeZone }).format(new Date(`${isoDate}T12:00:00`));
  } catch {
    return isoDate;
  }
}

function relativeUpdated(iso: string) {
  const ms = Date.now() - new Date(iso).getTime();
  const mins = Math.max(1, Math.round(ms / 60000));
  if (mins < 60) return `updated ${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hours = Math.round(mins / 60);
  return `updated ${hours} hour${hours === 1 ? "" : "s"} ago`;
}

function fieldWorkHint(rainChance: number, icon: WeatherIconName) {
  if (icon === "storm") return "Storm risk — pause outdoor work";
  if (rainChance >= 60) return "Rain — delay field work";
  if (rainChance >= 35) return "Possible showers";
  if (icon === "sunny") return "Good for field work";
  if (icon === "cloudy" || icon === "partly-cloudy") return "Overcast";
  return "Fair";
}

function dayBrief(input: {
  condition: string;
  tempMax: number;
  tempMin: number;
  rainChance: number;
  windKmh: number;
  precipMm: number;
  hint: string;
}) {
  const rain =
    input.rainChance >= 70
      ? `Rain is likely, with a ${input.rainChance}% chance.`
      : input.rainChance >= 40
        ? `Showers are possible, with a ${input.rainChance}% chance of rain.`
        : input.rainChance >= 15
          ? `A slight chance of rain (${input.rainChance}%).`
          : `Rain is unlikely (${input.rainChance}%).`;
  const wet =
    input.precipMm >= 1
      ? ` About ${input.precipMm >= 10 ? Math.round(input.precipMm) : input.precipMm.toFixed(1)} mm of rain is expected.`
      : "";
  const wind =
    input.windKmh >= 40
      ? ` Winds could reach ${input.windKmh} km/h.`
      : input.windKmh > 0
        ? ` Winds up to ${input.windKmh} km/h.`
        : "";
  const low = Number.isFinite(input.tempMin) ? `, low ${input.tempMin}°` : "";
  const advice = /work|storm/i.test(input.hint) ? ` ${input.hint}.` : "";
  return `${input.condition}. High ${input.tempMax}°${low}. ${rain}${wet}${wind}${advice}`.replace(/\s+/g, " ").trim();
}

function zoneDateISO(timeZone: string, dayOffset = 0) {
  const shifted = new Date(Date.now() + dayOffset * 86400000);
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(shifted);
  } catch {
    return shifted.toISOString().slice(0, 10);
  }
}

type RawHour = {
  time: string;
  date: string;
  hour: number;
  tempC: number;
  feelsC: number;
  icon: WeatherIconName;
  isDay: boolean;
};

function parseHours(
  hourly:
    | {
        time?: string[];
        weather_code?: number[];
        temperature_2m?: number[];
        apparent_temperature?: number[];
        is_day?: number[];
      }
    | undefined
): RawHour[] {
  const times = Array.isArray(hourly?.time) ? hourly.time : [];
  return times.map((time, index) => {
    const hour = Number(String(time).slice(11, 13));
    const tempC = Math.round(Number(hourly?.temperature_2m?.[index] || 0));
    const feelsRaw = Number(hourly?.apparent_temperature?.[index]);
    return {
      time: String(time),
      date: String(time).slice(0, 10),
      hour: Number.isFinite(hour) ? hour : 0,
      tempC,
      feelsC: Number.isFinite(feelsRaw) ? Math.round(feelsRaw) : tempC,
      icon: wmoMeta(hourly?.weather_code?.[index]).icon,
      isDay: Number(hourly?.is_day?.[index]) !== 0
    };
  });
}

function hourClockLabel(hour: number) {
  const h12 = hour % 12 || 12;
  return `${h12} ${hour < 12 ? "AM" : "PM"}`;
}

function slotStartHour(nowHour: number) {
  const slots = [3, 7, 11, 15, 19, 23];
  let chosen = slots[0] ?? 3;
  for (const slot of slots) {
    if (slot <= nowHour) chosen = slot;
  }
  if (nowHour < 3) return 3;
  return chosen;
}

function hoursForDay(all: RawHour[], date: string, isToday: boolean, nowHour: number, timeZone: string): WeatherHour[] {
  const startHour = isToday ? slotStartHour(nowHour) : 3;
  const startIndex = all.findIndex((row) => row.date === date && row.hour === startHour);
  const picked: WeatherHour[] = [];
  if (startIndex < 0) return picked;
  for (let index = startIndex; index < all.length && picked.length < 6; index += 4) {
    const row = all[index];
    if (!row) break;
    const clock = hourClockLabel(row.hour);
    const label =
      row.date === date ? clock : `${weekdayLabel(row.date, timeZone)} ${dayMonthLabel(row.date, timeZone)}\n${clock}`;
    picked.push({
      time: row.time,
      label,
      tempC: row.tempC,
      feelsC: row.feelsC,
      icon: row.icon,
      isDay: row.isDay
    });
  }
  return picked;
}

function buildAlert(days: WeatherDay[]) {
  const wet = days
    .slice(0, 3)
    .filter((day) => day.rainChance >= 55)
    .map((day) => day.weekday);
  if (wet.length < 2) return null;
  return {
    title: `Rain likely ${wet[0]}–${wet[wet.length - 1]}`,
    body: "Heavy showers can delay field work and outdoor bookings. Reschedule via Messages if needed."
  };
}

function placeFromHit(hit: {
  name?: string;
  admin1?: string;
  admin2?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
}): WeatherPlace {
  const parts = [hit.name, hit.admin1, hit.country].filter(Boolean);
  const district = hit.admin2 || hit.admin1 || hit.name || "Selected location";
  return {
    label: parts.join(", ") || district,
    district: /district$/i.test(String(district)) ? String(district) : `${district} district`,
    lat: Number(hit.latitude),
    lng: Number(hit.longitude)
  };
}

async function fetchJson(url: string, timeoutMs = 7000, extraHeaders?: Record<string, string>) {
  const headers: Record<string, string> = { Accept: "application/json", ...(extraHeaders || {}) };
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const res = await Promise.race([
      fetch(url, { headers }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Request timed out")), timeoutMs);
      })
    ]);
    if (!res.ok) throw new Error(`Weather lookup failed (${res.status})`);
    return res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function nearestHourIndex(times: string[] | undefined, iso: string | undefined) {
  if (!Array.isArray(times) || !times.length) return -1;
  const target = Date.parse(iso || "") || Date.now();
  let best = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < times.length; i++) {
    const diff = Math.abs(Date.parse(times[i] || "") - target);
    if (Number.isFinite(diff) && diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  return best;
}

export async function searchOpenMeteoPlaces(query: string, limit = 6): Promise<WeatherPlace[]> {
  const q = String(query || "").trim();
  if (q.length < 2) return [];
  const data = (await fetchJson(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=${limit}&language=en&format=json`
  )) as { results?: Array<Parameters<typeof placeFromHit>[0]> };
  const rows = Array.isArray(data?.results) ? data.results : [];
  return rows.map(placeFromHit).filter((row) => isUsableLatLng(row.lat, row.lng));
}

function formatNominatimExactAddress(data: {
  name?: string;
  display_name?: string;
  address?: {
    road?: string;
    residential?: string;
    hamlet?: string;
    village?: string;
    suburb?: string;
    neighbourhood?: string;
    city_district?: string;
    town?: string;
    city?: string;
    state?: string;
    postcode?: string;
    country?: string;
  };
}): string | null {
  const addr = data?.address || {};
  const parts: string[] = [];
  const pushUnique = (raw?: string) => {
    const clean = String(raw || "").trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    if (parts.some((p) => p.toLowerCase() === lower)) return;
    parts.push(clean);
  };
  pushUnique(addr.road || addr.residential);
  pushUnique(addr.neighbourhood || addr.suburb || addr.hamlet || addr.village);
  if (parts.length < 2) pushUnique(addr.city_district || addr.town || data?.name);
  pushUnique(addr.city || addr.town);
  const stateZip = [addr.state, addr.postcode].filter(Boolean).join(" ").trim();
  pushUnique(stateZip || addr.state);
  pushUnique(addr.country);
  if (parts.length >= 2) return parts.join(", ");
  return data?.display_name ? String(data.display_name).trim() : null;
}

export async function reverseGeocodePlace(lat: number, lng: number): Promise<WeatherPlace | null> {
  // Prefer Nominatim zoom=18 first so large cities resolve to the exact neighborhood/area
  // instead of a generic city name; fall back to BigDataCloud if Nominatim is unavailable.
  try {
    const isNative = typeof document === "undefined";
    const data = (await fetchJson(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
      7000,
      isNative ? { "User-Agent": "CropVibeApp/1.0 (support@cropvibe.com)" } : undefined
    )) as {
      name?: string;
      display_name?: string;
      address?: {
        road?: string;
        residential?: string;
        hamlet?: string;
        village?: string;
        suburb?: string;
        neighbourhood?: string;
        city_district?: string;
        city?: string;
        town?: string;
        county?: string;
        state_district?: string;
        state?: string;
        postcode?: string;
        country?: string;
      };
    };
    const addr = data.address || {};
    const name = String(
      addr.hamlet ||
        addr.village ||
        addr.suburb ||
        addr.neighbourhood ||
        addr.city_district ||
        addr.town ||
        addr.city ||
        data.name ||
        ""
    ).trim();
    const admin1 = String(addr.state || "").trim();
    const admin2 = String(addr.state_district || addr.county || addr.city || "").trim();
    const country = String(addr.country || "").trim();
    const exactLabel = formatNominatimExactAddress(data);
    if (name || admin1 || exactLabel) {
      const base = placeFromHit({
        name: name || admin2 || admin1 || String(data.display_name || "").split(",")[0],
        admin1: admin1 || undefined,
        admin2: admin2 || undefined,
        country: country || undefined,
        latitude: lat,
        longitude: lng
      });
      return {
        ...base,
        label: exactLabel || base.label
      };
    }
  } catch {
    /* try BigDataCloud */
  }
  try {
    const data = (await fetchJson(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`
    )) as {
      city?: string;
      locality?: string;
      principalSubdivision?: string;
      countryName?: string;
    };
    const locality = String(data.locality || "").trim();
    const city = String(data.city || "").trim();
    const name = locality && city && locality.toLowerCase() !== city.toLowerCase() ? `${locality}, ${city}` : locality || city;
    const admin1 = String(data.principalSubdivision || "").trim();
    const country = String(data.countryName || "").trim();
    if (name || admin1) {
      return placeFromHit({
        name: name || admin1,
        admin1: admin1 || undefined,
        admin2: city || locality || undefined,
        country: country || undefined,
        latitude: lat,
        longitude: lng
      });
    }
  } catch {
    /* fall through */
  }
  return null;
}

export async function reverseGeocodeExactLabel(
  lat: number,
  lng: number,
  googleMapsKey?: string | null
): Promise<string | null> {
  const key = String(googleMapsKey || "").trim();
  if (key) {
    const isNative = typeof document === "undefined";
    const geoUrl = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(`${lat},${lng}`)}&key=${encodeURIComponent(key)}`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const data = (await fetchJson(
          geoUrl,
          7000,
          isNative ? { Referer: "https://www.cropvibe.com/" } : undefined
        )) as {
          status?: string;
          results?: Array<{
            formatted_address?: string;
            types?: string[];
            address_components?: Array<{ long_name?: string; types?: string[] }>;
          }>;
        };
        if (data?.status === "OK" && Array.isArray(data.results) && data.results.length > 0) {
          const cleanPlusCode = (raw: string) =>
            raw.replace(/^[A-Z0-9]{4,8}\+[A-Z0-9]{2,4},?\s*/i, "").trim();
          const isPurePlus = (r: { types?: string[] }) =>
            Array.isArray(r.types) && r.types.length === 1 && r.types[0] === "plus_code";
          const isFineType = (r: { types?: string[] }) =>
            Array.isArray(r.types) &&
            r.types.some((t) =>
              [
                "street_address",
                "premise",
                "subpremise",
                "establishment",
                "point_of_interest",
                "sublocality",
                "sublocality_level_1",
                "sublocality_level_2",
                "neighborhood",
                "locality"
              ].includes(t)
            );

          const candidates = [
            ...data.results.filter((r) => !isPurePlus(r) && isFineType(r)),
            ...data.results.filter((r) => !isPurePlus(r)),
            ...data.results
          ];
          for (const item of candidates) {
            const cleaned = cleanPlusCode(String(item?.formatted_address || ""));
            if (cleaned && cleaned.includes(",")) {
              return cleaned;
            }
          }
          const firstComps = data.results[0]?.address_components || [];
          const pickComp = (t: string) => firstComps.find((c) => c.types?.includes(t))?.long_name;
          const built = [
            pickComp("sublocality_level_1") || pickComp("sublocality") || pickComp("locality"),
            pickComp("administrative_area_level_1"),
            pickComp("postal_code"),
            pickComp("country")
          ]
            .filter(Boolean)
            .join(", ");
          if (built) return built;
          break;
        }
        if (data?.status === "ZERO_RESULTS") break;
      } catch {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    }
  }
  const hit = await reverseGeocodePlace(lat, lng);
  return hit?.label ? String(hit.label).trim() : null;
}

async function resolvePlace(params?: { q?: string; lat?: number; lng?: number }): Promise<WeatherPlace> {
  if (isUsableLatLng(params?.lat, params?.lng)) {
    const hit = await reverseGeocodePlace(Number(params!.lat), Number(params!.lng));
    if (hit) return hit;
    return {
      label: `${Number(params!.lat).toFixed(3)}, ${Number(params!.lng).toFixed(3)}`,
      district: "Selected location",
      lat: Number(params!.lat),
      lng: Number(params!.lng)
    };
  }
  const query = String(params?.q || "").trim();
  if (query) {
    const hits = await searchOpenMeteoPlaces(query, 1);
    if (hits[0]) return hits[0];
  }
  throw new Error("LOCATION_REQUIRED");
}

export async function loadOpenMeteoWeather(params?: { q?: string; lat?: number; lng?: number }): Promise<WeatherReport> {
  const place = await resolvePlace(params);
  const query = [
    ["latitude", String(place.lat)],
    ["longitude", String(place.lng)],
    ["current", "temperature_2m,weather_code,precipitation,cloud_cover,is_day"],
    ["hourly", "precipitation_probability,weather_code,temperature_2m,apparent_temperature,is_day"],
    [
      "daily",
      "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max"
    ],
    ["forecast_days", "5"],
    ["past_days", "1"],
    ["timezone", "auto"]
  ]
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
  const data = (await fetchJson(`https://api.open-meteo.com/v1/forecast?${query}`)) as {
    timezone?: string;
    current?: {
      time?: string;
      temperature_2m?: number;
      weather_code?: number;
      precipitation?: number;
      cloud_cover?: number;
      is_day?: number;
    };
    hourly?: {
      time?: string[];
      precipitation_probability?: number[];
      weather_code?: number[];
      temperature_2m?: number[];
      apparent_temperature?: number[];
      is_day?: number[];
    };
    daily?: {
      time?: string[];
      weather_code?: number[];
      temperature_2m_max?: number[];
      temperature_2m_min?: number[];
      precipitation_probability_max?: number[];
      precipitation_sum?: number[];
      wind_speed_10m_max?: number[];
    };
  };
  const timeZone = String(data?.timezone || "Asia/Kolkata");
  const todayISO = zoneDateISO(timeZone, 0);
  const yesterdayISO = zoneDateISO(timeZone, -1);
  const hourlyRows = parseHours(data?.hourly);
  const nowHour = Number(String(data?.current?.time || "").slice(11, 13));
  const daily = data?.daily || {};
  const dates = Array.isArray(daily.time) ? daily.time : [];
  const days: WeatherDay[] = dates.map((date, index) => {
    const meta = wmoMeta(daily.weather_code?.[index]);
    const rainChance = Math.max(0, Math.min(100, Number(daily.precipitation_probability_max?.[index] || 0)));
    const tempC = Math.round(Number(daily.temperature_2m_max?.[index] || 0));
    const rawMin = Number(daily.temperature_2m_min?.[index]);
    const tempMinC = Number.isFinite(rawMin) ? Math.round(rawMin) : tempC;
    const precipMm = Math.max(0, Number(daily.precipitation_sum?.[index] || 0));
    const windKmh = Math.max(0, Math.round(Number(daily.wind_speed_10m_max?.[index] || 0)));
    const hint = fieldWorkHint(rainChance, meta.icon);
    const sameDay = hourlyRows.filter((row) => row.date === date);
    const daySample = sameDay.find((row) => row.hour === 15) || sameDay.find((row) => row.isDay);
    const nightSample = sameDay.find((row) => row.hour === 21) || sameDay.find((row) => !row.isDay);
    const dayLabel = date === todayISO ? "Today" : date === yesterdayISO ? "Yesterday" : weekdayLabel(date, timeZone);
    return {
      date,
      weekday: weekdayLabel(date, timeZone).toUpperCase(),
      dayLabel,
      day: dayMonthLabel(date, timeZone),
      tempC,
      tempMinC,
      rainChance,
      precipMm,
      windKmh,
      condition: meta.condition,
      summary: meta.summary,
      icon: daySample?.icon || meta.icon,
      nightIcon: nightSample?.icon || meta.icon,
      hint,
      description: dayBrief({
        condition: meta.condition,
        tempMax: tempC,
        tempMin: tempMinC,
        rainChance,
        windKmh,
        precipMm,
        hint
      }),
      hours: hoursForDay(hourlyRows, date, date === todayISO, Number.isFinite(nowHour) ? nowHour : 12, timeZone)
    };
  });
  const currentMeta = wmoMeta(data?.current?.weather_code);
  const generated = data?.current?.time || new Date().toISOString();
  const hourIndex = nearestHourIndex(data?.hourly?.time, generated);
  const hourlyRain = hourIndex >= 0 ? Number(data?.hourly?.precipitation_probability?.[hourIndex]) : NaN;
  const currentRain = Number.isFinite(hourlyRain)
    ? hourlyRain
    : Number(days[0]?.rainChance || 0);
  return {
    location: place,
    updatedAt: generated,
    updatedLabel: relativeUpdated(generated),
    source: "Open-Meteo",
    disclaimer: "CropVibe is not a government service.",
    current: {
      tempC: Math.round(Number(data?.current?.temperature_2m || days[0]?.tempC || 0)),
      rainChance: Math.max(0, Math.min(100, currentRain)),
      condition: currentMeta.condition,
      icon: currentMeta.icon
    },
    days,
    alert: buildAlert(days)
  };
}
