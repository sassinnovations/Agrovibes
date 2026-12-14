const crypto = require("crypto");

const METHODS = {
  upi: { pg: "UPI", enforce: "upi" },
  card: { pg: "CC", enforce: "creditcard|debitcard" },
  netbanking: { pg: "NB", enforce: "netbanking" },
  wallet: { pg: "CASH", enforce: "cashcard" }
};

/** Strip whitespace and accidental wrapping quotes from Railway/env values. */
function envSecret(name) {
  return String(process.env[name] || "")
    .trim()
    .replace(/^['"]+|['"]+$/g, "");
}

function payuConfig() {
  const key = envSecret("PAYU_MERCHANT_KEY");
  const salt = envSecret("PAYU_MERCHANT_SALT");
  const saltV2 = envSecret("PAYU_MERCHANT_SALT_V2");
  const live = String(process.env.PAYU_MODE || "test").trim().toLowerCase() === "live";
  const hashModeRaw = String(process.env.PAYU_HASH_MODE || "").trim().toLowerCase();
  const hashMode =
    hashModeRaw === "dual" || hashModeRaw === "v2" || (!hashModeRaw && saltV2) ? "dual" : "v1";
  return {
    key,
    salt,
    saltV2,
    hashMode,
    live,
    action: live ? "https://secure.payu.in/_payment" : "https://test.payu.in/_payment"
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
 * PayU forward hash string without salt.
 * Must be exactly: key|txnid|amount|productinfo|firstname|email|||||||||||
 * (11 pipes after email = udf1–udf5 plus 5 trailing empty slots).
 */
function requestHashSequence({ key, txnid, amount, productinfo, firstname, email, udf1, udf2, udf3, udf4, udf5 }) {
  // 11 slots after email → 11 pipes, then salt is concatenated (no extra pipe).
  return [
    key,
    txnid,
    formatPayuAmount(amount),
    productinfo,
    firstname,
    email,
    udf1 || "",
    udf2 || "",
    udf3 || "",
    udf4 || "",
    udf5 || "",
    "",
    "",
    "",
    "",
    "",
    ""
  ].join("|");
}

/**
 * Returns the `hash` form value.
 * - v1: lowercase sha512 hex — sha512(sequence + SALT) with no extra pipe before salt
 * - dual: JSON {"v1","v2"} when the merchant account expects both salts
 */
function requestHash({ key, salt, saltV2, hashMode, txnid, amount, productinfo, firstname, email, udf1, udf2, udf3, udf4, udf5 }) {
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
  // Classic formula ends with ||||||||||SALT (sequence already ends with the empty slots).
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
  // Dual JSON response (rare on callbacks, but accept if present)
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

module.exports = {
  payuConfig,
  requestHash,
  requestHashSequence,
  responseHash,
  responseHashMatches,
  formatPayuAmount,
  cleanText,
  payuMethod
};
