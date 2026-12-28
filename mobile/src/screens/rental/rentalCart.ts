import AsyncStorage from "@react-native-async-storage/async-storage";

const STORAGE_KEY = "agrovibes.rental.cart.v1";

export type RentalCartLine = {
  listingId: string;
  title: string;
  category: string;
  option: string;
  quantity: number;
  unitPrice: number;
  unitLabel: string;
  mrp: number;
  imageUrl?: string;
  rateUnit?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  startMinutes?: number;
  endMinutes?: number;
  durationHours?: number;
  bookingMode?: "instant" | "request";
};

type CartListener = (lines: RentalCartLine[]) => void;
const cartListeners = new Set<CartListener>();

function emitCartChange(lines: RentalCartLine[]) {
  for (const listener of cartListeners) {
    try {
      listener(lines);
    } catch {
      // ignore subscriber errors
    }
  }
}

export function subscribeRentalCart(listener: CartListener): () => void {
  cartListeners.add(listener);
  return () => {
    cartListeners.delete(listener);
  };
}

async function readCart(): Promise<RentalCartLine[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as RentalCartLine[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function getRentalCart(): Promise<RentalCartLine[]> {
  return readCart();
}

export async function rememberRentalCartImages(images: Record<string, string>): Promise<RentalCartLine[]> {
  const current = await readCart();
  let changed = false;
  const next = current.map((item) => {
    const url = String(images[item.listingId] || "").trim();
    if (!url || item.imageUrl) return item;
    changed = true;
    return { ...item, imageUrl: url };
  });
  if (changed) await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function rentalCartLineKey(
  item: Pick<RentalCartLine, "listingId" | "option" | "date" | "startTime" | "endTime">
) {
  return `${item.listingId}|${item.option}|${item.date || ""}|${item.startTime || ""}|${item.endTime || ""}`;
}

function sameLine(
  left: Pick<RentalCartLine, "listingId" | "option" | "date" | "startTime" | "endTime">,
  right: Pick<RentalCartLine, "listingId" | "option" | "date" | "startTime" | "endTime">
) {
  return rentalCartLineKey(left) === rentalCartLineKey(right);
}

export async function addRentalCartLine(line: RentalCartLine): Promise<RentalCartLine[]> {
  const current = await readCart();
  const hasSlot = Boolean(line.date && (line.startTime || line.startMinutes != null));
  const existing = current.find((item) => sameLine(item, line));
  const filtered = hasSlot
    ? current.filter(
        (item) => !(item.listingId === line.listingId && item.date === line.date && item.startTime === line.startTime)
      )
    : current;
  const next =
    !hasSlot && existing
      ? current.map((item) =>
          sameLine(item, line)
            ? { ...item, quantity: item.quantity + line.quantity, imageUrl: line.imageUrl || item.imageUrl }
            : item
        )
      : [line, ...filtered];
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  emitCartChange(next);
  return next;
}

export async function setRentalCartLine(line: RentalCartLine): Promise<RentalCartLine[]> {
  const current = await readCart();
  const without = current.filter((item) => !sameLine(item, line));
  const next = line.quantity > 0 ? [{ ...line, quantity: line.quantity }, ...without] : without;
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  emitCartChange(next);
  return next;
}

export async function updateRentalCartQuantity(
  target: Pick<RentalCartLine, "listingId" | "option" | "date" | "startTime" | "endTime"> | string,
  optionOrQuantity: string | number,
  maybeQuantity?: number
): Promise<RentalCartLine[]> {
  const current = await readCart();
  const selector: Pick<RentalCartLine, "listingId" | "option" | "date" | "startTime" | "endTime"> =
    typeof target === "string"
      ? { listingId: target, option: String(optionOrQuantity || "") }
      : target;
  const quantity = typeof target === "string" ? Number(maybeQuantity ?? 0) : Number(optionOrQuantity);
  const next =
    quantity > 0
      ? current.map((item) => (sameLine(item, selector) ? { ...item, quantity } : item))
      : current.filter((item) => !sameLine(item, selector));
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  emitCartChange(next);
  return next;
}

export async function removeRentalCartLine(
  target: Pick<RentalCartLine, "listingId" | "option" | "date" | "startTime" | "endTime"> | string,
  option?: string
): Promise<RentalCartLine[]> {
  const current = await readCart();
  const next =
    typeof target === "string"
      ? current.filter((item) =>
          option ? !(item.listingId === target && item.option === option) : item.listingId !== target
        )
      : current.filter((item) => !sameLine(item, target));
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  emitCartChange(next);
  return next;
}

export async function clearRentalCart(): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify([]));
  emitCartChange([]);
}
