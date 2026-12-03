import AsyncStorage from "@react-native-async-storage/async-storage";

const PLACE_KEY = "agrovibes.rental.place.v1";

export type RentalPlace = {
  label: string;
  lat: number | null;
  lng: number | null;
};

export async function readRentalPlace(): Promise<RentalPlace | null> {
  try {
    const raw = await AsyncStorage.getItem(PLACE_KEY);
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

export async function writeRentalPlace(place: RentalPlace) {
  await AsyncStorage.setItem(PLACE_KEY, JSON.stringify(place));
}
