const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") ||
  "https://cropvibe-api-production.up.railway.app/api";

export type AdminListingRow = {
  id: number;
  category: "Products" | "Services" | "Education";
  title: string;
  subtitle: string;
  submitterName: string;
  submitterEmail: string;
  submitterRole?: string;
  submitterAvatarUrl?: string | null;
  date: string | null;
  flags: number;
  rate?: string | number | null;
  rateUnit?: string | null;
  locationLabel?: string | null;
  radiusKm?: number | string | null;
  hasArea?: boolean;
  channel?: string;
  categoryName?: string;
  rcNumber?: string;
  proofStatus?: string;
  removalReason?: string;
  status: "Pending" | "Approved" | "Unpublished";
};

async function parseJsonOrThrow(response: Response) {
  const body = (await response.json().catch(() => ({}))) as { message?: string };
  if (!response.ok) {
    throw new Error(body.message || `Request failed (${response.status})`);
  }
  return body;
}

export async function fetchAdminListings(token: string) {
  const response = await fetch(`${API_BASE}/v1/admin/listings`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  return (await parseJsonOrThrow(response)) as { listings: AdminListingRow[] };
}

export type AdminListingProofs = {
  status: string;
  adminNote: string;
  checks: { id: string; kind: string; status: string; summary?: Record<string, unknown> }[];
  items: { id: string; label: string; kind: string; value?: string; fileId?: number; mimeType?: string | null }[];
};

export async function fetchAdminListingProofs(token: string, listingId: number) {
  const response = await fetch(`${API_BASE}/v1/admin/listings/${listingId}/proofs`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  return (await parseJsonOrThrow(response)) as { proofs: AdminListingProofs };
}

export async function fetchAdminProofFile(token: string, fileId: number) {
  const response = await fetch(`${API_BASE}/v1/listing-proofs/files/${fileId}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!response.ok) throw new Error("Proof file could not be opened.");
  return response.blob();
}

export async function requestClearerListingProof(token: string, listingId: number, note: string) {
  const response = await fetch(`${API_BASE}/v1/admin/listings/${listingId}/proofs/clearer`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ note })
  });
  return parseJsonOrThrow(response);
}

export async function respondAdminListing(
  token: string,
  listingId: number,
  action: "approve" | "unpublish",
  reason?: string
) {
  const response = await fetch(`${API_BASE}/v1/admin/listings/${listingId}/respond`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ action, reason: reason || "" })
  });
  return (await parseJsonOrThrow(response)) as { listing: { id: number; status: AdminListingRow["status"] } };
}
