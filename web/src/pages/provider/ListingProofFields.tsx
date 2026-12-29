import { useEffect, useState } from "react";
import {
  emptyProofDraft,
  fetchListingProofRequirements,
  proofGap,
  uploadListingProofFile,
  verifyListingProof,
  type ListingProofDraft,
  type ListingProofRequirements
} from "../../api/listingProofs";

type Props = {
  token: string;
  category: string;
  channel: string;
  title: string;
  draft: ListingProofDraft;
  onChange: (draft: ListingProofDraft) => void;
  listingPhotoName?: string;
  listingPhotoSize?: number;
};

export function ListingProofFields({ token, category, channel, title, draft, onChange, listingPhotoName, listingPhotoSize }: Props) {
  const [requirements, setRequirements] = useState<ListingProofRequirements | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");

  useEffect(() => {
    let active = true;
    setError("");
    fetchListingProofRequirements(token, category, channel, title)
      .then((data) => {
        if (active) setRequirements(data.requirements);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Proof requirements could not be loaded.");
      });
    return () => {
      active = false;
    };
  }, [category, channel, title, token]);

  const setField = (id: string, value: string) => {
    onChange({
      ...draft,
      fields: { ...draft.fields, [id]: value },
      checks: { ...draft.checks, [id]: "" }
    });
  };

  const verify = async (id: string, kind: string) => {
    const dob = draft.fields.operator_dl_dob || draft.fields.dl_dob;
    if (kind === "dl" && !String(dob || "").trim()) {
      setError("Enter the date of birth on the driving license before verifying.");
      return;
    }
    setBusyId(id);
    setError("");
    try {
      await verifyListingProof(token, {
        kind,
        idNumber: draft.fields[id] || "",
        dob,
        vehicleClass: draft.fields.vehicle_class
      });
      onChange({ ...draft, checks: { ...draft.checks, [id]: "verified" } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "This number could not be verified.");
    } finally {
      setBusyId("");
    }
  };

  const isDocumentField = (id: string, accept?: string) =>
    accept === "document" || ["land_record", "purchase_bill", "warranty_card", "subsidy_bill"].includes(id);

  const upload = async (id: string, file: File | undefined, accept?: string) => {
    if (!file) return;
    if (
      isDocumentField(id, accept) &&
      listingPhotoName &&
      file.name === listingPhotoName &&
      (listingPhotoSize == null || file.size === listingPhotoSize)
    ) {
      setError("Upload the document itself, not the listing photo.");
      return;
    }
    if (isDocumentField(id, accept) && file.type && !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Upload a PDF, or a clear photo of this document.");
      return;
    }
    setBusyId(id);
    setError("");
    try {
      const saved = await uploadListingProofFile(token, file);
      onChange({
        ...draft,
        files: { ...draft.files, [id]: saved.file.id },
        fileNames: { ...draft.fileNames, [id]: saved.file.filename }
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The proof file could not be uploaded.");
    } finally {
      setBusyId("");
    }
  };

  const gap = requirements ? proofGap(requirements, draft) : "";

  return (
    <div className="provider-listing__proofs">
      <h2>Listing proofs</h2>
      <p>{requirements?.privacyNote || "Documents stay private. Buyers only see a Verified badge after admin review."}</p>
      {requirements?.items.map((item) => {
        if (item.kind === "kyc") {
          return (
            <p key={item.id}>
              {item.label}. This reuses the Govt ID already approved in your provider KYC.
            </p>
          );
        }
        if (item.kind === "file") {
          return (
            <label key={item.id}>
              {item.label}
              {item.required ? " *" : ""}
              <input
                type="file"
                accept={
                  item.accept === "image"
                    ? "image/jpeg,image/png,image/webp"
                    : isDocumentField(item.id, item.accept)
                      ? "application/pdf,image/jpeg,image/png,image/webp"
                      : "image/jpeg,image/png,image/webp,application/pdf"
                }
                onChange={(event) => void upload(item.id, event.target.files?.[0], item.accept)}
              />
              <span>
                {draft.fileNames[item.id] ||
                  (busyId === item.id
                    ? "Uploading…"
                    : isDocumentField(item.id, item.accept)
                      ? "Upload the PDF or a photo of this document"
                      : "No file yet")}
              </span>
            </label>
          );
        }
        if (item.kind === "select") {
          return (
            <label key={item.id}>
              {item.label}
              {item.required ? " *" : ""}
              <select value={draft.fields[item.id] || ""} onChange={(event) => setField(item.id, event.target.value)}>
                <option value="">Select</option>
                {(item.options || []).map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
          );
        }
        return (
          <label key={item.id}>
            {item.label}
            {item.required ? " *" : ""}
            {item.kind === "textarea" ? (
              <textarea value={draft.fields[item.id] || ""} onChange={(event) => setField(item.id, event.target.value)} />
            ) : (
              <input
                type={item.kind === "date" ? "date" : "text"}
                value={draft.fields[item.id] || ""}
                onChange={(event) => setField(item.id, event.target.value)}
              />
            )}
            {item.verify ? (
              <button type="button" disabled={busyId === item.id} onClick={() => void verify(item.id, item.verify || "")}>
                {draft.checks[item.id] === "verified" ? "Verified" : busyId === item.id ? "Checking…" : "Verify now"}
              </button>
            ) : null}
          </label>
        );
      })}
      {requirements?.groups.map((group) => (
        <p key={group.id}>
          {group.label}
          {group.required ? " is required." : ""}
        </p>
      ))}
      {error ? <p className="provider-error">{error}</p> : null}
      {gap ? <p className="provider-error">{gap}</p> : null}
    </div>
  );
}

export { emptyProofDraft, proofGap };
export type { ListingProofDraft, ListingProofRequirements };
