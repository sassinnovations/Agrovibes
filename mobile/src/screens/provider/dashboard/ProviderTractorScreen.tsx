import React, { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../../auth/AuthContext";
import { submitListingForApproval } from "../../../services/providerWorkflow";
import type { ListingProofRequirements } from "../../../services/api";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED } from "../../../theme/appColors";
import { emptyProofDraft, ListingProofFields, proofGap, type ListingProofDraft } from "./ListingProofFields";

export function ProviderTractorScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<any>>();
  const { token } = useAuth();
  const [name, setName] = useState("");
  const [hp, setHp] = useState("");
  const [rate, setRate] = useState("");
  const [busy, setBusy] = useState(false);
  const [proofDraft, setProofDraft] = useState<ListingProofDraft>(emptyProofDraft());
  const [proofRequirements, setProofRequirements] = useState<ListingProofRequirements | null>(null);

  const save = async () => {
    if (name.trim().length < 2) {
      Alert.alert("Tractor details", "Enter the tractor name.");
      return;
    }
    const proofProblem = proofGap(proofRequirements, proofDraft);
    if (proofProblem) {
      Alert.alert("Listing proofs", proofProblem);
      return;
    }
    setBusy(true);
    try {
      await submitListingForApproval({
        title: name.trim(),
        category: "Machinery",
        channel: "Rental",
        dailyRate: rate.trim(),
        rateUnit: "Day",
        proofs: { fields: proofDraft.fields, files: proofDraft.files },
        token
      });
      Alert.alert("Listing submitted", "The tractor proofs were sent for admin review. Buyers will see a Verified badge only after approval.", [
        { text: "OK", onPress: () => navigation.goBack() }
      ]);
    } catch (error) {
      Alert.alert("Could not add tractor", error instanceof Error ? error.message : "Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.screen} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.title}>Add tractor</Text>
        <Text style={styles.sub}>RC, driving license, and machine photos are checked before admin review. Documents stay private.</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Tractor name" placeholderTextColor={APP_TEXT_MUTED} />
        <TextInput style={styles.input} value={hp} onChangeText={setHp} placeholder="HP" placeholderTextColor={APP_TEXT_MUTED} keyboardType="number-pad" />
        <TextInput style={styles.input} value={rate} onChangeText={setRate} placeholder="Daily rate" placeholderTextColor={APP_TEXT_MUTED} keyboardType="number-pad" />
        {token ? (
          <ListingProofFields
            token={token}
            category="Machinery"
            channel="Rental"
            title={name}
            draft={proofDraft}
            onChange={setProofDraft}
            onRequirements={setProofRequirements}
          />
        ) : null}
        <Pressable style={styles.button} disabled={busy} onPress={() => void save()}>
          <Text style={styles.buttonText}>{busy ? "Submitting…" : "Submit for review"}</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#1a1a1a" },
  body: { padding: 16, paddingBottom: 40 },
  title: { color: APP_TEXT, fontSize: 28, fontWeight: "800" },
  sub: { color: APP_TEXT_MUTED, marginTop: 8, marginBottom: 16, lineHeight: 20 },
  input: { backgroundColor: "#2b2c2e", color: APP_TEXT, borderRadius: 10, padding: 14, marginBottom: 10 },
  button: { backgroundColor: APP_LIME, borderRadius: 12, alignItems: "center", paddingVertical: 14, marginTop: 8 },
  buttonText: { color: "#111", fontWeight: "800" }
});
