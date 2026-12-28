import React, { useCallback, useEffect, useRef, useState } from "react";
import { Linking, PermissionsAndroid, Platform, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { useAppIsActive } from "../../hooks/useAppIsActive";
import { fetchMapsConfig } from "../../services/api";
import { reverseGeocodeExactLabel } from "../../utils/openMeteoWeather";
import { haversineDistanceKm } from "./rentalLocationFilter";
import { writeRentalPlace } from "./rentalPlace";

export type RentalLocationStatus =
  | "detecting"
  | "ready"
  | "permission_denied"
  | "gps_disabled"
  | "unavailable";

export type RentalLocationSource = "gps" | "manual" | "none";

const MOVEMENT_THRESHOLD_KM = 0.25;
const EXACT_ACCURACY_METERS = 250;
const DETECT_WATCHDOG_MS = 25000;

function cleanGoogleFormattedAddress(raw: string) {
  return String(raw || "")
    .replace(/^[A-Z0-9]{4,8}\+[A-Z0-9]{2,4},?\s*/i, "")
    .trim();
}

function buildNativeGpsBridgeHtml(initialKey: string) {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/></head>
<body>
<script>
(function() {
  var watchId = null;
  var retryWatchTimer = null;
  var lastStartedAt = 0;
  var mapsKey = ${JSON.stringify(initialKey || "")};
  var mapsLoading = false;
  var geocoder = null;
  var EXACT_M = ${EXACT_ACCURACY_METERS};

  function send(payload) {
    try {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      }
    } catch (e) {}
  }

  function ensureMapsGeocoder(cb, tries) {
    var count = tries || 0;
    if (geocoder) { cb(geocoder); return; }
    if (window.google && window.google.maps && window.google.maps.Geocoder) {
      geocoder = new window.google.maps.Geocoder();
      cb(geocoder);
      return;
    }
    if (!mapsKey || count > 12) { cb(null); return; }
    if (mapsLoading) {
      setTimeout(function() { ensureMapsGeocoder(cb, count + 1); }, 250);
      return;
    }
    mapsLoading = true;
    window.__rentalGeoReady = function() {
      mapsLoading = false;
      if (window.google && window.google.maps && window.google.maps.Geocoder) {
        geocoder = new window.google.maps.Geocoder();
      }
      cb(geocoder);
    };
    var s = document.createElement("script");
    s.async = true;
    s.src = "https://maps.googleapis.com/maps/api/js?key=" + encodeURIComponent(mapsKey) + "&callback=__rentalGeoReady";
    s.onerror = function() { mapsLoading = false; cb(null); };
    document.head.appendChild(s);
  }

  window.setRentalMapsKey = function(nextKey) {
    if (nextKey && nextKey !== mapsKey) {
      mapsKey = String(nextKey);
      ensureMapsGeocoder(function() {});
    }
  };

  function cleanAddr(raw) {
    return String(raw || "").replace(/^[A-Z0-9]{4,8}\\+[A-Z0-9]{2,4},?\\s*/i, "").trim();
  }

  function pickGoogleAddress(results) {
    if (!results || !results.length) return "";
    var fineTypes = [
      "street_address", "premise", "subpremise", "establishment",
      "point_of_interest", "sublocality", "sublocality_level_1",
      "sublocality_level_2", "neighborhood", "locality"
    ];
    for (var i = 0; i < results.length; i++) {
      var r = results[i];
      var types = r && r.types ? r.types : [];
      var purePlus = types.length === 1 && types[0] === "plus_code";
      var isFine = types.some(function(t) { return fineTypes.indexOf(t) !== -1; });
      if (!purePlus && isFine && r.formatted_address) {
        var cleaned = cleanAddr(r.formatted_address);
        if (cleaned && cleaned.indexOf(",") !== -1) return cleaned;
      }
    }
    for (var j = 0; j < results.length; j++) {
      var r2 = results[j];
      var t2 = r2 && r2.types ? r2.types : [];
      if (!(t2.length === 1 && t2[0] === "plus_code") && r2.formatted_address) {
        var c2 = cleanAddr(r2.formatted_address);
        if (c2 && c2.indexOf(",") !== -1) return c2;
      }
    }
    return cleanAddr((results[0] && results[0].formatted_address) || "");
  }

  function emitPos(pos, requestedHigh, fromWatch) {
    if (!pos || !pos.coords) return;
    var lat = pos.coords.latitude;
    var lng = pos.coords.longitude;
    var acc = typeof pos.coords.accuracy === "number" && isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null;
    var isExact = Boolean(requestedHigh) && (acc === null || acc <= EXACT_M);
    // Match web LocationMapPicker: reverse-geocode directly using Google Maps JS Geocoder inside the WebView origin.
    ensureMapsGeocoder(function(gc) {
      if (!gc) {
        send({ t: fromWatch ? "watch" : "pos", lat: lat, lng: lng, acc: acc, exact: isExact, address: "" });
        return;
      }
      gc.geocode({ location: { lat: lat, lng: lng } }, function(results, status) {
        var addr = status === "OK" ? pickGoogleAddress(results) : "";
        send({ t: fromWatch ? "watch" : "pos", lat: lat, lng: lng, acc: acc, exact: isExact, address: addr });
      });
    });
  }

  function armWatch() {
    if (!navigator.geolocation || !navigator.geolocation.watchPosition) return;
    if (watchId != null && navigator.geolocation.clearWatch) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }
    watchId = navigator.geolocation.watchPosition(
      function(pos) { emitPos(pos, true, true); },
      function(err) {
        if (err && err.code === 1) return;
        if (!retryWatchTimer) {
          retryWatchTimer = setTimeout(function() {
            retryWatchTimer = null;
            armWatch();
          }, 3000);
        }
      },
      { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 }
    );
  }

  window.detectRentalGps = function(force) {
    var now = Date.now();
    if (!force && now - lastStartedAt < 1500) return;
    lastStartedAt = now;
    if (retryWatchTimer) { clearTimeout(retryWatchTimer); retryWatchTimer = null; }
    if (!navigator.geolocation) {
      send({ t: "err", code: 2, message: "Geolocation unsupported" });
      return;
    }
    if (mapsKey) ensureMapsGeocoder(function() {});

    // Match web LocationMapPicker: high accuracy (12s, maximumAge 0) first; only fall back to coarse if high accuracy fails.
    navigator.geolocation.getCurrentPosition(
      function(pos) {
        emitPos(pos, true, false);
      },
      function(err) {
        if (err && err.code === 1) {
          send({ t: "err", code: 1, message: (err && err.message) || "" });
          return;
        }
        navigator.geolocation.getCurrentPosition(
          function(pos) {
            emitPos(pos, false, false);
          },
          function(fallbackErr) {
            var code = fallbackErr && typeof fallbackErr.code === "number" ? fallbackErr.code : 2;
            send({ t: "err", code: code, message: (fallbackErr && fallbackErr.message) || "" });
          },
          { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
        );
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );

    armWatch();
  };

  window.detectRentalGps(true);
})();
</script>
</body>
</html>`;
}

export function openRentalLocationSettings(kind: "permission" | "gps") {
  if (kind === "gps" && Platform.OS === "android") {
    void Linking.sendIntent("android.settings.LOCATION_SOURCE_SETTINGS").catch(() => Linking.openSettings());
    return;
  }
  void Linking.openSettings();
}

export function useRentalAutoLocation(isFocused: boolean, token?: string | null) {
  const appIsActive = useAppIsActive();
  const [lat, setLat] = useState<number | null>(null);
  const [lng, setLng] = useState<number | null>(null);
  const [label, setLabel] = useState("Detecting current location...");
  const [status, setStatus] = useState<RentalLocationStatus>("detecting");
  const [source, setSource] = useState<RentalLocationSource>("none");
  const [errorMessage, setErrorMessage] = useState("");
  const [preciseMissing, setPreciseMissing] = useState(false);
  const [nativeBridgeActive, setNativeBridgeActive] = useState(false);
  const [bridgeRunId, setBridgeRunId] = useState(0);

  const tokenRef = useRef(token);
  tokenRef.current = token;
  const mapsKeyRef = useRef("");
  const webViewRef = useRef<WebView>(null);
  const watchIdRef = useRef<number | null>(null);
  const watchRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const detectWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const coordsRef = useRef<{ lat: number | null; lng: number | null }>({ lat: null, lng: null });
  const gotExactRef = useRef(false);
  const bestAccuracyRef = useRef<number | null>(null);
  const manualOverrideRef = useRef(false);
  const forceNextUpdateRef = useRef(true);
  const prevAppActiveRef = useRef(appIsActive);
  const reverseReqIdRef = useRef(0);
  const hasResolvedAddressRef = useRef(false);
  const hasGoogleAddressRef = useRef(false);
  const reverseAttemptKeyRef = useRef("");

  coordsRef.current = { lat, lng };

  const clearDetectWatchdog = useCallback(() => {
    if (detectWatchdogRef.current) {
      clearTimeout(detectWatchdogRef.current);
      detectWatchdogRef.current = null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetchMapsConfig(token)
      .then(async (cfg) => {
        if (!active) return;
        const nextKey = String(cfg?.key || "").trim();
        const prevKey = mapsKeyRef.current;
        mapsKeyRef.current = nextKey;
        if (nextKey) {
          webViewRef.current?.injectJavaScript(
            `if (window.setRentalMapsKey) window.setRentalMapsKey(${JSON.stringify(nextKey)}); true;`
          );
        }
        const { lat: curLat, lng: curLng } = coordsRef.current;
        if (
          nextKey &&
          !prevKey &&
          curLat != null &&
          curLng != null &&
          !manualOverrideRef.current &&
          !hasGoogleAddressRef.current
        ) {
          const exactLabel = await reverseGeocodeExactLabel(curLat, curLng, nextKey).catch(() => null);
          if (!active || !exactLabel || manualOverrideRef.current) return;
          hasResolvedAddressRef.current = true;
          hasGoogleAddressRef.current = true;
          reverseAttemptKeyRef.current = `${curLat.toFixed(3)},${curLng.toFixed(3)}:true`;
          setLabel(exactLabel);
          void writeRentalPlace({ label: exactLabel, lat: curLat, lng: curLng }).catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [token]);

  const applyDetectedCoords = useCallback(
    async (
      nextLat: number,
      nextLng: number,
      options?: { fromWatch?: boolean; exact?: boolean; accuracy?: number | null; address?: string }
    ) => {
      if (!Number.isFinite(nextLat) || !Number.isFinite(nextLng)) return;
      const fromWatch = Boolean(options?.fromWatch);
      const rawExact = Boolean(options?.exact);
      const acc =
        typeof options?.accuracy === "number" && Number.isFinite(options.accuracy) ? options.accuracy : null;
      const isTrueExact = rawExact && (acc == null || acc <= EXACT_ACCURACY_METERS);

      if (fromWatch && manualOverrideRef.current) return;
      if (!isTrueExact && gotExactRef.current) return;
      if (
        gotExactRef.current &&
        bestAccuracyRef.current != null &&
        bestAccuracyRef.current <= EXACT_ACCURACY_METERS &&
        acc != null &&
        acc > 300 &&
        !forceNextUpdateRef.current
      ) {
        return;
      }

      const prevLat = coordsRef.current.lat;
      const prevLng = coordsRef.current.lng;
      const dist =
        prevLat != null && prevLng != null ? haversineDistanceKm(prevLat, prevLng, nextLat, nextLng) : null;

      const upgradingToExact = isTrueExact && !gotExactRef.current;
      const meaningfulAccuracyUpgrade =
        acc != null &&
        bestAccuracyRef.current != null &&
        acc < bestAccuracyRef.current * 0.65;

      const shouldUpdate =
        forceNextUpdateRef.current ||
        upgradingToExact ||
        meaningfulAccuracyUpgrade ||
        prevLat == null ||
        prevLng == null ||
        dist == null ||
        dist >= MOVEMENT_THRESHOLD_KM;

      if (isTrueExact) gotExactRef.current = true;
      if (acc != null && (bestAccuracyRef.current == null || acc < bestAccuracyRef.current)) {
        bestAccuracyRef.current = acc;
      }
      if (!shouldUpdate) return;

      clearDetectWatchdog();
      forceNextUpdateRef.current = false;
      manualOverrideRef.current = false;
      coordsRef.current = { lat: nextLat, lng: nextLng };
      setLat(nextLat);
      setLng(nextLng);
      setSource("gps");
      setStatus("ready");
      setErrorMessage("");

      const bridgeAddress = cleanGoogleFormattedAddress(options?.address || "");
      if (bridgeAddress) {
        ++reverseReqIdRef.current;
        hasResolvedAddressRef.current = true;
        hasGoogleAddressRef.current = true;
        reverseAttemptKeyRef.current = `${nextLat.toFixed(3)},${nextLng.toFixed(3)}:true`;
        setLabel(bridgeAddress);
        void writeRentalPlace({ label: bridgeAddress, lat: nextLat, lng: nextLng }).catch(() => {});
        return;
      }

      const fallbackLabel = `${nextLat.toFixed(4)}, ${nextLng.toFixed(4)}`;
      let key = mapsKeyRef.current;
      const attemptKey = `${nextLat.toFixed(3)},${nextLng.toFixed(3)}:${Boolean(key)}`;
      const forceRegeocode = upgradingToExact || meaningfulAccuracyUpgrade;
      if (!forceRegeocode && hasResolvedAddressRef.current && dist != null && dist < MOVEMENT_THRESHOLD_KM) {
        return;
      }
      if (!forceRegeocode && reverseAttemptKeyRef.current === attemptKey) {
        if (!hasResolvedAddressRef.current) setLabel(fallbackLabel);
        return;
      }
      reverseAttemptKeyRef.current = attemptKey;

      const reqId = ++reverseReqIdRef.current;
      if (!hasResolvedAddressRef.current && prevLat == null) {
        setLabel("Finding address...");
      }
      try {
        if (!key && tokenRef.current) {
          const cfg = await Promise.race([
            fetchMapsConfig(tokenRef.current).catch(() => null),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500))
          ]);
          key = String(cfg?.key || "").trim();
          if (key) {
            mapsKeyRef.current = key;
            reverseAttemptKeyRef.current = `${nextLat.toFixed(3)},${nextLng.toFixed(3)}:true`;
          }
        }
        const exactLabel = await reverseGeocodeExactLabel(nextLat, nextLng, key);
        const resolvedLabel = exactLabel || fallbackLabel;
        if (reqId === reverseReqIdRef.current) {
          hasResolvedAddressRef.current = Boolean(exactLabel);
          if (exactLabel && key) hasGoogleAddressRef.current = true;
          setLabel(resolvedLabel);
          void writeRentalPlace({ label: resolvedLabel, lat: nextLat, lng: nextLng }).catch(() => {});
        }
      } catch {
        if (reqId === reverseReqIdRef.current && !hasResolvedAddressRef.current) {
          setLabel(fallbackLabel);
          void writeRentalPlace({ label: fallbackLabel, lat: nextLat, lng: nextLng }).catch(() => {});
        }
      }
    },
    [clearDetectWatchdog]
  );

  const handleGeoError = useCallback(
    (code: number) => {
      if (manualOverrideRef.current) return;
      clearDetectWatchdog();
      if (code === 1) {
        setStatus("permission_denied");
        setErrorMessage("Location permission denied. Allow location access to discover nearby rentals.");
      } else if (code === 2 || code === 3) {
        setStatus("gps_disabled");
        setErrorMessage("Location is turned off or could not get a fix. Turn on device location or choose on the map.");
      } else {
        setStatus("unavailable");
        setErrorMessage("Unable to detect current location. Choose your location manually on the map.");
      }
      if (coordsRef.current.lat == null) {
        setLabel("Location unavailable");
      }
    },
    [clearDetectWatchdog]
  );

  const clearWebWatch = useCallback(() => {
    clearDetectWatchdog();
    if (watchRetryTimerRef.current) {
      clearTimeout(watchRetryTimerRef.current);
      watchRetryTimerRef.current = null;
    }
    const geo = typeof navigator !== "undefined" ? navigator.geolocation : undefined;
    if (watchIdRef.current != null && geo?.clearWatch) {
      geo.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, [clearDetectWatchdog]);

  const armDetectWatchdog = useCallback(() => {
    clearDetectWatchdog();
    detectWatchdogRef.current = setTimeout(() => {
      if (manualOverrideRef.current) return;
      if (coordsRef.current.lat == null) {
        handleGeoError(3);
      }
    }, DETECT_WATCHDOG_MS);
  }, [clearDetectWatchdog, handleGeoError]);

  const startDetection = useCallback(
    async (force = false) => {
      if (force) {
        manualOverrideRef.current = false;
        forceNextUpdateRef.current = true;
        gotExactRef.current = false;
        bestAccuracyRef.current = null;
        hasResolvedAddressRef.current = false;
        hasGoogleAddressRef.current = false;
        reverseAttemptKeyRef.current = "";
        coordsRef.current = { lat: null, lng: null };
        setLat(null);
        setLng(null);
        setSource("gps");
        setStatus("detecting");
        setErrorMessage("");
        setLabel("Detecting current location...");
      } else if (!manualOverrideRef.current) {
        setStatus("detecting");
        setErrorMessage("");
        if (coordsRef.current.lat == null) setLabel("Detecting current location...");
      }

      if (Platform.OS === "android") {
        try {
          const results = await PermissionsAndroid.requestMultiple([
            PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
            PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION
          ]);
          const fineGranted =
            results[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION] ===
            PermissionsAndroid.RESULTS.GRANTED;
          const coarseGranted =
            results[PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION] ===
            PermissionsAndroid.RESULTS.GRANTED;
          setPreciseMissing(coarseGranted && !fineGranted);
          if (!fineGranted && !coarseGranted) {
            handleGeoError(1);
            return;
          }
        } catch {
          setPreciseMissing(false);
          handleGeoError(1);
          return;
        }
      } else {
        setPreciseMissing(false);
      }

      const geo = typeof navigator !== "undefined" ? navigator.geolocation : undefined;
      if (geo && typeof geo.getCurrentPosition === "function") {
        clearWebWatch();
        armDetectWatchdog();
        // Match web LocationMapPicker: high accuracy (12s, maximumAge 0) first; coarse only if high accuracy fails.
        geo.getCurrentPosition(
          (pos) => {
            void applyDetectedCoords(pos.coords.latitude, pos.coords.longitude, {
              fromWatch: false,
              exact: true,
              accuracy: pos.coords.accuracy
            });
          },
          (err) => {
            const code = typeof err?.code === "number" ? err.code : 2;
            if (code === 1) {
              handleGeoError(1);
              return;
            }
            geo.getCurrentPosition(
              (pos) => {
                void applyDetectedCoords(pos.coords.latitude, pos.coords.longitude, {
                  fromWatch: false,
                  exact: false,
                  accuracy: pos.coords.accuracy
                });
              },
              (retryErr) => {
                handleGeoError(typeof retryErr?.code === "number" ? retryErr.code : 2);
              },
              { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
            );
          },
          { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
        );

        const armWatch = () => {
          if (typeof geo.watchPosition !== "function") return;
          if (watchIdRef.current != null && geo.clearWatch) {
            geo.clearWatch(watchIdRef.current);
            watchIdRef.current = null;
          }
          watchIdRef.current = geo.watchPosition(
            (pos) => {
              void applyDetectedCoords(pos.coords.latitude, pos.coords.longitude, {
                fromWatch: true,
                exact: true,
                accuracy: pos.coords.accuracy
              });
            },
            (err) => {
              if (err && err.code === 1) return;
              if (!watchRetryTimerRef.current) {
                watchRetryTimerRef.current = setTimeout(() => {
                  watchRetryTimerRef.current = null;
                  armWatch();
                }, 3000);
              }
            },
            { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 }
          );
        };
        armWatch();
        return;
      }

      if (Platform.OS !== "web") {
        armDetectWatchdog();
        setNativeBridgeActive(true);
        if (force) {
          setBridgeRunId((n) => n + 1);
        } else {
          webViewRef.current?.injectJavaScript("if (window.detectRentalGps) window.detectRentalGps(false); true;");
        }
        return;
      }

      handleGeoError(2);
    },
    [applyDetectedCoords, armDetectWatchdog, clearWebWatch, handleGeoError]
  );

  // Trigger fresh current-location detection whenever user opens/focuses Rentals,
  // unless they explicitly selected a manual map area during this session.
  useEffect(() => {
    if (!isFocused) {
      clearWebWatch();
      return;
    }
    if (!manualOverrideRef.current) {
      void startDetection(true);
    }
    return () => {
      clearWebWatch();
    };
  }, [clearWebWatch, isFocused, startDetection]);

  // Re-detect current location automatically when returning to the app on Rentals.
  useEffect(() => {
    const returnedToApp = !prevAppActiveRef.current && appIsActive;
    prevAppActiveRef.current = appIsActive;
    if (returnedToApp && isFocused && !manualOverrideRef.current) {
      void startDetection(true);
    }
  }, [appIsActive, isFocused, startDetection]);

  const setManualLocation = useCallback(
    (picked: { label: string; lat: number; lng: number }) => {
      if (!Number.isFinite(picked.lat) || !Number.isFinite(picked.lng)) return;
      clearDetectWatchdog();
      manualOverrideRef.current = true;
      forceNextUpdateRef.current = false;
      gotExactRef.current = true;
      bestAccuracyRef.current = 1;
      hasResolvedAddressRef.current = Boolean(picked.label);
      coordsRef.current = { lat: picked.lat, lng: picked.lng };
      setLat(picked.lat);
      setLng(picked.lng);
      setLabel(picked.label || `${picked.lat.toFixed(4)}, ${picked.lng.toFixed(4)}`);
      setSource("manual");
      setStatus("ready");
      setErrorMessage("");
      setPreciseMissing(false);
      void writeRentalPlace({ label: picked.label, lat: picked.lat, lng: picked.lng }).catch(() => {});
    },
    [clearDetectWatchdog]
  );

  const refreshGps = useCallback(() => {
    void startDetection(true);
  }, [startDetection]);

  const nativeHtml = React.useMemo(
    () => buildNativeGpsBridgeHtml(mapsKeyRef.current),
    [bridgeRunId]
  );
  const gpsBridgeElement =
    Platform.OS !== "web" && nativeBridgeActive
      ? React.createElement(
          View,
          { style: styles.hiddenBridge, pointerEvents: "none" },
          React.createElement(WebView, {
            key: `rental-loc-${bridgeRunId}`,
            ref: webViewRef,
            source: { html: nativeHtml, baseUrl: "https://www.cropvibe.com/" },
            style: styles.bridgeWebView,
            containerStyle: styles.bridgeWebView,
            originWhitelist: ["*"],
            javaScriptEnabled: true,
            domStorageEnabled: true,
            geolocationEnabled: true,
            mixedContentMode: "always",
            thirdPartyCookiesEnabled: true,
            cacheEnabled: false,
            setSupportMultipleWindows: false,
            userAgent:
              "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36",
            onLoadEnd: () => {
              webViewRef.current?.injectJavaScript("if (window.detectRentalGps) window.detectRentalGps(false); true;");
            },
            onError: () => {
              if (coordsRef.current.lat == null) handleGeoError(2);
            },
            onMessage: (event) => {
              try {
                const msg = JSON.parse(event.nativeEvent.data) as {
                  t?: string;
                  lat?: number;
                  lng?: number;
                  acc?: number | null;
                  code?: number;
                  exact?: boolean;
                  address?: string;
                };
                if ((msg?.t === "pos" || msg?.t === "watch") && msg.lat != null && msg.lng != null) {
                  void applyDetectedCoords(Number(msg.lat), Number(msg.lng), {
                    fromWatch: msg.t === "watch",
                    exact: Boolean(msg.exact),
                    accuracy: msg.acc != null ? Number(msg.acc) : null,
                    address: msg.address
                  });
                } else if (msg?.t === "err") {
                  handleGeoError(Number(msg.code) || 2);
                }
              } catch {
                // ignore malformed message
              }
            }
          })
        )
      : null;

  return {
    lat,
    lng,
    label,
    status,
    source,
    errorMessage,
    preciseMissing,
    refreshGps,
    setManualLocation,
    gpsBridgeElement
  };
}

const styles = StyleSheet.create({
  hiddenBridge: {
    width: 4,
    height: 4,
    opacity: 0.02,
    position: "absolute",
    left: 0,
    top: 0,
    overflow: "hidden",
    zIndex: 1
  },
  bridgeWebView: {
    width: 4,
    height: 4,
    flex: 0,
    backgroundColor: "transparent"
  }
});
