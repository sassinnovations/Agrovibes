const crypto = require("crypto");

const METHODS = {
  upi: { pg: "UPI", enforce: "upi" },
  card: { pg: "CC", enforce: "creditcard|debitcard" },
  netbanking: { pg: "NB", enforce: "netbanking" },
  wallet: { pg: "CASH", enforce: "cashcard" }
};

function payuConfig() {
  const key = String(process.env.PAYU_MERCHANT_KEY || "").trim();
  const salt = String(process.env.PAYU_MERCHANT_SALT || "").trim();
  const live = String(process.env.PAYU_MODE || "test").trim().toLowerCase() === "live";
  return {
    key,
    salt,
    live,
    action: live ? "https://secure.payu.in/_payment" : "https://test.payu.in/_payment"
  };
}

function sha512(value) {
  return crypto.createHash("sha512").update(value).digest("hex");
}

function requestHash({ key, salt, txnid, amount, productinfo, firstname, email }) {
  return sha512(`${key}|${txnid}|${amount}|${productinfo}|${firstname}|${email}|||||||||||${salt}`);
}

function responseHash({ salt, status, key, txnid, amount, productinfo, firstname, email, additionalCharges }) {
  const body = `${salt}|${status}|||||||||||${email}|${firstname}|${productinfo}|${amount}|${txnid}|${key}`;
  const charges = String(additionalCharges || "").trim();
  return sha512(charges ? `${charges}|${body}` : body);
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
  responseHash,
  cleanText,
  payuMethod
};
