import { useEffect, useRef, useState } from "react";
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
  /** Set when the surrounding form already shows the missing-proof message. */
  hideGap?: boolean;
};

const DL_IDS = ["dl_number", "operator_dl"];
const DL_LINKED_IDS = ["dl_dob", "operator_dl_dob", "vehicle_class"];
const MAX_FILE_BYTES = 4 * 1024 * 1024;

function isDocumentField(id: string, accept?: string) {
  return accept === "document" || ["land_record", "soil_card", "purchase_bill", "warranty_card", "subsidy_bill"].includes(id);
}

export function ListingProofFields({ token, category, channel, title, draft, onChange, listingPhotoName, listingPhotoSize, hideGap }: Props) {
  const [requirements, setRequirements] = useState<ListingProofRequirements | null>(null);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  // Uploads finish later, so merge into the newest draft.
  const latest = useRef(draft);
  latest.current = draft;

  const update = (change: (current: ListingProofDraft) => ListingProofDraft) => {
    latest.current = change(latest.current);
    onChange(latest.current);
  };
  const setFieldError = (id: string, message: string) => setFieldErrors((prev) => ({ ...prev, [id]: message }));
  const setBusy = (id: string, busy: boolean) => setBusyIds((prev) => ({ ...prev, [id]: busy }));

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
    setFieldError(id, "");
    update((current) => {
      const checks = { ...current.checks, [id]: "" };
      if (DL_LINKED_IDS.includes(id)) DL_IDS.forEach((dlId) => (checks[dlId] = ""));
      return { ...current, fields: { ...current.fields, [id]: value }, checks };
    });
  };

  const verify = async (id: string, kind: string) => {
    const sent = latest.current.fields;
    const dob = sent.operator_dl_dob || sent.dl_dob;
    if (!String(sent[id] || "").trim()) {
      setFieldError(id, "Enter the number before verifying.");
      return;
    }
    if (kind === "dl" && !String(dob || "").trim()) {
      setFieldError(id, "Enter the date of birth on the driving license before verifying.");
      return;
    }
    setBusy(id, true);
    setFieldError(id, "");
    try {
      const { verified } = await verifyListingProof(token, {
        kind,
        idNumber: sent[id] || "",
        dob,
        vehicleClass: sent.vehicle_class
      });
      update((current) => {
        const watched = kind === "dl" ? [id, ...DL_LINKED_IDS] : [id];
        if (watched.some((key) => (current.fields[key] || "") !== (sent[key] || ""))) return current;
        const fields = { ...current.fields };
        if (kind === "dl" && typeof verified.expiry === "string" && verified.expiry) {
          fields[id === "operator_dl" ? "operator_dl_expiry" : "dl_expiry"] = verified.expiry;
        }
        return { ...current, fields, checks: { ...current.checks, [id]: verified.manualReview ? "manual_review" : "verified" } };
      });
    } catch (err) {
      setFieldError(id, err instanceof Error ? err.message : "This number could not be verified.");
    } finally {
      setBusy(id, false);
    }
  };

  const clearFile = (id: string) => {
    update((current) => {
      const files = { ...current.files };
      const fileNames = { ...current.fileNames };
      delete files[id];
      delete fileNames[id];
      return { ...current, files, fileNames };
    });
  };

  const upload = async (id: string, file: File | undefined, accept?: string) => {
    if (!file || !requirements) return;
    clearFile(id);
    setFieldError(id, "");
    const documentField = isDocumentField(id, accept);
    if (documentField && listingPhotoName && file.name === listingPhotoName && (listingPhotoSize == null || file.size === listingPhotoSize)) {
      setFieldError(id, "This is your listing photo. Upload the document itself.");
      return;
    }
    if (file.type && !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setFieldError(id, accept === "image" ? "Upload a JPG, PNG, or WEBP photo." : "Upload a JPG, PNG, WEBP, or PDF.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setFieldError(id, "Each proof file must be 4 MB or smaller.");
      return;
    }
    setBusy(id, true);
    try {
      const saved = await uploadListingProofFile(token, file, requirements.key, id);
      update((current) => ({
        ...current,
        files: { ...current.files, [id]: saved.file.id },
        fileNames: { ...current.fileNames, [id]: saved.file.filename }
      }));
    } catch (err) {
      setFieldError(id, err instanceof Error ? err.message : "The proof file could not be uploaded.");
    } finally {
      setBusy(id, false);
    }
  };

  const gap = requirements && !hideGap ? proofGap(requirements, draft) : "";

  return (
    <div className="provider-listing__proofs">
      <h2>Listing proofs</h2>
      <p>{requirements?.privacyNote || "Documents stay private. Buyers only see a Verified badge after admin review."}</p>
      {requirements?.items.map((item) => {
        const fieldError = fieldErrors[item.id] ? (
          <span className="provider-error" role="alert">
            {fieldErrors[item.id]}
          </span>
        ) : null;
        if (item.kind === "kyc") {
          return (
            <p key={item.id}>
              {item.label}. This reuses the Govt ID already approved in your provider KYC.
            </p>
          );
        }
        if (item.kind === "file") {
          const savedName = draft.files[item.id] ? draft.fileNames[item.id] || "Uploaded" : "";
          return (
            <div key={item.id} className="provider-listing__proof-file">
              <strong>
                {item.label}
                {item.required ? " *" : ""}
              </strong>
              <div className="provider-listing__proof-row">
                <label className="provider-btn provider-btn--ghost provider-listing__proof-pick">
                  {savedName ? "Replace file" : "Choose file"}
                  <input
                    type="file"
                    aria-label={item.label}
                    disabled={Boolean(busyIds[item.id])}
                    accept={item.accept === "image" ? "image/jpeg,image/png,image/webp" : "application/pdf,image/jpeg,image/png,image/webp"}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      // Only accepted files are listed, so a rejected file never stays in the picker.
                      event.target.value = "";
                      void upload(item.id, file, item.accept);
                    }}
                  />
                </label>
                {busyIds[item.id] ? (
                  <span>Checking file…</span>
                ) : savedName ? (
                  <>
                    <span>✓ {savedName}</span>
                    <button type="button" className="provider-btn provider-btn--ghost" onClick={() => clearFile(item.id)}>
                      Remove
                    </button>
                  </>
                ) : fieldError ? null : (
                  <span>{isDocumentField(item.id, item.accept) ? "Upload the PDF or a clear photo of this document" : "No file yet"}</span>
                )}
              </div>
              {fieldError}
            </div>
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
        const check = draft.checks[item.id];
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
              <button type="button" disabled={Boolean(busyIds[item.id])} onClick={() => void verify(item.id, item.verify || "")}>
                {busyIds[item.id] ? "Checking…" : check === "verified" ? "Verified" : check === "manual_review" ? "Saved for admin review" : "Verify now"}
              </button>
            ) : null}
            {check === "manual_review" ? (
              <span>Instant verification is unavailable right now. You can submit, and an admin will check this during review.</span>
            ) : null}
            {fieldError}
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
