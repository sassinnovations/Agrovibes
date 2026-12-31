import { API_BASE_URL, fetchWithAuth } from "./client";

export type ListingProofItem = {
  id: string;
  label: string;
  kind: "text" | "date" | "file" | "kyc" | "select" | "textarea";
  required?: boolean;
  verify?: "rc" | "dl" | "gstin" | "udyam" | "fssai";
  accept?: "image" | "image_or_pdf" | "document";
  options?: string[];
  group?: string;
};

export type ListingProofRequirements = {
  key: string;
  title: string;
  privacyNote: string;
  items: ListingProofItem[];
  groups: { id: string; label: string; required?: boolean }[];
};

export type ListingProofDraft = {
  fields: Record<string, string>;
  files: Record<string, number>;
  fileNames: Record<string, string>;
  checks: Record<string, string>;
};

export function emptyProofDraft(): ListingProofDraft {
  return { fields: {}, files: {}, fileNames: {}, checks: {} };
}

export async function fetchListingProofRequirements(token: string, category: string, channel: string, title?: string) {
  const params = new URLSearchParams({ category, channel, title: title || "" });
  return (await fetchWithAuth(`${API_BASE_URL}/v1/listing-proofs/requirements?${params}`, token)) as {
    requirements: ListingProofRequirements;
  };
}

export async function verifyListingProof(
  token: string,
  payload: { kind: string; idNumber: string; dob?: string; vehicleClass?: string }
) {
  return (await fetchWithAuth(`${API_BASE_URL}/v1/listing-proofs/verify`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  }, 90_000)) as { verified: Record<string, unknown> };
}

export async function uploadListingProofFile(token: string, file: File, categoryKey: string, proofId: string) {
  const form = new FormData();
  form.append("categoryKey", categoryKey);
  form.append("proofId", proofId);
  form.append("file", file, file.name);
  return (await fetchWithAuth(`${API_BASE_URL}/v1/listing-proofs/files`, token, { method: "POST", body: form }, 120_000)) as {
    file: { id: number; mimeType: string; filename: string };
  };
}

export async function resubmitListingProofs(
  token: string,
  listingId: number,
  proofs: { fields: Record<string, string>; files: Record<string, number> }
) {
  return fetchWithAuth(`${API_BASE_URL}/v1/provider/listings/${listingId}/proofs`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ proofs })
  }, 90_000);
}

export function proofGap(requirements: ListingProofRequirements | null, draft: ListingProofDraft) {
  if (!requirements) return "Listing proof requirements could not be loaded.";
  for (const item of requirements.items) {
    if (!item.required || item.kind === "kyc") continue;
    if (item.kind === "file" && !draft.files[item.id]) return `Add ${item.label}.`;
    if (item.kind !== "file" && !String(draft.fields[item.id] || "").trim()) return `Enter ${item.label}.`;
  }
  for (const group of requirements.groups) {
    if (!group.required) continue;
    const members = requirements.items.filter((item) => item.group === group.id);
    const ok = members.some((item) =>
      item.kind === "file" ? Boolean(draft.files[item.id]) : Boolean(String(draft.fields[item.id] || "").trim())
    );
    if (!ok) return `Add ${group.label}.`;
  }
  for (const item of requirements.items) {
    if (item.verify && String(draft.fields[item.id] || "").trim() && !["verified", "manual_review"].includes(draft.checks[item.id])) {
      return `Verify ${item.label} before submitting.`;
    }
  }
  return "";
}
