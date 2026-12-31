import { API_BASE_URL, fetchWithAuth, fetchWithRetry, parseJsonOrThrow } from "./client";

export async function fetchLocationStates() {
  const response = await fetchWithRetry(`${API_BASE_URL}/v1/locations/states`, { method: "GET" });
  return (await parseJsonOrThrow(response)) as { states: { code: string; name: string }[] };
}

export async function fetchLocationDistricts(state: string) {
  const response = await fetchWithRetry(
    `${API_BASE_URL}/v1/locations/districts?state=${encodeURIComponent(state)}`,
    { method: "GET" }
  );
  return (await parseJsonOrThrow(response)) as { districts: string[] };
}

export async function fetchLocationCities(state: string, district: string) {
  const params = new URLSearchParams({ state, district });
  const response = await fetchWithRetry(`${API_BASE_URL}/v1/locations/cities?${params.toString()}`, { method: "GET" });
  return (await parseJsonOrThrow(response)) as { cities: string[] };
}

export async function fetchLocationPin(state: string, district: string, city: string) {
  const params = new URLSearchParams({ state, district, city });
  const response = await fetchWithRetry(`${API_BASE_URL}/v1/locations/pincode?${params.toString()}`, { method: "GET" });
  return (await parseJsonOrThrow(response)) as { pinCode: string };
}

export async function startProviderDigilocker(
  token: string,
  payload: { fullName?: string; phone?: string }
) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/kyc/digilocker/start`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })) as { sessionId: string; provider: string; gatewayUrl: string };
}

export async function fetchProviderDigilockerResult(token: string, sessionId: string) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/kyc/digilocker/result`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId })
  })) as {
    status: "pending" | "verified" | "failed";
    name?: string;
    maskedAadhaar?: string;
    dob?: string;
    message?: string;
  };
}

export async function verifyProviderPan(
  token: string,
  payload: { panNumber: string; fullName: string; dob: string }
) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/kyc/pan/verify`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })) as { pan: string; panName: string; aadhaarName: string; matched: boolean };
}

export async function verifyProviderBankAccount(
  token: string,
  payload: {
    accountNumber: string;
    ifsc: string;
    ifscDetails?: boolean;
    applicantName?: string;
    role?: string;
    registrationType?: "individual" | "business";
    businessName?: string;
    gstNumber?: string;
    email?: string;
    phone?: string;
    address?: string;
  }
) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/kyc/bank/verify`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })) as {
    holderName: string;
    aadhaarName: string;
    matched: boolean;
    ifsc: string;
    bankName?: string;
    bankBranch?: string;
    submitted?: boolean;
    submissionId?: number | null;
  };
}

export type ProviderListing = {
  id: number;
  title: string;
  category: string;
  channel: string;
  status: string;
  rcNumber?: string | null;
  imageUrl?: string | null;
  dailyRate?: number | string | null;
  rateUnit?: string | null;
  proofStatus?: string | null;
  proofNote?: string | null;
  createdAt: string;
};

export async function fetchProviderListings(token: string) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/listings`, token)) as {
    listings: ProviderListing[];
  };
}

export async function submitProviderListing(
  token: string,
  payload: {
    title: string;
    category: string;
    channel: string;
    rcNumber?: string;
    imageUrl?: string;
    dailyRate?: string | number;
    rateUnit?: string;
    locationLabel?: string;
    locationLat?: number;
    locationLng?: number;
    radiusKm?: number;
    proofs?: { fields: Record<string, string>; files: Record<string, number> };
  }
) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/listings`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  }, 90_000)) as { listing: ProviderListing };
}

export type ProviderBooking = {
  id: number;
  bookingCode?: string | null;
  listingId?: string | null;
  title: string;
  category: string;
  location: string;
  date: string;
  time?: string | null;
  note: string;
  status: string;
  createdAt: string;
  customerName: string;
  customerPhone: string;
  amount?: number | string | null;
  rateUnit?: string | null;
  holdExpiresAt?: string | null;
  paymentDueAt?: string | null;
};

export async function fetchProviderBookings(token: string) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/bookings`, token)) as {
    bookings: ProviderBooking[];
  };
}

export async function updateProviderListing(token: string, listingId: number, payload: { title?: string; dailyRate?: string | number }) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/listings/${listingId}`, token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })) as { listing: ProviderListing };
}

export async function deleteProviderListing(token: string, listingId: number) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/listings/${listingId}`, token, {
    method: "DELETE"
  })) as { deleted: boolean; id: number };
}

export type ProviderAvailabilityRule = {
  id?: number;
  weekday: number;
  startTime: string;
  endTime: string;
  startMinutes?: number;
  endMinutes?: number;
  slotDurationMinutes: number;
  enabled: boolean;
};

export type ProviderBlackout = {
  id?: number;
  startDate: string;
  endDate: string;
  startTime?: string | null;
  endTime?: string | null;
  startMinutes?: number | null;
  endMinutes?: number | null;
  reason: string;
};

export type ProviderListingAvailability = {
  listingId: number;
  bookingMode: "instant" | "request";
  hasCustomRules?: boolean;
  weeklyRules: ProviderAvailabilityRule[];
  blackouts: ProviderBlackout[];
};

export async function fetchProviderListingAvailability(token: string, listingId: number) {
  return (await fetchWithAuth(
    `${API_BASE_URL}/v1/provider/listings/${listingId}/availability`,
    token
  )) as { availability: ProviderListingAvailability };
}

export async function saveProviderListingAvailability(
  token: string,
  listingId: number,
  payload: {
    bookingMode: "instant" | "request";
    weeklyRules: ProviderAvailabilityRule[];
    blackouts: ProviderBlackout[];
  }
) {
  return (await fetchWithAuth(
    `${API_BASE_URL}/v1/provider/listings/${listingId}/availability`,
    token,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }
  )) as { availability: ProviderListingAvailability };
}

export async function decideProviderBooking(token: string, bookingId: number, status: "approved" | "rejected") {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/bookings/${bookingId}`, token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status })
  })) as { booking: { id: number; status: string } };
}

export async function sendProviderPhoneOtp(token: string, payload: { phone: string }) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/auth/phone/send-otp`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, purpose: "provider" })
  })) as { success: boolean; phone: string; provider?: string; channel?: string };
}

export async function confirmProviderPhone(
  token: string,
  payload: { phone: string; code?: string; accessToken?: string }
) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/phone/confirm`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })) as { verified: boolean };
}

export async function createProviderRazorpayAccount(
  token: string,
  payload: {
    accountNumber: string;
    ifsc: string;
    holderName: string;
    email?: string;
    phone?: string;
    businessName?: string;
    street?: string;
    city?: string;
    state?: string;
    postalCode?: string;
  }
) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/payouts/razorpay`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })) as { linked: boolean; accountId?: string; message?: string };
}

export async function fetchProviderKycStatus(token: string) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/kyc/status`, token)) as {
    status: "not_submitted" | "pending" | "approved" | "rejected" | string;
    bankVerified?: boolean;
    bankLast4?: string | null;
    bankIfsc?: string | null;
    bankHolderName?: string | null;
    submission?: {
      id: number;
      status: string;
      submitted?: string | null;
      reviewedAt?: string | null;
      adminNote?: string | null;
    } | null;
  };
}

/** True when local storage has a bank or the server already verified one. */
export function isProviderBankReady(
  kyc: { bankVerified?: boolean } | null | undefined,
  localAccountNumber?: string | null
) {
  return Boolean(localAccountNumber) || Boolean(kyc?.bankVerified);
}

export async function fetchProviderEquipment(token: string) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/equipment`, token)) as {
    equipment: Array<{ id: number; name: string; category: string; dailyRate?: string | null }>;
  };
}

export async function addProviderEquipment(
  token: string,
  payload: { name: string; category: string; dailyRate?: string }
) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/provider/equipment`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })) as { equipment: { id: number; name: string; category: string; dailyRate?: string | null } };
}

export async function submitProviderKyc(
  token: string,
  payload: {
    applicantName: string;
    role: string;
    registrationType?: "individual" | "business";
    documentSummary: string;
    documents?: unknown[];
    businessName?: string;
    gstNumber?: string;
    email?: string;
    phone?: string;
    address?: string;
    priority?: "High" | "Medium" | "Low";
    otpVerified?: boolean;
    panNumber?: string;
  }
) {
  return fetchWithAuth(`${API_BASE_URL}/v1/provider/kyc/submit`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export type IfscLookupResult = {
  ifsc: string;
  bank: string;
  branch: string;
  address?: string;
  city?: string;
  district?: string;
  state?: string;
};

export async function lookupIfsc(ifsc: string) {
  const code = String(ifsc || "").trim().toUpperCase();
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(code)) {
    throw new Error("Enter a valid 11-character IFSC code.");
  }
  try {
    const response = await fetchWithRetry(`${API_BASE_URL}/v1/bank/ifsc/${encodeURIComponent(code)}`);
    if (response.ok) return (await parseJsonOrThrow(response)) as IfscLookupResult;
  } catch {
    // Public directory is the fallback when the app API is unavailable.
  }
  const publicRes = await fetch(`https://ifsc.razorpay.com/${code}`);
  if (!publicRes.ok) throw new Error("IFSC not found. Check the code and try again.");
  const data = (await publicRes.json()) as {
    IFSC?: string;
    BANK?: string;
    BRANCH?: string;
    ADDRESS?: string;
    CITY?: string;
    DISTRICT?: string;
    STATE?: string;
  };
  return {
    ifsc: data.IFSC || code,
    bank: data.BANK || "",
    branch: data.BRANCH || "",
    address: data.ADDRESS,
    city: data.CITY,
    district: data.DISTRICT,
    state: data.STATE
  } satisfies IfscLookupResult;
}
