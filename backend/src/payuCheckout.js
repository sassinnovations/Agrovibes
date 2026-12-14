const crypto = require("crypto");

const METHODS = {
  upi: { pg: "UPI", enforce: "upi" },
  card: { pg: "CC", enforce: "creditcard|debitcard" },
  netbanking: { pg: "NB", enforce: "netbanking" },
  wallet: { pg: "CASH", enforce: "cashcard" }
};

/** Strip whitespace, quotes, and non-printable chars from Railway/env values. */
function envSecret(name) {
  return String(process.env[name] || "")
    .trim()
    .replace(/^['"]+|['"]+$/g, "")
    .replace(/[^\x20-\x7E]/g, "");
}

function payuConfig() {
  const key = envSecret("PAYU_MERCHANT_KEY");
  const salt = envSecret("PAYU_MERCHANT_SALT");
  const saltV2 = envSecret("PAYU_MERCHANT_SALT_V2");
  const live = String(process.env.PAYU_MODE || "test").trim().toLowerCase() === "live";
  const hashModeRaw = String(process.env.PAYU_HASH_MODE || "").trim().toLowerCase();
  // Hosted checkout expects a plain sha512 hex hash (Salt v1).
  // Dual JSON {"v1","v2"} only when explicitly requested or Salt v2 is configured.
  const hashMode =
    hashModeRaw === "dual" || hashModeRaw === "v2" || (!hashModeRaw && saltV2) ? "dual" : "v1";
  return {
    key,
    salt,
    saltV2,
    hashMode,
    live,
    action: live ? "https://secure.payu.in/_payment" : "https://test.payu.in/_payment",
    saltLen: salt.length,
    saltV2Len: saltV2.length
  };
}

function sha512(value) {
  return crypto.createHash("sha512").update(String(value), "utf8").digest("hex");
}

function hmacSha256(value, secret) {
  return crypto.createHmac("sha256", String(secret)).update(String(value), "utf8").digest("hex");
}

/** Always hash/post the same two-decimal amount string. */
function formatPayuAmount(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0.00";
  return n.toFixed(2);
}

/**
 * Exact PayU forward string without salt.
 * Docs: key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||
 * → 11 pipes after email, then salt is concatenated with no extra pipe.
 */
function requestHashSequence({
  key,
  txnid,
  amount,
  productinfo,
  firstname,
  email,
  udf1 = "",
  udf2 = "",
  udf3 = "",
  udf4 = "",
  udf5 = ""
}) {
  const amt = formatPayuAmount(amount);
  // Keep this as an explicit template so the pipe count cannot drift.
  return `${key}|${txnid}|${amt}|${productinfo}|${firstname}|${email}|${udf1 || ""}|${udf2 || ""}|${udf3 || ""}|${udf4 || ""}|${udf5 || ""}||||||`;
}

/**
 * Returns the `hash` form value.
 * - v1: lowercase sha512 hex
 * - dual: JSON {"v1","v2"} — v1 = sha512(seq+salt32), v2 = HMAC-SHA256(seq, saltV2||salt32)
 */
function requestHash({
  key,
  salt,
  saltV2,
  hashMode,
  txnid,
  amount,
  productinfo,
  firstname,
  email,
  udf1,
  udf2,
  udf3,
  udf4,
  udf5
}) {
  const sequence = requestHashSequence({
    key,
    txnid,
    amount,
    productinfo,
    firstname,
    email,
    udf1,
    udf2,
    udf3,
    udf4,
    udf5
  });
  const v1 = sha512(`${sequence}${salt}`);
  if (hashMode === "dual") {
    const v2Secret = saltV2 || salt;
    const v2 = hmacSha256(sequence, v2Secret);
    return JSON.stringify({ v1, v2 });
  }
  return v1;
}

function responseHash({ salt, status, key, txnid, amount, productinfo, firstname, email, additionalCharges }) {
  const body = `${salt}|${status}|||||||||||${email}|${firstname}|${productinfo}|${formatPayuAmount(amount)}|${txnid}|${key}`;
  const charges = String(additionalCharges || "").trim();
  return sha512(charges ? `${charges}|${body}` : body);
}

function responseHashMatches(received, params) {
  const raw = String(received || "").trim();
  if (!raw) return false;
  const salts = [params.salt, params.saltV2].filter(Boolean);
  for (const salt of salts) {
    const expected = responseHash({ ...params, salt });
    if (expected === raw) return true;
  }
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw);
      for (const salt of salts) {
        const expected = responseHash({ ...params, salt });
        if (parsed.v1 === expected || parsed.v2 === expected) return true;
      }
    } catch {
      /* ignore */
    }
  }
  return false;
}

function cleanText(value, max) {
  return String(value || "")
    .replace(/[|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function payuMethod(id) {
  return METHODS[String(id || "").trim().toLowerCase()] || null;
}

function assertPayuSecrets(config) {
  if (!config.key || !config.salt) {
    return "PayU is not configured. Set PAYU_MERCHANT_KEY and PAYU_MERCHANT_SALT.";
  }
  if (config.saltLen !== 32 && config.saltLen !== 64) {
    return `PAYU_MERCHANT_SALT length is ${config.saltLen}; PayU Salt (v1) must be exactly 32 characters. Copy it again from PayU Dashboard → Developer → API Details (no quotes/spaces).`;
  }
  return null;
}

module.exports = {
  payuConfig,
  requestHash,
  requestHashSequence,
  responseHash,
  responseHashMatches,
  formatPayuAmount,
  cleanText,
  payuMethod,
  assertPayuSecrets
};
