const crypto = require("crypto");
const { query } = require("./db");

let identityReady = false;

const SUREPASS_PRODUCTION_BASE = "https://kyc-api.surepass.io";
const SUREPASS_HOSTS = [
  "https://kyc-api.surepass.io",
  "https://sandbox.surepass.io",
  "https://kyc-api.surepass.app",
  "https://sandbox.surepass.app"
];
let surepassHostThatWorked = "";

function surepassBase() {
  if (surepassHostThatWorked) return surepassHostThatWorked;
  const configured = String(process.env.SUREPASS_BASE_URL || "").trim().replace(/\/$/, "");
  if (configured === "https://kyc-api.surepass.app") return SUREPASS_PRODUCTION_BASE;
  if (configured) return configured;
  const env = String(process.env.SUREPASS_ENV || "").trim().toLowerCase();
  if (env === "sandbox" || env === "test") return "https://sandbox.surepass.io";
  return SUREPASS_PRODUCTION_BASE;
}

function surepassHostOrder() {
  const hosts = [surepassBase()];
  for (const host of SUREPASS_HOSTS) {
    if (!hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}

function surepassTokenRejected(payload) {
  const message = String(payload?.message || payload?.data?.message || "");
  return /token\(signature\) is invalid/i.test(message);
}

function surepassToken() {
  return String(process.env.SUREPASS_TOKEN || process.env.SUREPASS_API_TOKEN || "").trim();
}

let sandboxTokenCache = { token: "", expiresAt: 0 };

function sandboxEnvValue(name) {
  return String(process.env[name] || "")
    .trim()
    .replace(/^['"]|['"]$/g, "");
}

function sandboxCredentials() {
  return {
    key: sandboxEnvValue("SANDBOX_API_KEY"),
    secret: sandboxEnvValue("SANDBOX_API_SECRET")
  };
}

function sandboxConfigured() {
  const { key, secret } = sandboxCredentials();
  return Boolean(key && secret);
}

function sandboxBase() {
  const { key } = sandboxCredentials();
  if (key.startsWith("key_live_")) return "https://api.sandbox.co.in";
  if (key.startsWith("key_test_")) return "https://test-api.sandbox.co.in";
  const configured = sandboxEnvValue("SANDBOX_API_BASE_URL") || sandboxEnvValue("SANDBOX_BASE_URL");
  if (configured) return configured.replace(/\/$/, "");
  const env = sandboxEnvValue("SANDBOX_ENV").toLowerCase();
  if (env === "production" || env === "prod" || env === "live") return "https://api.sandbox.co.in";
  return "https://test-api.sandbox.co.in";
}

function sandboxRedirectUrl() {
  const configured = String(process.env.SANDBOX_DIGILOCKER_REDIRECT_URL || "").trim();
  if (configured.startsWith("https://")) return configured;
  const origin = String(process.env.API_PUBLIC_ORIGIN || "https://cropvibe-api-production.up.railway.app")
    .trim()
    .replace(/\/$/, "");
  return `${origin}/api/v1/provider/kyc/digilocker/done`;
}

function digioCredentials() {
  return {
    clientId: String(process.env.DIGIO_CLIENT_ID || "").trim(),
    clientSecret: String(process.env.DIGIO_CLIENT_SECRET || "").trim(),
    base: String(process.env.DIGIO_BASE_URL || "https://ext.digio.in:444").trim().replace(/\/$/, "")
  };
}

function activeKycProvider() {
  const forced = String(process.env.KYC_PROVIDER || "").trim().toLowerCase();
  if (forced === "sandbox" || forced === "surepass" || forced === "digio") return forced;
  if (sandboxConfigured()) return "sandbox";
  if (surepassToken()) return "surepass";
  const digio = digioCredentials();
  if (digio.clientId && digio.clientSecret) return "digio";
  return null;
}

function normalizePersonName(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
}

function namesMatch(leftName, rightName) {
  const left = normalizePersonName(leftName);
  const right = normalizePersonName(rightName);
  if (left.length < 3 || right.length < 3) return false;
  if (left === right || left.includes(right) || right.includes(left)) return true;
  const leftTokens = String(leftName || "")
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((token) => token.length > 1);
  const rightTokens = String(rightName || "")
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((token) => token.length > 1);
  if (!leftTokens.length || !rightTokens.length) return false;
  const overlap = leftTokens.filter((token) => rightTokens.includes(token)).length;
  return overlap >= Math.min(2, leftTokens.length, rightTokens.length);
}

function normalizePan(raw) {
  const pan = String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) return null;
  return pan;
}

async function ensureProviderKycIdentity() {
  if (identityReady) return;
  await query(
    `
    CREATE TABLE IF NOT EXISTS provider_kyc_identity (
      user_id INT PRIMARY KEY,
      aadhaar_name TEXT,
      aadhaar_last4 TEXT,
      aadhaar_dob TEXT,
      aadhaar_verified_at TIMESTAMPTZ,
      pan_number TEXT,
      pan_name TEXT,
      pan_matched BOOLEAN NOT NULL DEFAULT false,
      pan_verified_at TIMESTAMPTZ,
      bank_last4 TEXT,
      bank_ifsc TEXT,
      bank_holder_name TEXT,
      bank_matched BOOLEAN NOT NULL DEFAULT false,
      bank_verified_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
  await query(`ALTER TABLE provider_kyc_identity ADD COLUMN IF NOT EXISTS digilocker_status TEXT NOT NULL DEFAULT 'pending'`);
  await query(`ALTER TABLE provider_kyc_identity ADD COLUMN IF NOT EXISTS digilocker_message TEXT`);
  await query(
    `
    CREATE TABLE IF NOT EXISTS provider_kyc_digilocker_sessions (
      id TEXT PRIMARY KEY,
      user_id INT NOT NULL,
      provider TEXT NOT NULL,
      client_id TEXT NOT NULL,
      gateway_token TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL
    )
    `
  );
  identityReady = true;
}

async function surepassFetch(path, { method = "POST", body } = {}) {
  const token = surepassToken();
  if (!token) {
    const error = new Error("Surepass is not configured");
    error.status = 503;
    throw error;
  }
  let last = null;
  for (const host of surepassHostOrder()) {
    let response;
    try {
      response = await fetch(`${host}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(25000)
      });
    } catch {
      continue;
    }
    const payload = await response.json().catch(() => null);
    last = { response, payload, host };
    if (!surepassTokenRejected(payload)) {
      surepassHostThatWorked = host;
      return last;
    }
  }
  if (!last) throw providerError("Surepass did not respond. Try again in a moment.", 504);
  return last;
}

async function surepassRequest(path, body) {
  const { response, payload } = await surepassFetch(path, { method: "POST", body });
  return { response, payload };
}

const SUREPASS_BANK_VERIFICATION_URL = "https://kyc-api.surepass.app/api/v1/bank-verification";

async function surepassBankVerification(body) {
  const token = surepassToken();
  if (!token) {
    throw providerError("Bank verification is not configured. Add SUREPASS_TOKEN for the production Surepass bank API.", 503);
  }
  let response;
  try {
    response = await fetch(SUREPASS_BANK_VERIFICATION_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25000)
    });
  } catch {
    return surepassRequest("/api/v1/bank-verification", body);
  }
  const payload = await response.json().catch(() => null);
  if (surepassTokenRejected(payload)) {
    return surepassRequest("/api/v1/bank-verification", body);
  }
  return { response, payload };
}

async function sandboxAccessToken(forceRefresh = false) {
  if (!forceRefresh && sandboxTokenCache.token && Date.now() < sandboxTokenCache.expiresAt) {
    return sandboxTokenCache.token;
  }
  const { key, secret } = sandboxCredentials();
  if (!key || !secret) {
    throw providerError("DigiLocker is not configured. Add SANDBOX_API_KEY and SANDBOX_API_SECRET on the server.", 503);
  }
  if (key.startsWith("key_live_") && !secret.startsWith("secret_live_")) {
    throw providerError(
      "The live API key needs its live secret. In Sandbox, regenerate the live key, then save both the new key and the new secret on the server.",
      503
    );
  }
  if (key.startsWith("key_test_") && secret.startsWith("secret_live_")) {
    throw providerError("The test API key needs its test secret, not the live secret.", 503);
  }
  let response;
  try {
    response = await fetch(`${sandboxBase()}/authenticate`, {
      method: "POST",
      headers: {
        "x-api-key": key,
        "x-api-secret": secret,
        "x-api-version": "1.0"
      },
      signal: AbortSignal.timeout(25000)
    });
  } catch {
    throw providerError("Sandbox did not respond. Try again in a moment.", 504);
  }
  const payload = await response.json().catch(() => null);
  const token = String(payload?.data?.access_token || "").trim();
  if (!response.ok || !token) {
    const message = String(payload?.message || "");
    if (/bad credentials|unauthorized|invalid api key/i.test(message)) {
      throw providerError(
        "Sandbox rejected this key and secret. Use the live key with the live secret on https://api.sandbox.co.in, then restart the server.",
        503
      );
    }
    throw providerError(message || "Sandbox login failed. Check the API key and secret.", 503);
  }
  sandboxTokenCache = { token, expiresAt: Date.now() + 23 * 60 * 60 * 1000 };
  return token;
}

async function sandboxRequest(path, { method = "GET", body } = {}, retry = true) {
  const { key } = sandboxCredentials();
  const token = await sandboxAccessToken(false);
  let response;
  try {
    response = await fetch(`${sandboxBase()}${path}`, {
      method,
      headers: {
        Authorization: token,
        "x-api-key": key,
        "x-api-version": "1.0",
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(25000)
    });
  } catch {
    throw providerError("Sandbox did not respond. Try again in a moment.", 504);
  }
  if (response.status === 401 && retry) {
    sandboxTokenCache = { token: "", expiresAt: 0 };
    await sandboxAccessToken(true);
    return sandboxRequest(path, { method, body }, false);
  }
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

function sandboxError(payload, fallback) {
  const message = String(payload?.message || "").trim();
  if (/does not match any saved example/i.test(message)) {
    return providerError(
      "The Sandbox test key cannot open a real DigiLocker session. On the server, use the live API key and set SANDBOX_BASE_URL to https://api.sandbox.co.in.",
      422
    );
  }
  return providerError(message || fallback, 422);
}

function aadhaarFromXml(xml) {
  const text = String(xml || "");
  const attr = (name) => {
    const match = text.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]+)"`, "i"))
      || text.match(new RegExp(`\\b${name}\\s*=\\s*'([^']+)'`, "i"));
    return String(match?.[1] || "").trim();
  };
  const name = attr("name");
  const dob = attr("dob");
  const last4 = attr("uid").replace(/\D/g, "").slice(-4);
  if (!name) return null;
  return { name, last4, dob };
}

function surepassUnavailable(payload, response) {
  const status = Number(response?.status || payload?.status_code || 0);
  const message = String(payload?.message || payload?.data?.remarks || "");
  if ([401, 402, 403, 404, 429].includes(status) || status >= 500) return true;
  return /scope|not valid for this api|not enabled|not subscribed|access denied|permission|insufficient|low balance|balance (is )?(low|exhausted)|out of credits?|quota|token\(signature\)|backend (is )?down|service unavailable|try again later/i.test(message);
}

function surepassFailure(payload, fallback, response) {
  const message = String(payload?.message || payload?.data?.remarks || "").trim();
  const error = /scope|not valid for this api/i.test(message)
    ? providerError(
        "Surepass has not enabled this API for the current token. Turn on the required Surepass APIs in the production console, then submit again.",
        422
      )
    : providerError(message || fallback, 422);
  if (surepassUnavailable(payload, response)) error.unavailable = true;
  return error;
}

function digioAuthHeader() {
  const { clientId, clientSecret } = digioCredentials();
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
}

function surepassGatewayUrl(token) {
  const custom = String(process.env.SUREPASS_DIGILOCKER_GATEWAY || "").trim();
  if (custom) {
    const joiner = custom.includes("?") ? "&" : "?";
    return `${custom}${joiner}token=${encodeURIComponent(token)}`;
  }
  const sandbox = surepassBase().includes("sandbox");
  const host = sandbox
    ? "https://sandbox-gateway.surepass.io/digilocker"
    : "https://gateway.surepass.io/digilocker";
  return `${host}?token=${encodeURIComponent(token)}`;
}

function pickAadhaarProfile(payload) {
  const data = payload?.data && typeof payload.data === "object" ? payload.data : payload || {};
  const profile =
    data.aadhaar_xml_data ||
    data.aadhaar_data ||
    data.xml_data ||
    data.aadhaar ||
    data.details ||
    data;
  const name = String(profile.full_name || profile.name || profile.fullName || profile.name_on_card || "").trim();
  const masked = String(profile.masked_aadhaar || profile.aadhaar_number || profile.uid || "");
  const last4 = masked.replace(/\D/g, "").slice(-4);
  const dob = String(profile.dob || profile.date_of_birth || profile.dateOfBirth || "").trim();
  if (!name) return null;
  return { name, last4, dob };
}

function providerError(message, status = 502) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function setDigilockerKycStatus(userId, sessionId, status, message) {
  await ensureProviderKycIdentity();
  await query(
    `
    INSERT INTO provider_kyc_identity (user_id, digilocker_status, digilocker_message, updated_at)
    VALUES ($1, $2, $3, NOW())
    ON CONFLICT (user_id) DO UPDATE SET
      digilocker_status = EXCLUDED.digilocker_status,
      digilocker_message = EXCLUDED.digilocker_message,
      updated_at = NOW()
    `,
    [userId, status, message || null]
  );
  if (sessionId) {
    await query(`UPDATE provider_kyc_digilocker_sessions SET status = $2 WHERE id = $1`, [sessionId, status]);
  }
}

async function pullSurepassDigilockerStatus(clientId) {
  const { response, payload } = await surepassFetch(
    `/api/v1/digilocker/status/${encodeURIComponent(clientId)}`,
    { method: "GET" }
  );
  if (response.status === 404) return { state: "unknown" };
  if (!response.ok) return { state: "pending" };
  const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
  const raw = String(data.status || data.state || "").toLowerCase();
  const failed =
    data.failed === true ||
    raw === "failed" ||
    raw === "failure" ||
    raw === "denied" ||
    raw === "error" ||
    raw === "rejected";
  if (failed) {
    return {
      state: "failed",
      message: String(data.error_description || data.error || data.message || payload?.message || "DigiLocker verification failed.")
    };
  }
  const documentStatus = String(
    data?.documents?.aadhaar?.status || data.aadhaar_status || data.document_status || ""
  ).toLowerCase();
  const completed =
    data.completed === true ||
    data.completed === "true" ||
    data.aadhaar_linked === true ||
    data.success === true;
  const verified =
    completed ||
    ["success", "completed", "verified", "authenticated", "approved", "done"].includes(raw) ||
    ["success", "completed", "verified"].includes(documentStatus);
  if (verified) return { state: "verified" };
  return { state: "pending" };
}

async function startDigilockerSession({ userId, fullName, phone }) {
  const provider = surepassToken() ? "surepass" : activeKycProvider();
  if (!provider || (provider === "sandbox" && !sandboxConfigured())) {
    throw providerError(
      "DigiLocker is not configured. Add SUREPASS_TOKEN for the production Surepass DigiLocker API.",
      503
    );
  }
  await ensureProviderKycIdentity();
  const sessionId = crypto.randomBytes(16).toString("hex");

  if (provider === "sandbox") {
    const phoneDigits = String(phone || "").replace(/\D/g, "").slice(-10);
    const body = {
      "@entity": "in.co.sandbox.kyc.digilocker.session.request",
      flow: "signin",
      redirect_url: sandboxRedirectUrl(),
      doc_types: ["aadhaar"],
      purpose: "Provider registration",
      requestor_name: "CropVibe"
    };
    if (/^[6-9]\d{9}$/.test(phoneDigits)) {
      body.options = { verified_mobile: phoneDigits };
    }
    const { response, payload } = await sandboxRequest("/kyc/digilocker/sessions/init", {
      method: "POST",
      body
    });
    const data = payload?.data || {};
    const clientId = String(data.session_id || "").trim();
    const gatewayUrl = String(data.authorization_url || "").trim();
    if (!response.ok || !clientId || !gatewayUrl.startsWith("https://")) {
      throw sandboxError(payload, "Could not start DigiLocker.");
    }
    await query(
      `
      INSERT INTO provider_kyc_digilocker_sessions (id, user_id, provider, client_id, gateway_token, expires_at)
      VALUES ($1, $2, 'sandbox', $3, '', NOW() + INTERVAL '20 minutes')
      `,
      [sessionId, userId, clientId]
    );
    await setDigilockerKycStatus(userId, sessionId, "pending", "Waiting for DigiLocker sign-in.");
    return { sessionId, provider: "sandbox", gatewayUrl };
  }

  if (provider === "surepass") {
    const redirectUrl = `${sandboxRedirectUrl()}?session=${encodeURIComponent(sessionId)}`;
    const { response, payload } = await surepassRequest("/api/v1/digilocker/initialize", {
      data: {
        signup_flow: true,
        skip_main_screen: false,
        redirect_url: redirectUrl,
        redirection_url: redirectUrl
      }
    });
    const data = payload?.data || {};
    const clientId = String(data.client_id || "").trim();
    const token = String(data.token || "").trim();
    if (!response.ok || !clientId || !token) {
      throw providerError(payload?.message || "Could not start DigiLocker.");
    }
    const gatewayUrl = String(data.url || data.redirect_url || "").trim() || surepassGatewayUrl(token);
    await query(
      `
      INSERT INTO provider_kyc_digilocker_sessions (id, user_id, provider, client_id, gateway_token, expires_at)
      VALUES ($1, $2, 'surepass', $3, $4, NOW() + INTERVAL '20 minutes')
      `,
      [sessionId, userId, clientId, token]
    );
    await setDigilockerKycStatus(userId, sessionId, "pending", "Waiting for DigiLocker sign-in.");
    return { sessionId, provider: "surepass", gatewayUrl };
  }

  const digio = digioCredentials();
  const identifier = String(phone || "").replace(/\D/g, "").slice(-10) || String(userId);
  const response = await fetch(`${digio.base}/client/kyc/v2/request`, {
    method: "POST",
    headers: {
      Authorization: digioAuthHeader(),
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      customer_identifier: identifier,
      customer_name: String(fullName || "Provider").trim() || "Provider",
      template_name: String(process.env.DIGIO_DIGILOCKER_TEMPLATE || "DIGILOCKER").trim(),
      notify_customer: false,
      generate_access_token: true,
      reference_id: sessionId
    })
  });
  const payload = await response.json().catch(() => null);
  const requestId = String(payload?.id || payload?.request_id || "").trim();
  const accessToken = payload?.access_token;
  const tokenId = String(accessToken?.id || accessToken || "").trim();
  if (!response.ok || !requestId || !tokenId) {
    throw providerError(payload?.message || "Could not start DigiLocker.");
  }
  const gatewayHost = String(process.env.DIGIO_GATEWAY_URL || "").trim()
    || (digio.base.includes("ext.digio") ? "https://ext.digio.in" : "https://app.digio.in");
  const gatewayUrl = `${gatewayHost}/#/gateway/login/${encodeURIComponent(requestId)}/${encodeURIComponent(tokenId)}/${encodeURIComponent(identifier)}`;
  await query(
    `
    INSERT INTO provider_kyc_digilocker_sessions (id, user_id, provider, client_id, gateway_token, expires_at)
    VALUES ($1, $2, 'digio', $3, $4, NOW() + INTERVAL '20 minutes')
    `,
    [sessionId, userId, requestId, tokenId]
  );
    await setDigilockerKycStatus(userId, sessionId, "pending", "Waiting for DigiLocker sign-in.");
    return { sessionId, provider: "digio", gatewayUrl };
  }

async function latestDigilockerSession(userId, sessionId) {
  await ensureProviderKycIdentity();
  const rows = await query(
    `
    SELECT id, user_id AS "userId", provider, client_id AS "clientId", gateway_token AS "gatewayToken", status
    FROM provider_kyc_digilocker_sessions
    WHERE user_id = $1
      AND ($2::text = '' OR id = $2)
      AND expires_at > NOW()
    ORDER BY created_at DESC
    LIMIT 1
    `,
    [userId, String(sessionId || "")]
  );
  return rows.rows[0] || null;
}

async function pullSandboxDigilockerStatus(sessionId) {
  const { response, payload } = await sandboxRequest(
    `/kyc/digilocker/sessions/${encodeURIComponent(sessionId)}/status`
  );
  if (!response.ok) {
    if (response.status === 404) {
      return { state: "failed", message: payload?.message || "DigiLocker session was not found." };
    }
    return { state: "pending" };
  }
  const raw = String(payload?.data?.status || "").toLowerCase();
  if (["failed", "failure", "denied", "rejected", "expired", "error"].includes(raw)) {
    return { state: "failed", message: payload?.message || "DigiLocker verification failed." };
  }
  if (["succeeded", "success", "completed", "verified"].includes(raw)) return { state: "verified" };
  return { state: "pending" };
}

async function acceptDigilockerRedirect({ code, state, clientId, sessionId }) {
  await ensureProviderKycIdentity();
  const ourSessionId = String(sessionId || "").trim();
  if (ourSessionId) {
    await query(
      `
      UPDATE provider_kyc_digilocker_sessions
      SET gateway_token = 'returned'
      WHERE id = $1
      `,
      [ourSessionId]
    );
  }
  const surepassClientId = String(clientId || "").trim();
  if (surepassClientId) {
    await query(
      `
      UPDATE provider_kyc_digilocker_sessions
      SET gateway_token = 'returned'
      WHERE client_id = $1
      `,
      [surepassClientId]
    );
  }
  const authCode = String(code || "").trim();
  if (!authCode) return;
  const parts = String(state || "")
    .trim()
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean);
  const sandboxSessionId = parts.find((part) => /^[0-9a-f-]{16,}$/i.test(part) && part.includes("-")) || parts[1] || "";
  if (!sandboxSessionId) return;
  await query(
    `
    UPDATE provider_kyc_digilocker_sessions
    SET gateway_token = 'returned'
    WHERE provider = 'sandbox' AND client_id = $1
    `,
    [sandboxSessionId]
  );
}

function profileDob(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

async function pullSandboxProfile(sessionId) {
  const { response, payload } = await sandboxRequest(
    `/kyc/digilocker/sessions/${encodeURIComponent(sessionId)}/user/profile`
  );
  if (!response.ok) return null;
  const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
  const name = String(data.name || "").trim();
  if (!name) return null;
  return { name, last4: "", dob: profileDob(data.date_of_birth) };
}

async function pullSandboxAadhaar(sessionId) {
  const { response, payload } = await sandboxRequest(
    `/kyc/digilocker/sessions/${encodeURIComponent(sessionId)}/documents/aadhaar`
  );
  if (!response.ok) return null;
  const files = Array.isArray(payload?.data?.files) ? payload.data.files : [];
  const url = String(files[0]?.url || "").trim();
  if (!url.startsWith("https://")) return null;
  let xmlResponse;
  try {
    xmlResponse = await fetch(url, { signal: AbortSignal.timeout(25000) });
  } catch {
    return null;
  }
  if (!xmlResponse.ok) return pullSandboxProfile(sessionId);
  const xml = await xmlResponse.text();
  return aadhaarFromXml(xml) || pullSandboxProfile(sessionId);
}

async function pullSurepassAadhaar(clientId) {
  const posted = await surepassRequest("/api/v1/digilocker/download-aadhaar", { client_id: clientId });
  if (posted.response.ok && posted.payload?.success !== false) {
    return pickAadhaarProfile(posted.payload);
  }
  const { response, payload } = await surepassFetch(
    `/api/v1/digilocker/download-aadhaar/${encodeURIComponent(clientId)}`,
    { method: "GET" }
  );
  if (!response.ok || payload?.success === false) return null;
  return pickAadhaarProfile(payload);
}

async function pullDigioAadhaar(requestId) {
  const digio = digioCredentials();
  const response = await fetch(`${digio.base}/client/kyc/v2/${encodeURIComponent(requestId)}/response`, {
    headers: { Authorization: digioAuthHeader() }
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) return null;
  const status = String(payload?.status || "").toLowerCase();
  if (status && !["approved", "success", "completed", "signed"].includes(status)) return null;
  return pickAadhaarProfile(payload);
}

async function completeDigilockerSession({ userId, sessionId }) {
  const session = await latestDigilockerSession(userId, sessionId);
  if (!session) {
    throw providerError("DigiLocker session expired. Start again.", 400);
  }
  if (session.status === "failed") {
    return { status: "failed", message: "DigiLocker verification failed. Try again." };
  }
  if (session.status === "verified") {
    const saved = await query(
      `
      SELECT aadhaar_name AS name, aadhaar_last4 AS last4, aadhaar_dob AS dob
      FROM provider_kyc_identity
      WHERE user_id = $1 AND digilocker_status = 'verified'
      LIMIT 1
      `,
      [userId]
    );
    const row = saved.rows[0];
    if (row?.name) {
      return {
        status: "verified",
        name: row.name,
        maskedAadhaar: row.last4 ? `XXXX-XXXX-${row.last4}` : "Verified",
        dob: row.dob || ""
      };
    }
  }
  if (session.provider === "sandbox" && session.status !== "verified") {
    const remote = await pullSandboxDigilockerStatus(session.clientId);
    if (remote.state === "failed") {
      await setDigilockerKycStatus(userId, session.id, "failed", remote.message);
      return { status: "failed", message: remote.message };
    }
    if (remote.state !== "verified" && session.gatewayToken !== "returned") {
      return {
        status: "pending",
        message: "DigiLocker has not shared Aadhaar yet. Finish the consent page, then return to this tab."
      };
    }
  }
  if (session.provider === "surepass" && session.status !== "verified") {
    const remote = await pullSurepassDigilockerStatus(session.clientId);
    if (remote.state === "failed") {
      await setDigilockerKycStatus(userId, session.id, "failed", remote.message);
      return { status: "failed", message: remote.message };
    }
    if (remote.state === "pending" && session.gatewayToken !== "returned") {
      return { status: "pending", message: "Waiting for DigiLocker sign-in." };
    }
  }
  const profile =
    session.provider === "sandbox"
      ? await pullSandboxAadhaar(session.clientId)
      : session.provider === "digio"
        ? await pullDigioAadhaar(session.clientId)
        : await pullSurepassAadhaar(session.clientId);
  if (!profile?.name) {
    return { status: "pending", message: "Waiting for DigiLocker sign-in." };
  }
  await query(
    `
    INSERT INTO provider_kyc_identity (
      user_id, aadhaar_name, aadhaar_last4, aadhaar_dob, aadhaar_verified_at,
      pan_matched, bank_matched, digilocker_status, digilocker_message, updated_at
    )
    VALUES ($1, $2, $3, $4, NOW(), false, false, 'verified', NULL, NOW())
    ON CONFLICT (user_id) DO UPDATE SET
      aadhaar_name = EXCLUDED.aadhaar_name,
      aadhaar_last4 = EXCLUDED.aadhaar_last4,
      aadhaar_dob = EXCLUDED.aadhaar_dob,
      aadhaar_verified_at = NOW(),
      pan_number = NULL,
      pan_name = NULL,
      pan_matched = false,
      pan_verified_at = NULL,
      bank_last4 = NULL,
      bank_ifsc = NULL,
      bank_holder_name = NULL,
      bank_matched = false,
      bank_verified_at = NULL,
      digilocker_status = 'verified',
      digilocker_message = NULL,
      updated_at = NOW()
    `,
    [userId, profile.name, profile.last4 || null, profile.dob || null]
  );
  await query(`UPDATE provider_kyc_digilocker_sessions SET status = 'verified' WHERE id = $1`, [session.id]);
  return {
    status: "verified",
    name: profile.name,
    maskedAadhaar: profile.last4 ? `XXXX-XXXX-${profile.last4}` : "Verified",
    dob: profile.dob || ""
  };
}

async function requireAadhaarIdentity(userId) {
  await ensureProviderKycIdentity();
  const rows = await query(
    `
    SELECT aadhaar_name AS "aadhaarName", aadhaar_last4 AS "aadhaarLast4", aadhaar_dob AS "aadhaarDob"
    FROM provider_kyc_identity
    WHERE user_id = $1
      AND aadhaar_verified_at > NOW() - INTERVAL '24 hours'
    LIMIT 1
    `,
    [userId]
  );
  return rows.rows[0] || null;
}

function normalizeDob(raw) {
  const value = String(raw || "").trim();
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = value.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return null;
}

function surepassScopeMiss(response, payload) {
  const message = `${payload?.message || ""} ${payload?.message_code || ""}`;
  return (
    response.status === 404 ||
    response.status === 401 ||
    response.status === 403 ||
    /scope|not valid for this api|invalid token|not found/i.test(message)
  );
}

async function verifyPanNumber({ userId, panNumber, fullName, dob }) {
  const pan = normalizePan(panNumber);
  const holderName = String(fullName || "").trim();
  const isoDob = normalizeDob(dob);
  if (!pan) throw providerError("Enter a valid PAN.", 400);
  if (holderName.length < 3) throw providerError("Enter the full name as on the PAN.", 400);
  if (!isoDob) throw providerError("Enter the date of birth as on the PAN.", 400);
  const identity = await requireAadhaarIdentity(userId);
  if (!identity?.aadhaarName) {
    throw providerError("Verify Aadhaar with DigiLocker before PAN.", 400);
  }
  const provider = activeKycProvider();
  if (!provider || (provider === "sandbox" && !sandboxConfigured())) {
    throw providerError("PAN verification is not configured. Add SANDBOX_API_KEY and SANDBOX_API_SECRET on the server.", 503);
  }

  let panName = holderName;
  let nameMatchedByProvider = null;
  let dobMatchedByProvider = null;
  if (provider === "sandbox") {
    const [year, month, day] = isoDob.split("-");
    const { response, payload } = await sandboxRequest("/kyc/pan/verify", {
      method: "POST",
      body: {
        "@entity": "in.co.sandbox.kyc.pan_verification.request",
        pan,
        name_as_per_pan: holderName,
        date_of_birth: `${day}/${month}/${year}`,
        consent: "Y",
        reason: "Provider onboarding identity check"
      }
    });
    const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
    if (!response.ok || String(data.status || "").toLowerCase() === "invalid") {
      throw providerError(payload?.message || data.remarks || "PAN could not be verified.", 422);
    }
    if (typeof data.name_as_per_pan_match === "boolean") nameMatchedByProvider = data.name_as_per_pan_match;
    if (typeof data.date_of_birth_match === "boolean") dobMatchedByProvider = data.date_of_birth_match;
  } else if (provider === "surepass") {
    const [year, month, day] = isoDob.split("-");
    const body = {
      id_number: pan,
      full_name: holderName,
      name: holderName,
      dob: isoDob,
      date_of_birth: `${day}-${month}-${year}`
    };
    const paths = ["/api/v1/pan/verify", "/api/v1/pan/pan", "/api/v1/pan/pan-comprehensive"];
    let payload = null;
    let response = null;
    for (const path of paths) {
      const result = await surepassRequest(path, body);
      response = result.response;
      payload = result.payload;
      if (!surepassScopeMiss(response, payload)) break;
    }
    const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
    panName = String(data.full_name || data.fullName || data.name || holderName).trim();
    if (typeof data.name_match === "boolean") nameMatchedByProvider = data.name_match;
    if (typeof data.full_name_match === "boolean") nameMatchedByProvider = data.full_name_match;
    if (typeof data.dob_match === "boolean") dobMatchedByProvider = data.dob_match;
    if (typeof data.date_of_birth_match === "boolean") dobMatchedByProvider = data.date_of_birth_match;
    if (!response?.ok || payload?.success === false) {
      throw surepassFailure(payload, "PAN could not be verified.", response);
    }
  } else {
    const digio = digioCredentials();
    const response = await fetch(`${digio.base}/v3/client/kyc/fetch_id_data/PAN`, {
      method: "POST",
      headers: { Authorization: digioAuthHeader(), "Content-Type": "application/json" },
      body: JSON.stringify({ id_no: pan })
    });
    const payload = await response.json().catch(() => null);
    panName = String(payload?.full_name || payload?.name || payload?.data?.full_name || "").trim();
    if (!response.ok || !panName) {
      throw providerError(payload?.message || "PAN could not be verified.");
    }
  }

  const enteredMatchesAadhaar = namesMatch(identity.aadhaarName, holderName);
  const returnedMatchesAadhaar = namesMatch(identity.aadhaarName, panName);
  const matched =
    enteredMatchesAadhaar &&
    returnedMatchesAadhaar &&
    nameMatchedByProvider !== false &&
    dobMatchedByProvider !== false;
  await query(
    `
    UPDATE provider_kyc_identity
    SET pan_number = $2,
        pan_name = $3,
        pan_matched = $4,
        pan_verified_at = NOW(),
        bank_matched = false,
        bank_verified_at = NULL,
        updated_at = NOW()
    WHERE user_id = $1
    `,
    [userId, pan, panName, matched]
  );
  return {
    pan,
    panName,
    aadhaarName: identity.aadhaarName,
    matched
  };
}

async function verifyBankAccount({ userId, accountNumber, ifsc, ifscDetails = true }) {
  const account = String(accountNumber || "").replace(/\D/g, "");
  const code = String(ifsc || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  const includeIfscDetails = ifscDetails !== false;
  if (account.length < 6) throw providerError("Enter a valid account number.", 400);
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(code)) throw providerError("Enter a valid IFSC.", 400);
  await ensureProviderKycIdentity();
  const identityRows = await query(
    `
    SELECT aadhaar_name AS "aadhaarName"
    FROM provider_kyc_identity
    WHERE user_id = $1 AND NULLIF(TRIM(aadhaar_name), '') IS NOT NULL
    LIMIT 1
    `,
    [userId]
  );
  const identity = identityRows.rows[0] || null;
  const provider = surepassToken() ? "surepass" : activeKycProvider();
  if (!provider || (provider === "sandbox" && !sandboxConfigured())) {
    throw providerError("Bank verification is not configured. Add SUREPASS_TOKEN for the production Surepass bank API.", 503);
  }

  let holderName = "";
  let bankName = "";
  let bankBranch = "";
  if (provider === "sandbox") {
    const penniless = await sandboxRequest(
      `/bank/${encodeURIComponent(code)}/accounts/${encodeURIComponent(account)}/penniless-verify`
    );
    let data = penniless.payload?.data && typeof penniless.payload.data === "object" ? penniless.payload.data : {};
    let ok = penniless.response.ok && data.account_exists !== false && String(data.name_at_bank || "").trim();
    if (!ok) {
      const penny = await sandboxRequest(
        `/bank/${encodeURIComponent(code)}/accounts/${encodeURIComponent(account)}/verify`
      );
      data = penny.payload?.data && typeof penny.payload.data === "object" ? penny.payload.data : {};
      if (!penny.response.ok || data.account_exists === false || !String(data.name_at_bank || "").trim()) {
        throw providerError(penny.payload?.message || data.message || "Bank account could not be verified.", 422);
      }
    }
    holderName = String(data.name_at_bank || "").trim();
    if (includeIfscDetails) {
      const branch = await sandboxRequest(`/bank/${encodeURIComponent(code)}`);
      const details = branch.payload?.data && typeof branch.payload.data === "object" ? branch.payload.data : branch.payload || {};
      if (branch.response.ok) {
        bankName = String(details.BANK || details.bank || "").trim();
        bankBranch = String(details.BRANCH || details.branch || "").trim();
      }
    }
  } else if (provider === "surepass") {
    const body = { id_number: account, ifsc: code, ifsc_details: includeIfscDetails };
    const result = await surepassBankVerification(body);
    const data = result?.payload?.data || {};
    const details = data.ifsc_details && typeof data.ifsc_details === "object" ? data.ifsc_details : {};
    holderName = String(
      data.full_name || data.name_at_bank || data.account_holder_name || data.beneficiary_name || data.name || ""
    ).trim();
    bankName = String(details.bank_name || details.bank || data.bank_name || "").trim();
    bankBranch = String(details.branch || details.branch_name || "").trim();
    if (!result?.response?.ok || result?.payload?.success === false || !holderName) {
      if (data.account_exists === false) {
        throw providerError("No account was found for this ID number and IFSC.", 422);
      }
      throw surepassFailure(result?.payload, "Bank account could not be verified.", result?.response);
    }
  } else {
    const digio = digioCredentials();
    const response = await fetch(`${digio.base}/v3/client/kyc/verify/BANK_ACC`, {
      method: "POST",
      headers: { Authorization: digioAuthHeader(), "Content-Type": "application/json" },
      body: JSON.stringify({
        beneficiary_account_no: account,
        beneficiary_ifsc: code
      })
    });
    const payload = await response.json().catch(() => null);
    holderName = String(payload?.beneficiary_name || payload?.name || payload?.data?.beneficiary_name || "").trim();
    if (!response.ok || !holderName) {
      throw providerError(payload?.message || "Bank account could not be verified.");
    }
  }

  const matched = identity?.aadhaarName ? namesMatch(identity.aadhaarName, holderName) : Boolean(holderName);
  await query(
    `
    INSERT INTO provider_kyc_identity (
      user_id, bank_last4, bank_ifsc, bank_holder_name, bank_matched, bank_verified_at, updated_at
    )
    VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
    ON CONFLICT (user_id) DO UPDATE SET
      bank_last4 = EXCLUDED.bank_last4,
      bank_ifsc = EXCLUDED.bank_ifsc,
      bank_holder_name = EXCLUDED.bank_holder_name,
      bank_matched = EXCLUDED.bank_matched,
      bank_verified_at = NOW(),
      updated_at = NOW()
    `,
    [userId, account.slice(-4), code, holderName, matched]
  );
  return {
    holderName,
    aadhaarName: identity?.aadhaarName || "",
    matched,
    ifsc: code,
    bankName,
    bankBranch
  };
}

async function verifyVehicleRc(rcNumber) {
  const idNumber = String(rcNumber || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{4}$/.test(idNumber)) {
    throw providerError("Enter the RC number in the vehicle registration format, such as TS09AB1234.", 400);
  }
  if (!surepassToken()) {
    throw providerError("RC verification is not configured. Add SUREPASS_TOKEN for the production Surepass RC API.", 503);
  }
  const { response, payload } = await surepassRequest("/api/v1/rc/rc-full", { id_number: idNumber });
  const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
  if (!response.ok || payload?.success === false) {
    throw surepassFailure(payload, "Vehicle RC could not be verified.", response);
  }
  return {
    rcNumber: String(data.rc_number || data.rcNumber || idNumber)
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, ""),
    ownerName: String(data.owner_name || data.ownerName || "").trim(),
    vehicleClass: String(data.vehicle_category || data.vehicle_class || data.class || "").trim()
  };
}

function surepassData(payload) {
  return payload?.data && typeof payload.data === "object" ? payload.data : {};
}

async function surepassFirst(paths, body) {
  let last = null;
  for (const path of paths) {
    const result = await surepassRequest(path, body);
    last = result;
    if (result.response.status !== 404) return result;
  }
  return last;
}

function padDatePart(value) {
  return String(value).padStart(2, "0");
}

function validIsoDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!y || m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return "";
  return `${String(y).padStart(4, "0")}-${padDatePart(m)}-${padDatePart(d)}`;
}

function parseIsoDate(value) {
  const text = String(value || "").trim();
  const iso = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (iso) return validIsoDate(iso[1], iso[2], iso[3]);
  const dmy = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) return validIsoDate(dmy[3], dmy[2], dmy[1]);
  return "";
}

function dateIsPast(isoDate) {
  if (!isoDate) return false;
  const today = new Date();
  const stamp = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, "0")}-${String(today.getUTCDate()).padStart(2, "0")}`;
  return isoDate < stamp;
}

function classList(data) {
  const raw = data.vehicle_classes || data.vehicle_class || data.cov_details || data.cov || data.class_of_vehicle || [];
  if (Array.isArray(raw)) {
    return raw
      .map((item) => (typeof item === "string" ? item : item?.cov || item?.class || item?.vehicle_class || ""))
      .map((item) => String(item).trim())
      .filter(Boolean);
  }
  return String(raw || "")
    .split(/[,/|]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function vehicleClassMatches(requested, classes) {
  const want = String(requested || "").trim().toUpperCase();
  if (!want || !classes.length) return true;
  const text = classes.join(" ").toUpperCase();
  const heavy = /HMV|HGV|HPMV|HTV|TRANS|HEAVY|TRAILER/.test(text);
  const light = /LMV|LIGHT/.test(text);
  // An LMV licence covers agricultural tractors in India.
  if (want === "TRACTOR") return light || /TRAC|TRCTOR|\bTR\b|LMVTR/.test(text);
  if (want.includes("HMV") || want === "TRANS" || want.includes("TRAILER")) return heavy;
  if (want === "LMV") return light || heavy;
  return text.includes(want);
}

function dobForSurepass(isoDate) {
  const [year, month, day] = String(isoDate || "").split("-");
  if (!year || !month || !day) return "";
  return `${day}/${month}/${year}`;
}

async function verifyDrivingLicense(dlNumber, dob, vehicleClass) {
  const idNumber = String(dlNumber || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  const birth = parseIsoDate(dob);
  if (idNumber.length < 8) {
    throw providerError("Enter the driving license number.", 400);
  }
  if (!birth) {
    throw providerError("Enter the date of birth on the driving license.", 400);
  }
  if (!surepassToken()) {
    throw providerError("Driving license verification is not configured. Add SUREPASS_TOKEN.", 503);
  }
  const formattedId = String(dlNumber || "")
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/[^A-Z0-9/-]/g, "");
  const attempts = [
    { id_number: idNumber, dob: birth },
    { id_number: idNumber, dob: dobForSurepass(birth) }
  ];
  if (formattedId && formattedId !== idNumber) {
    attempts.push({ id_number: formattedId, dob: birth });
  }
  let result = null;
  for (const body of attempts) {
    result = await surepassFirst(["/api/v1/driving-license/driving-license", "/api/v1/driving-license"], body);
    if (result?.response?.ok && result?.payload?.success !== false) break;
    if (surepassUnavailable(result?.payload, result?.response)) break;
  }
  const data = surepassData(result?.payload);
  if (!result?.response?.ok || result?.payload?.success === false) {
    throw surepassFailure(result?.payload, "Driving license could not be verified. Check the license number and the date of birth printed on it.", result?.response);
  }
  // Surepass reports an unused validity period as 1800-01-01, so keep the latest real date.
  const expiry =
    [data.doe, data.expiry_date, data.valid_till, data.transport_doe, data.non_transport_doe, data.valid_upto]
      .map(parseIsoDate)
      .filter((date) => date && date > "1900-01-01")
      .sort()
      .pop() || "";
  if (expiry && dateIsPast(expiry)) {
    throw providerError("This driving license has expired.", 422);
  }
  const status = String(data.license_status || data.status || data.dl_status || "").trim();
  if (status && /expired|inactive|suspend|cancel|invalid/i.test(status)) {
    throw providerError(`This driving license is ${status}.`, 422);
  }
  const classes = classList(data);
  if (!vehicleClassMatches(vehicleClass, classes)) {
    const shown = classes.length ? ` Found: ${classes.join(", ")}.` : "";
    throw providerError(`This driving license does not include the ${vehicleClass} vehicle class.${shown}`, 422);
  }
  return {
    dlNumber: idNumber,
    holderName: String(data.name || data.full_name || "").trim(),
    expiry: expiry || null,
    vehicleClasses: classes,
    status: String(data.license_status || data.status || "valid").trim()
  };
}

async function verifyGstin(gstin) {
  const idNumber = String(gstin || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(idNumber)) {
    throw providerError("Enter a valid 15-character GSTIN.", 400);
  }
  if (!surepassToken()) {
    throw providerError("GST verification is not configured. Add SUREPASS_TOKEN.", 503);
  }
  const result = await surepassFirst(["/api/v1/corporate/gstin", "/api/v1/gstin/gstin"], { id_number: idNumber });
  const data = surepassData(result?.payload);
  if (!result?.response?.ok || result?.payload?.success === false) {
    throw surepassFailure(result?.payload, "GSTIN could not be verified.", result?.response);
  }
  const status = String(data.gstin_status || data.status || data.sts || "").trim();
  if (status && !/active/i.test(status)) {
    throw providerError("This GSTIN is not active.", 422);
  }
  return {
    gstin: idNumber,
    legalName: String(data.legal_name || data.business_name || data.trade_name || "").trim(),
    status: status || "Active"
  };
}

async function verifyUdyam(udyam) {
  const idNumber = String(udyam || "")
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "");
  if (!/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/.test(idNumber)) {
    throw providerError("Enter the Udyam number as UDYAM-TS-00-0000000.", 400);
  }
  if (!surepassToken()) {
    throw providerError("Udyam verification is not configured. Add SUREPASS_TOKEN.", 503);
  }
  const result = await surepassFirst(
    ["/api/v1/corporate/udyam", "/api/v1/udyam/udyam", "/api/v1/corporate/udyog-aadhaar"],
    { id_number: idNumber }
  );
  const data = surepassData(result?.payload);
  if (!result?.response?.ok || result?.payload?.success === false) {
    throw surepassFailure(result?.payload, "Udyam number could not be verified.", result?.response);
  }
  return {
    udyam: idNumber,
    enterpriseName: String(data.enterprise_name || data.name_of_enterprise || data.name || "").trim(),
    status: String(data.status || "verified").trim()
  };
}

async function verifyFssai(fssai) {
  const idNumber = String(fssai || "").replace(/\D/g, "");
  if (!/^\d{14}$/.test(idNumber)) {
    throw providerError("Enter the 14-digit FSSAI license number.", 400);
  }
  if (!surepassToken()) {
    throw providerError("FSSAI verification is not configured. Add SUREPASS_TOKEN.", 503);
  }
  const result = await surepassFirst(["/api/v1/corporate/fssai", "/api/v1/fssai"], { id_number: idNumber });
  const data = surepassData(result?.payload);
  if (!result?.response?.ok || result?.payload?.success === false) {
    throw surepassFailure(result?.payload, "FSSAI license could not be verified.", result?.response);
  }
  const expiry = parseIsoDate(data.expiry_date || data.valid_upto || data.doe);
  if (expiry && dateIsPast(expiry)) {
    throw providerError("This FSSAI license has expired.", 422);
  }
  return {
    fssai: idNumber,
    companyName: String(data.company_name || data.firm_name || data.name || "").trim(),
    expiry: expiry || null,
    status: String(data.status || "verified").trim()
  };
}

async function getRegistrationIdentity(userId) {
  await ensureProviderKycIdentity();
  const rows = await query(
    `
    SELECT
      aadhaar_name AS "aadhaarName",
      aadhaar_last4 AS "aadhaarLast4",
      pan_number AS "panNumber",
      pan_matched AS "panMatched"
    FROM provider_kyc_identity
    WHERE user_id = $1
      AND aadhaar_verified_at > NOW() - INTERVAL '24 hours'
    LIMIT 1
    `,
    [userId]
  );
  return rows.rows[0] || null;
}

async function getCompletedProviderKycIdentity(userId) {
  await ensureProviderKycIdentity();
  const rows = await query(
    `
    SELECT
      aadhaar_name AS "aadhaarName",
      aadhaar_last4 AS "aadhaarLast4",
      pan_number AS "panNumber",
      pan_name AS "panName",
      bank_holder_name AS "bankHolderName",
      bank_ifsc AS "bankIfsc"
    FROM provider_kyc_identity
    WHERE user_id = $1
      AND aadhaar_verified_at > NOW() - INTERVAL '24 hours'
      AND pan_matched = true
      AND bank_matched = true
      AND bank_verified_at > NOW() - INTERVAL '24 hours'
    LIMIT 1
    `,
    [userId]
  );
  return rows.rows[0] || null;
}

/** Permanent payout bank status (not the 24h KYC registration window). */
async function getProviderBankStatus(userId) {
  await ensureProviderKycIdentity();
  const rows = await query(
    `
    SELECT
      bank_matched AS "bankMatched",
      bank_verified_at AS "bankVerifiedAt",
      bank_last4 AS "bankLast4",
      bank_ifsc AS "bankIfsc",
      bank_holder_name AS "bankHolderName"
    FROM provider_kyc_identity
    WHERE user_id = $1
    LIMIT 1
    `,
    [userId]
  );
  const row = rows.rows[0];
  if (!row?.bankVerifiedAt) {
    return {
      bankVerified: false,
      bankLast4: null,
      bankIfsc: null,
      bankHolderName: null
    };
  }
  return {
    bankVerified: Boolean(row.bankMatched),
    bankLast4: row.bankLast4 || null,
    bankIfsc: row.bankIfsc || null,
    bankHolderName: row.bankHolderName || null
  };
}

module.exports = {
  activeKycProvider,
  namesMatch,
  normalizePan,
  acceptDigilockerRedirect,
  startDigilockerSession,
  completeDigilockerSession,
  verifyPanNumber,
  verifyBankAccount,
  verifyVehicleRc,
  parseIsoDate,
  dateIsPast,
  verifyDrivingLicense,
  verifyGstin,
  verifyUdyam,
  verifyFssai,
  getRegistrationIdentity,
  getCompletedProviderKycIdentity,
  getProviderBankStatus
};
