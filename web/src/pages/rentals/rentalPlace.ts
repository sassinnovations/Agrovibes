const PLACE_KEY = "cropvibe.rental.place.v1";

export type RentalPlace = {
  label: string;
  lat: number | null;
  lng: number | null;
};

export function readRentalPlace(): RentalPlace | null {
  try {
    const raw = localStorage.getItem(PLACE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RentalPlace;
    if (!parsed.label) return null;
    return {
      label: parsed.label,
      lat: Number.isFinite(Number(parsed.lat)) ? Number(parsed.lat) : null,
      lng: Number.isFinite(Number(parsed.lng)) ? Number(parsed.lng) : null
    };
  } catch {
    return null;
  }
}

export function writeRentalPlace(place: RentalPlace) {
  localStorage.setItem(PLACE_KEY, JSON.stringify(place));
}
