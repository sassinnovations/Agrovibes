import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import React, { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Image, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { WebView } from "react-native-webview";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../auth/AuthContext";
import { LocationMapPicker } from "../../components/LocationMapPicker";
import { useLanguage } from "../../localization/LanguageContext";
import type { RootStackParamList } from "../../navigation/rootStackTypes";
import { useAndroidNestedStackBack } from "../../navigation/useAndroidScreenBack";
import { fetchPayUStatus, fetchRentalListings, startPayUCheckout } from "../../services/api";
import { addCustomerBooking } from "../../services/providerWorkflow";
import { APP_LIME, APP_TEXT, APP_TEXT_MUTED, APP_TEXT_ON_LIME } from "../../theme/appColors";
import { saveCustomerRentalBooking, uploadCustomerBookings } from "./customerRentalBookings";
import { BookingDateField } from "./BookingDateField";
import { portalCategoryForListing } from "./rentalCategories";
import { catalogItemById, RENTAL_CATALOG_SUBS } from "./rentalCatalog";
import {
  clearRentalCart,
  getRentalCart,
  rememberRentalCartImages,
  removeRentalCartLine,
  updateRentalCartQuantity,
  type RentalCartLine
} from "./rentalCart";

const TIMES = ["6:00 AM", "7:00 AM", "8:00 AM", "9:00 AM", "10:00 AM", "11:00 AM", "12:00 PM", "1:00 PM", "2:00 PM", "3:00 PM", "4:00 PM", "5:00 PM", "6:00 PM"];
const PAYMENT_METHODS = [
  { id: "upi", title: "UPI", subtitle: "Google Pay, PhonePe, Paytm, BHIM", popular: true, marks: ["Paytm", "GPay", "PhonePe", "BHIM"] },
  { id: "card", title: "Credit / Debit Cards", subtitle: "Visa, Mastercard, RuPay", popular: false, marks: ["VISA", "MC", "RuPay"] },
  { id: "netbanking", title: "Net Banking", subtitle: "Major Indian banks", popular: false, marks: ["SBI", "HDFC", "ICICI"] },
  { id: "wallet", title: "Wallets", subtitle: "Supported wallets, subject to gateway availability", popular: false, marks: ["Paytm", "PhonePe", "Amazon"] }
] as const;
const GREEN = "#178a45";
const RED = "#e23b3b";

function rupee(n: number) {
  return "\u20B9" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function lineKey(line: RentalCartLine) {
  return `${line.listingId}|${line.option}`;
}

function isEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function RentalCartScreen() {
  useAndroidNestedStackBack();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, "RentalCart">>();
  const { user, token } = useAuth();
  const { t } = useLanguage();
  const initialPlace =
    route.params?.location && route.params.location !== "Add location"
      ? route.params.location
      : user?.locationLabel?.trim() || "";
  const [lines, setLines] = useState<RentalCartLine[]>([]);
  const [place, setPlace] = useState(initialPlace);
  const [placeLat, setPlaceLat] = useState<number | null>(user?.locationLat ?? null);
  const [placeLng, setPlaceLng] = useState<number | null>(user?.locationLng ?? null);
  const [mapOpen, setMapOpen] = useState(false);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [timeOpen, setTimeOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<(typeof PAYMENT_METHODS)[number]["id"] | "">("");
  const [payEmail, setPayEmail] = useState(() => (isEmail(user?.email || "") ? String(user?.email).trim() : ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [payuUrl, setPayuUrl] = useState("");
  const [payuTxn, setPayuTxn] = useState("");
  const paidTxn = useRef("");

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void (async () => {
        const next = await getRentalCart();
        if (!active) return;
        setLines(next);
        const data = await fetchRentalListings(token).catch(() => null);
        if (!active || !data) return;
        const images: Record<string, string> = {};
        for (const row of data.listings || []) {
          const url = String(row.imageUrl || "").trim();
          if (url) images[String(row.id)] = url;
        }
        const filled = await rememberRentalCartImages(images);
        if (active) setLines(filled);
      })();
      return () => {
        active = false;
      };
    }, [token])
  );

  const subtotal = lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);

  const createBooking = async () => {
    if (!lines.length || busy) return;
    if (!date.trim()) {
      setError("Select a date.");
      return;
    }
    if (!time.trim()) {
      setError("Select a time.");
      return;
    }
    if (place.trim().length < 3) {
      setError("Add the location for this booking.");
      return;
    }
    if (!paymentMethod) {
      setError("Choose a payment method.");
      return;
    }
    if (subtotal < 1) {
      setError("PayU needs a total of at least ₹1.");
      return;
    }
    const email = payEmail.trim();
    if (!isEmail(email)) {
      setError("Enter a valid email for PayU, such as name@gmail.com.");
      return;
    }
    if (!token) {
      setError("Sign in again, then pay.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const started = await startPayUCheckout(token, {
        amount: subtotal,
        productinfo: lines.map((line) => line.title).join(", "),
        firstname: user?.fullName?.trim() || "Customer",
        email,
        phone: user?.phone || "",
        method: paymentMethod,
        returnUrl: "https://www.cropvibe.com"
      });
      setPayuTxn(started.txnid);
      setPayuUrl(started.startUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "PayU did not open.");
    } finally {
      setBusy(false);
    }
  };

  const finishPaidBooking = async (txnid: string) => {
    if (!token || paidTxn.current === txnid) return;
    const method = PAYMENT_METHODS.find((item) => item.id === paymentMethod);
    setBusy(true);
    setError("");
    try {
      const result = await fetchPayUStatus(token, txnid);
      if (result.payment.status !== "success") {
        setError("PayU did not complete the payment. Your cart is still here.");
        return;
      }
      paidTxn.current = txnid;
      for (const line of lines) {
        const title = line.quantity > 1 ? `${line.title} × ${line.quantity}` : line.title;
        await saveCustomerRentalBooking({
          listingId: line.listingId,
          title,
          category: line.category,
          location: place,
          date,
          note: `Time ${time}. PayU ${method?.title || paymentMethod}. Txn ${txnid}`
        });
        await addCustomerBooking({
          listingId: line.listingId,
          listingTitle: title,
          customerName: user?.fullName?.trim() || "Customer",
          customerPhone: user?.phone?.trim() || "",
          bookingDate: date,
          startTime: time,
          endTime: "",
          duration: line.option,
          pickupLocation: place,
          notes: `PayU ${method?.title || paymentMethod}`
        });
      }
      await uploadCustomerBookings(token);
      await clearRentalCart();
      setLines([]);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The booking was not saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <View style={styles.header}>
        <Pressable style={styles.roundBtn} onPress={() => navigation.goBack()} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={20} color={APP_TEXT} />
        </Pressable>
        <Text style={styles.headerTitle}>{t("rentalsCartTitle")}</Text>
        {lines.length > 0 ? (
          <Pressable
            style={styles.roundBtn}
            onPress={() => {
              void clearRentalCart().then(() => {
                setLines([]);
                setDone(false);
              });
            }}
            accessibilityLabel="Clear all cart items"
          >
            <Ionicons name="trash-outline" size={18} color={APP_TEXT} />
          </Pressable>
        ) : (
          <View style={styles.headerSpacer} />
        )}
      </View>

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {done ? <Text style={styles.done}>Booking created for {date} at {time}.</Text> : null}
        {lines.length === 0 && !done ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconWell}>
              <Ionicons name="cart-outline" size={28} color={APP_LIME} />
            </View>
            <Text style={styles.emptyTitle}>{t("rentalsCartEmptyTitle")}</Text>
            <Text style={styles.empty}>{t("rentalsCartEmptySub")}</Text>
            <Pressable
              style={styles.browseBtn}
              onPress={() => navigation.navigate("Main", { screen: "Search" })}
            >
              <Text style={styles.browseBtnText}>{t("rentalsCartBrowseBtn")}</Text>
            </Pressable>
          </View>
        ) : null}
        {lines.map((line) => {
          const uploaded = String(line.imageUrl || "").trim();
          const catalog = catalogItemById(line.listingId);
          const categoryId = portalCategoryForListing(line.category, line.title);
          const fallback = RENTAL_CATALOG_SUBS[categoryId]?.[0]?.image ?? RENTAL_CATALOG_SUBS.machinery[0].image;
          const photo = uploaded ? { uri: uploaded } : catalog?.image ?? fallback;
          return (
            <View key={lineKey(line)} style={styles.itemCard}>
              <View style={styles.itemCopy}>
                <Text style={styles.itemTitle}>{line.title}</Text>
                <Text style={styles.itemPrice}>{rupee(line.unitPrice * line.quantity)}</Text>
                <View style={styles.qtyRow}>
                  <Pressable
                    style={styles.qtyBtn}
                    onPress={() => {
                      void updateRentalCartQuantity(line.listingId, line.option, line.quantity - 1).then(setLines);
                    }}
                    accessibilityLabel={`Decrease ${line.title}`}
                  >
                    <Text style={styles.qtyBtnText}>−</Text>
                  </Pressable>
                  <Text style={styles.qtyValue}>{line.quantity}</Text>
                  <Pressable
                    style={styles.qtyBtn}
                    onPress={() => {
                      void updateRentalCartQuantity(line.listingId, line.option, line.quantity + 1).then(setLines);
                    }}
                    accessibilityLabel={`Increase ${line.title}`}
                  >
                    <Text style={styles.qtyBtnText}>+</Text>
                  </Pressable>
                </View>
              </View>
              <Image source={photo} style={styles.photo} resizeMode="cover" />
              <Pressable
                style={styles.roundBtn}
                onPress={() => {
                  void removeRentalCartLine(line.listingId, line.option).then(setLines);
                }}
                accessibilityLabel={`Remove ${line.title}`}
              >
                <Ionicons name="trash-outline" size={16} color={APP_TEXT} />
              </Pressable>
            </View>
          );
        })}

        {lines.length > 0 ? (
          <>
            <View style={styles.split}>
              <View style={styles.splitCell}>
                <BookingDateField plain dark label="Date" value={date} onChange={setDate} />
              </View>
              <View style={styles.splitRule} />
              <Pressable style={styles.splitCell} onPress={() => setTimeOpen(true)} accessibilityRole="button">
                <Ionicons name="time-outline" size={18} color={APP_LIME} />
                <View style={{ marginLeft: 8 }}>
                  <Text style={styles.fieldLabel}>Time</Text>
                  <Text style={[styles.fieldValue, time ? null : styles.fieldPlaceholder]}>{time || "Select"}</Text>
                </View>
              </Pressable>
            </View>

            <Pressable style={styles.location} onPress={() => setMapOpen(true)} accessibilityRole="button">
              <Ionicons name="location-outline" size={18} color={APP_LIME} />
              <View style={styles.locationCopy}>
                <Text style={styles.fieldLabel}>Location</Text>
                <Text style={[styles.fieldValue, place ? null : styles.fieldPlaceholder]}>{place || "Select"}</Text>
              </View>
            </Pressable>

            <Text style={styles.billTitle}>Bill summary</Text>
            <View style={styles.receipt}>
              {lines.map((line) => (
                <View key={`bill-${lineKey(line)}`} style={styles.billRow}>
                  <Text style={styles.billName}>{line.quantity > 1 ? `${line.title} × ${line.quantity}` : line.title}</Text>
                  <Text style={styles.billAmount}>{rupee(line.unitPrice * line.quantity)}</Text>
                </View>
              ))}
              <View style={styles.billRow}>
                <Text style={styles.billName}>Tax</Text>
                <Text style={styles.billAmount}>{rupee(0)}</Text>
              </View>
              <View style={styles.receiptRule} />
              <View style={styles.billRow}>
                <Text style={styles.totalLabel}>Total Amount</Text>
                <Text style={styles.totalValue}>{rupee(subtotal)}</Text>
              </View>
              <View style={styles.zigzag}>
                {Array.from({ length: 18 }).map((_, index) => (
                  <View key={index} style={styles.zag} />
                ))}
              </View>
            </View>

            <Text style={styles.payTitle}>Email for PayU</Text>
            <TextInput
              value={payEmail}
              onChangeText={setPayEmail}
              placeholder="name@gmail.com"
              placeholderTextColor="#8d8d8d"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.emailInput}
            />
            {!isEmail(payEmail) ? (
              <Text style={styles.error}>PayU needs an email. Your profile may have a mobile number there instead.</Text>
            ) : null}

            <Text style={styles.payTitle}>Choose Payment Method</Text>
            <Text style={styles.paySub}>Select your preferred payment option</Text>
            {PAYMENT_METHODS.map((method) => {
              const selected = paymentMethod === method.id;
              return (
                <Pressable
                  key={method.id}
                  style={[styles.payOption, selected ? styles.payOptionOn : null]}
                  onPress={() => setPaymentMethod(method.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <View style={styles.payMarks}>
                    {method.marks.map((mark) => (
                      <Text key={mark} style={styles.payMark}>
                        {mark}
                      </Text>
                    ))}
                  </View>
                  <View style={styles.payCopy}>
                    <Text style={styles.payName}>{method.title}</Text>
                    <Text style={styles.payHint}>{method.subtitle}</Text>
                  </View>
                  <View style={styles.payRightGroup}>
                    {method.popular ? <Text style={styles.payPopular}>Popular</Text> : null}
                    <View style={[styles.payRadio, selected ? styles.payRadioOn : null]} />
                  </View>
                </Pressable>
              );
            })}

            <Text style={styles.disclaimer}>
              <Text style={styles.disclaimerStar}>*Disclaimer{"\n"}</Text>
              Once you click "Pay &amp; create booking", you cannot change date, time &amp; location.
            </Text>
            {error ? <Text style={styles.error}>{error}</Text> : null}
          </>
        ) : null}
      </ScrollView>

      {lines.length > 0 ? (
        <View style={styles.footer}>
          <View style={styles.subRow}>
            <Text style={styles.subLabel}>Sub Total</Text>
            <Text style={styles.subValue}>{rupee(subtotal)}</Text>
          </View>
          <Pressable style={styles.createBtn} onPress={() => void createBooking()} disabled={busy}>
            {busy ? <ActivityIndicator color="#1a1a1a" /> : <Text style={styles.createText}>Pay & create booking</Text>}
          </Pressable>
        </View>
      ) : null}

      <Modal visible={timeOpen} transparent animationType="fade" onRequestClose={() => setTimeOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setTimeOpen(false)}>
          <Pressable style={styles.timeSheet} onPress={() => undefined}>
            <Text style={styles.timeTitle}>Select time</Text>
            {TIMES.map((slot) => (
              <Pressable
                key={slot}
                style={styles.timeRow}
                onPress={() => {
                  setTime(slot);
                  setTimeOpen(false);
                }}
              >
                <Text style={[styles.timeText, slot === time ? styles.timeOn : null]}>{slot}</Text>
              </Pressable>
            ))}
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={Boolean(payuUrl)} animationType="slide" onRequestClose={() => setPayuUrl("")}>
        <SafeAreaView style={styles.payuScreen}>
          <Pressable style={styles.payuClose} onPress={() => setPayuUrl("")}>
            <Text style={styles.payuCloseText}>Close</Text>
          </Pressable>
          {payuUrl ? (
            Platform.OS === "web" ? (
              <View style={styles.payuWebCard}>
                <Ionicons name="shield-checkmark" size={34} color={APP_LIME} />
                <Text style={styles.payuWebTitle}>PayU Checkout Ready</Text>
                <Text style={styles.payuWebSub}>
                  Complete your payment in the secure PayU window, then tap Verify Payment below.
                </Text>
                <Pressable style={styles.createBtn} onPress={() => void Linking.openURL(payuUrl)}>
                  <Text style={styles.createText}>Open PayU Checkout</Text>
                </Pressable>
                <Pressable
                  style={styles.payuVerifyBtn}
                  onPress={() => {
                    if (!payuTxn) return;
                    setPayuUrl("");
                    void finishPaidBooking(payuTxn);
                  }}
                >
                  <Text style={styles.payuVerifyText}>Verify & Complete Booking</Text>
                </Pressable>
              </View>
            ) : (
              <WebView
                source={{ uri: payuUrl }}
                onNavigationStateChange={(nav) => {
                  const url = String(nav.url || "");
                  if (!payuTxn || !url.includes("payu=")) return;
                  setPayuUrl("");
                  if (url.includes("payu=success")) void finishPaidBooking(payuTxn);
                  else setError("PayU did not complete the payment. Your cart is still here.");
                }}
              />
            )
          ) : null}
        </SafeAreaView>
      </Modal>

      <LocationMapPicker
        open={mapOpen}
        mode="auto"
        label={place}
        lat={placeLat}
        lng={placeLng}
        onClose={() => setMapOpen(false)}
        onSelect={(value) => {
          setPlace(value.label);
          setPlaceLat(value.lat);
          setPlaceLng(value.lng);
          setMapOpen(false);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#121412" },
  payuScreen: { flex: 1, backgroundColor: "#121412" },
  payuClose: { paddingHorizontal: 16, paddingVertical: 10 },
  payuCloseText: { color: APP_LIME, fontSize: 16, fontWeight: "800" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 10
  },
  roundBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center"
  },
  headerTitle: { color: APP_TEXT, fontSize: 18, fontWeight: "800" },
  body: { padding: 16, paddingBottom: 28 },
  emptyCard: {
    marginTop: 24,
    borderRadius: 20,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 24,
    alignItems: "center"
  },
  emptyIconWell: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: "rgba(201, 255, 53, 0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14
  },
  emptyTitle: { color: APP_TEXT, fontSize: 18, fontWeight: "800", textAlign: "center" },
  empty: { color: APP_TEXT_MUTED, fontSize: 13, marginTop: 6, textAlign: "center", lineHeight: 19 },
  browseBtn: {
    marginTop: 18,
    backgroundColor: APP_LIME,
    borderRadius: 999,
    paddingHorizontal: 22,
    paddingVertical: 11
  },
  browseBtnText: { color: APP_TEXT_ON_LIME, fontSize: 14, fontWeight: "800" },
  done: { color: APP_LIME, fontSize: 15, fontWeight: "700", marginBottom: 12 },
  itemCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#1B1F1B",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 14,
    marginBottom: 12
  },
  itemCopy: { flex: 1 },
  itemTitle: { color: APP_TEXT, fontSize: 16, fontWeight: "800" },
  itemPrice: { color: APP_LIME, fontSize: 16, fontWeight: "800", marginTop: 6 },
  qtyRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 10 },
  qtyBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#252925"
  },
  qtyBtnText: { color: APP_TEXT, fontSize: 18, fontWeight: "800" },
  qtyValue: { minWidth: 20, textAlign: "center", color: APP_TEXT, fontWeight: "800" },
  photo: { width: 72, height: 72, borderRadius: 12, backgroundColor: "#15251a" },
  split: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 14,
    marginBottom: 10
  },
  splitCell: { flex: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12 },
  splitRule: { width: 1, alignSelf: "stretch", backgroundColor: "rgba(255,255,255,0.1)", marginVertical: 10 },
  fieldLabel: { color: APP_TEXT_MUTED, fontSize: 12, fontWeight: "600" },
  fieldValue: { color: APP_TEXT, fontSize: 14, fontWeight: "700", marginTop: 2 },
  fieldPlaceholder: { color: APP_TEXT_MUTED, fontWeight: "600" },
  location: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 18
  },
  locationCopy: { flex: 1 },
  billTitle: { color: APP_TEXT, fontSize: 16, fontWeight: "800", marginBottom: 10 },
  receipt: {
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderBottomWidth: 0,
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    paddingTop: 14,
    paddingHorizontal: 14,
    overflow: "hidden"
  },
  billRow: { flexDirection: "row", justifyContent: "space-between", gap: 12, marginBottom: 10 },
  billName: { color: APP_TEXT_MUTED, fontSize: 14, flex: 1 },
  billAmount: { color: APP_TEXT, fontSize: 14, fontWeight: "600" },
  receiptRule: { height: 1, backgroundColor: "rgba(255,255,255,0.1)", marginBottom: 10 },
  totalLabel: { color: APP_TEXT, fontSize: 15, fontWeight: "800" },
  totalValue: { color: APP_LIME, fontSize: 15, fontWeight: "800" },
  zigzag: { flexDirection: "row", marginHorizontal: -14, marginTop: 4 },
  zag: {
    width: 16,
    height: 16,
    backgroundColor: "#1B1F1B",
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    transform: [{ rotate: "45deg" }],
    marginTop: -8,
    marginHorizontal: 2
  },
  payTitle: { color: APP_TEXT, fontSize: 18, fontWeight: "800", marginTop: 14 },
  paySub: { color: APP_TEXT_MUTED, fontSize: 13, marginTop: 4, marginBottom: 12 },
  emailInput: {
    marginTop: 8,
    marginBottom: 8,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: APP_TEXT,
    fontSize: 15
  },
  payOption: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#1B1F1B",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    borderRadius: 16,
    padding: 12,
    marginBottom: 10
  },
  payOptionOn: { borderColor: APP_LIME, backgroundColor: "rgba(201, 255, 53, 0.08)" },
  payMarks: { width: 72, flexDirection: "row", flexWrap: "wrap", gap: 4 },
  payMark: {
    backgroundColor: "#252925",
    color: APP_TEXT,
    fontSize: 9,
    fontWeight: "800",
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden"
  },
  payCopy: { flex: 1 },
  payName: { color: APP_TEXT, fontSize: 15, fontWeight: "800" },
  payHint: { color: APP_TEXT_MUTED, fontSize: 12, marginTop: 2 },
  payPopular: {
    backgroundColor: "rgba(201, 255, 53, 0.16)",
    color: APP_LIME,
    fontSize: 12,
    fontWeight: "700",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: "hidden"
  },
  headerSpacer: { width: 38, height: 38 },
  payRightGroup: { flexDirection: "row", alignItems: "center", gap: 8 },
  payRadio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: "#6b7280" },
  payRadioOn: { borderColor: APP_LIME, backgroundColor: APP_LIME },
  disclaimer: { color: "#fca5a5", fontSize: 13, lineHeight: 18, marginTop: 16 },
  disclaimerStar: { fontWeight: "800" },
  error: { color: "#fca5a5", marginTop: 8, fontSize: 13 },
  footer: {
    backgroundColor: "#181B18",
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10
  },
  subRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 10 },
  subLabel: { color: APP_TEXT, fontSize: 15, fontWeight: "700" },
  subValue: { color: APP_LIME, fontSize: 16, fontWeight: "800" },
  createBtn: {
    backgroundColor: APP_LIME,
    borderRadius: 999,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center"
  },
  createText: { color: APP_TEXT_ON_LIME, fontSize: 15, fontWeight: "800" },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" },
  timeSheet: { backgroundColor: "#1c1f1c", borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, paddingBottom: 28 },
  timeTitle: { color: APP_TEXT, fontSize: 16, fontWeight: "800", marginBottom: 8 },
  timeRow: { paddingVertical: 10 },
  timeText: { color: APP_TEXT, fontSize: 15 },
  timeOn: { color: APP_LIME, fontWeight: "800" },
  payuWebCard: {
    flex: 1,
    justifyContent: "center",
    padding: 24,
    gap: 14
  },
  payuWebTitle: { color: APP_TEXT, fontSize: 20, fontWeight: "800", textAlign: "center" },
  payuWebSub: { color: APP_TEXT_MUTED, fontSize: 14, lineHeight: 20, textAlign: "center", marginBottom: 6 },
  payuVerifyBtn: {
    borderRadius: 999,
    minHeight: 46,
    borderWidth: 1,
    borderColor: APP_LIME,
    alignItems: "center",
    justifyContent: "center"
  },
  payuVerifyText: { color: APP_LIME, fontSize: 14, fontWeight: "800" }
});
