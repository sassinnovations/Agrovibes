"use strict";

const crypto = require("crypto");
const { query } = require("./db");
const providerKycIdentity = require("./providerKycIdentity");
const { requirementsFor, missingProofs, earliestExpiry } = require("./listingProofCatalog");

const MAX_PROOF_BYTES = 4 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

let tablesReady = false;

function proofError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function mimeFromName(mimeType, filename) {
  const mime = String(mimeType || "").toLowerCase();
  if (ALLOWED_MIME.has(mime)) return mime;
  const name = String(filename || "").toLowerCase();
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".pdf")) return "application/pdf";
  if (/\.jpe?g$/.test(name)) return "image/jpeg";
  return "";
}

async function ensureListingProofTables() {
  if (tablesReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS listing_proof_files (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL,
      mime_type TEXT NOT NULL,
      filename TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      content BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS listing_proof_packets (
      id SERIAL PRIMARY KEY,
      listing_id INTEGER NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      category_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_review',
      answers JSONB NOT NULL DEFAULT '{}'::jsonb,
      checks JSONB NOT NULL DEFAULT '[]'::jsonb,
      admin_note TEXT,
      earliest_expiry DATE,
      expiry_reminded_at TIMESTAMPTZ,
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query(`CREATE INDEX IF NOT EXISTS listing_proof_packets_status_idx ON listing_proof_packets (status, created_at DESC)`);
  tablesReady = true;
}

async function approvedKyc(userId) {
  const result = await query(
    `SELECT id FROM provider_kyc_submissions WHERE user_id = $1 AND status = 'approved' LIMIT 1`,
    [userId]
  );
  return Boolean(result.rows[0]);
}

async function saveProofFile(userId, file) {
  if (!file?.buffer?.length) throw proofError("Choose a photo or PDF to upload.");
  if (file.buffer.length > MAX_PROOF_BYTES) throw proofError("Each proof file must be 4 MB or smaller.");
  const mime = mimeFromName(file.mimetype, file.originalname);
  if (!mime) throw proofError("Upload a JPG, PNG, WEBP, or PDF.");
  await ensureListingProofTables();
  const inserted = await query(
    `
    INSERT INTO listing_proof_files (user_id, mime_type, filename, byte_size, content)
    VALUES ($1, $2, $3, $4, $5)
    RETURNING id, mime_type AS "mimeType", filename, byte_size AS "byteSize"
    `,
    [userId, mime, String(file.originalname || "proof").slice(0, 120), file.buffer.length, file.buffer]
  );
  return inserted.rows[0];
}

async function readProofFile(fileId) {
  await ensureListingProofTables();
  const result = await query(
    `
    SELECT id, user_id AS "userId", mime_type AS "mimeType", filename, content
    FROM listing_proof_files
    WHERE id = $1
    LIMIT 1
    `,
    [fileId]
  );
  return result.rows[0] || null;
}

function proofContentHash(content) {
  return crypto.createHash("sha256").update(Buffer.from(content || [])).digest("hex");
}

async function assertOwnedFiles(userId, requirements, files) {
  const ids = [];
  const loaded = [];
  for (const item of requirements.items) {
    if (item.kind !== "file") continue;
    const id = Number(files?.[item.id]);
    if (!id) continue;
    ids.push(id);
    const file = await readProofFile(id);
    if (!file || Number(file.userId) !== Number(userId)) {
      throw proofError(`Upload ${item.label} again.`);
    }
    if (item.accept === "image" && file.mimeType === "application/pdf") {
      throw proofError(`${item.label} must be a photo.`);
    }
    if (item.accept === "document" && !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.mimeType)) {
      throw proofError(`${item.label} must be a PDF or a clear photo of that document.`);
    }
    loaded.push({ item, file, hash: proofContentHash(file.content) });
  }
  const photoHashes = new Set(loaded.filter((row) => row.item.accept === "image").map((row) => row.hash));
  for (const row of loaded) {
    if (row.item.accept === "document" && photoHashes.has(row.hash)) {
      throw proofError(`${row.item.label} must be the document itself, not the equipment or listing photo.`);
    }
  }
  return ids;
}

async function runInstantChecks(requirements, fields) {
  const checks = [];
  for (const item of requirements.items) {
    if (!item.verify) continue;
    const value = String(fields?.[item.id] || "").trim();
    if (!value) {
      if (item.required) throw proofError(`Enter ${item.label}.`);
      continue;
    }
    if (item.verify === "rc") {
      const verified = await providerKycIdentity.verifyVehicleRc(value);
      checks.push({ id: item.id, kind: "rc", status: "verified", summary: { rcNumber: verified.rcNumber, vehicleClass: verified.vehicleClass || "" } });
    } else if (item.verify === "dl") {
      const dobField = requirements.items.find((row) => row.id === "operator_dl_dob" || row.id === "dl_dob");
      const verified = await providerKycIdentity.verifyDrivingLicense(
        value,
        fields?.[dobField?.id || "dl_dob"],
        fields?.vehicle_class
      );
      if (verified.expiry && fields) {
        const expiryField = requirements.items.find((row) => row.id === "operator_dl_expiry" || row.id === "dl_expiry");
        if (expiryField && !fields[expiryField.id]) fields[expiryField.id] = verified.expiry;
      }
      checks.push({
        id: item.id,
        kind: "dl",
        status: "verified",
        summary: { holderName: verified.holderName, expiry: verified.expiry, vehicleClasses: verified.vehicleClasses }
      });
    } else if (item.verify === "gstin") {
      const verified = await providerKycIdentity.verifyGstin(value);
      checks.push({ id: item.id, kind: "gstin", status: "verified", summary: { legalName: verified.legalName, status: verified.status } });
    } else if (item.verify === "udyam") {
      const verified = await providerKycIdentity.verifyUdyam(value);
      checks.push({ id: item.id, kind: "udyam", status: "verified", summary: { enterpriseName: verified.enterpriseName, status: verified.status } });
    } else if (item.verify === "fssai") {
      const verified = await providerKycIdentity.verifyFssai(value);
      checks.push({ id: item.id, kind: "fssai", status: "verified", summary: { companyName: verified.companyName, expiry: verified.expiry } });
    }
  }
  return checks;
}

async function prepareProofPacket({ userId, category, channel, title, proofs }) {
  const requirements = requirementsFor(category, channel, title);
  const fields = proofs?.fields && typeof proofs.fields === "object" ? { ...proofs.fields } : {};
  const files = proofs?.files && typeof proofs.files === "object" ? proofs.files : {};
  if (requirements.items.some((item) => item.kind === "kyc" && item.required)) {
    if (!(await approvedKyc(userId))) {
      throw proofError("Admin must approve your provider KYC before this listing can be submitted.", 403);
    }
    fields.kyc_id = "verified";
  }
  const missing = missingProofs(requirements, fields, files);
  if (missing.length) {
    throw proofError(`Add the required proofs: ${missing.join(", ")}.`);
  }
  await assertOwnedFiles(userId, requirements, files);
  const checks = await runInstantChecks(requirements, fields);
  const answers = {};
  for (const item of requirements.items) {
    if (item.kind === "file") {
      const fileId = Number(files[item.id]);
      if (fileId) answers[item.id] = { fileId };
      continue;
    }
    const value = String(fields[item.id] || "").trim().slice(0, 500);
    if (value) answers[item.id] = { value };
  }
  return {
    requirements,
    answers,
    checks,
    earliestExpiry: earliestExpiry(requirements, fields),
    rcNumber: String(fields.rc_number || "").toUpperCase().replace(/[^A-Z0-9]/g, "") || null
  };
}

async function saveProofPacket(listingId, userId, packet) {
  await ensureListingProofTables();
  await query(
    `
    INSERT INTO listing_proof_packets (
      listing_id, user_id, category_key, status, answers, checks, earliest_expiry, admin_note, reviewed_at, updated_at
    )
    VALUES ($1, $2, $3, 'pending_review', $4::jsonb, $5::jsonb, $6, NULL, NULL, NOW())
    ON CONFLICT (listing_id) DO UPDATE SET
      category_key = EXCLUDED.category_key,
      status = 'pending_review',
      answers = EXCLUDED.answers,
      checks = EXCLUDED.checks,
      earliest_expiry = EXCLUDED.earliest_expiry,
      admin_note = NULL,
      reviewed_at = NULL,
      updated_at = NOW()
    `,
    [
      listingId,
      userId,
      packet.requirements.key,
      JSON.stringify(packet.answers),
      JSON.stringify(packet.checks),
      packet.earliestExpiry
    ]
  );
}

function publicAnswers(requirements, answers, includeValues) {
  return requirements.items
    .map((item) => {
      const saved = answers?.[item.id];
      if (!saved) return null;
      if (item.kind === "file") {
        return { id: item.id, label: item.label, kind: "file", fileId: saved.fileId, mimeType: saved.mimeType || null };
      }
      const value = String(saved.value || "");
      const sensitive = item.verify || item.id.includes("number") || item.id === "survey_no" || item.id === "owner_name";
      return {
        id: item.id,
        label: item.label,
        kind: item.kind,
        value: includeValues || !sensitive ? value : value ? `Saved · ending ${value.slice(-4)}` : ""
      };
    })
    .filter(Boolean);
}

async function packetForListing(listingId, { includeValues = false } = {}) {
  await ensureListingProofTables();
  const result = await query(
    `
    SELECT listing_id AS "listingId", user_id AS "userId", category_key AS "categoryKey", status,
           answers, checks, admin_note AS "adminNote", earliest_expiry AS "earliestExpiry",
           reviewed_at AS "reviewedAt"
    FROM listing_proof_packets
    WHERE listing_id = $1
    LIMIT 1
    `,
    [listingId]
  );
  const row = result.rows[0];
  if (!row) return null;
  const requirements = requirementsFor(row.categoryKey, "", "");
  const answers = row.answers && typeof row.answers === "object" ? row.answers : {};
  const fileIds = Object.values(answers)
    .map((item) => Number(item?.fileId))
    .filter((id) => id > 0);
  if (fileIds.length) {
    const files = await query(
      `SELECT id, mime_type AS "mimeType" FROM listing_proof_files WHERE id = ANY($1::int[])`,
      [fileIds]
    );
    const mimeById = new Map(files.rows.map((file) => [Number(file.id), file.mimeType]));
    for (const saved of Object.values(answers)) {
      if (saved?.fileId) saved.mimeType = mimeById.get(Number(saved.fileId)) || null;
    }
  }
  return {
    listingId: row.listingId,
    categoryKey: row.categoryKey,
    status: row.status,
    adminNote: row.adminNote || "",
    earliestExpiry: row.earliestExpiry,
    verified: row.status === "verified",
    checks: includeValues ? row.checks || [] : (row.checks || []).map((check) => ({ id: check.id, kind: check.kind, status: check.status })),
    items: publicAnswers(requirements, answers, includeValues)
  };
}

async function markPacketVerified(listingId) {
  await ensureListingProofTables();
  await query(
    `
    UPDATE listing_proof_packets
    SET status = 'verified', reviewed_at = NOW(), updated_at = NOW()
    WHERE listing_id = $1
    `,
    [listingId]
  );
}

async function requestClearerProof(listingId, note) {
  await ensureListingProofTables();
  const updated = await query(
    `
    UPDATE listing_proof_packets
    SET status = 'clearer_photo', admin_note = $2, reviewed_at = NOW(), updated_at = NOW()
    WHERE listing_id = $1
    RETURNING user_id AS "userId"
    `,
    [listingId, String(note || "").trim().slice(0, 500)]
  );
  return updated.rows[0] || null;
}

async function packetStatus(listingId) {
  await ensureListingProofTables();
  const result = await query(`SELECT status FROM listing_proof_packets WHERE listing_id = $1 LIMIT 1`, [listingId]);
  return result.rows[0]?.status || null;
}

async function pauseExpiredListings(notify) {
  await ensureListingProofTables();
  await query(`
    CREATE TABLE IF NOT EXISTS provider_listings (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Equipment',
      channel TEXT NOT NULL DEFAULT 'Rental',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      reviewed_at TIMESTAMPTZ
    )
  `);
  const expired = await query(
    `
    UPDATE provider_listings
    SET status = 'paused'
    WHERE lower(COALESCE(status, '')) = 'approved'
      AND id IN (
        SELECT listing_id
        FROM listing_proof_packets
        WHERE earliest_expiry IS NOT NULL
          AND earliest_expiry < CURRENT_DATE
      )
    RETURNING id, user_id AS "userId", title
    `
  );
  if (typeof notify === "function") {
    for (const row of expired.rows) {
      notify(row.userId, "Listing paused", `${row.title} was paused because a required proof expired.`, "listing_proof_expired");
    }
  }
  const soon = await query(
    `
    SELECT p.listing_id AS "listingId", p.user_id AS "userId", l.title, p.earliest_expiry AS "earliestExpiry"
    FROM listing_proof_packets p
    JOIN provider_listings l ON l.id = p.listing_id
    WHERE p.earliest_expiry IS NOT NULL
      AND p.earliest_expiry >= CURRENT_DATE
      AND p.earliest_expiry <= CURRENT_DATE + INTERVAL '15 days'
      AND p.expiry_reminded_at IS NULL
      AND lower(COALESCE(l.status, '')) = 'approved'
    `
  );
  if (typeof notify === "function") {
    for (const row of soon.rows) {
      notify(
        row.userId,
        "Proof expiring soon",
        `${row.title} has a proof that expires on ${String(row.earliestExpiry).slice(0, 10)}.`,
        "listing_proof_expiring"
      );
      await query(`UPDATE listing_proof_packets SET expiry_reminded_at = NOW() WHERE listing_id = $1`, [row.listingId]);
    }
  }
  return expired.rows.length;
}

function startListingProofSweep(notify) {
  const run = () => {
    pauseExpiredListings(notify).catch((error) => {
      console.warn("[listing-proofs] expiry sweep failed:", error?.message || error);
    });
  };
  run();
  return setInterval(run, 6 * 60 * 60 * 1000);
}

module.exports = {
  MAX_PROOF_BYTES,
  ensureListingProofTables,
  saveProofFile,
  readProofFile,
  prepareProofPacket,
  saveProofPacket,
  packetForListing,
  markPacketVerified,
  requestClearerProof,
  packetStatus,
  pauseExpiredListings,
  startListingProofSweep,
  requirementsFor
};
