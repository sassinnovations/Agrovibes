import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Linking, Modal, PermissionsAndroid, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { WebView as WebViewType } from "react-native-webview";
import { WebView } from "react-native-webview";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "../auth/AuthContext";
import { fetchMapsConfig } from "../services/api";
import { APP_BLACK, APP_TEXT } from "../theme/appColors";
const FALLBACK_LAT = 20.5937;
const FALLBACK_LNG = 78.9629;

export type PickedMapLocation = {
  label: string;
  lat: number;
  lng: number;
};

type Props = {
  open: boolean;
  apiKey?: string | null;
  label: string;
  lat?: number | null;
  lng?: number | null;
  /** current jumps to GPS. manual opens search so the pin can be placed by hand. */
  mode?: "auto" | "current" | "manual";
  onClose: () => void;
  onSelect: (value: PickedMapLocation) => void;
};

function hasSavedMapCoords(lat?: number | null, lng?: number | null) {
  if (lat == null || lng == null) return false;
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return false;
  if (Math.abs(la) < 0.05 && Math.abs(ln) < 0.05) return false;
  return la >= -90 && la <= 90 && ln >= -180 && ln <= 180;
}

function escapeHtml(value: string) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildPickerHtml(
  apiKey: string,
  label: string,
  lat?: number | null,
  lng?: number | null,
  mode: "auto" | "current" | "manual" = "auto"
) {
  const saved = hasSavedMapCoords(lat, lng);
  const startLat = saved ? Number(lat) : FALLBACK_LAT;
  const startLng = saved ? Number(lng) : FALLBACK_LNG;
  const startZoom = saved ? 16 : 5;
  const initialPicked = saved
    ? JSON.stringify({ label: label || `${startLat}, ${startLng}`, lat: startLat, lng: startLng })
    : "null";

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"/>
  <style>
    html,body{margin:0;height:100%;background:#111;color:#fff;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif}
    .wrap{display:flex;flex-direction:column;height:100%}
    .search{display:flex;gap:8px;padding:10px}
    #q{flex:1;min-width:0;border:1px solid #3a3a3a;background:#1d1d1d;color:#fff;border-radius:10px;padding:10px 12px;font-size:16px}
    #me,#go{border:1px solid #3a3a3a;background:transparent;color:#fff;border-radius:10px;padding:10px;font-weight:700}
    #map{flex:1;min-height:240px;background:#1a1a1a}
    .bar{padding:10px 12px 16px}
    #hint,#addr{margin:0 0 8px;font-size:15px;line-height:1.35;color:#ffd27a;font-weight:700}
    #addr{color:#c4c4c4;font-weight:500;font-size:13px}
    #ok{width:100%;border:none;background:#c9ff35;color:#111;font-weight:800;border-radius:12px;padding:12px;font-size:15px}
    #ok:disabled{opacity:.45}
    .pac-container{z-index:10000}
  </style>
</head>
<body>
  <div class="wrap">
    <div class="search">
      <input id="q" placeholder="Search Google Maps" value=${JSON.stringify(label)} autocomplete="off"/>
      <button id="go" type="button">Search</button>
      <button id="me" type="button">My location</button>
    </div>
    <div id="map"></div>
    <div class="bar">
      <p id="hint"></p>
      <p id="addr">${escapeHtml(label) || "Search, tap the map, or drag the pin."}</p>
      <button id="ok" type="button" ${saved ? "" : "disabled"}>Use this location</button>
    </div>
  </div>
  <script>
    function send(payload) {
      var raw = JSON.stringify(payload);
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(raw);
      } else if (window.parent && window.parent !== window) {
        window.parent.postMessage(raw, "*");
      }
    }
    var picked = ${initialPicked};
    var hasSaved = ${saved ? "true" : "false"};
    function setHint(text) {
      document.getElementById("hint").textContent = text || "";
    }
    function setPicked(next) {
      picked = next;
      var addr = document.getElementById("addr");
      var ok = document.getElementById("ok");
      addr.textContent = next ? next.label : "Search, tap the map, or drag the pin.";
      var typed = String(document.getElementById("q").value || "").trim();
      ok.disabled = !(next || typed);
    }
    document.getElementById("q").addEventListener("input", function() {
      var typed = String(document.getElementById("q").value || "").trim();
      document.getElementById("ok").disabled = !(picked || typed);
    });
    document.getElementById("ok").onclick = function() {
      var typed = String(document.getElementById("q").value || "").trim();
      if (typed && (!picked || typed !== picked.label) && typeof window._searchAndConfirm === "function") {
        window._searchAndConfirm(typed);
        return;
      }
      if (picked) send({ t: "ok", label: picked.label, lat: picked.lat, lng: picked.lng });
    };
    window.gm_authFailure = function() {
      send({ t: "maps-error" });
    };
    setTimeout(function() {
      if (!window.google || !window.google.maps) send({ t: "maps-error" });
    }, 8000);
    function initGoogle() {
      try {
        var maps = window.google.maps;
        var start = { lat: ${startLat}, lng: ${startLng} };
        var map = new maps.Map(document.getElementById("map"), {
          center: start, zoom: ${startZoom}, mapTypeControl: false, streetViewControl: false, fullscreenControl: false
        });
        var marker = new maps.Marker({ map: map, position: start, draggable: true, visible: hasSaved });
        var geocoder = new maps.Geocoder();
        function applyPoint(nextLat, nextLng, nextLabel, andConfirm) {
          marker.setVisible(true);
          marker.setPosition({ lat: nextLat, lng: nextLng });
          map.setCenter({ lat: nextLat, lng: nextLng });
          map.setZoom(16);
          if (nextLabel) {
            var nextObj = { label: nextLabel, lat: nextLat, lng: nextLng };
            setPicked(nextObj);
            document.getElementById("q").value = nextLabel;
            if (andConfirm) send({ t: "ok", label: nextObj.label, lat: nextObj.lat, lng: nextObj.lng });
            return;
          }
          geocoder.geocode({ location: { lat: nextLat, lng: nextLng } }, function(results, status) {
            var raw = status === "OK" && results && results[0] && results[0].formatted_address
              ? results[0].formatted_address
              : "";
            var cleaned = raw.replace(/^[A-Z0-9]{4,8}\\+[A-Z0-9]{2,4},?\\s*/i, "").trim();
            var formatted = cleaned || raw || (nextLat.toFixed(5) + ", " + nextLng.toFixed(5));
            var nextObj = { label: formatted, lat: nextLat, lng: nextLng };
            setPicked(nextObj);
            document.getElementById("q").value = formatted;
            if (andConfirm) send({ t: "ok", label: nextObj.label, lat: nextObj.lat, lng: nextObj.lng });
          });
        }
        function searchPlace(andConfirm, overrideQuery) {
          var q = String(overrideQuery != null ? overrideQuery : (document.getElementById("q").value || "")).trim();
          if (!q) return;
          var isPin = /^[0-9]{6}$/.test(q);
          var req = isPin ? { address: q, componentRestrictions: { country: "IN" } } : { address: q };
          geocoder.geocode(req, function(results, status) {
            if (status !== "OK" || !results || !results[0] || !results[0].geometry) {
              setHint("No matching place found.");
              return;
            }
            var top = results[0];
            var loc = top.geometry.location;
            var labelText = top.formatted_address;
            if (isPin && top.types && top.types.indexOf("postal_code") !== -1 && labelText) {
              var cityPart = String(labelText).split(",")[0].trim();
              if (cityPart && cityPart.toLowerCase() !== "unnamed road") {
                geocoder.geocode({ address: labelText.replace(/[0-9]{6},?\\s*/g, "") }, function(r2, s2) {
                  if (s2 === "OK" && r2 && r2[0] && r2[0].geometry && r2[0].types && r2[0].types.indexOf("postal_code") === -1) {
                    var townLoc = r2[0].geometry.location;
                    setHint("");
                    applyPoint(townLoc.lat(), townLoc.lng(), labelText, Boolean(andConfirm));
                    return;
                  }
                  setHint("");
                  applyPoint(loc.lat(), loc.lng(), labelText, Boolean(andConfirm));
                });
                return;
              }
            }
            setHint("");
            applyPoint(loc.lat(), loc.lng(), labelText, Boolean(andConfirm));
          });
        }
        window._searchAndConfirm = function(q) { searchPlace(true, q); };
        function reportGeo(code, text) {
          setHint(text);
          send({ t: "geo", code: code, message: text });
        }
        function requestDeviceLocation() {
          if (!navigator.geolocation) {
            reportGeo(2, "Turn on device location, then tap My location again.");
            return;
          }
          setHint("Finding your current location…");
          send({ t: "geo-wait" });
          function success(pos) {
            setHint("");
            send({ t: "geo-ok" });
            applyPoint(pos.coords.latitude, pos.coords.longitude);
          }
          function fail(err) {
            var code = err && err.code ? err.code : 2;
            if (code === 1) reportGeo(1, "Allow location permission so Cropvibe can detect your current place.");
            else if (code === 3) reportGeo(3, "Could not find you in time. Turn on device location, then tap My location again.");
            else reportGeo(2, "Turn on device location to detect where you are, then tap My location again.");
          }
          navigator.geolocation.getCurrentPosition(success, function(err) {
            if (err && err.code === 1) { fail(err); return; }
            navigator.geolocation.getCurrentPosition(success, fail, { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 });
          }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
        }
        window.requestDeviceLocation = requestDeviceLocation;
        map.addListener("click", function(e) { if (e.latLng) { setHint(""); applyPoint(e.latLng.lat(), e.latLng.lng()); } });
        marker.addListener("dragend", function() {
          var p = marker.getPosition();
          if (p) applyPoint(p.lat(), p.lng());
        });
        try {
          var autocomplete = new maps.places.Autocomplete(document.getElementById("q"), {
            fields: ["formatted_address", "geometry", "name", "types"]
          });
          autocomplete.addListener("place_changed", function() {
            var place = autocomplete.getPlace();
            if (!place || !place.geometry || !place.geometry.location) return;
            var loc = place.geometry.location;
            var placeLabel = place.formatted_address || place.name || "";
            var isPostal = place.types && place.types.indexOf("postal_code") !== -1;
            if (isPostal && placeLabel) {
              var townQuery = String(placeLabel).replace(/[0-9]{6},?\\s*/g, "").trim();
              if (townQuery) {
                geocoder.geocode({ address: townQuery }, function(r2, s2) {
                  if (s2 === "OK" && r2 && r2[0] && r2[0].geometry && r2[0].types && r2[0].types.indexOf("postal_code") === -1) {
                    var townLoc = r2[0].geometry.location;
                    setHint("");
                    applyPoint(townLoc.lat(), townLoc.lng(), placeLabel);
                    return;
                  }
                  setHint("");
                  applyPoint(loc.lat(), loc.lng(), placeLabel);
                });
                return;
              }
            }
            setHint("");
            applyPoint(loc.lat(), loc.lng(), placeLabel);
          });
        } catch (_placesErr) {}
        document.getElementById("go").onclick = function() { searchPlace(false); };
        document.getElementById("q").addEventListener("keydown", function(e) {
          if (e.key === "Enter") { e.preventDefault(); searchPlace(false); }
        });
        document.getElementById("me").onclick = requestDeviceLocation;
        var pickMode = ${JSON.stringify(mode)};
        var isPlaceholder = picked && picked.label && (/^-?\\d+(\\.\\d+)?,\\s*-?\\d+(\\.\\d+)?$/.test(picked.label) || /^(Finding address|Detecting)/i.test(picked.label));
        if (pickMode === "current") requestDeviceLocation();
        else if (pickMode === "manual") {
          setHint("Search for the place, or drop the pin on the map.");
          if (hasSaved && isPlaceholder) {
            document.getElementById("q").value = "";
            applyPoint(start.lat, start.lng);
          }
          try { document.getElementById("q").focus(); } catch (_e) {}
        } else if (hasSaved) {
          if (isPlaceholder) {
            document.getElementById("q").value = "";
            applyPoint(start.lat, start.lng);
          } else {
            setPicked(picked);
          }
        } else {
          requestDeviceLocation();
        }
      } catch (_err) {
        send({ t: "maps-error" });
      }
    }
  </script>
  <script src="https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places&callback=initGoogle&loading=async" async onerror="send({ t: 'maps-error' })"></script>
</body>
</html>`;
}

function embedSrc(lat: number, lng: number, zoom: number) {
  return `https://maps.google.com/maps?q=${lat},${lng}&z=${zoom}&output=embed`;
}

function buildEmbedPickerHtml(
  label: string,
  lat?: number | null,
  lng?: number | null,
  mode: "auto" | "current" | "manual" = "auto"
) {
  const saved = hasSavedMapCoords(lat, lng);
  const startLat = saved ? Number(lat) : FALLBACK_LAT;
  const startLng = saved ? Number(lng) : FALLBACK_LNG;
  const startZoom = saved ? 16 : 5;
  const initialPicked = saved
    ? JSON.stringify({ label: label || `${startLat}, ${startLng}`, lat: startLat, lng: startLng })
    : "null";

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"/>
  <style>
    html,body{margin:0;height:100%;background:#111;color:#fff;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif}
    .wrap{display:flex;flex-direction:column;height:100%}
    .search{display:flex;gap:8px;padding:10px}
    #q{flex:1;min-width:0;border:1px solid #3a3a3a;background:#1d1d1d;color:#fff;border-radius:10px;padding:10px 12px;font-size:16px}
    #me,#go{border:1px solid #3a3a3a;background:transparent;color:#fff;border-radius:10px;padding:10px;font-weight:700}
    #map{flex:1;min-height:240px;border:0;background:#1a1a1a}
    .bar{padding:10px 12px 16px}
    #hint,#addr{margin:0 0 8px;font-size:15px;line-height:1.35;color:#ffd27a;font-weight:700}
    #addr{color:#c4c4c4;font-weight:500;font-size:13px}
    #ok{width:100%;border:none;background:#c9ff35;color:#111;font-weight:800;border-radius:12px;padding:12px;font-size:15px}
    #ok:disabled{opacity:.45}
  </style>
</head>
<body>
  <div class="wrap">
    <div class="search">
      <input id="q" placeholder="Search Google Maps" value=${JSON.stringify(label)} autocomplete="off"/>
      <button id="go" type="button">Search</button>
      <button id="me" type="button">My location</button>
    </div>
    <iframe id="map" title="Google Map" src="${embedSrc(startLat, startLng, startZoom)}"></iframe>
    <div class="bar">
      <p id="hint"></p>
      <p id="addr">${escapeHtml(label) || "Search or use My location."}</p>
      <button id="ok" type="button" ${saved ? "" : "disabled"}>Use this location</button>
    </div>
  </div>
  <script>
    function send(payload) {
      var raw = JSON.stringify(payload);
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(raw);
      } else if (window.parent && window.parent !== window) {
        window.parent.postMessage(raw, "*");
      }
    }
    var picked = ${initialPicked};
    var hasSaved = ${saved ? "true" : "false"};
    function setHint(text) { document.getElementById("hint").textContent = text || ""; }
    function setPicked(next) {
      picked = next;
      document.getElementById("addr").textContent = next ? next.label : "Search or use My location.";
      document.getElementById("ok").disabled = !next;
    }
    function showPoint(nextLat, nextLng, nextLabel, zoom) {
      document.getElementById("map").src = "https://maps.google.com/maps?q=" + nextLat + "," + nextLng + "&z=" + (zoom || 16) + "&output=embed";
      if (nextLabel) {
        setPicked({ label: nextLabel, lat: nextLat, lng: nextLng });
        document.getElementById("q").value = nextLabel;
        return;
      }
      fetch("https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=" + nextLat + "&lon=" + nextLng, {
        headers: { "Accept": "application/json" }
      }).then(function(r){ return r.json(); }).then(function(data) {
        var formatted = (data && data.display_name) ? data.display_name : nextLat.toFixed(5) + ", " + nextLng.toFixed(5);
        setPicked({ label: formatted, lat: nextLat, lng: nextLng });
        document.getElementById("q").value = formatted;
      }).catch(function() {
        setPicked({ label: nextLat.toFixed(5) + ", " + nextLng.toFixed(5), lat: nextLat, lng: nextLng });
      });
    }
    function reportGeo(code, text) {
      setHint(text);
      send({ t: "geo", code: code, message: text });
    }
    function requestDeviceLocation() {
      if (!navigator.geolocation) {
        reportGeo(2, "Turn on device location, then tap My location again.");
        return;
      }
      setHint("Finding your current location…");
      send({ t: "geo-wait" });
      function success(pos) {
        setHint("");
        send({ t: "geo-ok" });
        showPoint(pos.coords.latitude, pos.coords.longitude);
      }
      function fail(err) {
        var code = err && err.code ? err.code : 2;
        if (code === 1) reportGeo(1, "Allow location permission so Cropvibe can detect your current place.");
        else if (code === 3) reportGeo(3, "Could not find you in time. Turn on device location, then tap My location again.");
        else reportGeo(2, "Turn on device location to detect where you are, then tap My location again.");
      }
      navigator.geolocation.getCurrentPosition(success, function(err) {
        if (err && err.code === 1) { fail(err); return; }
        navigator.geolocation.getCurrentPosition(success, fail, { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 });
      }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
    }
    window.requestDeviceLocation = requestDeviceLocation;
    function searchPlace(andConfirm) {
      var q = String(document.getElementById("q").value || "").trim();
      if (!q) return;
      var query = /^[0-9]{6}$/.test(q) ? q + ", India" : q;
      fetch("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=" + encodeURIComponent(query), {
        headers: { "Accept": "application/json" }
      }).then(function(r){ return r.json(); }).then(function(rows) {
        if (!rows || !rows[0]) { setHint("No matching place found."); return; }
        setHint("");
        var latVal = Number(rows[0].lat);
        var lngVal = Number(rows[0].lon);
        var disp = rows[0].display_name;
        showPoint(latVal, lngVal, disp);
        if (andConfirm) send({ t: "ok", label: disp, lat: latVal, lng: lngVal });
      }).catch(function() { setHint("Search failed. Try another place name."); });
    }
    document.getElementById("q").addEventListener("input", function() {
      var typed = String(document.getElementById("q").value || "").trim();
      document.getElementById("ok").disabled = !(picked || typed);
    });
    document.getElementById("ok").onclick = function() {
      var typed = String(document.getElementById("q").value || "").trim();
      if (typed && (!picked || typed !== picked.label)) {
        searchPlace(true);
        return;
      }
      if (picked) send({ t: "ok", label: picked.label, lat: picked.lat, lng: picked.lng });
    };
    document.getElementById("go").onclick = function() { searchPlace(false); };
    document.getElementById("q").addEventListener("keydown", function(e) {
      if (e.key === "Enter") { e.preventDefault(); searchPlace(false); }
    });
    document.getElementById("me").onclick = requestDeviceLocation;
    var pickMode = ${JSON.stringify(mode)};
    if (pickMode === "current") requestDeviceLocation();
    else if (pickMode === "manual") {
      setHint("Search for the place, or drop the pin on the map.");
      try { document.getElementById("q").focus(); } catch (_e) {}
    } else if (hasSaved) setPicked(picked);
    else requestDeviceLocation();
  </script>
</body>
</html>`;
}

const MAPS_WEBVIEW_ORIGINS = ["https://www.cropvibe.com/", "https://cropvibe.com/"];

function openDeviceLocationSettings() {
  if (Platform.OS === "android") {
    void Linking.sendIntent("android.settings.LOCATION_SOURCE_SETTINGS").catch(() => Linking.openSettings());
    return;
  }
  void Linking.openSettings();
}

export function LocationMapPicker({ open, apiKey, label, lat, lng, mode = "auto", onClose, onSelect }: Props) {
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const webRef = useRef<WebViewType>(null);
  const saved = hasSavedMapCoords(lat, lng);
  const [androidGeoReady, setAndroidGeoReady] = useState(saved || Platform.OS !== "android");
  const [configReady, setConfigReady] = useState(false);
  const [resolvedKey, setResolvedKey] = useState("");
  const [originIndex, setOriginIndex] = useState(0);
  const [useEmbed, setUseEmbed] = useState(false);
  const [geoNotice, setGeoNotice] = useState("");
  const [geoKind, setGeoKind] = useState<"permission" | "services" | "">("");
  const [openedSeed, setOpenedSeed] = useState<{ label: string; lat?: number | null; lng?: number | null; mode: "auto" | "current" | "manual" }>(() => ({
    label,
    lat,
    lng,
    mode
  }));
  const prevOpenRef = useRef(false);
  const latestPropsRef = useRef({ label, lat, lng, mode });
  latestPropsRef.current = { label, lat, lng, mode };

  useEffect(() => {
    const justOpened = !prevOpenRef.current && open;
    prevOpenRef.current = open;
    if (!open) {
      setConfigReady(false);
      setResolvedKey("");
      setOriginIndex(0);
      setUseEmbed(false);
      setAndroidGeoReady(hasSavedMapCoords(latestPropsRef.current.lat, latestPropsRef.current.lng) || Platform.OS !== "android");
      setGeoNotice("");
      setGeoKind("");
      return;
    }
    const seed = justOpened ? latestPropsRef.current : openedSeed;
    if (justOpened) {
      setOpenedSeed(seed);
    }
    let active = true;
    void fetchMapsConfig(token)
      .then((config) => {
        if (!active) return;
        const key = String(config.key || apiKey || "").trim();
        setResolvedKey(key);
        setUseEmbed(!key);
        setConfigReady(true);
      })
      .catch(() => {
        if (!active) return;
        const key = String(apiKey || "").trim();
        setResolvedKey(key);
        setUseEmbed(!key);
        setConfigReady(true);
      });
    if (hasSavedMapCoords(seed.lat, seed.lng) || Platform.OS !== "android") {
      setAndroidGeoReady(true);
    } else {
      setAndroidGeoReady(false);
      void PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION).then((status) => {
        if (!active) return;
        if (status !== PermissionsAndroid.RESULTS.GRANTED) {
          setGeoKind("permission");
          setGeoNotice("Allow location permission so Cropvibe can detect your current place.");
        }
        setAndroidGeoReady(true);
      });
    }
    return () => {
      active = false;
    };
  }, [open, token, apiKey]);

  const html = useMemo(() => {
    if (useEmbed || !resolvedKey) return buildEmbedPickerHtml(openedSeed.label, openedSeed.lat, openedSeed.lng, openedSeed.mode);
    return buildPickerHtml(resolvedKey, openedSeed.label, openedSeed.lat, openedSeed.lng, openedSeed.mode);
  }, [useEmbed, resolvedKey, openedSeed]);

  const baseUrl = MAPS_WEBVIEW_ORIGINS[Math.min(originIndex, MAPS_WEBVIEW_ORIGINS.length - 1)];

  useEffect(() => {
    if (!open || Platform.OS !== "web") return;
    const onMessage = (event: MessageEvent) => {
      try {
        const data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
        if (data?.t === "geo-ok") {
          setGeoNotice("");
          setGeoKind("");
          return;
        }
        if (data?.t === "geo") {
          setGeoNotice(data.message || "Turn on device location, then tap My location again.");
          setGeoKind(data.code === 1 ? "permission" : "services");
          return;
        }
        if (data?.t === "maps-error") {
          if (originIndex < MAPS_WEBVIEW_ORIGINS.length - 1) {
            setOriginIndex((i) => i + 1);
            return;
          }
          setUseEmbed(true);
          return;
        }
        if (data?.t === "ok" && typeof data.label === "string") {
          onSelect({ label: data.label, lat: Number(data.lat), lng: Number(data.lng) });
        }
      } catch {
        // ignore
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [open, onSelect, originIndex]);

  const onWebViewMessage = (raw: string) => {
    try {
      const data = JSON.parse(raw) as { t?: string; label?: string; lat?: number; lng?: number; code?: number; message?: string };
      if (data?.t === "geo-ok" || data?.t === "geo-wait") {
        if (data.t === "geo-ok") {
          setGeoNotice("");
          setGeoKind("");
        }
        return;
      }
      if (data?.t === "geo") {
        setGeoNotice(data.message || "Turn on device location, then tap My location again.");
        setGeoKind(data.code === 1 ? "permission" : "services");
        return;
      }
      if (data?.t === "maps-error") {
        if (originIndex < MAPS_WEBVIEW_ORIGINS.length - 1) {
          setOriginIndex((i) => i + 1);
          return;
        }
        setUseEmbed(true);
        return;
      }
      if (data?.t === "ok" && data.label && Number.isFinite(Number(data.lat)) && Number.isFinite(Number(data.lng))) {
        onSelect({ label: data.label, lat: Number(data.lat), lng: Number(data.lng) });
      }
    } catch {
      // ignore
    }
  };

  const showMap = configReady && androidGeoReady;

  return (
    <Modal visible={open} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.head}>
          <Pressable onPress={onClose} hitSlop={10} style={styles.headBtn}>
            <Ionicons name="close" size={24} color={APP_TEXT} />
          </Pressable>
          <Text style={styles.title}>Select location</Text>
          <View style={styles.headBtn} />
        </View>
        {geoNotice ? (
          <View style={styles.notice}>
            <Text style={styles.noticeText}>{geoNotice}</Text>
            <Pressable
              style={styles.noticeBtn}
              onPress={() => (geoKind === "permission" ? void Linking.openSettings() : openDeviceLocationSettings())}
            >
              <Text style={styles.noticeBtnText}>{geoKind === "permission" ? "Allow permission" : "Turn on location"}</Text>
            </Pressable>
          </View>
        ) : null}
        {!showMap ? (
          <View style={styles.fallback}>
            <Text style={styles.fallbackBody}>Loading Google Maps…</Text>
          </View>
        ) : Platform.OS === "web" ? (
          React.createElement("iframe", {
            title: "Map location picker",
            srcDoc: html,
            style: { flex: 1, width: "100%", border: "none", backgroundColor: APP_BLACK }
          })
        ) : (
          <WebView
            ref={webRef}
            key={`${useEmbed ? "embed" : "js"}-${originIndex}-${resolvedKey ? "k" : "n"}-${mode}`}
            source={{ html, baseUrl }}
            originWhitelist={["*"]}
            javaScriptEnabled
            domStorageEnabled
            geolocationEnabled
            mixedContentMode="always"
            thirdPartyCookiesEnabled
            cacheEnabled={false}
            setSupportMultipleWindows={false}
            userAgent="Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36"
            onLoadEnd={() => {
              if (mode === "manual") return;
              webRef.current?.injectJavaScript("if (window.requestDeviceLocation) window.requestDeviceLocation(); true;");
            }}
            onMessage={(e) => onWebViewMessage(e.nativeEvent.data)}
            style={styles.flex}
          />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: APP_BLACK },
  flex: { flex: 1, backgroundColor: APP_BLACK },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 8,
    paddingVertical: 8
  },
  headBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  title: { color: APP_TEXT, fontSize: 16, fontWeight: "800" },
  notice: { marginHorizontal: 12, marginBottom: 8, backgroundColor: "#3a3218", borderRadius: 12, padding: 12 },
  noticeText: { color: "#ffd27a", fontSize: 14, lineHeight: 20, fontWeight: "700" },
  noticeBtn: { alignSelf: "flex-start", marginTop: 10, backgroundColor: "#c9ff35", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  noticeBtnText: { color: "#111", fontWeight: "800" },
  fallback: { flex: 1, justifyContent: "center", paddingHorizontal: 24 },
  fallbackBody: { color: "#c4c4c4", fontSize: 14, lineHeight: 20, textAlign: "center" }
});
