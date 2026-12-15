import { API_BASE_URL, fetchWithAuth } from "./client";

export async function startPayUCheckout(
  token: string,
  payload: {
    amount?: number;
    productinfo?: string;
    firstname: string;
    email: string;
    phone?: string;
    method: string;
    returnUrl: string;
    bookingId?: number;
  }
) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/payments/payu/checkout`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })) as { txnid: string; mode: "test" | "live"; startUrl: string; bookingId?: number };
}

export async function fetchPayUStatus(token: string, txnid: string) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/payments/payu/status/${encodeURIComponent(txnid)}`, token)) as {
    payment: { txnid: string; amount: string; method: string; status: string };
  };
}
