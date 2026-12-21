import type { ImageSourcePropType } from "react-native";

const COVER_TRACTOR = require("../../../../assets/market/tractor-rental.png");
const COVER_EQUIPMENT = require("../../../../assets/market/new-equiptment.png");
const COVER_USED = require("../../../../assets/market/used-refurbished.png");
const COVER_DRONE = require("../../../../assets/market/drone-spraying.png");
const COVER_OPERATOR = require("../../../../assets/market/make_your_operator.png");
const COVER_CREW = require("../../../../assets/market/Book _a_ service.png");
const COVER_SOIL = require("../../../../assets/market/soiltest-kit.png");
const COVER_CROP = require("../../../../assets/market/crop.png");
const COVER_STORE = require("../../../../assets/market/greenhouse.png");

/** Picks an appropriate fleet cover photo when a listing has no custom upload. */
export function providerCoverFor(title: string, category: string, imageUri?: string): ImageSourcePropType {
  if (imageUri) return { uri: imageUri };
  const text = `${title} ${category}`.toLowerCase();
  if (text.includes("drone")) return COVER_DRONE;
  if (text.includes("driver") || text.includes("operator")) return COVER_OPERATOR;
  if (text.includes("labo") || text.includes("crew") || text.includes("worker")) return COVER_CREW;
  if (text.includes("soil")) return COVER_SOIL;
  if (text.includes("transplant") || text.includes("paddy") || text.includes("land") || text.includes("acre")) {
    return COVER_CROP;
  }
  if (text.includes("warehouse") || text.includes("storage")) return COVER_STORE;
  if (text.includes("used")) return COVER_USED;
  if (
    text.includes("pump") ||
    text.includes("tool") ||
    text.includes("equipment") ||
    text.includes("rotavat") ||
    text.includes("sprayer")
  ) {
    return COVER_EQUIPMENT;
  }
  return COVER_TRACTOR;
}

/** Formats an INR rental/service rate label cleanly. */
export function formatProviderRate(amount?: number, unit?: string): string {
  if (!amount || amount <= 0) return "Rate not set";
  const value = `\u20B9${Math.round(amount).toLocaleString("en-IN")}`;
  return unit ? `${value} / ${unit}` : value;
}
