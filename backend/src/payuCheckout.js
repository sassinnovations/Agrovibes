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
  const modeRaw = String(process.env.PAYU_HASH_MODE || "").trim().toLowerCase();
  // Hosted Checkout (_payment) requires plain lowercase SHA-512 hex (`v1`);
  // PayU rejects JSON {"v1","v2"} on standard _payment form submissions unless json mode is explicitly requested.
  const hashMode = ["dual", "json", "v1v2_json"].includes(modeRaw)
  ? "dual"
  : "v1";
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

/** Always hash/post the same two-decimal amount string (e.g. 600.00). */
function formatPayuAmount(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0.00";
  return n.toFixed(2);
}

/**
 * PayU Hosted Checkout forward hash (SHA-512).
 * Formula: key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||SALT
 */
function generatePayUHash(data, salt) {
  const hashString = [
    data.key,
    data.txnid,
    formatPayuAmount(data.amount),
    data.productinfo,
    data.firstname,
    data.email,
    data.udf1 || "",
    data.udf2 || "",
    data.udf3 || "",
    data.udf4 || "",
    data.udf5 || "",
    "",
    "",
    "",
    "",
    "",
    salt
  ].join("|");

  return crypto.createHash("sha512").update(hashString).digest("hex");
}

/**
 * Returns plain hex, or JSON {"v1","v2"} when dual mode is on.
 * With one dashboard salt, v2 is the same hash as v1. PayU still requires both keys.
 * A separate Salt v2 is used only when PAYU_MERCHANT_SALT_V2 is set.
 */
function requestHash({
  key,
  salt,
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
  const hashString = [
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
    udf5,
    "",
    "",
    "",
    "",
    "",
    salt
  ].join("|");

  return crypto
    .createHash("sha512")
    .update(hashString, "utf8")
    .digest("hex");
}

function responseHash({ salt, status, key, txnid, amount, productinfo, firstname, email, additionalCharges }) {
  const body = `${salt}|${status}|||||||||||${email}|${firstname}|${productinfo}|${formatPayuAmount(amount)}|${txnid}|${key}`;
  const charges = String(additionalCharges || "").trim();
  const value = charges ? `${charges}|${body}` : body;
  return crypto.createHash("sha512").update(value).digest("hex");
}

function responseHashMatches(received, params) {
  const raw = String(received || "").trim();
  if (!raw) return false;
  const expected = responseHash(params);
  if (expected === raw) return true;
  if (params.saltV2) {
    const expectedV2 = responseHash({ ...params, salt: params.saltV2 });
    if (expectedV2 === raw) return true;
  }
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw);
      const okV1 = parsed.v1 === expected;
      const okV2 = params.saltV2 ? parsed.v2 === responseHash({ ...params, salt: params.saltV2 }) : false;
      return okV1 || okV2 || parsed.v1 === expected || parsed.v2 === expected;
    } catch {
      return false;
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
  if (config.salt.includes("*")) {
    return "PAYU_MERCHANT_SALT contains '*' characters (a masked value). Click Show / Copy Salt in PayU Dashboard → Developers → API Keys and paste the unmasked 32-character Salt.";
  }
  if (config.saltLen !== 32 && config.saltLen !== 64) {
    return `PAYU_MERCHANT_SALT length is ${config.saltLen}; PayU Salt (v1) must be exactly 32 characters. Use Copy Salt from PayU Dashboard → Developers → API Keys.`;
  }
  if (config.hashMode === "dual" && config.saltV2 && config.saltV2.includes("*")) {
    return "PAYU_MERCHANT_SALT_V2 contains '*' characters (a masked value). Paste the unmasked Salt or leave PAYU_MERCHANT_SALT_V2 empty.";
  }
  if (config.hashMode === "dual" && config.saltV2 && config.saltV2Len !== 32 && config.saltV2Len !== 64) {
    return `PAYU_MERCHANT_SALT_V2 length is ${config.saltV2Len}; expected 32 characters.`;
  }
  return null;
}

module.exports = {
  payuConfig,
  generatePayUHash,
  requestHash,
  responseHash,
  responseHashMatches,
  formatPayuAmount,
  cleanText,
  payuMethod,
  assertPayuSecrets
};
