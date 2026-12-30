import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED } from "../../../theme/appColors";
import {
  fetchListingProofRequirements,
  uploadListingProofFile,
  verifyListingProof,
  type ListingProofRequirements
} from "../../../services/api";

export type ListingProofDraft = {
  fields: Record<string, string>;
  files: Record<string, number>;
  fileNames: Record<string, string>;
  checks: Record<string, string>;
};

export function emptyProofDraft(): ListingProofDraft {
  return { fields: {}, files: {}, fileNames: {}, checks: {} };
}

export function proofGap(requirements: ListingProofRequirements | null, draft: ListingProofDraft) {
  if (!requirements) return "Listing proof requirements could not be loaded.";
  for (const item of requirements.items) {
    if (!item.required || item.kind === "kyc") continue;
    if (item.kind === "file" && !draft.files[item.id]) return `Add ${item.label}.`;
    if (item.kind !== "file" && !String(draft.fields[item.id] || "").trim()) return `Enter ${item.label}.`;
  }
  for (const group of requirements.groups || []) {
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

const DL_IDS = ["dl_number", "operator_dl"];
const DL_LINKED_IDS = ["dl_dob", "operator_dl_dob", "vehicle_class"];

function isDocumentField(id: string, accept?: string) {
  return accept === "document" || ["land_record", "soil_card", "purchase_bill", "warranty_card", "subsidy_bill"].includes(id);
}

type Props = {
  token: string;
  category: string;
  channel: string;
  title: string;
  draft: ListingProofDraft;
  onChange: (draft: ListingProofDraft) => void;
  onRequirements?: (requirements: ListingProofRequirements | null) => void;
  listingPhotoName?: string;
  listingPhotoUri?: string;
};

export function ListingProofFields({ token, category, channel, title, draft, onChange, onRequirements, listingPhotoName, listingPhotoUri }: Props) {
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
        if (!active) return;
        setRequirements(data.requirements);
        onRequirements?.(data.requirements);
      })
      .catch((err) => {
        if (!active) return;
        setRequirements(null);
        onRequirements?.(null);
        setError(err instanceof Error ? err.message : "Proof requirements could not be loaded.");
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

  const savePickedFile = async (id: string, uri: string, filename: string, mime: string, accept?: string) => {
    if (!requirements) return;
    clearFile(id);
    setFieldError(id, "");
    if (isDocumentField(id, accept) && ((listingPhotoUri && uri === listingPhotoUri) || (listingPhotoName && filename === listingPhotoName))) {
      setFieldError(id, "This is your listing photo. Upload the document itself.");
      return;
    }
    setBusy(id, true);
    try {
      const saved = await uploadListingProofFile(token, uri, filename, mime, requirements.key, id);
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

  const pickPhoto = async (id: string, accept?: string) => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      setFieldError(id, "Allow photo access to upload this proof.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.8
    });
    const asset = result.canceled ? null : result.assets?.[0];
    if (!asset?.uri) return;
    await savePickedFile(id, asset.uri, asset.fileName || `${id}.jpg`, asset.mimeType || "image/jpeg", accept);
  };

  const pickDocument = async (id: string, accept: string | undefined, type: string[]) => {
    const picked = await DocumentPicker.getDocumentAsync({ type, copyToCacheDirectory: true });
    const asset = picked.canceled ? null : picked.assets?.[0];
    if (!asset?.uri) return;
    await savePickedFile(id, asset.uri, asset.name || `${id}.pdf`, asset.mimeType || "application/pdf", accept);
  };

  const pickFile = (id: string, label: string, accept?: string) => {
    const run = (task: () => Promise<void>) => {
      task().catch((err) => setFieldError(id, err instanceof Error ? err.message : "The file could not be opened."));
    };
    if (accept === "image") {
      run(() => pickPhoto(id, accept));
      return;
    }
    if (Platform.OS === "web") {
      run(() => pickDocument(id, accept, ["application/pdf", "image/jpeg", "image/png", "image/webp"]));
      return;
    }
    Alert.alert(label, "Choose how to upload this document.", [
      { text: "Photo", onPress: () => run(() => pickPhoto(id, accept)) },
      { text: "PDF", onPress: () => run(() => pickDocument(id, accept, ["application/pdf"])) },
      { text: "Cancel", style: "cancel" }
    ]);
  };

  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>Listing proofs</Text>
      <Text style={styles.note}>
        {requirements?.privacyNote || "Documents stay private. Buyers only see a Verified badge after admin review."}
      </Text>
      {(requirements?.items || []).map((item) => {
        const fieldError = fieldErrors[item.id] ? <Text style={styles.error}>{fieldErrors[item.id]}</Text> : null;
        if (item.kind === "kyc") {
          return (
            <Text key={item.id} style={styles.note}>
              {item.label}. This reuses the Govt ID already approved in your provider KYC.
            </Text>
          );
        }
        if (item.kind === "file") {
          const savedName = draft.files[item.id] ? draft.fileNames[item.id] || "Uploaded" : "";
          const emptyLabel = item.accept === "image" ? "Choose photo" : "Choose PDF or document photo";
          return (
            <View key={item.id} style={styles.block}>
              <Pressable style={styles.fileBtn} disabled={Boolean(busyIds[item.id])} onPress={() => pickFile(item.id, item.label, item.accept)}>
                <Text style={styles.label}>
                  {item.label}
                  {item.required ? " *" : ""}
                </Text>
                <Text style={styles.fileName}>{busyIds[item.id] ? "Checking file…" : savedName ? `✓ ${savedName}` : emptyLabel}</Text>
              </Pressable>
              {savedName && !busyIds[item.id] ? (
                <Pressable style={styles.verifyBtn} onPress={() => clearFile(item.id)}>
                  <Text style={styles.note}>Remove</Text>
                </Pressable>
              ) : null}
              {fieldError}
            </View>
          );
        }
        if (item.kind === "select") {
          return (
            <View key={item.id} style={styles.block}>
              <Text style={styles.label}>
                {item.label}
                {item.required ? " *" : ""}
              </Text>
              <View style={styles.row}>
                {(item.options || []).map((option) => {
                  const on = draft.fields[item.id] === option;
                  return (
                    <Pressable key={option} style={[styles.chip, on && styles.chipOn]} onPress={() => setField(item.id, option)}>
                      <Text style={[styles.chipText, on && styles.chipTextOn]}>{option}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          );
        }
        const check = draft.checks[item.id];
        return (
          <View key={item.id} style={styles.block}>
            <Text style={styles.label}>
              {item.label}
              {item.required ? " *" : ""}
            </Text>
            <TextInput
              style={styles.input}
              value={draft.fields[item.id] || ""}
              onChangeText={(value) => setField(item.id, value)}
              placeholder={item.kind === "date" ? "DD/MM/YYYY" : item.label}
              placeholderTextColor={APP_TEXT_MUTED}
              autoCapitalize={item.verify ? "characters" : "sentences"}
            />
            {item.verify ? (
              <Pressable style={styles.verifyBtn} onPress={() => void verify(item.id, item.verify || "")} disabled={Boolean(busyIds[item.id])}>
                {busyIds[item.id] ? (
                  <ActivityIndicator size="small" color={APP_LIME} />
                ) : (
                  <Text style={styles.verifyText}>
                    {check === "verified" ? "Verified" : check === "manual_review" ? "Saved for admin review" : "Verify now"}
                  </Text>
                )}
              </Pressable>
            ) : null}
            {check === "manual_review" ? (
              <Text style={styles.note}>
                Instant verification is unavailable right now. You can submit, and an admin will check this during review.
              </Text>
            ) : null}
            {fieldError}
          </View>
        );
      })}
      {(requirements?.groups || []).map((group) => (
        <Text key={group.id} style={styles.note}>
          {group.label}
          {group.required ? " is required." : ""}
        </Text>
      ))}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 16, gap: 10 },
  title: { color: APP_TEXT, fontSize: 18, fontWeight: "800" },
  note: { color: APP_TEXT_MUTED, lineHeight: 18 },
  block: { gap: 6 },
  label: { color: APP_TEXT, fontWeight: "700" },
  input: { backgroundColor: "#2b2c2e", color: APP_TEXT, borderRadius: 10, padding: 12 },
  fileBtn: { backgroundColor: "#2b2c2e", borderRadius: 10, padding: 12, gap: 4 },
  fileName: { color: APP_LIME },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderWidth: 1, borderColor: "#FFFFFF33", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  chipOn: { backgroundColor: APP_LIME, borderColor: APP_LIME },
  chipText: { color: APP_TEXT, fontWeight: "700" },
  chipTextOn: { color: "#111" },
  verifyBtn: { alignSelf: "flex-start", paddingVertical: 6 },
  verifyText: { color: APP_LIME, fontWeight: "800" },
  error: { color: "#ff8d8d" }
});
