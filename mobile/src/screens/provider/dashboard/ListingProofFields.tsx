import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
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
    if (item.verify && String(draft.fields[item.id] || "").trim() && draft.checks[item.id] !== "verified") {
      return `Verify ${item.label} before submitting.`;
    }
  }
  return "";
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
  const [busyId, setBusyId] = useState("");

  useEffect(() => {
    let active = true;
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
    onChange({ ...draft, fields: { ...draft.fields, [id]: value }, checks: { ...draft.checks, [id]: "" } });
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

  const savePickedFile = async (id: string, uri: string, filename: string, mime: string, accept?: string) => {
    if (isDocumentField(id, accept) && ((listingPhotoUri && uri === listingPhotoUri) || (listingPhotoName && filename === listingPhotoName))) {
      setError("Upload the document itself, not the listing photo.");
      return;
    }
    setBusyId(id);
    setError("");
    try {
      const saved = await uploadListingProofFile(token, uri, filename, mime);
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

  const pickFile = async (id: string, accept?: string) => {
    if (isDocumentField(id, accept) || accept === "image_or_pdf") {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/jpeg", "image/png", "image/webp"],
        copyToCacheDirectory: true
      });
      const asset = picked.canceled ? null : picked.assets?.[0];
      if (!asset?.uri) return;
      await savePickedFile(id, asset.uri, asset.name || `${id}.pdf`, asset.mimeType || "application/pdf", accept);
      return;
    }
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      setError("Allow photo access to upload this proof.");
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

  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>Listing proofs</Text>
      <Text style={styles.note}>
        {requirements?.privacyNote || "Documents stay private. Buyers only see a Verified badge after admin review."}
      </Text>
      {(requirements?.items || []).map((item) => {
        if (item.kind === "kyc") {
          return (
            <Text key={item.id} style={styles.note}>
              {item.label}. This reuses the Govt ID already approved in your provider KYC.
            </Text>
          );
        }
        if (item.kind === "file") {
          return (
            <Pressable key={item.id} style={styles.fileBtn} onPress={() => void pickFile(item.id, item.accept)}>
              <Text style={styles.label}>
                {item.label}
                {item.required ? " *" : ""}
              </Text>
              <Text style={styles.fileName}>
                {busyId === item.id
                  ? "Uploading…"
                  : draft.fileNames[item.id] || (isDocumentField(item.id, item.accept) ? "Choose PDF or document photo" : "Choose photo")}
              </Text>
            </Pressable>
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
              placeholder={item.kind === "date" ? "YYYY-MM-DD or DD/MM/YYYY" : item.label}
              placeholderTextColor={APP_TEXT_MUTED}
              autoCapitalize={item.verify ? "characters" : "sentences"}
            />
            {item.verify ? (
              <Pressable style={styles.verifyBtn} onPress={() => void verify(item.id, item.verify || "")} disabled={busyId === item.id}>
                {busyId === item.id ? (
                  <ActivityIndicator size="small" color={APP_LIME} />
                ) : (
                  <Text style={styles.verifyText}>{draft.checks[item.id] === "verified" ? "Verified" : "Verify now"}</Text>
                )}
              </Pressable>
            ) : null}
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
