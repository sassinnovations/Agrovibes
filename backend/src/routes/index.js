const express = require("express");
const { pool, query } = require("../db");
const {
  isRedisConfigured,
  cachePing,
  cacheGetJson,
  cacheSetJson,
  cacheDel,
  cacheIncr,
  cacheGenString
} = require("../cache");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const { AccessToken, RoomServiceClient } = require("livekit-server-sdk");
const { signJwt, authOptional, authRequired, requireRole } = require("../auth");
const {
  createAuthSession,
  isSessionActive,
  listUserSessions,
  getUserSession,
  revokeSession,
  revokeOtherSessions,
  markSessionUnrecognized,
  markDevicesReviewed,
  getSecurityCheckup,
  sessionSummaryByPlatform
} = require("../authSessions");
const { isMediaStorageConfigured, uploadMediaBuffer, checkMediaStorageHealth, getMediaStorageProvider } = require("../mediaStorage");
const { stripLegacyCloudinaryUrl, sanitizeHomePostRowMedia, sanitizeStoryRowMedia } = require("../mediaUrls");
const {
  isHlsTranscodeConfigured,
  startHlsJobForUploadedVideo,
  resolveCompletedHlsUrlForVideo,
  startHlsJobPolling
} = require("../hlsTranscode");
const { extractS3ObjectKeyFromUrl, createPresignedPutUrl, headS3Object, buildS3PublicUrl } = require("../s3Storage");
const {
  isEgressConfigured,
  startLiveRoomRecording,
  stopLiveRoomRecordingAndGetVideoUrl
} = require("../livekitEgress");
const {
  isPushConfigured,
  registerPushDeviceToken,
  unregisterPushDeviceToken,
  getPushSettings,
  setPushSettings,
  sendIncomingCallPush,
  sendCallCancelledPush,
  sendSocialPushToUser,
  sendSocialPushToFollowers,
  sendPushToUser,
  directMessagePushPayload
} = require("../pushNotifications");
const { setCallSession, clearCallSession, isUserBusy, isRoomRinging } = require("../activeCallSessions");
const { buildShareReelHtml } = require("../shareReelPage");
const { buildShareProfileHtml } = require("../shareProfilePage");
const { evaluateFarmingPostPolicy } = require("../social/farmingContentPolicy");
const { emitDirectMessage, emitDirectMessageDeleted, emitMessagesRead, emitMessagesDelivered, emitNotificationSync, emitStoryViewed, getSocketIo, flushDeliveriesForReceiver, isUserConnected, markMessagesDeliveredByIds, getPresenceForUserIds } = require("../socketChat");
const { isCloudFrontConfigured } = require("../s3Storage");
const { mapsConfigHandler, parseMapCoord } = require("../googleMaps");
const { searchPlaces, resolvePlace, loadForecast } = require("../weather");
const {
  payuConfig,
  requestHash,
  responseHashMatches,
  formatPayuAmount,
  cleanText,
  payuMethod,
  assertPayuSecrets
} = require("../payuCheckout");
const {
  getReservationMinutes,
  ensureRentalBookingsSchema,
  expireStaleBookings,
  getListingAvailability,
  saveListingAvailability,
  getAvailableSlots,
  reserveCartCheckout,
  createHeldBooking,
  decideHeldBooking,
  getPayableBooking,
  attachPayuTxn,
  attachPayuTxnToGroup,
  confirmBookingFromPayment,
  confirmCheckoutFromPayment,
  releaseFailedPayment,
  cancelBooking,
  findBookingByPayuTxn,
  bookingSelectColumns
} = require("../rentalBookingEngine");
const {
  parseCoord: parseRentalCoord,
  parseMaxRadiusKm,
  handleGetRentalListings
} = require("../rentalLocationFilter");

const router = express.Router();
router.use(require("./plantHealth"));
let homePostsTableReady = false;
let homeStoriesTableReady = false;
let learnCoursesTableReady = false;
let learnUsersTableReady = false;
let learnEnrollmentsReady = false;
let learnProgressReady = false;
let phoneOtpTableReady = false;
let socialFollowsTableReady = false;
let socialBlocksTableReady = false;
let socialNotificationsTableReady = false;
let homePostLikesTableReady = false;
let homePostCommentsTableReady = false;
let homePostSavesTableReady = false;
let homePostResharesTableReady = false;
let postReportsTableReady = false;
let userReportsTableReady = false;
let directMessagesTableReady = false;
let scheduledLivesTableReady = false;
let providerKycTableReady = false;
const phoneOtpMemory = new Map();
const kycOtpMemory = new Map();
const phoneUserMemory = new Map();
let homeFeedMaintenanceRunning = false;
let homeFeedMaintenanceLastRunAt = 0;
const HOME_FEED_MAINTENANCE_INTERVAL_MS = 10 * 60 * 1000;

const SOCIAL_NOTIF_SOCKET_TYPES = new Set([
  "follow_request",
  "follow_accept",
  "new_follow",
  "post_like",
  "post_tag",
  "post_comment",
  "comment_reply",
  "live_start",
  "live_scheduled",
  "live_reminder",
  "live_host_reminder",
  "provider_kyc_submitted",
  "provider_kyc_approved",
  "provider_kyc_rejected"
]);

function fireSocialPush(payload) {
  const userId = Number(payload?.userId);
  const type = String(payload?.type || "");
  if (SOCIAL_NOTIF_SOCKET_TYPES.has(type) && Number.isFinite(userId) && userId > 0) {
    emitNotificationSync(userId, { unreadDelta: 1 });
  }
  void sendSocialPushToUser(payload).catch((error) => {
    console.warn("[push] social:", error?.message || error);
  });
}

function fireSocialPushToFollowers(payload) {
  void sendSocialPushToFollowers(payload).catch((error) => {
    console.warn("[push] followers:", error?.message || error);
  });
  const hostUserId = Number(payload?.hostUserId);
  if (!Number.isFinite(hostUserId) || hostUserId <= 0) return;
  void query(
    `
    SELECT follower_id
    FROM social_follows
    WHERE following_id = $1
      AND status = 'accepted'
      AND follower_id <> $1
    `,
    [hostUserId]
  )
    .then((followers) => {
      for (const row of followers.rows || []) {
        emitNotificationSync(Number(row.follower_id), { unreadDelta: 1 });
      }
    })
    .catch(() => {});
}

function looksLikePhoneNumber(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return false;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return false;
  const letters = trimmed.match(/[a-zA-Z\u0900-\u097F\u0C00-\u0C7F]/g);
  return !letters || letters.length === 0;
}

function isChosenUsername(username, phone, email) {
  const bare = String(username || "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();
  if (!bare) return false;
  if (looksLikePhoneNumber(bare)) return false;
  if (bare.includes("@phone.agrovibes")) return false;
  const phoneDigits = String(phone || "")
    .replace(/\D/g, "")
    .slice(-10);
  const emailLocal = String(email || "")
    .split("@")[0]
    .replace(/\D/g, "")
    .slice(-10);
  const bareDigits = bare.replace(/\D/g, "").slice(-10);
  if (phoneDigits.length >= 10 && bareDigits === phoneDigits) return false;
  if (emailLocal.length >= 10 && bareDigits === emailLocal) return false;
  return true;
}

function sanitizePersonDisplayName(fullName, username, phone, email) {
  const candidates = [fullName].map((v) => String(v || "").trim()).filter(Boolean);
  for (const candidate of candidates) {
    if (looksLikePhoneNumber(candidate)) continue;
    if (candidate.includes("@phone.agrovibes")) continue;
    return candidate;
  }
  if (isChosenUsername(username, phone, email)) {
    return String(username || "")
      .trim()
      .replace(/^@+/, "");
  }
  return "User";
}

async function actorDisplayName(userId) {
  const result = await query(`SELECT full_name, username, phone, email FROM learn_users WHERE id = $1 LIMIT 1`, [userId]);
  const row = result.rows[0];
  return sanitizePersonDisplayName(row?.full_name, row?.username, row?.phone, row?.email);
}

const uploadsRootDir = path.join(process.cwd(), "uploads");
const videoUploadDir = path.join(uploadsRootDir, "videos");
if (!fs.existsSync(videoUploadDir)) {
  fs.mkdirSync(videoUploadDir, { recursive: true });
}
const uploadVideo = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, videoUploadDir),
    filename: (_req, file, cb) => {
      const safeBase = String(file.originalname || "video")
        .replace(/\.[^/.]+$/, "")
        .replace(/[^a-zA-Z0-9-_]+/g, "-")
        .slice(0, 40) || "video";
      cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}-${safeBase}.mp4`);
    }
  }),
  limits: { fileSize: 120 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const type = String(file.mimetype || "").toLowerCase();
    const name = String(file.originalname || "").toLowerCase();
    if (type.includes("video") || name.endsWith(".mp4") || name.endsWith(".mov") || name.endsWith(".m4v") || name.endsWith(".webm")) {
      cb(null, true);
      return;
    }
    cb(new Error("Only video files are allowed"));
  }
});

/** Supabase ~50MB; S3 allows larger uploads via API. */
const MAX_MEDIA_UPLOAD_BYTES = 100 * 1024 * 1024;

const listingProofs = require("../listingProofs");
const uploadProofMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: listingProofs.MAX_PROOF_BYTES },
  fileFilter: (_req, file, cb) => {
    const type = String(file.mimetype || "").toLowerCase();
    const name = String(file.originalname || "").toLowerCase();
    if (["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(type)) {
      cb(null, true);
      return;
    }
    if (/\.(jpe?g|png|webp|pdf)$/i.test(name)) {
      cb(null, true);
      return;
    }
    cb(new Error("Upload a JPG, PNG, WEBP, or PDF."));
  }
});

const uploadMediaMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MEDIA_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    const type = String(file.mimetype || "").toLowerCase();
    const name = String(file.originalname || "").toLowerCase();
    if (type.startsWith("image/") || type.startsWith("video/") || type.startsWith("audio/")) {
      cb(null, true);
      return;
    }
    if (/\.(jpe?g|png|gif|webp|heic|bmp|avif|mp4|mov|webm|m4v|m4a|mp3|caf|aac|wav|ogg)$/i.test(name)) {
      cb(null, true);
      return;
    }
    cb(new Error("Only image, video, or audio files are allowed"));
  }
});

function mediaExtFromMime(mimeType, originalName) {
  const mime = String(mimeType || "").toLowerCase();
  if (mime.includes("jpeg") || mime.includes("jpg")) return ".jpg";
  if (mime.includes("png")) return ".png";
  if (mime.includes("webp")) return ".webp";
  if (mime.includes("gif")) return ".gif";
  if (mime.includes("heic")) return ".heic";
  if (mime.includes("webm")) return ".webm";
  if (mime.includes("quicktime")) return ".mov";
  if (mime.includes("mp4") && mime.includes("audio")) return ".m4a";
  if (mime.includes("mpeg") || mime.includes("mp3")) return ".mp3";
  if (mime.includes("m4a") || mime.includes("x-m4a")) return ".m4a";
  if (mime.includes("caf")) return ".caf";
  if (mime.includes("wav")) return ".wav";
  if (mime.includes("aac")) return ".aac";
  if (mime.includes("ogg")) return ".ogg";
  if (mime.includes("mp4")) return ".mp4";
  const name = String(originalName || "").toLowerCase();
  const m = name.match(/\.(jpe?g|png|gif|webp|heic|bmp|avif|mp4|mov|webm|m4v|m4a|mp3|caf|aac|wav|ogg)$/i);
  return m ? m[0].toLowerCase() : ".bin";
}

function resolveUploadMediaMeta(mimeTypeRaw, originalName) {
  const original = String(originalName || "");
  const mimeTypeRawSafe = String(mimeTypeRaw || "application/octet-stream");
  const nameLooksVideo = /\.(mp4|mov|webm|m4v|mkv|avi)(\?|$)/i.test(original);
  const nameLooksAudio =
    /\.(m4a|mp3|caf|aac|wav|ogg)(\?|$)/i.test(original) || /^audio[-_]/i.test(original) || /^voice[-_]/i.test(original);
  const nameLooksImage = /\.(jpe?g|png|gif|webp|heic|bmp|avif)(\?|$)/i.test(original);
  let mimeType = mimeTypeRawSafe;
  const isAudio = mimeType.startsWith("audio/") || nameLooksAudio;
  let isVideo = !isAudio && (mimeType.startsWith("video/") || (nameLooksVideo && !mimeType.startsWith("image/")));
  if (isAudio && !mimeType.startsWith("audio/")) {
    if (/\.webm$/i.test(original)) mimeType = "audio/webm";
    else if (/\.(m4a|mp4)$/i.test(original)) mimeType = "audio/mp4";
    else mimeType = "audio/mpeg";
  }
  if (isVideo && !mimeType.startsWith("video/")) {
    if (/\.webm$/i.test(original)) mimeType = "video/webm";
    else if (/\.mov$/i.test(original)) mimeType = "video/quicktime";
    else mimeType = "video/mp4";
  }
  if (!isVideo && nameLooksImage && mimeType === "application/octet-stream") {
    if (/\.png$/i.test(original)) mimeType = "image/png";
    else if (/\.webp$/i.test(original)) mimeType = "image/webp";
    else mimeType = "image/jpeg";
  }
  const ext = mediaExtFromMime(mimeType, original);
  const folder = isVideo ? "videos" : isAudio ? "audio" : "images";
  return { mimeType, isVideo, isAudio, folder, ext };
}

function buildMediaObjectPath(folder, ext) {
  return `agrovibes/${folder}/${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
}

function isDirectVideoObjectPath(objectPath) {
  return /^agrovibes\/videos\/[0-9]+-[0-9]+\.(mp4|mov|webm|m4v)$/i.test(String(objectPath || ""));
}

async function enqueueHlsForUploadedVideo(sourceKey, videoUrl) {
  if (!isHlsTranscodeConfigured()) return false;
  try {
    await ensureMediaHlsJobsTable();
    await startHlsJobForUploadedVideo(query, { sourceKey, videoUrl });
    return true;
  } catch (error) {
    console.warn("[hls] upload enqueue failed:", error?.message || error);
    return false;
  }
}

async function ensureLearnUsersTable() {
  if (learnUsersTableReady) return;
  await query(
    `
    CREATE TABLE IF NOT EXISTS learn_users (
      id SERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'student',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS phone TEXT UNIQUE`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS username TEXT UNIQUE`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS avatar_url TEXT`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS cover_url TEXT`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS bio TEXT`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS website TEXT`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS location_label TEXT`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS location_lat DOUBLE PRECISION`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS location_lng DOUBLE PRECISION`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS password_updated_at TIMESTAMPTZ`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active'`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS moderation_reason TEXT`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS moderation_until TIMESTAMPTZ`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT false`);
  await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ`);
  learnUsersTableReady = true;
}

async function ensurePhoneOtpTable() {
  if (phoneOtpTableReady) return;
  await query(
    `
    CREATE TABLE IF NOT EXISTS phone_otp_codes (
      id SERIAL PRIMARY KEY,
      phone TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      attempts INT NOT NULL DEFAULT 0,
      used BOOLEAN NOT NULL DEFAULT false,
      channel TEXT NOT NULL DEFAULT 'sms',
      provider_request_id TEXT,
      provider_status TEXT,
      provider_message TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
  await query(`ALTER TABLE phone_otp_codes ADD COLUMN IF NOT EXISTS provider_status TEXT`);
  await query(`ALTER TABLE phone_otp_codes ADD COLUMN IF NOT EXISTS provider_message TEXT`);
  phoneOtpTableReady = true;
}

async function ensureSocialFollowsTable() {
  if (socialFollowsTableReady) return;
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS social_follows (
      id SERIAL PRIMARY KEY,
      follower_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      following_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      responded_at TIMESTAMPTZ,
      UNIQUE (follower_id, following_id)
    )
    `
  );
  await query(`ALTER TABLE social_follows ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending'`);
  await query(`ALTER TABLE social_follows ADD COLUMN IF NOT EXISTS responded_at TIMESTAMPTZ`);
  await query(`ALTER TABLE social_follows ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
  socialFollowsTableReady = true;
}

async function ensureSocialBlocksTable() {
  if (socialBlocksTableReady) return;
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS social_blocks (
      id SERIAL PRIMARY KEY,
      blocker_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      blocked_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (blocker_id, blocked_id)
    )
    `
  );
  await query(`CREATE INDEX IF NOT EXISTS idx_social_blocks_blocker ON social_blocks(blocker_id)`);
  await query(`CREATE INDEX IF NOT EXISTS idx_social_blocks_blocked ON social_blocks(blocked_id)`);
  socialBlocksTableReady = true;
}

async function ensureSocialNotificationsTable() {
  if (socialNotificationsTableReady) return;
  await ensureSocialFollowsTable();
  await ensureHomePostsTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS social_notifications (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      actor_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      follow_id INT REFERENCES social_follows(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      is_read BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
  await query(`ALTER TABLE social_notifications ADD COLUMN IF NOT EXISTS is_read BOOLEAN NOT NULL DEFAULT false`);
  await query(`ALTER TABLE social_notifications ADD COLUMN IF NOT EXISTS post_id INT`);
  await query(`ALTER TABLE social_notifications ADD COLUMN IF NOT EXISTS comment_excerpt TEXT`);
  await query(
    `CREATE INDEX IF NOT EXISTS social_notifications_user_created_idx ON social_notifications (user_id, created_at DESC)`
  );
  await query(
    `CREATE INDEX IF NOT EXISTS social_notifications_post_like_actor_idx ON social_notifications (user_id, actor_id, post_id) WHERE type = 'post_like'`
  );
  socialNotificationsTableReady = true;
}

async function upsertPostLikeNotification(recipientUserId, actorUserId, postId) {
  await ensureSocialNotificationsTable();
  await query(
    `
    DELETE FROM social_notifications
    WHERE user_id = $1
      AND actor_id = $2
      AND post_id = $3
      AND type = 'post_like'
    `,
    [recipientUserId, actorUserId, postId]
  );
  await query(
    `
    INSERT INTO social_notifications (user_id, actor_id, follow_id, type, is_read, post_id, comment_excerpt)
    VALUES ($1, $2, NULL, 'post_like', false, $3, NULL)
    `,
    [recipientUserId, actorUserId, postId]
  );
}

async function removePostLikeNotification(recipientUserId, actorUserId, postId) {
  await ensureSocialNotificationsTable();
  await query(
    `
    DELETE FROM social_notifications
    WHERE user_id = $1
      AND actor_id = $2
      AND post_id = $3
      AND type = 'post_like'
    `,
    [recipientUserId, actorUserId, postId]
  );
}

async function ensureProviderKycTable() {
  if (providerKycTableReady) return;
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS provider_kyc_submissions (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      applicant_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'rental',
      document_summary TEXT NOT NULL DEFAULT '',
      documents JSONB NOT NULL DEFAULT '[]'::jsonb,
      registration_type TEXT NOT NULL DEFAULT 'individual',
      business_name TEXT,
      gst_number TEXT,
      email TEXT,
      phone TEXT,
      address TEXT,
      priority TEXT NOT NULL DEFAULT 'Medium',
      status TEXT NOT NULL DEFAULT 'pending',
      admin_note TEXT,
      reviewed_by INT REFERENCES learn_users(id) ON DELETE SET NULL,
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
  await query(
    `ALTER TABLE provider_kyc_submissions ADD COLUMN IF NOT EXISTS documents JSONB NOT NULL DEFAULT '[]'::jsonb`
  );
  await query(
    `ALTER TABLE provider_kyc_submissions ADD COLUMN IF NOT EXISTS registration_type TEXT NOT NULL DEFAULT 'individual'`
  );
  await query(
    `ALTER TABLE provider_kyc_submissions ADD COLUMN IF NOT EXISTS gst_number TEXT`
  );
  await query(
    `ALTER TABLE provider_kyc_submissions ADD COLUMN IF NOT EXISTS email TEXT`
  );
  await query(
    `CREATE INDEX IF NOT EXISTS provider_kyc_status_created_idx ON provider_kyc_submissions (status, created_at DESC)`
  );
  await query(
    `CREATE INDEX IF NOT EXISTS provider_kyc_user_idx ON provider_kyc_submissions (user_id, created_at DESC)`
  );
  await query(
    `
    CREATE TABLE IF NOT EXISTS provider_kyc_phone_checks (
      user_id INT PRIMARY KEY REFERENCES learn_users(id) ON DELETE CASCADE,
      phone TEXT NOT NULL,
      verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
  await query(`ALTER TABLE provider_kyc_phone_checks ADD COLUMN IF NOT EXISTS aadhaar_hash TEXT`);
  await query(`ALTER TABLE provider_kyc_phone_checks ADD COLUMN IF NOT EXISTS aadhaar_last4 TEXT`);
  providerKycTableReady = true;
}

function normalizeAadhaar(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!/^[2-9]\d{11}$/.test(digits)) return null;
  return digits;
}

function normalizePan(raw) {
  const pan = String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) return null;
  return pan;
}

function normalizeGst(raw) {
  const gst = String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (!gst) return null;
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gst)) return null;
  return gst;
}

function hashAadhaar(aadhaar) {
  const secret = String(process.env.OTP_HASH_SECRET || process.env.JWT_SECRET || "agrovibes-otp-secret");
  return crypto.createHmac("sha256", secret).update(`aadhaar:${aadhaar}`).digest("hex");
}

function kycAadhaarOtpKey(aadhaar) {
  return `kyc:${hashAadhaar(aadhaar)}`;
}

async function markProviderKycAadhaarVerified(userId, aadhaar) {
  await ensureProviderKycTable();
  const aadhaarHash = hashAadhaar(aadhaar);
  const last4 = aadhaar.slice(-4);
  await query(
    `
    INSERT INTO provider_kyc_phone_checks (user_id, phone, verified_at, aadhaar_hash, aadhaar_last4)
    VALUES ($1, $2, NOW(), $3, $4)
    ON CONFLICT (user_id) DO UPDATE
      SET phone = EXCLUDED.phone,
          verified_at = NOW(),
          aadhaar_hash = EXCLUDED.aadhaar_hash,
          aadhaar_last4 = EXCLUDED.aadhaar_last4
    `,
    [userId, `aadhaar:${last4}`, aadhaarHash, last4]
  );
}

async function hasRecentProviderKycAadhaarVerification(userId, aadhaar) {
  await ensureProviderKycTable();
  const rows = await query(
    `
    SELECT aadhaar_last4 AS "aadhaarLast4"
    FROM provider_kyc_phone_checks
    WHERE user_id = $1
      AND aadhaar_hash = $2
      AND verified_at > NOW() - INTERVAL '30 minutes'
    LIMIT 1
    `,
    [userId, hashAadhaar(aadhaar)]
  );
  return rows.rows[0] || null;
}

function normalizeKycDocuments(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const key = String(item.key || "").trim().slice(0, 60);
    const label = String(item.label || key || "Document").trim().slice(0, 160);
    const url = String(item.url || "").trim().slice(0, 1200);
    if (!label || !url) continue;
    if (!/^https?:\/\//i.test(url)) continue;
    out.push({ key: key || `doc_${out.length + 1}`, label, url });
    if (out.length >= 12) break;
  }
  return out;
}

function isDeliverableUserEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (!looksLikeEmail(email)) return false;
  if (email.endsWith("@phone.agrovibes")) return false;
  return email;
}

async function emailUser({ to, subject, text }) {
  const address = isDeliverableUserEmail(to);
  if (!address) return false;
  try {
    const sent = await sendResendEmail({ to: address, subject, text });
    if (sent) return true;
  } catch (error) {
    console.warn("[kyc] resend to applicant failed:", error?.message || error);
  }
  const formBody = new URLSearchParams({
    name: "CropVibe",
    email: "noreply@cropvibe.com",
    _subject: subject,
    message: text,
    _template: "table",
    _captcha: "false",
    _honey: ""
  });
  const formResp = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(address)}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json"
    },
    body: formBody
  });
  if (!formResp.ok) return false;
  return true;
}

async function notifyAdminUsersOfKyc(actorId, submissionId, applicantName, role, details = {}) {
  await ensureSocialNotificationsTable();
  const name = String(applicantName || "A provider").trim() || "A provider";
  const roleLabel = String(role || "provider").trim() || "provider";
  const excerpt = `${name} submitted provider KYC and is waiting for review.`;
  const admins = await query(
    `
    SELECT id
    FROM learn_users
    WHERE LOWER(COALESCE(role, '')) = 'admin'
    ORDER BY id ASC
    LIMIT 50
    `
  );
  for (const admin of admins.rows) {
    if (Number(admin.id) === Number(actorId)) continue;
    await query(
      `
      INSERT INTO social_notifications (user_id, actor_id, type, is_read, comment_excerpt)
      VALUES ($1, $2, 'provider_kyc_submitted', false, $3)
      `,
      [admin.id, actorId, excerpt]
    );
    fireSocialPush({
      userId: admin.id,
      type: "provider_kyc_submitted",
      actorName: name,
      commentExcerpt: excerpt
    });
  }
  try {
    const adminUrl = String(process.env.ADMIN_APP_ORIGIN || "https://admin.cropvibe.com").replace(/\/$/, "");
    const reply = isDeliverableUserEmail(details.email) || undefined;
    const subject = `New provider KYC: ${name}`;
    const text = [
      "A user finished KYC and is waiting for admin verification.",
      "",
      `Name: ${name}`,
      `Role: ${roleLabel}`,
      `Phone: ${String(details.phone || "").trim() || "-"}`,
      `Email: ${reply || "-"}`,
      `Submission: #${submissionId}`,
      "",
      `Review it in KYC Verification: ${adminUrl}/kyc-verification`
    ].join("\n");
    let sent = false;
    try {
      sent = await sendResendEmail({
        to: "info@cropvibe.com",
        subject,
        text,
        replyTo: reply
      });
    } catch (error) {
      console.warn("[kyc] admin resend failed:", error?.message || error);
    }
    if (!sent) {
      await emailUser({ to: "info@cropvibe.com", subject, text });
    }
  } catch (error) {
    console.warn("[kyc] admin email failed:", error?.message || error);
  }
}

async function notifyApplicantOfKycDecision({ userId, submissionId, status, adminNote }) {
  const approved = status === "approved";
  const message = approved
    ? "Admin approved your provider registration. You can add listings now."
    : "Admin rejected your provider registration. Review the details and submit again.";
  const kycRes = await query(
    `
    SELECT applicant_name AS "applicantName", email
    FROM provider_kyc_submissions
    WHERE id = $1
    LIMIT 1
    `,
    [submissionId]
  );
  const person = kycRes.rows[0] || {};
  const to = isDeliverableUserEmail(person.email);
  const name = String(person.applicantName || "there").trim() || "there";
  const note = String(adminNote || "").trim();
  if (to) {
    try {
      await emailUser({
        to,
        subject: approved
          ? "Your CropVibe provider application was approved"
          : "Your CropVibe provider application was rejected",
        text: approved
          ? `Hello ${name},\n\nAdmin approved your provider registration. Open CropVibe and start adding your listings.\n`
          : `Hello ${name},\n\nAdmin rejected your provider registration.${note ? `\n\nNote: ${note}` : ""}\n\nOpen Join as Provider in CropVibe to review and submit again.\n`
      });
    } catch (error) {
      console.warn("[kyc] applicant email failed:", error?.message || error);
    }
  }
  fireSocialPush({
    userId,
    type: approved ? "provider_kyc_approved" : "provider_kyc_rejected",
    actorName: "CropVibe",
    commentExcerpt: message
  });
  return message;
}

function liveScheduleExcerpt(topic, scheduledAt) {
  return JSON.stringify({
    topic: String(topic || "").trim().slice(0, 160),
    scheduledAt: String(scheduledAt || "")
  });
}

async function ensureScheduledLivesTable() {
  if (scheduledLivesTableReady) return;
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS scheduled_lives (
      id SERIAL PRIMARY KEY,
      host_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      topic TEXT NOT NULL,
      scheduled_at TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL DEFAULT 'scheduled',
      post_id INT REFERENCES home_posts(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      started_at TIMESTAMPTZ
    )
    `
  );
  scheduledLivesTableReady = true;
}

async function ensureHomePostLikesTable() {
  if (homePostLikesTableReady) return;
  await ensureHomePostsTable();
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS home_post_likes (
      post_id INT NOT NULL REFERENCES home_posts(id) ON DELETE CASCADE,
      user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (post_id, user_id)
    )
    `
  );
  homePostLikesTableReady = true;
}

async function ensureHomePostCommentsTable() {
  if (homePostCommentsTableReady) return;
  await ensureHomePostsTable();
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS home_post_comments (
      id SERIAL PRIMARY KEY,
      post_id INT NOT NULL REFERENCES home_posts(id) ON DELETE CASCADE,
      user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
  await query(
    `ALTER TABLE home_post_comments ADD COLUMN IF NOT EXISTS parent_comment_id INT REFERENCES home_post_comments(id) ON DELETE CASCADE`
  );
  homePostCommentsTableReady = true;
}

async function ensureHomePostSavesTable() {
  if (homePostSavesTableReady) return;
  await ensureHomePostsTable();
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS home_post_saves (
      post_id INT NOT NULL REFERENCES home_posts(id) ON DELETE CASCADE,
      user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (post_id, user_id)
    )
    `
  );
  homePostSavesTableReady = true;
}

async function ensureHomePostResharesTable() {
  if (homePostResharesTableReady) return;
  await ensureHomePostsTable();
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS home_post_reshares (
      post_id INT NOT NULL REFERENCES home_posts(id) ON DELETE CASCADE,
      user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      quote_caption TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (post_id, user_id)
    )
    `
  );
  await query(`ALTER TABLE home_post_reshares ADD COLUMN IF NOT EXISTS quote_caption TEXT`);
  homePostResharesTableReady = true;
}

async function ensureDirectMessagesTable() {
  if (directMessagesTableReady) return;
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS direct_messages (
      id SERIAL PRIMARY KEY,
      sender_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      receiver_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      is_read BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
  await query(`ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS is_read BOOLEAN NOT NULL DEFAULT false`);
  await query(`ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS is_delivered BOOLEAN`);
  await query(`UPDATE direct_messages SET is_delivered = TRUE WHERE is_delivered IS NULL`);
  await query(`ALTER TABLE direct_messages ALTER COLUMN is_delivered SET DEFAULT false`);
  await query(`ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS hidden_for_sender BOOLEAN NOT NULL DEFAULT false`);
  await query(`ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS hidden_for_receiver BOOLEAN NOT NULL DEFAULT false`);
  await query(`ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS is_forwarded BOOLEAN NOT NULL DEFAULT false`);
  await query(
    `
    CREATE TABLE IF NOT EXISTS dm_thread_states (
      user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      peer_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      bucket TEXT NOT NULL DEFAULT 'primary',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, peer_id)
    )
    `
  );
  await query(`CREATE INDEX IF NOT EXISTS idx_dm_thread_states_user_bucket ON dm_thread_states (user_id, bucket)`);
  directMessagesTableReady = true;
}

function dmVisibleToUserSql(alias, userSql) {
  return `NOT (
    (${alias}.sender_id = ${userSql} AND COALESCE(${alias}.hidden_for_sender, FALSE))
    OR (${alias}.receiver_id = ${userSql} AND COALESCE(${alias}.hidden_for_receiver, FALSE))
  )`;
}

async function upsertDmThreadBucket(userId, peerId, bucket) {
  const uid = Number(userId);
  const pid = Number(peerId);
  const allowed = new Set(["request", "primary", "accepted"]);
  const next = allowed.has(String(bucket || "")) ? String(bucket) : "primary";
  if (!Number.isFinite(uid) || !Number.isFinite(pid) || uid <= 0 || pid <= 0 || uid === pid) return;
  await query(
    `
    INSERT INTO dm_thread_states (user_id, peer_id, bucket, updated_at)
    VALUES ($1, $2, $3, NOW())
    ON CONFLICT (user_id, peer_id)
    DO UPDATE SET bucket = EXCLUDED.bucket, updated_at = NOW()
    `,
    [uid, pid, next]
  );
}

async function getDmThreadBucket(userId, peerId) {
  const result = await query(
    `SELECT bucket FROM dm_thread_states WHERE user_id = $1 AND peer_id = $2 LIMIT 1`,
    [Number(userId), Number(peerId)]
  );
  const bucket = String(result.rows[0]?.bucket || "");
  if (bucket === "request" || bucket === "primary" || bucket === "accepted") return bucket;
  return null;
}

function isPrimaryDmBucket(bucket) {
  return bucket === "primary" || bucket === "accepted";
}

async function viewerFollowsAccepted(viewerId, targetId) {
  const result = await query(
    `
    SELECT 1
    FROM social_follows
    WHERE follower_id = $1 AND following_id = $2 AND status = 'accepted'
    LIMIT 1
    `,
    [Number(viewerId), Number(targetId)]
  );
  return result.rows.length > 0;
}

async function isUserPrivateAccount(userId) {
  const result = await query(
    `SELECT COALESCE(is_private, false) AS "isPrivate" FROM learn_users WHERE id = $1 LIMIT 1`,
    [Number(userId)]
  );
  return Boolean(result.rows[0]?.isPrivate);
}

/**
 * Message Requests apply only to PRIVATE accounts.
 * - Sender always keeps the thread in Primary/Accepted.
 * - Public receiver → always Primary.
 * - Private receiver: Primary if they follow the sender / already accepted / already replied;
 *   otherwise Message Request.
 * bucket "accepted" = user tapped Accept or replied (must not be auto-demoted after unfollow history).
 */
async function ensureDmInboxBucketsOnSend({ senderId, receiverId }) {
  const sid = Number(senderId);
  const rid = Number(receiverId);
  const senderBucket = await getDmThreadBucket(sid, rid);
  // Replying to a request (or already accepted) → stick in inbox as "accepted".
  if (senderBucket === "request" || senderBucket === "accepted") {
    await upsertDmThreadBucket(sid, rid, "accepted");
  } else if (
    !senderBucket &&
    (await isUserPrivateAccount(sid)) &&
    !(await viewerFollowsAccepted(sid, rid))
  ) {
    // Request classified without a state row — replying should still leave Requests.
    const inbound = await query(
      `
      SELECT 1 FROM direct_messages dm
      WHERE dm.sender_id = $2 AND dm.receiver_id = $1
        AND ${dmVisibleToUserSql("dm", "$1")}
      LIMIT 1
      `,
      [sid, rid]
    );
    await upsertDmThreadBucket(sid, rid, inbound.rows.length ? "accepted" : "primary");
  } else {
    await upsertDmThreadBucket(sid, rid, "primary");
  }

  // Public accounts don't use Message Requests.
  if (!(await isUserPrivateAccount(rid))) {
    await upsertDmThreadBucket(rid, sid, "primary");
    return "primary";
  }

  const receiverBucket = await getDmThreadBucket(rid, sid);
  if (isPrimaryDmBucket(receiverBucket)) return receiverBucket;

  if (await viewerFollowsAccepted(rid, sid)) {
    await upsertDmThreadBucket(rid, sid, "primary");
    return "primary";
  }

  // Receiver already messaged this peer before → treat as primary (prior conversation).
  const priorFromReceiver = await query(
    `
    SELECT 1 FROM direct_messages dm
    WHERE dm.sender_id = $1 AND dm.receiver_id = $2
      AND ${dmVisibleToUserSql("dm", "$1")}
    LIMIT 1
    `,
    [rid, sid]
  );
  if (priorFromReceiver.rows.length > 0) {
    await upsertDmThreadBucket(rid, sid, "primary");
    return "primary";
  }

  await upsertDmThreadBucket(rid, sid, "request");
  return "request";
}

async function hideDmThreadForUser(userId, peerId) {
  const uid = Number(userId);
  const pid = Number(peerId);
  await query(
    `
    UPDATE direct_messages
    SET hidden_for_sender = CASE WHEN sender_id = $1 THEN TRUE ELSE hidden_for_sender END,
        hidden_for_receiver = CASE WHEN receiver_id = $1 THEN TRUE ELSE hidden_for_receiver END
    WHERE (sender_id = $1 AND receiver_id = $2)
       OR (sender_id = $2 AND receiver_id = $1)
    `,
    [uid, pid]
  );
  await query(`DELETE FROM dm_thread_states WHERE user_id = $1 AND peer_id = $2`, [uid, pid]);
}

async function resolveIsMessageRequest(userId, peerId) {
  // Public accounts never use Message Requests.
  if (!(await isUserPrivateAccount(userId))) return false;
  // Following someone → always Primary.
  if (await viewerFollowsAccepted(userId, peerId)) return false;
  const bucket = await getDmThreadBucket(userId, peerId);
  // Explicit Accept / reply / you started the chat → stay out of Requests.
  if (isPrimaryDmBucket(bucket)) return false;
  // Private + not following + not accepted → Message Request.
  return true;
}

/** After unfollow / remove-follower: move chat to Requests if my account is private and I no longer follow them. */
async function demoteDmThreadAfterUnfollow(userId, peerId) {
  await ensureDirectMessagesTable();
  const uid = Number(userId);
  const pid = Number(peerId);
  if (!Number.isFinite(uid) || !Number.isFinite(pid) || uid <= 0 || pid <= 0) return;
  if (!(await isUserPrivateAccount(uid))) return;
  if (await viewerFollowsAccepted(uid, pid)) return;
  await upsertDmThreadBucket(uid, pid, "request");
}

/**
 * Fix threads stuck in Primary after an earlier unfollow (before demote hook existed).
 * Never touches "accepted" (user tapped Accept or replied to a request).
 */
async function reconcileUnfollowedDmThreads(userId) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) return;
  try {
    if (!(await isUserPrivateAccount(uid))) return;
    await query(
      `
      UPDATE dm_thread_states dts
      SET bucket = 'request', updated_at = NOW()
      WHERE dts.user_id = $1
        AND dts.bucket = 'primary'
        AND NOT EXISTS (
          SELECT 1 FROM social_follows sf
          WHERE sf.follower_id = $1
            AND sf.following_id = dts.peer_id
            AND sf.status = 'accepted'
        )
        AND EXISTS (
          SELECT 1 FROM social_follows sf2
          WHERE sf2.follower_id = $1
            AND sf2.following_id = dts.peer_id
            AND sf2.status = 'declined'
        )
      `,
      [uid]
    );
  } catch {
    // table may not exist yet on older deploys
  }
}

/** Mark a just-sent DM delivered when the receiver is currently connected. */
async function attachDeliveryStatus(message, receiverId) {
  const row = {
    ...message,
    isRead: Boolean(message?.isRead),
    isDelivered: Boolean(message?.isDelivered)
  };
  if (!row?.id) return row;
  try {
    if (isUserConnected(receiverId)) {
      await query(`UPDATE direct_messages SET is_delivered = TRUE WHERE id = $1`, [row.id]);
      row.isDelivered = true;
      emitMessagesDelivered({
        receiverId: Number(receiverId),
        peerUserId: Number(row.senderId),
        messageIds: [Number(row.id)]
      });
    }
  } catch {
    // leave undelivered
  }
  return row;
}

/** Notify sender of delivery receipts for messages just marked delivered/read. */
function emitDeliveryReceipts({ receiverId, peerUserId, messageIds }) {
  const ids = (messageIds || []).map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0);
  if (!ids.length) return;
  emitMessagesDelivered({
    receiverId: Number(receiverId),
    peerUserId: Number(peerUserId),
    messageIds: ids
  });
}

function isLegacySyntheticPostAuthorEmail(email) {
  const e = String(email || "").trim().toLowerCase();
  return e.startsWith("legacy_post_") && e.endsWith("@phone.agrovibes");
}

function authUserFromRow(row) {
  if (!row) return null;
  const rawUsername = row.username || undefined;
  const username = isChosenUsername(rawUsername, row.phone, row.email) ? String(rawUsername).trim() : undefined;
  return {
    id: row.id,
    email: row.email,
    fullName: row.fullName,
    role: row.role,
    phone: row.phone || undefined,
    username,
    avatarUrl: stripLegacyCloudinaryUrl(row.avatarUrl) || undefined,
    coverUrl: stripLegacyCloudinaryUrl(row.coverUrl) || undefined,
    bio: row.bio || undefined,
    website: row.website || undefined,
    locationLabel: row.locationLabel || undefined,
    locationLat: Number.isFinite(Number(row.locationLat)) ? Number(row.locationLat) : undefined,
    locationLng: Number.isFinite(Number(row.locationLng)) ? Number(row.locationLng) : undefined,
    accountStatus: row.accountStatus || "active",
    isPrivate: Boolean(row.isPrivate)
  };
}

const authUserSelect = `
  id,
  email,
  full_name AS "fullName",
  role,
  phone,
  username,
  avatar_url AS "avatarUrl",
  cover_url AS "coverUrl",
  bio,
  website,
  location_label AS "locationLabel",
  location_lat AS "locationLat",
  location_lng AS "locationLng",
  account_status AS "accountStatus",
  COALESCE(is_private, false) AS "isPrivate"
`;

/** Hide posts from users the viewer blocked or who blocked the viewer. $1 = viewerId */
const hideBlockedUsersPostsClause = `
  AND (
    $1::integer IS NULL
    OR NOT EXISTS (
      SELECT 1
      FROM social_blocks sb
      WHERE (sb.blocker_id = $1::integer OR sb.blocked_id = $1::integer)
        AND (
          (
            COALESCE(p.user_id, owner.id) IS NOT NULL
            AND (
              (sb.blocker_id = $1::integer AND sb.blocked_id = COALESCE(p.user_id, owner.id))
              OR (sb.blocked_id = $1::integer AND sb.blocker_id = COALESCE(p.user_id, owner.id))
            )
          )
          OR (
            COALESCE(p.user_id, owner.id) IS NULL
            AND p.user_name IS NOT NULL AND TRIM(p.user_name) <> ''
            AND EXISTS (
              SELECT 1
              FROM learn_users other_u
              WHERE (
                (sb.blocker_id = $1::integer AND other_u.id = sb.blocked_id)
                OR (sb.blocked_id = $1::integer AND other_u.id = sb.blocker_id)
              )
              AND (
                LOWER(TRIM(other_u.full_name)) = LOWER(TRIM(p.user_name))
                OR (
                  other_u.username IS NOT NULL AND TRIM(other_u.username) <> ''
                  AND LOWER(TRIM(other_u.username)) = LOWER(TRIM(p.user_name))
                )
              )
            )
          )
        )
    )
  )
`;

/**
 * Match a learn_users row to a home_posts author (user_id and/or display name).
 * Keep in sync with profile post ownership / countHomePostsForUser.
 */
const homePostAuthorUserMatchSql = (userAlias) => `
  (
    ${userAlias}.id = p.user_id
    OR LOWER(TRIM(${userAlias}.full_name)) = LOWER(TRIM(p.user_name))
    OR (
      ${userAlias}.username IS NOT NULL AND TRIM(${userAlias}.username) <> ''
      AND LOWER(TRIM(REGEXP_REPLACE(${userAlias}.username, '^@+', '', 'g')))
        = LOWER(TRIM(REGEXP_REPLACE(COALESCE(p.user_name, ''), '^@+', '', 'g')))
    )
    OR (
      ${userAlias}.email IS NOT NULL AND TRIM(${userAlias}.email) <> ''
      AND LOWER(TRIM(SPLIT_PART(${userAlias}.email, '@', 1))) = LOWER(TRIM(p.user_name))
    )
    OR (
      TRIM(COALESCE(p.user_name, '')) <> ''
      AND LOWER(TRIM(SPLIT_PART(${userAlias}.full_name, ' ', 1))) = LOWER(TRIM(p.user_name))
    )
    OR (
      TRIM(COALESCE(p.user_name, '')) <> ''
      AND LOWER(TRIM(${userAlias}.full_name)) LIKE LOWER(TRIM(p.user_name)) || ' %'
    )
  )
`;

/**
 * Hide private-account posts unless viewer is the owner or an accepted follower.
 * Prefer owner.is_private when p.user_id is set; fuzzy-match only for orphan rows.
 * $1 = viewerId. Requires LEFT JOIN learn_users owner ON owner.id = p.user_id.
 */
const hidePrivateAccountPostsClause = `
  AND (
    (
      $1::integer IS NOT NULL
      AND (
        p.user_id = $1::integer
        OR EXISTS (
          SELECT 1
          FROM learn_users self_u
          WHERE self_u.id = $1::integer
            AND (
              LOWER(TRIM(self_u.full_name)) = LOWER(TRIM(p.user_name))
              OR (
                self_u.username IS NOT NULL AND TRIM(self_u.username) <> ''
                AND LOWER(TRIM(REGEXP_REPLACE(self_u.username, '^@+', '', 'g')))
                  = LOWER(TRIM(REGEXP_REPLACE(COALESCE(p.user_name, ''), '^@+', '', 'g')))
              )
              OR (
                self_u.email IS NOT NULL AND TRIM(self_u.email) <> ''
                AND LOWER(TRIM(SPLIT_PART(self_u.email, '@', 1))) = LOWER(TRIM(p.user_name))
              )
            )
        )
      )
    )
    OR (
      p.user_id IS NOT NULL
      AND COALESCE(owner.is_private, false) = false
    )
    OR (
      p.user_id IS NOT NULL
      AND COALESCE(owner.is_private, false) = true
      AND $1::integer IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM social_follows sf
        WHERE sf.follower_id = $1::integer
          AND sf.following_id = p.user_id
          AND sf.status = 'accepted'
      )
    )
    OR (
      p.user_id IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM learn_users priv_owner
        WHERE COALESCE(priv_owner.is_private, false) = true
          AND ${homePostAuthorUserMatchSql("priv_owner")}
      )
    )
    OR (
      p.user_id IS NULL
      AND $1::integer IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM social_follows sf
        JOIN learn_users priv_owner ON priv_owner.id = sf.following_id
        WHERE sf.follower_id = $1::integer
          AND sf.status = 'accepted'
          AND COALESCE(priv_owner.is_private, false) = true
          AND ${homePostAuthorUserMatchSql("priv_owner")}
      )
    )
  )
`;

/**
 * Final safety net after SQL: drop private-author posts the viewer cannot see.
 * Uses resolved post.userId (and display name) so fuzzy SQL misses cannot leak into Drops.
 */
async function redactPrivateAccountPostsForViewer(posts, viewerId) {
  if (!Array.isArray(posts) || !posts.length) return posts;
  await ensureLearnUsersTable();
  await ensureSocialFollowsTable();

  const authorIds = [
    ...new Set(posts.map((p) => Number(p.userId)).filter((id) => Number.isFinite(id) && id > 0))
  ];
  const authorNames = [
    ...new Set(
      posts
        .flatMap((p) => [
          String(p.userName || "").trim().toLowerCase(),
          String(p.username || "")
            .trim()
            .toLowerCase()
            .replace(/^@+/, "")
        ])
        .filter((name) => name.length > 0)
    )
  ];

  const privRes = await query(
    `
    SELECT
      id,
      LOWER(TRIM(full_name)) AS full_name,
      LOWER(TRIM(COALESCE(username, ''))) AS username,
      LOWER(TRIM(SPLIT_PART(COALESCE(full_name, ''), ' ', 1))) AS first_name
    FROM learn_users
    WHERE COALESCE(is_private, false) = true
      AND (
        (CARDINALITY($1::int[]) > 0 AND id = ANY($1::int[]))
        OR (
          CARDINALITY($2::text[]) > 0
          AND (
            LOWER(TRIM(full_name)) = ANY($2::text[])
            OR LOWER(TRIM(COALESCE(username, ''))) = ANY($2::text[])
            OR LOWER(TRIM(SPLIT_PART(COALESCE(full_name, ''), ' ', 1))) = ANY($2::text[])
          )
        )
      )
    `,
    [authorIds, authorNames]
  );
  if (!privRes.rows.length) return posts;

  const privateById = new Map();
  for (const row of privRes.rows) {
    privateById.set(Number(row.id), row);
  }

  const vid = Number(viewerId);
  const allowedPrivateIds = new Set();
  if (Number.isFinite(vid) && vid > 0) {
    allowedPrivateIds.add(vid);
    const followRes = await query(
      `
      SELECT following_id
      FROM social_follows
      WHERE follower_id = $1
        AND status = 'accepted'
        AND following_id = ANY($2::int[])
      `,
      [vid, [...privateById.keys()]]
    );
    for (const row of followRes.rows) {
      const id = Number(row.following_id);
      if (Number.isFinite(id) && id > 0) allowedPrivateIds.add(id);
    }
  }

  const postTouchesPrivateAuthor = (post) => {
    const uid = Number(post.userId);
    if (Number.isFinite(uid) && uid > 0 && privateById.has(uid)) return uid;
    const name = String(post.userName || "")
      .trim()
      .toLowerCase();
    const handle = String(post.username || "")
      .trim()
      .toLowerCase()
      .replace(/^@+/, "");
    if (!name && !handle) return null;
    for (const [id, row] of privateById) {
      if (name && (row.full_name === name || row.username === name || row.first_name === name)) return id;
      if (handle && (row.username === handle || row.full_name === handle)) return id;
    }
    return null;
  };

  return posts.filter((post) => {
    const privateAuthorId = postTouchesPrivateAuthor(post);
    if (privateAuthorId == null) return true;
    return allowedPrivateIds.has(privateAuthorId);
  });
}

const hideDeactivatedPostOwnersClause = `
  AND COALESCE(owner.account_status, 'active') <> 'deactivated'
  AND NOT EXISTS (
    SELECT 1
    FROM learn_users post_owner
    WHERE COALESCE(post_owner.account_status, 'active') = 'deactivated'
      AND (
        post_owner.id = p.user_id
        OR LOWER(TRIM(post_owner.full_name)) = LOWER(TRIM(p.user_name))
        OR (
          post_owner.username IS NOT NULL AND TRIM(post_owner.username) <> ''
          AND LOWER(TRIM(post_owner.username)) = LOWER(TRIM(p.user_name))
        )
        OR (
          post_owner.email IS NOT NULL AND TRIM(post_owner.email) <> ''
          AND LOWER(TRIM(SPLIT_PART(post_owner.email, '@', 1))) = LOWER(TRIM(p.user_name))
        )
      )
  )
`;
const hideSoftDeletedPostsClause = `AND p.deleted_at IS NULL`;
/** Ended livestreams with no replay must not occupy feed/profile slots as empty "Post" cards. */
const hideEndedEmptyLivePostsClause = `
  AND NOT (
    p.caption ILIKE '[LIVE]%'
    AND TRIM(COALESCE(p.video_url, '')) = ''
    AND TRIM(COALESCE(p.hls_url, '')) = ''
    AND TRIM(COALESCE(p.playback_url, '')) = ''
    AND TRIM(COALESCE(p.image_url, '')) = ''
    AND TRIM(COALESCE(p.thumbnail_url, '')) = ''
    AND TRIM(COALESCE(p.image_urls, '')) IN ('', '[]', 'null')
    AND (
      LOWER(COALESCE(p.live_status, '')) = 'ended'
      OR p.live_ended_at IS NOT NULL
      OR p.created_at < NOW() - INTERVAL '12 hours'
    )
  )
`;
/** Hide posts auto-suppressed after many reports — still visible to the uploader. */
const hideHighReportFeedPostsClause = `
  AND (
    p.feed_hidden_at IS NULL
    OR ($1::integer IS NOT NULL AND p.user_id = $1::integer)
  )
`;

async function purgeExpiredDeletedHomePosts() {
  await ensureHomePostsTable();
  await query(`
    DELETE FROM home_posts
    WHERE deleted_at IS NOT NULL
      AND deleted_at <= (NOW() - INTERVAL '30 days')
  `);
}

async function verifyUserPassword(userId, password) {
  const existing = await query(
    `SELECT password_hash AS "passwordHash" FROM learn_users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  const row = existing.rows[0];
  if (!row) return false;
  const hash = String(row.passwordHash || "");
  let ok = await bcrypt.compare(String(password || ""), hash);
  if (!ok) {
    ok = await bcrypt.compare(String(password || "").trim(), hash);
  }
  return ok;
}

async function isUserAccountDeactivated(userId) {
  const result = await query(
    `SELECT COALESCE(account_status, 'active') AS status FROM learn_users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  return String(result.rows[0]?.status || "active").toLowerCase() === "deactivated";
}

/**
 * Resolves which learn_users row should receive like/comment notifications for a home post.
 * Prefers real accounts over legacy backfill placeholders; updates home_posts.user_id when remapping.
 */
async function resolveHomePostAuthorUserId(postRow) {
  const name = String(postRow.user_name || "").trim();
  const postId = postRow.id != null ? Number(postRow.id) : null;

  const persistAuthor = async (uid) => {
    if (uid && Number.isFinite(postId) && postId > 0) {
      await query(`UPDATE home_posts SET user_id = $1 WHERE id = $2`, [uid, postId]);
    }
  };

  const direct = postRow.user_id != null ? Number(postRow.user_id) : null;
  if (direct && Number.isFinite(direct) && direct > 0) {
    const ur = await query(`SELECT id, email FROM learn_users WHERE id = $1 LIMIT 1`, [direct]);
    if (ur.rows[0]) {
      const email = String(ur.rows[0].email || "");
      if (!isLegacySyntheticPostAuthorEmail(email)) return direct;
    }
  }

  if (name) {
    const nameMatchSql = `
      LOWER(TRIM(REGEXP_REPLACE(COALESCE(full_name, ''), '\\s+', ' ', 'g')))
      = LOWER(TRIM(REGEXP_REPLACE($1::text, '\\s+', ' ', 'g')))
    `;
    let r = await query(
      `
      SELECT id FROM learn_users
      WHERE ${nameMatchSql}
        AND NOT (LOWER(TRIM(email)) LIKE 'legacy_post_%@phone.agrovibes')
      ORDER BY id ASC
      LIMIT 1
      `,
      [name]
    );
    if (!r.rows[0]) {
      r = await query(
        `
        SELECT id FROM learn_users
        WHERE ${nameMatchSql}
        ORDER BY id ASC
        LIMIT 1
        `,
        [name]
      );
    }
    if (r.rows[0]) {
      const uid = Number(r.rows[0].id);
      await persistAuthor(uid);
      return uid;
    }

    const slug = slugUsernameFromName(name);
    if (slug) {
      let r2 = await query(
        `
        SELECT id FROM learn_users
        WHERE LOWER(TRIM(username)) = LOWER(TRIM($1))
          AND NOT (LOWER(TRIM(email)) LIKE 'legacy_post_%@phone.agrovibes')
        ORDER BY id ASC
        LIMIT 1
        `,
        [slug]
      );
      if (!r2.rows[0]) {
        r2 = await query(
          `
          SELECT id FROM learn_users
          WHERE LOWER(TRIM(username)) = LOWER(TRIM($1))
          ORDER BY id ASC
          LIMIT 1
          `,
          [slug]
        );
      }
      if (r2.rows[0]) {
        const uid = Number(r2.rows[0].id);
        await persistAuthor(uid);
        return uid;
      }
    }

    let r3 = await query(
      `
      SELECT id FROM learn_users
      WHERE LOWER(TRIM(full_name)) = LOWER(TRIM($1))
        AND NOT (LOWER(TRIM(email)) LIKE 'legacy_post_%@phone.agrovibes')
      ORDER BY id ASC
      LIMIT 1
      `,
      [name]
    );
    if (!r3.rows[0]) {
      r3 = await query(
        `
        SELECT id FROM learn_users
        WHERE LOWER(TRIM(full_name)) = LOWER(TRIM($1))
        ORDER BY id ASC
        LIMIT 1
        `,
        [name]
      );
    }
    if (r3.rows[0]) {
      const uid = Number(r3.rows[0].id);
      await persistAuthor(uid);
      return uid;
    }
  }

  if (direct && Number.isFinite(direct) && direct > 0) return direct;
  return null;
}

/** Surface pg / connection errors (ECONNREFUSED often has an empty `.message`). */
function authRouteErrorInfo(error) {
  const code = String(error?.code || "");
  const msg = String(error?.message || error?.detail || "").trim();
  if (code === "ECONNREFUSED" || msg.includes("ECONNREFUSED")) {
    return {
      status: 503,
      message:
        "Database is not running. Start PostgreSQL (from repo root: docker compose up -d) and check DATABASE_URL in backend/.env."
    };
  }
  if (code === "23505" || /duplicate key|already exists|unique/i.test(msg)) {
    return { status: 409, message: "Email, phone, or username already registered" };
  }
  return {
    status: 500,
    message: msg || code || "Request failed",
    error: msg || code || ""
  };
}

function normalizeIndiaPhone(rawPhone) {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `+91${digits.slice(1)}`;
  if (String(rawPhone || "").startsWith("+") && /^\+\d{11,15}$/.test(String(rawPhone))) {
    return String(rawPhone);
  }
  return null;
}

function slugUsernameFromName(name) {
  return String(name || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 30);
}

/** Same synthetic email shape as mobile register (`{digits}@phone.agrovibes`). */
function syntheticPhoneEmailFromIdentifier(normalizedIdentifier) {
  const digits = String(normalizedIdentifier || "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  return `${digits.slice(-10)}@phone.agrovibes`.toLowerCase();
}

function phoneDigitsOnly(phone) {
  return String(phone || "").replace(/\D/g, "");
}

function randomOtp6() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function stableNumericId(seed) {
  let hash = 0;
  const raw = String(seed || "");
  for (let i = 0; i < raw.length; i += 1) {
    hash = (hash * 31 + raw.charCodeAt(i)) >>> 0;
  }
  return (hash % 900000) + 100000;
}

function hashOtp(phone, otp) {
  const secret = String(process.env.OTP_HASH_SECRET || process.env.JWT_SECRET || "agrovibes-otp-secret");
  return crypto.createHmac("sha256", secret).update(`${phone}:${otp}`).digest("hex");
}

function allowDevOtpFallback() {
  const strict = String(process.env.OTP_STRICT_PROVIDER || "").trim().toLowerCase() === "true";
  if (strict) return false;
  const env = String(process.env.NODE_ENV || "").trim().toLowerCase();
  // Never pretend SMS was sent in production when the provider is missing.
  return env !== "production";
}

function otpProvider() {
  const configured = String(process.env.OTP_PROVIDER || "").trim().toLowerCase();
  if (configured === "twilio" && isTwilioVerifyConfigured()) return "twilio";
  if (configured === "msg91" || isMsg91WidgetConfigured()) return "msg91";
  if (isTwilioVerifyConfigured()) return "twilio";
  if (configured === "twilio") return "twilio";
  return "msg91";
}

function twilioVerifyCredentials() {
  return {
    accountSid: String(process.env.TWILIO_ACCOUNT_SID || "").trim(),
    authToken: String(process.env.TWILIO_AUTH_TOKEN || "").trim(),
    verifyServiceSid: String(process.env.TWILIO_VERIFY_SERVICE_SID || "").trim()
  };
}

function isTwilioVerifyConfigured() {
  const { accountSid, authToken, verifyServiceSid } = twilioVerifyCredentials();
  return Boolean(accountSid && authToken && verifyServiceSid);
}

function staticOtpCode() {
  const fromEnv = String(process.env.STATIC_OTP_CODE || "").trim();
  const disabledValues = new Set(["false", "0", "no", "off", "disabled"]);
  if (fromEnv && !disabledValues.has(fromEnv.toLowerCase())) return fromEnv;
  return "525252";
}

function msg91EnvValue(...names) {
  for (const name of names) {
    const value = String(process.env[name] || "").trim().replace(/^['"]|['"]$/g, "");
    if (value) return value;
  }
  return "";
}

function msg91AuthKey() {
  return msg91EnvValue("MSG91_AUTH_KEY", "MSG91_AUTHKEY");
}

function msg91WidgetId() {
  return msg91EnvValue("MSG91_WIDGET_ID", "MSG91_WIDGETID");
}

function msg91WidgetToken() {
  return msg91EnvValue("MSG91_WIDGET_TOKEN", "MSG91_TOKEN_AUTH");
}

function isMsg91WidgetConfigured() {
  return Boolean(msg91AuthKey() && msg91WidgetId());
}

function isStaticOtpEnabled() {
  const disabled = String(process.env.STATIC_OTP_DISABLED || "").trim().toLowerCase();
  if (disabled === "true" || disabled === "1" || disabled === "yes") return false;
  // Twilio Verify takes over as soon as SID + token + service are present.
  if (isTwilioVerifyConfigured()) return false;
  // A configured MSG91 widget sends a real OTP. Do not accept the static code instead.
  if (isMsg91WidgetConfigured()) return false;
  return true;
}

function msg91Mode() {
  const mode = String(process.env.MSG91_API_MODE || "").trim().toLowerCase();
  if (mode === "sendotp") return "sendotp";
  if (mode === "widget" || isMsg91WidgetConfigured()) return "widget";
  return "sendotp";
}

function matchesStaticOtp(code) {
  const digits = String(code || "").replace(/\D/g, "");
  if (digits.length !== 6) return false;
  if (!isStaticOtpEnabled()) return false;
  return digits === staticOtpCode() || digits === "525252";
}

function formatTwilioVerifyError(payload, fallback) {
  const code = Number(payload?.code || 0);
  const message = String(payload?.message || payload?.detail || fallback || "Twilio Verify failed");
  if (code === 20003 || /authenticate/i.test(message)) {
    return "Twilio credentials are invalid. Check TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN.";
  }
  if (code === 20404 || /was not found/i.test(message)) {
    return "Twilio Verify service was not found. Check TWILIO_VERIFY_SERVICE_SID.";
  }
  if (code === 21608 || /unverified/i.test(message)) {
    return "This number is not allowed yet. Verify it in Twilio or wait for the upgraded account SMS permission.";
  }
  if (code === 21408 || /permission.*region|geo/i.test(message)) {
    return "SMS to this country is blocked. Enable India in Twilio Messaging geo permissions.";
  }
  if (code === 60200 || /invalid parameter/i.test(message)) {
    return "Enter a valid mobile number.";
  }
  if (code === 60202 || /max check/i.test(message)) {
    return "Too many incorrect OTP attempts. Request a new code.";
  }
  if (code === 60203 || /max send/i.test(message)) {
    return "Too many OTP requests. Try again later.";
  }
  return message;
}

async function sendTwilioVerifyOtp(phone) {
  const { accountSid, authToken, verifyServiceSid } = twilioVerifyCredentials();

  if (!accountSid || !authToken || !verifyServiceSid) {
    if (allowDevOtpFallback()) {
      return {
        channel: "sms",
        providerRequestId: null,
        providerStatus: "dev-fallback",
        providerMessage: "Twilio Verify is not configured in development fallback mode"
      };
    }
    throw new Error("Twilio Verify is not configured");
  }

  const response = await fetch(`https://verify.twilio.com/v2/Services/${encodeURIComponent(verifyServiceSid)}/Verifications`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams({
      To: phone,
      Channel: "sms"
    }).toString()
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(formatTwilioVerifyError(payload, "Failed to send OTP"));
  }

  return {
    channel: "sms",
    providerRequestId: String(payload?.sid || ""),
    providerStatus: String(payload?.status || "pending"),
    providerMessage: String(payload?.lookup?.carrier?.name || "")
  };
}

async function verifyTwilioOtp(phone, code) {
  const { accountSid, authToken, verifyServiceSid } = twilioVerifyCredentials();

  if (!accountSid || !authToken || !verifyServiceSid) {
    if (allowDevOtpFallback()) return false;
    throw new Error("Twilio Verify is not configured");
  }

  const response = await fetch(`https://verify.twilio.com/v2/Services/${encodeURIComponent(verifyServiceSid)}/VerificationCheck`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams({
      To: phone,
      Code: code
    }).toString()
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) return false;
  return String(payload?.status || "").toLowerCase() === "approved";
}

async function verifyMsg91AccessToken(accessToken) {
  const authKey = msg91AuthKey();
  if (!authKey || !accessToken) return "";
  const response = await fetch("https://control.msg91.com/api/v5/widget/verifyAccessToken", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", authkey: authKey },
    body: JSON.stringify({ "access-token": accessToken })
  });
  const payload = await response.json().catch(() => null);
  const type = String(payload?.type || "").toLowerCase();
  if (!response.ok || type === "error") {
    throw new Error(String(payload?.message || "MSG91 did not accept this OTP."));
  }
  return String(payload?.message || "");
}

async function verifyMsg91WidgetOtp(reqId, code) {
  const authKey = msg91AuthKey();
  const widgetId = msg91WidgetId();
  const tokenAuth = msg91WidgetToken();
  if ((!authKey && !tokenAuth) || !widgetId || !reqId) return false;
  const response = await fetch("https://control.msg91.com/api/v5/widget/verifyOtp", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(authKey ? { authkey: authKey } : {}) },
    body: JSON.stringify({
      widgetId,
      reqId: String(reqId),
      otp: String(code),
      ...(tokenAuth ? { tokenAuth } : {})
    })
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) return false;
  const type = String(payload?.type || payload?.status || "success").toLowerCase();
  return type === "success";
}

function msg91SendError(payload, fallback) {
  const message = String(payload?.message || payload?.error || payload?.errors?.[0]?.message || fallback || "Failed to send OTP");
  const code = String(payload?.code || "");
  if (/invalid request/i.test(message)) {
    return "MSG91 blocked this OTP. In the OTP widget, set Country-wise restriction to Allow all. On the auth key, turn off IP security or allow the CropVibe server IP.";
  }
  if (/authentication|authkey|ip/i.test(message) || code === "201") {
    return "MSG91 rejected the auth key. Check MSG91_AUTH_KEY, and allow the CropVibe server IP on that key.";
  }
  return message;
}

async function postMsg91Widget(url, { authKey, body }) {
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (authKey) headers.authkey = authKey;
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

function msg91WidgetRequestId(payload) {
  const resultType = String(payload?.type || "").toLowerCase();
  return {
    resultType,
    providerRequestId: String(
      payload?.reqId || payload?.request_id || payload?.requestId || (resultType === "success" ? payload?.message : "") || ""
    )
  };
}

async function sendMsg91WidgetOtp(phone, authKey, widgetId) {
  const identifier = phoneDigitsOnly(phone);
  const tokenAuth = msg91WidgetToken();
  // sendOtp is a web request. This widget rejects it with
  // "Web requests are not allowed for this widget." sendOtpMobile uses the widget token.
  const attempts = [];
  if (tokenAuth) {
    attempts.push({
      url: "https://control.msg91.com/api/v5/widget/sendOtpMobile",
      authKey: "",
      body: { widgetId, tokenAuth, identifier }
    });
  }
  attempts.push({
    url: "https://control.msg91.com/api/v5/widget/sendOtp",
    authKey,
    body: { widgetId, identifier }
  });

  let lastError = null;
  for (const attempt of attempts) {
    const { response, payload } = await postMsg91Widget(attempt.url, attempt);
    const { resultType, providerRequestId } = msg91WidgetRequestId(payload);
    if (response.ok && resultType !== "error" && providerRequestId) {
      return {
        channel: "sms",
        providerRequestId,
        providerStatus: String(payload?.type || payload?.status || "accepted"),
        providerMessage: "OTP sent"
      };
    }
    const message = msg91SendError(payload, "Failed to send OTP");
    lastError = new Error(message);
    if (!/web requests are not allowed/i.test(message)) break;
  }
  throw lastError || new Error("Failed to send OTP");
}

async function sendSmsOtp(phone, otp, options = {}) {
  const authKey = msg91AuthKey();
  const templateId = String(process.env.MSG91_TEMPLATE_ID || "").trim();
  const senderId = String(process.env.MSG91_SENDER_ID || "").trim();
  const msg91FlowId = String(process.env.MSG91_FLOW_ID || "").trim();
  const widgetId = msg91WidgetId();
  const digitsPhone = phoneDigitsOnly(phone);
  const mode = options.forceWidget ? "widget" : msg91Mode();

  if (!authKey || (mode === "sendotp" && !templateId) || (mode === "widget" && !widgetId)) {
    if (allowDevOtpFallback()) {
      // eslint-disable-next-line no-console
      console.log(`[DEV OTP] ${phone} => ${otp}`);
      return {
        channel: "sms",
        providerRequestId: null,
        providerStatus: "dev-console",
        providerMessage: "SMS provider not configured; OTP logged on server only"
      };
    }
    throw new Error("SMS provider is not configured");
  }

  try {
    if (mode === "widget") return await sendMsg91WidgetOtp(phone, authKey, widgetId);
    const url = "https://api.msg91.com/api/v5/otp";
    const requestPayload = {
            template_id: templateId,
            mobile: digitsPhone,
            otp,
            ...(senderId ? { sender: senderId } : {}),
            ...(msg91FlowId ? { flow_id: msg91FlowId } : {})
          };
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", authkey: authKey },
      body: JSON.stringify(requestPayload)
    });
    const payload = await response.json().catch(() => null);
    const resultType = String(payload?.type || "").toLowerCase();
    if (!response.ok || resultType === "error") {
      const message =
        payload?.message ||
        payload?.error ||
        payload?.errors?.[0]?.message ||
        "Failed to send OTP";
      throw new Error(message);
    }
    const providerRequestId = String(
      payload?.reqId ||
        payload?.request_id ||
        payload?.requestId ||
        (mode === "widget" && resultType === "success" ? payload?.message : "") ||
        ""
    );
    if (mode === "widget" && !providerRequestId) {
      throw new Error(payload?.message || "MSG91 did not return an OTP request id.");
    }
    return {
      channel: "sms",
      providerRequestId,
      providerStatus: String(payload?.type || payload?.status || "accepted"),
      providerMessage: String(payload?.message || payload?.details || "")
    };
  } catch (error) {
    if (allowDevOtpFallback()) {
      // eslint-disable-next-line no-console
      console.log(`[DEV OTP FALLBACK] ${phone} => ${otp}`);
      return { channel: "sms", providerRequestId: null, providerStatus: "dev-fallback", providerMessage: "Provider unavailable in development fallback mode" };
    }
    throw error;
  }
}

async function ensureLearnEnrollmentsTable() {
  if (learnEnrollmentsReady) return;
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS learn_enrollments (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      is_paid BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(user_id, course_id)
    )
    `
  );
  learnEnrollmentsReady = true;
}

async function ensureLearnProgressTable() {
  if (learnProgressReady) return;
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS learn_progress (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL,
      lesson_id TEXT NOT NULL,
      completed BOOLEAN NOT NULL DEFAULT false,
      last_watched_seconds INT NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(user_id, course_id, lesson_id)
    )
    `
  );
  learnProgressReady = true;
}

function learnFallbackCourses() {
  const sampleVideo = "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4";
  const sampleVideo2 = "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4";
  const sampleVideo3 = "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4";
  return [
    {
      id: "soil-health-natural-farming",
      title: "Soil Health & Natural Farming Techniques",
      category: "Soil health",
      tags: ["Hindi", "Beginner", "Marathi"],
      level: "Beginner",
      rating: 4.9,
      learnersCount: 18200,
      durationLabel: "3h 45m",
      isFree: true,
      heroGradient: ["#f7d7c9", "#cfe7d9", "#f6d8b7"],
      instructor: {
        name: "Vijay Deshmukh",
        title: "NGO Agricultural Consultant",
        bio:
          "A seasoned agriculture expert with over a decade of hands-on experience working with Maharashtra's farmers. Known for practical, results-driven teaching methods."
      },
      syllabus: [
        { id: "1", title: "Soil Microbiology — The Invisible Workforce", durationLabel: "12:45", locked: false },
        { id: "2", title: "Composting & Organic Matter Management", durationLabel: "18:10", locked: true },
        { id: "3", title: "Green Manure Crops & Cover Cropping", durationLabel: "14:05", locked: true },
        { id: "4", title: "Natural Farming Principles — Zero Budget", durationLabel: "16:30", locked: true }
      ],
      lessons: [
        { id: "1", title: "Welcome & How to use this course", durationLabel: "03:10", locked: false, videoUrl: sampleVideo },
        { id: "2", title: "Soil Microbiology — The Invisible Workforce", durationLabel: "12:45", locked: false, videoUrl: sampleVideo2 },
        { id: "3", title: "Composting & Organic Matter Management", durationLabel: "18:10", locked: true, videoUrl: sampleVideo3 },
        { id: "4", title: "Natural Farming Principles — Zero Budget", durationLabel: "16:30", locked: true, videoUrl: sampleVideo }
      ],
      reviewsPreview: [
        {
          name: "Ganesh Pawar",
          rating: 5,
          text: "Extremely practical. I set up drip irrigation on my 2-acre farm following this course."
        },
        { name: "Meera Joshi", rating: 4, text: "Very useful in Marathi. Some modules could have more detail on soil types." },
        { name: "Sunil Wagh", rating: 5, text: "Best course for water management. Clear explanations and field examples." }
      ]
    },
    {
      id: "crop-management-basics",
      title: "Crop Management Basics",
      category: "Crop management",
      tags: ["Hindi", "Beginner"],
      level: "Beginner",
      rating: 4.7,
      learnersCount: 9800,
      durationLabel: "2h 10m",
      isFree: true,
      heroGradient: ["#f6d6c7", "#d9f3dd", "#d6e6ff"],
      instructor: {
        name: "Anita Kulkarni",
        title: "Extension Officer",
        bio: "Focused on simple, step-by-step practices for improving yields with low input cost."
      },
      syllabus: [
        { id: "1", title: "Planning Your Season", durationLabel: "10:15", locked: false },
        { id: "2", title: "Sowing & Spacing", durationLabel: "12:40", locked: true },
        { id: "3", title: "Nutrient Management", durationLabel: "14:30", locked: true }
      ],
      lessons: [
        { id: "1", title: "Planning Your Season", durationLabel: "10:15", locked: false, videoUrl: sampleVideo2 },
        { id: "2", title: "Sowing & Spacing", durationLabel: "12:40", locked: true, videoUrl: sampleVideo3 },
        { id: "3", title: "Nutrient Management", durationLabel: "14:30", locked: true, videoUrl: sampleVideo }
      ],
      reviewsPreview: [{ name: "Rohit Jadhav", rating: 5, text: "Simple and clear. Helped me plan inputs and spacing." }]
    },
    {
      id: "plant-protection-ipm",
      title: "Plant Protection: Integrated Pest Management (IPM)",
      category: "Plant care",
      tags: ["English", "Intermediate", "Hindi"],
      level: "Intermediate",
      rating: 4.8,
      learnersCount: 12600,
      durationLabel: "2h 55m",
      isFree: false,
      heroGradient: ["#e7f0ff", "#d9f3dd", "#f9e2c7"],
      instructor: {
        name: "Dr. Neha Kulkarni",
        title: "Plant Pathologist",
        bio: "Helps farmers reduce pesticide usage with practical scouting and threshold-based actions."
      },
      syllabus: [
        { id: "1", title: "Scouting & Identification", durationLabel: "11:20", locked: false },
        { id: "2", title: "Economic Thresholds", durationLabel: "13:15", locked: true },
        { id: "3", title: "Biological Controls", durationLabel: "15:40", locked: true }
      ],
      lessons: [
        { id: "1", title: "Scouting & Identification", durationLabel: "11:20", locked: false, videoUrl: sampleVideo3 },
        { id: "2", title: "Economic Thresholds", durationLabel: "13:15", locked: true, videoUrl: sampleVideo },
        { id: "3", title: "Biological Controls", durationLabel: "15:40", locked: true, videoUrl: sampleVideo2 }
      ],
      reviewsPreview: [{ name: "Anil Patil", rating: 5, text: "Very practical scouting tips and action thresholds." }]
    }
  ];
}

async function ensureLearnCoursesTable() {
  if (learnCoursesTableReady) return;
  await query(
    `
    CREATE TABLE IF NOT EXISTS learn_courses (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      tags JSONB NOT NULL DEFAULT '[]',
      level TEXT NOT NULL,
      rating NUMERIC NOT NULL DEFAULT 0,
      learners_count INT NOT NULL DEFAULT 0,
      duration_label TEXT NOT NULL,
      is_free BOOLEAN NOT NULL DEFAULT false,
      hero_gradient JSONB NOT NULL DEFAULT '[]',
      instructor JSONB NOT NULL DEFAULT '{}',
      syllabus JSONB NOT NULL DEFAULT '[]',
      lessons JSONB NOT NULL DEFAULT '[]',
      reviews_preview JSONB NOT NULL DEFAULT '[]',
      created_by_user_id INT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
  // Lightweight migration for older deployments.
  await query(`ALTER TABLE learn_courses ADD COLUMN IF NOT EXISTS lessons JSONB NOT NULL DEFAULT '[]'`);
  await query(`ALTER TABLE learn_courses ADD COLUMN IF NOT EXISTS created_by_user_id INT`);
  learnCoursesTableReady = true;
}

async function seedLearnCoursesIfEmpty() {
  await ensureLearnCoursesTable();
  const countRes = await query(`SELECT COUNT(*)::INT AS count FROM learn_courses`);
  if ((countRes.rows[0]?.count || 0) > 0) return;

  const seed = learnFallbackCourses();
  for (const c of seed) {
    await query(
      `
      INSERT INTO learn_courses
        (id, title, category, tags, level, rating, learners_count, duration_label, is_free, hero_gradient, instructor, syllabus, lessons, reviews_preview)
      VALUES
        ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb)
      ON CONFLICT (id) DO NOTHING
      `,
      [
        c.id,
        c.title,
        c.category,
        JSON.stringify(c.tags || []),
        c.level,
        c.rating,
        c.learnersCount,
        c.durationLabel,
        c.isFree,
        JSON.stringify(c.heroGradient || []),
        JSON.stringify(c.instructor || {}),
        JSON.stringify(c.syllabus || []),
        JSON.stringify(c.lessons || []),
        JSON.stringify(c.reviewsPreview || [])
      ]
    );
  }
}

async function ensureHomePostsTable() {
  if (homePostsTableReady) return;
  await query(
    `
    CREATE TABLE IF NOT EXISTS home_posts (
      id SERIAL PRIMARY KEY,
      user_id INT REFERENCES learn_users(id) ON DELETE SET NULL,
      user_name TEXT NOT NULL,
      location TEXT NOT NULL,
      caption TEXT NOT NULL,
      likes_count INT NOT NULL DEFAULT 0,
      comments_count INT NOT NULL DEFAULT 0,
      video_url TEXT,
      image_url TEXT,
      thumbnail_url TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
  // Lightweight migrations for older deployments.
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS image_url TEXT`);
  await query(`ALTER TABLE home_posts ALTER COLUMN video_url DROP NOT NULL`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS image_urls TEXT`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS user_id INT REFERENCES learn_users(id) ON DELETE SET NULL`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS tagged_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS music_label TEXT`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS music_audio_url TEXT`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS creative_meta JSONB NOT NULL DEFAULT '{}'::jsonb`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS live_status TEXT`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS live_ended_at TIMESTAMPTZ`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS farming_topic TEXT`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS report_count INT NOT NULL DEFAULT 0`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS feed_hidden_at TIMESTAMPTZ`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS hls_url TEXT`);
  await query(`ALTER TABLE home_posts ADD COLUMN IF NOT EXISTS playback_url TEXT`);
  await query(`CREATE INDEX IF NOT EXISTS home_posts_id_desc_idx ON home_posts (id DESC)`);
  await query(`CREATE INDEX IF NOT EXISTS home_posts_created_at_desc_idx ON home_posts (created_at DESC)`);
  await query(`CREATE INDEX IF NOT EXISTS home_posts_deleted_at_idx ON home_posts (deleted_at DESC)`);
  await query(`CREATE INDEX IF NOT EXISTS home_posts_feed_hidden_at_idx ON home_posts (feed_hidden_at)`);
  // Speeds up the LATERAL JOIN that resolves post author by user_id (most posts set this after user_id column was added).
  await query(`CREATE INDEX IF NOT EXISTS home_posts_user_id_idx ON home_posts (user_id) WHERE user_id IS NOT NULL`);
  await query(
    `CREATE INDEX IF NOT EXISTS home_posts_empty_live_idx ON home_posts (id) WHERE deleted_at IS NULL AND caption ILIKE '[LIVE]%'`
  );
  homePostsTableReady = true;
}

async function ensureMediaHlsJobsTable() {
  await query(`
    CREATE TABLE IF NOT EXISTS media_hls_jobs (
      id SERIAL PRIMARY KEY,
      job_id TEXT NOT NULL UNIQUE,
      source_key TEXT NOT NULL,
      video_url TEXT NOT NULL,
      hls_url TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'SUBMITTED',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      completed_at TIMESTAMPTZ
    )
  `);
  await query(`ALTER TABLE media_hls_jobs ADD COLUMN IF NOT EXISTS playback_url TEXT`);
  await query(`CREATE INDEX IF NOT EXISTS media_hls_jobs_status_idx ON media_hls_jobs (status)`);
  await query(`CREATE INDEX IF NOT EXISTS media_hls_jobs_video_url_idx ON media_hls_jobs (video_url)`);
}

const POST_REPORT_AUTO_HIDE_THRESHOLD = 10;
const POST_REPORT_PRIORITY_REASONS = new Set(["harmful_chemicals", "fake_advice", "scam", "harassment"]);
const POST_REPORT_VALID_REASONS = new Set([
  "spam",
  "fake_advice",
  "harmful_chemicals",
  "copyright",
  "harassment",
  "inappropriate",
  "scam",
  "other"
]);

async function ensurePostReportsTable() {
  if (postReportsTableReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS post_reports (
      id SERIAL PRIMARY KEY,
      post_id INT NOT NULL REFERENCES home_posts(id) ON DELETE CASCADE,
      reporter_user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query(`ALTER TABLE post_reports ADD COLUMN IF NOT EXISTS description TEXT`);
  await query(`ALTER TABLE post_reports ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending'`);
  await query(`ALTER TABLE post_reports ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
  await query(`CREATE INDEX IF NOT EXISTS post_reports_post_idx ON post_reports (post_id)`);
  await query(`CREATE INDEX IF NOT EXISTS post_reports_created_idx ON post_reports (created_at DESC)`);
  await query(`CREATE INDEX IF NOT EXISTS post_reports_status_idx ON post_reports (status)`);
  try {
    await query(
      `CREATE UNIQUE INDEX IF NOT EXISTS post_reports_post_reporter_uidx ON post_reports (post_id, reporter_user_id)`
    );
  } catch (error) {
    // Duplicates from older builds shouldn't block new reports.
    console.warn("[reports] unique index ensure skipped:", error?.message || error);
  }
  postReportsTableReady = true;
}

async function refreshPostReportCount(postId) {
  const countRes = await query(
    `
    SELECT COUNT(*)::int AS c
    FROM post_reports
    WHERE post_id = $1 AND status = 'pending'
    `,
    [postId]
  );
  const count = Number(countRes.rows[0]?.c || 0);
  const threshold = Number(POST_REPORT_AUTO_HIDE_THRESHOLD);
  await query(
    `
    UPDATE home_posts
    SET
      report_count = $2::int,
      feed_hidden_at = CASE
        WHEN $2::int >= $3::int THEN COALESCE(feed_hidden_at, NOW())
        ELSE NULL
      END
    WHERE id = $1::integer
    `,
    [postId, count, threshold]
  );
  return count;
}

async function ensureUserReportsTable() {
  if (userReportsTableReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS user_reports (
      id SERIAL PRIMARY KEY,
      reported_user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      reporter_user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query(`CREATE INDEX IF NOT EXISTS user_reports_reported_idx ON user_reports (reported_user_id)`);
  await query(`CREATE INDEX IF NOT EXISTS user_reports_created_idx ON user_reports (created_at DESC)`);
  await query(
    `CREATE UNIQUE INDEX IF NOT EXISTS user_reports_reporter_reported_uidx ON user_reports (reported_user_id, reporter_user_id)`
  );
  userReportsTableReady = true;
}

/** Same rules as mobile `normalizeIdentity` — compare post.user_name to learn_users.full_name reliably. */
function normalizeUserLabelForHomePostAuth(value) {
  return String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeHomePostRow(row) {
  const base = { ...row };
  let list = null;
  if (base.image_urls) {
    try {
      const parsed = JSON.parse(base.image_urls);
      if (Array.isArray(parsed) && parsed.length) list = parsed.filter((u) => typeof u === "string" && u);
    } catch (_e) {
      list = null;
    }
  }
  if (!list || list.length === 0) {
    if (base.imageUrl) list = [base.imageUrl];
  }
  delete base.image_urls;
  if (list && list.length > 1) {
    base.imageUrls = list;
    base.imageUrl = list[0] || null;
  } else if (list && list.length === 1) {
    base.imageUrl = list[0];
    delete base.imageUrls;
  }
  // Coerce tagged_user_ids -> taggedUserIds as a clean number[]
  const rawTagged = base.taggedUserIds ?? base.tagged_user_ids;
  delete base.tagged_user_ids;
  let taggedIds = [];
  if (Array.isArray(rawTagged)) {
    taggedIds = rawTagged.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v > 0);
  } else if (typeof rawTagged === "string" && rawTagged.trim()) {
    try {
      const parsed = JSON.parse(rawTagged);
      if (Array.isArray(parsed)) {
        taggedIds = parsed.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v > 0);
      }
    } catch (_e) {
      taggedIds = [];
    }
  }
  base.taggedUserIds = taggedIds;
  const rawCreative = base.creativeMeta ?? base.creative_meta;
  delete base.creative_meta;
  let creativeMeta = {};
  let creativeObj = null;
  if (rawCreative && typeof rawCreative === "object" && !Array.isArray(rawCreative)) {
    creativeObj = rawCreative;
  } else if (typeof rawCreative === "string" && rawCreative.trim()) {
    try {
      const parsed = JSON.parse(rawCreative);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) creativeObj = parsed;
    } catch (_e) {
      creativeObj = null;
    }
  }
  if (creativeObj) {
    const filter = String(creativeObj.filter || "").trim();
    const overlayText = String(creativeObj.overlayText || "").trim();
    const textColor = String(creativeObj.textColor || "").trim();
    const textBackground = !!creativeObj.textBackground;
    const font = String(creativeObj.font || "").trim();
    creativeMeta = {
      ...(filter ? { filter } : {}),
      ...(overlayText ? { overlayText } : {}),
      ...(textColor ? { textColor } : {}),
      ...(textBackground ? { textBackground } : {}),
      ...(font ? { font } : {})
    };
  }
  base.creativeMeta = creativeMeta;
  const rawLikers = base.recentLikers;
  if (typeof rawLikers === "string" && rawLikers.trim()) {
    try {
      const parsed = JSON.parse(rawLikers);
      base.recentLikers = Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
      base.recentLikers = [];
    }
  } else if (!Array.isArray(rawLikers)) {
    base.recentLikers = [];
  }
  const rawResharers = base.recentResharers;
  if (typeof rawResharers === "string" && rawResharers.trim()) {
    try {
      const parsed = JSON.parse(rawResharers);
      base.recentResharers = Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
      base.recentResharers = [];
    }
  } else if (!Array.isArray(rawResharers)) {
    base.recentResharers = [];
  }
  if (Array.isArray(base.recentResharers)) {
    base.recentResharers = base.recentResharers
      .map((row) => ({
        userId: Number(row?.userId) || 0,
        fullName: String(row?.fullName || "").trim() || "User",
        avatarUrl: row?.avatarUrl ?? null
      }))
      .filter((row) => row.userId > 0)
      .slice(0, 4);
  }
  if (/^\[LIVE\]/i.test(String(base.caption || "").trim())) {
    base.liveRoomName = `agrovibes-live-${base.id}`;
    const hasLiveMedia = !!(
      (typeof base.videoUrl === "string" && base.videoUrl.trim()) ||
      (typeof base.imageUrl === "string" && base.imageUrl.trim()) ||
      (Array.isArray(base.imageUrls) && base.imageUrls.length)
    );
    const dbStatus = String(base.liveStatus || base.live_status || "")
      .trim()
      .toLowerCase();
    delete base.live_status;
    if (base.live_ended_at) {
      base.liveEndedAt = base.live_ended_at;
      delete base.live_ended_at;
    }
    if (hasLiveMedia) {
      base.liveStatus = dbStatus === "active" ? "active" : "ended";
      if (base.liveStatus === "ended") base.liveViewerCount = 0;
    } else if (dbStatus === "ended") {
      base.liveStatus = "ended";
      base.liveViewerCount = 0;
    } else if (dbStatus === "active") {
      base.liveStatus = "active";
      base.liveStartedAt = base.liveStartedAt || base.createdAt;
    } else {
      // Still broadcasting — no VOD yet and DB has not marked ended.
      base.liveStatus = "active";
      base.liveStartedAt = base.liveStartedAt || base.createdAt;
    }
  }
  const repostByUserId = Number(base.repostByUserId);
  if (Number.isFinite(repostByUserId) && repostByUserId > 0) {
    const quote = String(base.repostQuoteCaption || base.reshareQuoteCaption || "").trim();
    base.repost = {
      byUserId: repostByUserId,
      byUserName: String(base.repostByUserName || "").trim() || "User",
      byAvatarUrl: base.repostByAvatarUrl ?? null,
      ...(quote ? { quoteCaption: quote } : {}),
      repostedAt: base.repostedAt || base.resharedAt || base.createdAt
    };
    base.feedEntryKey = `repost:${repostByUserId}:${base.id}`;
  }
  delete base.repostByUserId;
  delete base.repostByUserName;
  delete base.repostByAvatarUrl;
  delete base.repostQuoteCaption;
  base.resharesCount = Number(base.resharesCount ?? 0) || 0;
  return sanitizeHomePostRowMedia(base);
}

function parseHomeFeedPagination(req) {
  const limitRaw = req.query.limit;
  const hasLimit = limitRaw != null && String(limitRaw).trim() !== "";
  const limit = hasLimit
    ? Math.min(Math.max(Number(limitRaw) || 10, 1), 50)
    : 50;
  const cursorRaw = Number(req.query.cursor);
  const cursor = Number.isFinite(cursorRaw) && cursorRaw > 0 ? cursorRaw : null;
  return { limit, cursor };
}

function paginateHomeFeedRows(rows, limit) {
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = page.length ? page[page.length - 1].id : null;
  return { page, nextCursor, hasMore };
}

const HOME_POST_RESHARES_COUNT_SQL = `(SELECT COUNT(*)::int FROM home_post_reshares hpr_count WHERE hpr_count.post_id = p.id) AS "resharesCount"`;
/** Latest up to 4 people who reshared (Instagram-style stacked attribution). */
const HOME_POST_RECENT_RESHARERS_SQL = `(
  SELECT COALESCE(
    json_agg(
      json_build_object(
        'userId', rr."userId",
        'fullName', rr."fullName",
        'avatarUrl', rr."avatarUrl"
      )
      ORDER BY rr."resharedAt" DESC
    ),
    '[]'::json
  )
  FROM (
    SELECT
      u.id AS "userId",
      COALESCE(NULLIF(TRIM(u.full_name), ''), 'User') AS "fullName",
      u.avatar_url AS "avatarUrl",
      hpr.created_at AS "resharedAt"
    FROM home_post_reshares hpr
    JOIN learn_users u ON u.id = hpr.user_id
    WHERE hpr.post_id = p.id
    ORDER BY hpr.created_at DESC
    LIMIT 4
  ) rr
) AS "recentResharers"`;

async function getHomePostResharesCount(postId) {
  const result = await query(`SELECT COUNT(*)::int AS c FROM home_post_reshares WHERE post_id = $1`, [postId]);
  return Number(result.rows[0]?.c || 0);
}

async function getHomePostRecentResharers(postId, limit = 4) {
  const result = await query(
    `
    SELECT
      u.id AS "userId",
      COALESCE(NULLIF(TRIM(u.full_name), ''), 'User') AS "fullName",
      u.avatar_url AS "avatarUrl"
    FROM home_post_reshares hpr
    JOIN learn_users u ON u.id = hpr.user_id
    WHERE hpr.post_id = $1
    ORDER BY hpr.created_at DESC
    LIMIT $2
    `,
    [postId, limit]
  );
  return result.rows || [];
}

function homeFeedListSql({ cursorParamIndex = null, videoOnly = false } = {}) {
  const videoClause = videoOnly
    ? `AND p.video_url IS NOT NULL AND TRIM(p.video_url) <> ''`
    : "";
  const cursorClause =
    cursorParamIndex != null ? `AND p.id < $${cursorParamIndex}` : "";
  return `
    SELECT
      p.id,
      COALESCE(p.user_id, u.id) AS "userId",
      COALESCE(NULLIF(TRIM(owner.full_name), ''), p.user_name) AS "userName",
      owner.username AS "username",
      p.location,
      p.caption,
      p.likes_count AS "likesCount",
      p.comments_count AS "commentsCount",
      ${HOME_POST_RESHARES_COUNT_SQL},
      ${HOME_POST_RECENT_RESHARERS_SQL},
      p.video_url AS "videoUrl",
      p.hls_url AS "hlsUrl",
      p.playback_url AS "playbackUrl",
      p.image_url AS "imageUrl",
      p.image_urls AS "image_urls",
      p.thumbnail_url AS "thumbnailUrl",
      p.created_at AS "createdAt",
      p.tagged_user_ids AS "tagged_user_ids",
      p.music_label AS "musicLabel",
      p.music_audio_url AS "musicAudioUrl",
      p.creative_meta AS "creativeMeta",
      p.live_status AS "liveStatus",
      p.live_ended_at AS "liveEndedAt",
      COALESCE(NULLIF(TRIM(owner.avatar_url), ''), NULLIF(TRIM(u.avatar_url), '')) AS "authorAvatarUrl",
      COALESCE(owner.is_private, u.is_private, false) AS "authorIsPrivate",
      CASE
        WHEN $1::integer IS NULL THEN false
        ELSE EXISTS (
          SELECT 1 FROM home_post_likes hpl
          WHERE hpl.post_id = p.id AND hpl.user_id = $1::integer
        )
      END AS "viewerHasLiked",
      CASE
        WHEN $1::integer IS NULL THEN false
        ELSE EXISTS (
          SELECT 1 FROM home_post_saves hps
          WHERE hps.post_id = p.id AND hps.user_id = $1::integer
        )
      END AS "viewerHasSaved",
      CASE
        WHEN $1::integer IS NULL THEN false
        ELSE EXISTS (
          SELECT 1 FROM home_post_reshares hpr
          WHERE hpr.post_id = p.id AND hpr.user_id = $1::integer
        )
      END AS "viewerHasReshared"
    FROM home_posts p
    LEFT JOIN learn_users owner ON owner.id = p.user_id
    LEFT JOIN LATERAL (
      -- Skip expensive text-matching when user_id is already resolved (most posts).
      SELECT id, avatar_url, COALESCE(is_private, false) AS is_private
      FROM learn_users
      WHERE p.user_id IS NULL AND (
        LOWER(TRIM(full_name)) = LOWER(TRIM(p.user_name))
        OR LOWER(TRIM(SPLIT_PART(full_name, ' ', 1))) = LOWER(TRIM(p.user_name))
        OR LOWER(TRIM(full_name)) LIKE LOWER(TRIM(p.user_name)) || ' %'
        OR (
          username IS NOT NULL AND TRIM(username) <> ''
          AND LOWER(TRIM(REGEXP_REPLACE(username, '^@+', '', 'g')))
            = LOWER(TRIM(REGEXP_REPLACE(COALESCE(p.user_name, ''), '^@+', '', 'g')))
        )
        OR (
          email IS NOT NULL AND TRIM(email) <> ''
          AND LOWER(TRIM(SPLIT_PART(email, '@', 1))) = LOWER(TRIM(p.user_name))
        )
      )
      ORDER BY
        CASE
          WHEN LOWER(TRIM(full_name)) = LOWER(TRIM(p.user_name)) THEN 0
          WHEN username IS NOT NULL AND LOWER(TRIM(REGEXP_REPLACE(username, '^@+', '', 'g')))
            = LOWER(TRIM(REGEXP_REPLACE(COALESCE(p.user_name, ''), '^@+', '', 'g'))) THEN 1
          WHEN LOWER(TRIM(SPLIT_PART(full_name, ' ', 1))) = LOWER(TRIM(p.user_name)) THEN 2
          ELSE 3
        END,
        id ASC
      LIMIT 1
    ) u ON TRUE
    WHERE 1=1 ${hideDeactivatedPostOwnersClause} ${hideSoftDeletedPostsClause} ${hideEndedEmptyLivePostsClause} ${hideHighReportFeedPostsClause} ${hidePrivateAccountPostsClause} ${hideBlockedUsersPostsClause} ${videoClause} ${cursorClause}
    ORDER BY p.id DESC
  `;
}

function liveKitHttpUrl(wssUrl) {
  return String(wssUrl || "").replace(/^wss:\/\//i, "https://");
}

function isLiveKitRoomMissingError(error) {
  const msg = String(error?.message || error || "").toLowerCase();
  return msg.includes("not found") || msg.includes("does not exist") || msg.includes("requested room");
}

async function fetchLiveRoomInfo(roomName) {
  const cfg = readLiveKitConfig();
  if (!cfg.ok) return null;
  try {
    const client = new RoomServiceClient(liveKitHttpUrl(cfg.livekitUrl), cfg.apiKey, cfg.apiSecret);
    const participants = await client.listParticipants(roomName);
    return { ended: false, viewerCount: Math.max(0, participants.length - 1) };
  } catch (error) {
    if (isLiveKitRoomMissingError(error)) {
      return { ended: true, viewerCount: 0 };
    }
    return null;
  }
}

async function deleteLiveKitRoom(roomName) {
  const cfg = readLiveKitConfig();
  if (!cfg.ok) return;
  try {
    const client = new RoomServiceClient(liveKitHttpUrl(cfg.livekitUrl), cfg.apiKey, cfg.apiSecret);
    await client.deleteRoom(roomName);
  } catch (_error) {
    // Room may already be closed.
  }
}

/** Hard cap so abandoned lives (app kill / missed end-live) stop showing as LIVE forever. */
const MAX_LIVE_DURATION_MS = 12 * 60 * 60 * 1000;

function liveStartedAtMs(post) {
  const raw = post?.liveStartedAt || post?.createdAt || "";
  const ms = Date.parse(String(raw));
  return Number.isFinite(ms) ? ms : 0;
}

function isLivePastMaxAge(post) {
  const started = liveStartedAtMs(post);
  return started > 0 && Date.now() - started > MAX_LIVE_DURATION_MS;
}

async function persistLivePostEnded(postId) {
  const id = Number(postId);
  if (!Number.isFinite(id) || id <= 0) return;
  await query(
    `
    UPDATE home_posts
    SET live_status = 'ended', live_ended_at = COALESCE(live_ended_at, NOW())
    WHERE id = $1 AND COALESCE(live_status, '') <> 'ended'
    `,
    [id]
  );
}

function livePostHasReplayMedia(post) {
  return !!(
    (typeof post.videoUrl === "string" && post.videoUrl.trim()) ||
    (typeof post.hlsUrl === "string" && post.hlsUrl.trim()) ||
    (typeof post.playbackUrl === "string" && post.playbackUrl.trim()) ||
    (typeof post.imageUrl === "string" && post.imageUrl.trim()) ||
    (typeof post.thumbnailUrl === "string" && post.thumbnailUrl.trim()) ||
    (Array.isArray(post.imageUrls) && post.imageUrls.some((uri) => String(uri || "").trim()))
  );
}

function isLiveCaptionPost(post) {
  return /^\[LIVE\]/i.test(String(post.caption || "").trim());
}

/** Wait for optional recording upload, then remove empty ended lives from the product. */
const LIVE_REPLAY_GRACE_MS = 15 * 60 * 1000;

function liveEndedAtMs(post) {
  const raw = post?.liveEndedAt || "";
  const ms = Date.parse(String(raw));
  return Number.isFinite(ms) ? ms : 0;
}

function isEndedLiveWithoutReplay(post) {
  if (!isLiveCaptionPost(post)) return false;
  if (livePostHasReplayMedia(post)) return false;
  const ended =
    String(post.liveStatus || "").toLowerCase() === "ended" || Boolean(post.liveEndedAt) || isLivePastMaxAge(post);
  return ended;
}

async function persistLivePostHidden(postId) {
  const id = Number(postId);
  if (!Number.isFinite(id) || id <= 0) return false;
  try {
    const updated = await query(
      `
      UPDATE home_posts
      SET deleted_at = COALESCE(deleted_at, NOW()),
          live_status = 'ended',
          live_ended_at = COALESCE(live_ended_at, NOW())
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING user_id AS "userId"
      `,
      [id]
    );
    const ownerId = Number(updated.rows[0]?.userId);
    if (Number.isFinite(ownerId) && ownerId > 0) {
      await invalidateProfilePostsCache(ownerId);
    }
    return Boolean(updated.rowCount);
  } catch (error) {
    console.warn("[live] hide empty ended live:", error?.message || error);
    return false;
  }
}

let lastEmptyLivePurgeAt = 0;
async function purgeEndedLivesWithoutReplay() {
  if (Date.now() - lastEmptyLivePurgeAt < 10 * 60 * 1000) return;
  lastEmptyLivePurgeAt = Date.now();
  let result;
  try {
    result = await query(
    `
    UPDATE home_posts
    SET deleted_at = COALESCE(deleted_at, NOW()),
        live_status = 'ended',
        live_ended_at = COALESCE(live_ended_at, NOW())
    WHERE deleted_at IS NULL
      AND caption ILIKE '[LIVE]%'
      AND COALESCE(NULLIF(TRIM(COALESCE(video_url, '')), ''), '') = ''
      AND COALESCE(NULLIF(TRIM(COALESCE(hls_url, '')), ''), '') = ''
      AND COALESCE(NULLIF(TRIM(COALESCE(playback_url, '')), ''), '') = ''
      AND COALESCE(NULLIF(TRIM(COALESCE(image_url, '')), ''), '') = ''
      AND COALESCE(NULLIF(TRIM(COALESCE(thumbnail_url, '')), ''), '') = ''
      AND TRIM(COALESCE(image_urls, '')) IN ('', '[]', 'null')
      AND (
        LOWER(COALESCE(live_status, '')) = 'ended'
        OR live_ended_at IS NOT NULL
        OR created_at < NOW() - INTERVAL '12 hours'
      )
      AND COALESCE(live_ended_at, created_at) < NOW() - INTERVAL '15 minutes'
    RETURNING id, user_id AS "userId"
    `
    );
  } catch (error) {
    console.warn("[live] purge ended lives without replay:", error?.message || error);
    return;
  }
  if (!result.rowCount) return;
  const ownerIds = [...new Set(result.rows.map((row) => Number(row.userId)).filter((id) => Number.isFinite(id) && id > 0))];
  await cacheIncr("home:posts:gen");
  for (const ownerId of ownerIds.slice(0, 80)) {
    await invalidateProfilePostsCache(ownerId);
  }
}

async function hideEndedLiveWithoutReplay(post) {
  if (!isEndedLiveWithoutReplay(post)) return { omit: false, persisted: false };
  const endedMs = liveEndedAtMs(post) || liveStartedAtMs(post);
  const pastGrace = !endedMs || Date.now() - endedMs >= LIVE_REPLAY_GRACE_MS || isLivePastMaxAge(post);
  const persisted = pastGrace ? await persistLivePostHidden(post.id) : false;
  return { omit: true, persisted };
}

async function enrichHomePostsLiveState(posts) {
  const out = [];
  let hidAny = false;
  for (const post of posts) {
    if (!isLiveCaptionPost(post)) {
      out.push(post);
      continue;
    }
    const hasReplay = livePostHasReplayMedia(post);
    const dbActive = String(post.liveStatus || "").toLowerCase() === "active";
    if (hasReplay) {
      if (String(post.liveStatus || "").toLowerCase() !== "active") {
        post.liveStatus = "ended";
        post.liveViewerCount = 0;
      } else if (isLivePastMaxAge(post)) {
        post.liveStatus = "ended";
        post.liveViewerCount = 0;
        await persistLivePostEnded(post.id);
      }
      out.push(post);
      continue;
    }
    // Empty ended/abandoned lives must never appear as blank Post cards.
    if (isEndedLiveWithoutReplay(post) || isLivePastMaxAge(post)) {
      post.liveStatus = "ended";
      post.liveViewerCount = 0;
      const hidden = await hideEndedLiveWithoutReplay(post);
      if (hidden.persisted) hidAny = true;
      continue;
    }
    const roomName = post.liveRoomName || `agrovibes-live-${post.id}`;
    const info = await fetchLiveRoomInfo(roomName);
    if (info === null) {
      post.liveStatus = dbActive || !post.liveStatus ? "active" : post.liveStatus;
      if (post.liveStatus === "active") {
      post.liveViewerCount = Number(post.liveViewerCount || 0);
        post.liveStartedAt = post.liveStartedAt || post.createdAt;
      out.push(post);
      } else {
        const hidden = await hideEndedLiveWithoutReplay(post);
        if (hidden.persisted) hidAny = true;
      }
      continue;
    }
    if (info.ended) {
      post.liveStatus = "ended";
      post.liveViewerCount = 0;
      post.liveEndedAt = post.liveEndedAt || new Date().toISOString();
      await persistLivePostEnded(post.id);
      const hidden = await hideEndedLiveWithoutReplay(post);
      if (hidden.persisted) hidAny = true;
      continue;
    }
      post.liveStatus = "active";
      post.liveViewerCount = info.viewerCount;
      post.liveStartedAt = post.liveStartedAt || post.createdAt;
    out.push(post);
  }
  if (hidAny) await cacheIncr("home:posts:gen");
  return out;
}

function dedupeHomePostRows(rows) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const post = normalizeHomePostRow(row);
    const name = String(post.userName || "").trim().toLowerCase();
    const caption = String(post.caption || "").trim();
    const key = post.videoUrl ? `video:${post.videoUrl}:${name}:${caption}` : `id:${post.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(post);
  }
  return out;
}

async function invalidateProfilePostsCache(userId) {
  const id = Number(userId);
  if (!Number.isFinite(id) || id <= 0) return;
  await cacheDel(`v1:home:posts:mine:${id}`);
}

async function ensureHomeStoriesTable() {
  if (homeStoriesTableReady) return;
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS home_stories (
      id SERIAL PRIMARY KEY,
      user_id INT REFERENCES learn_users(id) ON DELETE SET NULL,
      user_name TEXT NOT NULL,
      district TEXT NOT NULL,
      avatar_label TEXT NOT NULL,
      has_new BOOLEAN NOT NULL DEFAULT true,
      viewed BOOLEAN NOT NULL DEFAULT false,
      video_url TEXT,
      image_url TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
  // Lightweight migration for older deployments.
  await query(`ALTER TABLE home_stories ADD COLUMN IF NOT EXISTS user_id INT REFERENCES learn_users(id) ON DELETE SET NULL`);
  await query(`ALTER TABLE home_stories ADD COLUMN IF NOT EXISTS video_url TEXT`);
  await query(`ALTER TABLE home_stories ADD COLUMN IF NOT EXISTS image_url TEXT`);
  await query(`ALTER TABLE home_stories ADD COLUMN IF NOT EXISTS creative_meta JSONB`);
  homeStoriesTableReady = true;
}

function sanitizeStickerList(raw) {
  const fraction = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null;
  };
  return (Array.isArray(raw) ? raw : [])
    .slice(0, 20)
    .map((s, i) => {
      const scaleRaw = Number(s?.scale);
      const scale = Number.isFinite(scaleRaw)
        ? Math.min(1.8, Math.max(0.4, Math.round(scaleRaw * 100) / 100))
        : 1;
      return {
        id: String(s?.id || i).slice(0, 40),
        emoji: String(s?.emoji || "").trim().slice(0, 16),
        x: fraction(s?.x) ?? 0.5,
        y: fraction(s?.y) ?? 0.5,
        scale
      };
    })
    .filter((s) => s.emoji);
}

/** Text overlay + fit for stories whose media can't be baked (videos / shared reels). */
function sanitizeStoryCreativeMeta(raw) {
  if (!raw || typeof raw !== "object") return null;
  const text = String(raw.text || "").trim().slice(0, 220);
  const color = /^#[0-9a-f]{6}$/i.test(String(raw.textColor || "")) ? String(raw.textColor) : "#ffffff";
  const position = ["top", "center", "bottom"].includes(raw.textPosition) ? raw.textPosition : "center";
  const fit = raw.fit === "cover" ? "cover" : "contain";
  const sourcePostId = Number(raw.sourcePostId);
  const fraction = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null;
  };
  const textX = fraction(raw.textX);
  const textY = fraction(raw.textY);
  const stickers = sanitizeStickerList(raw.stickers);
  const meta = {
    text,
    textColor: color,
    textBackground: Boolean(raw.textBackground),
    textPosition: position,
    ...(textX != null && textY != null ? { textX, textY } : {}),
    ...(stickers.length ? { stickers } : {}),
    fit,
    sourcePostId: Number.isFinite(sourcePostId) && sourcePostId > 0 ? sourcePostId : null
  };
  if (!meta.text && !stickers.length && meta.fit === "contain" && !meta.sourcePostId) return null;
  return meta;
}

let homeStoryLikesTableReady = false;
async function ensureHomeStoryLikesTable() {
  if (homeStoryLikesTableReady) return;
  await ensureHomeStoriesTable();
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS home_story_likes (
      story_id INT NOT NULL REFERENCES home_stories(id) ON DELETE CASCADE,
      user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (story_id, user_id)
    )
    `
  );
  homeStoryLikesTableReady = true;
}

let homeStoryViewsTableReady = false;
async function ensureHomeStoryViewsTable() {
  if (homeStoryViewsTableReady) return;
  await ensureHomeStoriesTable();
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS home_story_views (
      id SERIAL PRIMARY KEY,
      story_id INT NOT NULL REFERENCES home_stories(id) ON DELETE CASCADE,
      viewer_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (story_id, viewer_id)
    )
    `
  );
  await query(`CREATE INDEX IF NOT EXISTS idx_home_story_views_story ON home_story_views(story_id, created_at DESC)`);
  await ensureHomeStoryLikesTable();
  homeStoryViewsTableReady = true;
}

async function findLearnUserIdForPostAuthor(displayName) {
  const trimmed = String(displayName || "").trim();
  if (!trimmed) return null;
  const normalizedName = trimmed.toLowerCase();
  const slug = slugUsernameFromName(trimmed) || null;
  const matchRes = await query(
    `
    SELECT id
    FROM learn_users
    WHERE
      LOWER(TRIM(username)) = $1
      OR LOWER(TRIM(full_name)) = $1
      OR LOWER(TRIM(SPLIT_PART(full_name, ' ', 1))) = $1
      OR ($2::text IS NOT NULL AND $2 <> '' AND LOWER(TRIM(username)) = $2)
    ORDER BY
      CASE WHEN email LIKE 'legacy_post_%' THEN 1 ELSE 0 END ASC,
      id ASC
    LIMIT 1
    `,
    [normalizedName, slug]
  );
  return matchRes.rows[0]?.id || null;
}

async function resolveHomeStoryOwnerId(story) {
  const direct = Number(story?.userId);
  if (Number.isFinite(direct) && direct > 0) return direct;
  return Number(await findLearnUserIdForPostAuthor(story?.userName)) || 0;
}

async function backfillHomePostUserIds() {
  await ensureHomePostsTable();
  await ensureLearnUsersTable();
  const legacyPosts = await query(
    `
    SELECT p.id, p.user_name AS "userName", p.user_id AS "userId"
    FROM home_posts p
    LEFT JOIN learn_users u ON u.id = p.user_id
    WHERE p.user_id IS NULL OR u.email LIKE 'legacy_post_%'
    ORDER BY p.id ASC
    `
  );
  if (!legacyPosts.rows.length) return;

  const fallbackPasswordHash = await bcrypt.hash(`legacy-${Date.now()}-${Math.random()}`, 10);
  for (const post of legacyPosts.rows) {
    const displayName = String(post.userName || "").trim() || "Farmer";
    let userId = await findLearnUserIdForPostAuthor(displayName);

    if (!userId && post.userId == null) {
      const syntheticEmail = `legacy_post_${post.id}@phone.agrovibes`;
      const created = await query(
        `
        INSERT INTO learn_users (email, password_hash, full_name, role, username)
        VALUES ($1, $2, $3, 'student', $4)
        RETURNING id
        `,
        [syntheticEmail, fallbackPasswordHash, displayName, null]
      );
      userId = created.rows[0]?.id || null;
    }

    if (userId && Number(post.userId) !== Number(userId)) {
      await query(`UPDATE home_posts SET user_id = $2 WHERE id = $1`, [post.id, userId]);
    }
  }
}

/**
 * Expensive feed maintenance should not run on every request.
 * Run at most once per interval in the background.
 */
function scheduleHomeFeedMaintenance() {
  const now = Date.now();
  if (homeFeedMaintenanceRunning) return;
  if (now - homeFeedMaintenanceLastRunAt < HOME_FEED_MAINTENANCE_INTERVAL_MS) return;
  homeFeedMaintenanceRunning = true;
  homeFeedMaintenanceLastRunAt = now;
  void (async () => {
    try {
      await purgeExpiredDeletedHomePosts();
      await purgeEndedLivesWithoutReplay();
      await backfillHomePostUserIds();
    } catch (error) {
      console.warn("[home-feed] maintenance:", error?.message || error);
    } finally {
      homeFeedMaintenanceRunning = false;
    }
  })();
}

async function socialCountsForUser(userId) {
  const uid = Number(userId);
  const [followersRes, followingRes] = await Promise.all([
    query(`SELECT COUNT(*)::INT AS count FROM social_follows WHERE following_id = $1 AND status = 'accepted'`, [uid]),
    query(`SELECT COUNT(*)::INT AS count FROM social_follows WHERE follower_id = $1 AND status = 'accepted'`, [uid])
  ]);
  return {
    followersCount: followersRes.rows[0]?.count || 0,
    followingCount: followingRes.rows[0]?.count || 0
  };
}

/** Count posts/reels for a profile — matches ownership rules used by /posts/mine and /posts/user. */
async function countHomePostsForUser(userId) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) return { postsCount: 0, reelsCount: 0 };
  const userRes = await query(`SELECT full_name, username, email FROM learn_users WHERE id = $1 LIMIT 1`, [uid]);
  if (!userRes.rows[0]) return { postsCount: 0, reelsCount: 0 };
  const fullName = String(userRes.rows[0].full_name || "").trim();
  const username = String(userRes.rows[0].username || "").trim();
  const emailLocal = String(userRes.rows[0].email || "")
    .split("@")[0]
    .trim();
  const firstName = fullName.split(/\s+/)[0] || "";
  const result = await query(
    `
    SELECT
      COUNT(*)::INT AS "postsCount",
      COUNT(*) FILTER (WHERE video_url IS NOT NULL AND TRIM(video_url) <> '')::INT AS "reelsCount"
    FROM home_posts p
    WHERE
      p.deleted_at IS NULL
      ${hideEndedEmptyLivePostsClause}
      AND (
        p.user_id = $1
        OR ($2::text <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($2)))
        OR ($3::text <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($3)))
        OR ($4::text <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($4)))
        OR (
          $5::text <> ''
          AND LOWER(TRIM(SPLIT_PART(p.user_name, ' ', 1))) = LOWER(TRIM($5))
        )
      )
    `,
    [uid, fullName, username || "", emailLocal || "", firstName]
  );
  return {
    postsCount: Number(result.rows[0]?.postsCount || 0),
    reelsCount: Number(result.rows[0]?.reelsCount || 0)
  };
}

async function socialListsForUser(userId) {
  const targetUserId = Number(userId);
  const [followersRes, followingRes] = await Promise.all([
    query(
      `
      SELECT u.id AS "userId", u.full_name AS "fullName", NULLIF(TRIM(u.username), '') AS "username",
             NULLIF(TRIM(u.avatar_url), '') AS "avatarUrl"
      FROM social_follows f
      JOIN learn_users u ON u.id = f.follower_id
      WHERE f.following_id = $1 AND f.status = 'accepted'
      ORDER BY u.full_name ASC
      `,
      [targetUserId]
    ),
    query(
      `
      SELECT u.id AS "userId", u.full_name AS "fullName", NULLIF(TRIM(u.username), '') AS "username",
             NULLIF(TRIM(u.avatar_url), '') AS "avatarUrl"
      FROM social_follows f
      JOIN learn_users u ON u.id = f.following_id
      WHERE f.follower_id = $1 AND f.status = 'accepted'
      ORDER BY u.full_name ASC
      `,
      [targetUserId]
    )
  ]);
  const mapRow = (row) => ({
    name: sanitizePersonDisplayName(row.fullName, row.username),
    key: String(row.userId),
    username: row.username || undefined,
    avatarUrl: row.avatarUrl || undefined
  });
  return {
    followers: followersRes.rows.map(mapRow),
    following: followingRes.rows.map(mapRow)
  };
}

async function relationshipForUsers(viewerUserId, targetUserId) {
  const viewerId = Number(viewerUserId);
  const targetId = Number(targetUserId);
  const result = await query(
    `
    SELECT id, follower_id AS "followerId", following_id AS "followingId", status
    FROM social_follows
    WHERE (follower_id = $1 AND following_id = $2)
       OR (follower_id = $2 AND following_id = $1)
    `,
    [viewerId, targetId]
  );
  const viewerEdge = result.rows.find((r) => Number(r.followerId) === viewerId && Number(r.followingId) === targetId);
  const reverseEdge = result.rows.find((r) => Number(r.followerId) === targetId && Number(r.followingId) === viewerId);
  const viewerStatus = viewerEdge?.status || "none";
  const reverseStatus = reverseEdge?.status || "none";
  const incomingFollowId =
    reverseStatus === "pending" && reverseEdge?.id != null ? Number(reverseEdge.id) : null;
  return {
    viewerStatus,
    reverseStatus,
    canFollowBack: reverseStatus === "accepted" && viewerStatus !== "accepted" && viewerStatus !== "pending",
    /** Pending request FROM target → viewer (so viewer can Accept on their profile). */
    incomingFollowId: Number.isFinite(incomingFollowId) && incomingFollowId > 0 ? incomingFollowId : null
  };
}

router.get("/health", async (_req, res) => {
  try {
    await query("SELECT 1");
    const redis = isRedisConfigured() ? await cachePing() : { ok: false, skipped: true };
    const mediaProvider = getMediaStorageProvider();
    res.json({
      status: "ok",
      stack: {
        database: "postgresql",
        images: mediaProvider === "s3" ? "s3" : mediaProvider === "supabase" ? "supabase" : "none",
        cdn: mediaProvider === "s3" && isCloudFrontConfigured() ? "cloudfront" : null,
        notifications: "fcm",
        chat: "socket.io",
        analytics: "firebase",
        crashTracking: "firebase-crashlytics"
      },
      db: "connected",
      redis,
      media: { provider: mediaProvider, cloudFront: isCloudFrontConfigured() },
      push: { provider: "fcm", configured: isPushConfigured() },
      socket: { enabled: Boolean(getSocketIo()) }
    });
  } catch (error) {
    res.status(500).json({ status: "error", db: "disconnected", message: error.message });
  }
});

router.get("/v1/ping", (_req, res) => {
  res.json({ ok: true });
});

router.post("/v1/metrics/reel-playback", authOptional, (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const clamp = (value, min, max) => {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return min;
    return Math.max(min, Math.min(max, n));
  };
  const source = String(body.source || "").trim().toLowerCase();
  const event = {
    postId: clamp(body.post_id ?? body.postId, 0, 2_147_483_647),
    source: source === "hls" || source === "mp4" || source === "original" ? source : "unknown",
    startupMs: clamp(body.startup_ms ?? body.startupMs, 0, 120_000),
    rebufferCount: clamp(body.rebuf_n ?? body.rebufferCount, 0, 200),
    rebufferMs: clamp(body.rebuf_ms ?? body.rebufferMs, 0, 120_000),
    qualitySwitches: clamp(body.q_switch ?? body.qualitySwitches, 0, 200),
    height: clamp(body.height, 0, 4320),
    nextPrepMs: clamp(body.next_prep_ms ?? body.nextPrepMs, 0, 30_000),
    platform: String(body.platform || "").slice(0, 24),
    userId: req.user?.id || null
  };
  console.info("[reel-playback]", JSON.stringify(event));
  res.json({ ok: true });
});

router.get("/v1/presence", authRequired, async (req, res) => {
  try {
    await ensureLearnUsersTable();
    const raw = String(req.query.userIds || "");
    const userIds = raw
      .split(/[,\s]+/)
      .map((value) => Number(value))
      .filter((id) => Number.isFinite(id) && id > 0);
    const presence = await getPresenceForUserIds(userIds);
    res.json({ presence });
  } catch (error) {
    res.status(500).json({ message: "Failed to load presence", error: error.message });
  }
});

router.get("/v1/bootstrap", (_req, res) => {
  const mediaProvider = getMediaStorageProvider();
  res.json({
    app: "Cropvibe",
    modules: ["home", "marketplace", "create", "services", "community", "profile", "wallet", "escrow"],
    stack: {
      database: "postgresql",
      images: mediaProvider === "s3" ? "s3" : mediaProvider || "none",
      cdn: mediaProvider === "s3" && isCloudFrontConfigured() ? "cloudfront" : null,
      notifications: "fcm",
      chat: "socket.io",
      analytics: "firebase",
      crashTracking: "firebase-crashlytics"
    }
  });
});

async function ensureSupportMessagesTable() {
  await query(`
    CREATE TABLE IF NOT EXISTS support_messages (
      id BIGSERIAL PRIMARY KEY,
      first_name TEXT,
      last_name TEXT,
      email TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function sendResendEmail({ to, subject, text, replyTo }) {
  const resendKey = String(process.env.RESEND_API_KEY || "").trim();
  if (!resendKey) return false;

  const fromEmail = String(process.env.SUPPORT_FROM_EMAIL || "Cropvibe Support <no-reply@cropvibe.com>").trim();
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: fromEmail,
      to: Array.isArray(to) ? to : [to],
      subject,
      text,
      reply_to: replyTo || undefined
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const reason = data?.message || data?.error || `Resend error (${resp.status})`;
    throw new Error(String(reason));
  }
  return true;
}

function adminReportsNotifyTo() {
  return String(process.env.REPORT_NOTIFY_TO || process.env.SUPPORT_CONTACT_TO || "info@cropvibe.com").trim() || "info@cropvibe.com";
}

function looksLikeEmail(value) {
  const v = String(value || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

/** Same inbox delivery as /v1/support/contact (Resend when configured, else FormSubmit). */
async function deliverToSupportInbox({ subject, text, replyTo, senderName, senderEmail }) {
  const toEmail = adminReportsNotifyTo();
  const cleanSubject = String(subject || "Cropvibe notification").trim().slice(0, 200);
  const textBody = String(text || "").trim() || "-";
  const reply = looksLikeEmail(replyTo) ? String(replyTo).trim().toLowerCase() : undefined;
  const fromName = String(senderName || "Cropvibe").trim() || "Cropvibe";
  const fromEmail = looksLikeEmail(senderEmail) ? String(senderEmail).trim().toLowerCase() : reply || "noreply@cropvibe.com";

  const resendKey = String(process.env.RESEND_API_KEY || "").trim();
  if (resendKey) {
    await sendResendEmail({
      to: toEmail,
      subject: cleanSubject,
      text: textBody,
      replyTo: reply
    });
    console.log(`[inbox] email sent via Resend to ${toEmail}: ${cleanSubject}`);
    return { ok: true, via: "resend" };
  }

  const formBody = new URLSearchParams({
    name: fromName,
    email: fromEmail,
    _replyto: reply || fromEmail,
    _subject: cleanSubject,
    message: textBody,
    _template: "table",
    _captcha: "false",
    _honey: ""
  });
  const formResp = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(toEmail)}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json"
    },
    body: formBody
  });
  const formData = await formResp.json().catch(() => ({}));
  const formOk =
    formResp.ok &&
    (formData?.success === true ||
      formData?.success === "true" ||
      String(formData?.message || "")
        .toLowerCase()
        .includes("successfully") ||
      Object.keys(formData || {}).length === 0);

  if (!formOk) {
    const detail = String(formData?.message || `FormSubmit failed (${formResp.status})`);
    console.warn("[inbox] FormSubmit failed:", detail, formData);
    throw new Error(detail);
  }
  console.log(`[inbox] email sent via FormSubmit to ${toEmail}: ${cleanSubject}`);
  return { ok: true, via: "formsubmit" };
}

/** Email admins when a reel/post is reported. */
async function notifyAdminOfPostReport({
  postId,
  reason,
  description,
  reportCount,
  autoHidden,
  reporterId,
  uploaderId,
  uploaderName,
  caption
}) {
  const reporterRes = await query(
    `SELECT full_name AS "fullName", email, username FROM learn_users WHERE id = $1 LIMIT 1`,
    [reporterId]
  );
  const reporter = reporterRes.rows[0] || {};
  const reporterLabel =
    String(reporter.fullName || "").trim() ||
    String(reporter.username || "").trim() ||
    `User #${reporterId}`;
  const webOrigin = String(process.env.WEB_APP_ORIGIN || "https://cropvibe.com").replace(/\/$/, "");
  const priority = POST_REPORT_PRIORITY_REASONS.has(String(reason || "")) ? "HIGH PRIORITY" : "Normal";
  const textBody = [
    "New content report on Cropvibe",
    "",
    `Priority: ${priority}`,
    `Post/Reel ID: ${postId}`,
    `Uploader: ${String(uploaderName || "").trim() || "-"} (userId=${uploaderId || "-"})`,
    `Reporter: ${reporterLabel} (userId=${reporterId})`,
    `Reporter email: ${String(reporter.email || "").trim() || "-"}`,
    `Reason: ${String(reason || "").trim() || "-"}`,
    `Description: ${String(description || "").trim() || "-"}`,
    `Pending report count: ${reportCount}`,
    `Auto-hidden from feed: ${autoHidden ? "yes" : "no"}`,
    "",
    `Caption: ${String(caption || "").trim().slice(0, 280) || "-"}`,
    "",
    `Review queue: ${webOrigin}/admin/reports`,
    `Direct post: ${webOrigin}/watch/${postId}`
  ].join("\n");

  const urgent = priority === "HIGH PRIORITY" ? "URGENT " : "";
  return deliverToSupportInbox({
    subject: `[Cropvibe Report] ${urgent}Post #${postId} — ${reason}`,
    text: textBody,
    replyTo: reporter.email,
    senderName: reporterLabel,
    senderEmail: reporter.email
  });
}

function buildSupportAutoReplyText({ firstName, subject }) {
  const greetingName = String(firstName || "").trim();
  const greeting = greetingName ? `Hi ${greetingName},` : "Hi,";
  const subjectLine = String(subject || "").trim() || "your request";
  return [
    greeting,
    "",
    "Thank you for contacting Cropvibe Support!",
    "",
    `We have received your message about "${subjectLine}".`,
    "Our team will review it and respond within 24 hours.",
    "",
    "Support hours: Monday – Saturday, 9:00 AM – 6:00 PM IST.",
    "",
    "If your issue is urgent, reply to this email or contact us at info@cropvibe.com.",
    "",
    "— Cropvibe Support Team"
  ].join("\n");
}

async function sendSupportContactEmail({
  firstName,
  lastName,
  email,
  subject,
  message
}) {
  const replyTo = String(email || "").trim().toLowerCase();
  const fullName = `${String(firstName || "").trim()} ${String(lastName || "").trim()}`.trim() || "Unknown";
  const cleanSubject = String(subject || "").trim() || "Support request";
  const textBody = [
    "New support request from Cropvibe web",
    "",
    `First Name: ${String(firstName || "").trim() || "-"}`,
    `Last Name: ${String(lastName || "").trim() || "-"}`,
    `Full Name: ${fullName}`,
    `Email: ${replyTo || "-"}`,
    `Subject: ${cleanSubject}`,
    "",
    "Message:",
    String(message || "").trim() || "-"
  ].join("\n");

  const resendKey = String(process.env.RESEND_API_KEY || "").trim();
  if (resendKey) {
    const toEmail = adminReportsNotifyTo();
    await sendResendEmail({
      to: toEmail,
      subject: `[Web Support] ${cleanSubject}`,
      text: textBody,
      replyTo
    });
    await sendResendEmail({
      to: replyTo,
      subject: "We received your Cropvibe support request",
      text: buildSupportAutoReplyText({ firstName, subject: cleanSubject }),
      replyTo: toEmail
    });
    return;
  }

  await deliverToSupportInbox({
    subject: `[Cropvibe Support] ${cleanSubject}`,
    text: textBody,
    replyTo,
    senderName: fullName,
    senderEmail: replyTo
  });
}

router.post("/v1/support/contact", async (req, res) => {
  try {
    const {
      firstName = "",
      lastName = "",
      email = "",
      subject = "",
      message = ""
    } = req.body || {};

    const cleanFirstName = String(firstName || "").trim().slice(0, 100);
    const cleanLastName = String(lastName || "").trim().slice(0, 100);
    const cleanEmail = String(email || "").trim().toLowerCase().slice(0, 320);
    const cleanSubject = String(subject || "").trim().slice(0, 200);
    const cleanMessage = String(message || "").trim().slice(0, 5000);

    if (!cleanEmail || !cleanSubject || !cleanMessage) {
      res.status(400).json({ message: "email, subject and message are required" });
      return;
    }

    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail);
    if (!emailOk) {
      res.status(400).json({ message: "Please provide a valid email address" });
      return;
    }

    try {
      await ensureSupportMessagesTable();
      await query(
        `
        INSERT INTO support_messages (first_name, last_name, email, subject, message)
        VALUES ($1, $2, $3, $4, $5)
        `,
        [cleanFirstName || null, cleanLastName || null, cleanEmail, cleanSubject, cleanMessage]
      );
    } catch {
      // Keep form usable even if DB write fails; email delivery is primary.
    }

    await sendSupportContactEmail({
      firstName: cleanFirstName,
      lastName: cleanLastName,
      email: cleanEmail,
      subject: cleanSubject,
      message: cleanMessage
    });
    res.status(201).json({ success: true });
  } catch (error) {
    res.status(503).json({
      message: error instanceof Error ? error.message : "Failed to send support request"
    });
  }
});

async function issueAuthToken(user, req, deviceInfo) {
  const { sessionId } = await createAuthSession({
    userId: user.id,
    deviceInfo: deviceInfo || {},
    req
  });
  const token = signJwt({
    userId: user.id,
    email: user.email,
    role: user.role,
    fullName: user.fullName,
    phone: user.phone,
    sessionId
  });
  return token;
}

router.post("/v1/auth/register", async (req, res) => {
  try {
    await ensureLearnUsersTable();
    const { email, password, fullName, role, username, phone } = req.body || {};
    const normalizedPhone = normalizeIndiaPhone(phone || email);
    const phoneDigits = normalizedPhone ? phoneDigitsOnly(normalizedPhone).slice(-10) : "";
    let storeEmail = phoneDigits || String(email || "").trim().toLowerCase();
    if (storeEmail.endsWith("@phone.agrovibes")) {
      const localDigits = storeEmail.split("@")[0].replace(/\D/g, "");
      if (localDigits.length >= 10) {
        storeEmail = localDigits.slice(-10);
      }
    }
    const normalizedUsername = String(username || "").trim().toLowerCase() || null;
    const safeRole = ["student", "instructor", "admin"].includes(String(role)) ? String(role) : "student";

    if (!normalizedPhone || !storeEmail || !password || String(password).length < 6 || !fullName) {
      res.status(400).json({ message: "phone, fullName and password (min 6 chars) are required" });
      return;
    }

    const existing = await query(
      `
      SELECT ${authUserSelect}, password_hash AS "passwordHash"
      FROM learn_users
      WHERE phone = $1
         OR RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = $2
         OR LOWER(TRIM(email)) = $2
         OR LOWER(TRIM(email)) = $3
      LIMIT 1
      `,
      [normalizedPhone, phoneDigits, `${phoneDigits}@phone.agrovibes`]
    );
    const existingRow = existing.rows[0];
    if (existingRow) {
      if (String(existingRow.accountStatus || "active").toLowerCase() === "deleted") {
        res.status(403).json({ message: "This account was deleted. Please create a new account." });
        return;
      }
      const samePassword = await bcrypt.compare(String(password), String(existingRow.passwordHash));
      if (!samePassword) {
        res.status(409).json({ message: "This mobile number is already registered. Log in with the same password." });
        return;
      }
      const user = authUserFromRow(existingRow);
      const token = await issueAuthToken(user, req, req.body?.deviceInfo || req.body);
      res.json({ token, user });
      return;
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const result = await query(
      `
      INSERT INTO learn_users (email, password_hash, full_name, role, username, phone)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING ${authUserSelect}
      `,
      [storeEmail, passwordHash, String(fullName).trim(), safeRole, normalizedUsername, normalizedPhone]
    );

    const user = authUserFromRow(result.rows[0]);
    const token = await issueAuthToken(user, req, req.body?.deviceInfo || req.body);
    res.status(201).json({ token, user });
  } catch (error) {
    const info = authRouteErrorInfo(error);
    if (info.status === 409) {
      res.status(409).json({ message: info.message });
      return;
    }
    if (info.status === 503) {
      res.status(503).json({ message: info.message });
      return;
    }
    res.status(500).json({ message: "Failed to register", error: info.error });
  }
});

/** One-time / ops: create or reset admin login. Requires ADMIN_BOOTSTRAP_SECRET. */
router.post("/v1/auth/ensure-admin", async (req, res) => {
  try {
    const expected = String(process.env.ADMIN_BOOTSTRAP_SECRET || "").trim();
    if (!expected) {
      res.status(503).json({ message: "ADMIN_BOOTSTRAP_SECRET is not configured on the server" });
      return;
    }
    const provided = String(req.headers["x-admin-bootstrap-secret"] || req.body?.secret || "").trim();
    if (!provided || provided !== expected) {
      res.status(403).json({ message: "Invalid bootstrap secret" });
      return;
    }

    const email = String(req.body?.email || process.env.ADMIN_EMAIL || "info@cropvibe.com")
      .trim()
      .toLowerCase();
    const password = String(req.body?.password || process.env.ADMIN_PASSWORD || "Cropvibe@2026");
    const fullName = String(req.body?.fullName || process.env.ADMIN_FULL_NAME || "Cropvibe Admin").trim();
    if (!email || password.length < 6) {
      res.status(400).json({ message: "email and password (min 6 chars) are required" });
      return;
    }

    await ensureLearnUsersTable();
    const passwordHash = await bcrypt.hash(password, 10);
    const result = await query(
      `
      INSERT INTO learn_users (email, password_hash, full_name, role)
      VALUES ($1, $2, $3, 'admin')
      ON CONFLICT (email) DO UPDATE
        SET password_hash = EXCLUDED.password_hash,
            full_name = EXCLUDED.full_name,
            role = 'admin'
      RETURNING ${authUserSelect}
      `,
      [email, passwordHash, fullName]
    );

    res.status(200).json({ ok: true, user: authUserFromRow(result.rows[0]) });
  } catch (error) {
    res.status(500).json({ message: "Failed to ensure admin", error: error.message });
  }
});

router.post("/v1/auth/login", async (req, res) => {
  try {
    await ensureLearnUsersTable();
    const { email, identifier, password } = req.body || {};
    const normalizedIdentifier = String(identifier || email || "").trim().toLowerCase();
    const phoneIdentifier = normalizeIndiaPhone(normalizedIdentifier);
    const syntheticPhoneEmail = syntheticPhoneEmailFromIdentifier(normalizedIdentifier);
    if (!normalizedIdentifier || !password) {
      res.status(400).json({ message: "mobile number and password are required" });
      return;
    }

    const idDigits = phoneIdentifier ? phoneDigitsOnly(phoneIdentifier) : "";
    const phoneDigitsLast10 = idDigits.length >= 10 ? idDigits.slice(-10) : "";
    const syntheticLocal = syntheticPhoneEmail ? syntheticPhoneEmail.split("@")[0] : "";
    const phoneOnlyLogin = Boolean(phoneIdentifier || syntheticPhoneEmail);

    const result = await query(
      `
      SELECT ${authUserSelect}, password_hash AS "passwordHash"
      FROM learn_users
      WHERE ($6::BOOLEAN = false AND (
              LOWER(TRIM(email)) = $1
              OR LOWER(TRIM(username)) = $1
            ))
         OR ($2::TEXT IS NOT NULL AND $4::TEXT <> '' AND (
              phone = $2
              OR RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = $4
            ))
         OR ($3::TEXT IS NOT NULL AND LOWER(TRIM(email)) = $3)
         OR ($5::TEXT <> '' AND (
              LOWER(TRIM(email)) = $5
              OR (LOWER(TRIM(email)) LIKE '%@phone.agrovibes'
                  AND RIGHT(REGEXP_REPLACE(SPLIT_PART(LOWER(TRIM(email)), '@', 1), '[^0-9]', '', 'g'), 10) = $5)
            ))
      LIMIT 1
      `,
      [normalizedIdentifier, phoneIdentifier, syntheticPhoneEmail, phoneDigitsLast10, syntheticLocal, phoneOnlyLogin]
    );
    const userRow = result.rows[0];
    if (!userRow) {
      res.status(401).json({ message: "Invalid credentials" });
      return;
    }
    const hash = String(userRow.passwordHash);
    let ok = await bcrypt.compare(String(password), hash);
    if (!ok) {
      ok = await bcrypt.compare(String(password).trim(), hash);
    }
    if (!ok) {
      res.status(401).json({ message: "Invalid credentials" });
      return;
    }
    const loginStatus = String(userRow.accountStatus || "active").toLowerCase();
    if (loginStatus === "deleted") {
      res.status(403).json({ message: "This account was deleted. Please create a new account." });
      return;
    }
    if (loginStatus === "banned") {
      res.status(403).json({ message: "This account is banned." });
      return;
    }
    if (loginStatus === "suspended") {
      const untilResult = await query(
        `SELECT moderation_until AS "moderationUntil" FROM learn_users WHERE id = $1 LIMIT 1`,
        [userRow.id]
      );
      const until = untilResult.rows[0]?.moderationUntil;
      if (until && new Date(until).getTime() <= Date.now()) {
        await query(
          `UPDATE learn_users SET account_status = 'active', moderation_reason = NULL, moderation_until = NULL WHERE id = $1`,
          [userRow.id]
        );
      } else {
        res.status(403).json({ message: "This account is suspended." });
        return;
      }
    }

    const user = authUserFromRow(userRow);

    const plainMobileKey = phoneDigitsLast10 || syntheticLocal;

    if (phoneOnlyLogin && plainMobileKey) {
      const updates = [];
      const params = [];
      let idx = 1;
      const currentEmail = String(userRow.email || "").trim().toLowerCase();
      const normalizedCurrentEmail =
        currentEmail.endsWith("@phone.agrovibes")
          ? currentEmail.split("@")[0].replace(/\D/g, "").slice(-10)
          : currentEmail.replace(/\D/g, "").slice(-10) || currentEmail;
      if (normalizedCurrentEmail !== plainMobileKey) {
        updates.push(`email = $${idx++}`);
        params.push(plainMobileKey);
        user.email = plainMobileKey;
      }
      if (phoneIdentifier && !String(userRow.phone || "").trim()) {
        updates.push(`phone = $${idx++}`);
        params.push(phoneIdentifier);
        user.phone = phoneIdentifier;
      }
      if (updates.length) {
        params.push(userRow.id);
        await query(`UPDATE learn_users SET ${updates.join(", ")} WHERE id = $${idx}`, params);
      }
    }

    const token = await issueAuthToken(user, req, req.body?.deviceInfo || req.body);
    res.json({ token, user });
  } catch (error) {
    const info = authRouteErrorInfo(error);
    if (info.status === 503) {
      res.status(503).json({ message: info.message });
      return;
    }
    res.status(500).json({ message: "Failed to login", error: info.error });
  }
});

router.post("/v1/auth/phone/send-otp", async (req, res) => {
  try {
    const provider = otpProvider();
    const phone = normalizeIndiaPhone(req.body?.phone);
    const providerOtp = String(req.body?.purpose || "").trim().toLowerCase() === "provider";
    if (!phone) {
      res.status(400).json({ message: "Enter a valid phone number" });
      return;
    }
    if (providerOtp && !isMsg91WidgetConfigured()) {
      res.status(503).json({ message: "MSG91 widget OTP is not configured on this server." });
      return;
    }

    if (isStaticOtpEnabled() && !providerOtp) {
      res.json({
        success: true,
        phone,
        provider: "static",
        channel: "sms",
        requestId: null,
        providerStatus: "static-otp-enabled",
        providerMessage: "Static OTP mode enabled. Use STATIC_OTP_CODE to verify."
      });
      return;
    }

    let canSend = true;
    try {
      await ensurePhoneOtpTable();
      const recentSendCheck = await query(
        `
        SELECT COUNT(*)::INT AS count
        FROM phone_otp_codes
        WHERE phone = $1
          AND created_at >= NOW() - INTERVAL '15 minutes'
        `,
        [phone]
      );
      canSend = (recentSendCheck.rows[0]?.count || 0) < 3;
    } catch (_e) {
      const memoryRows = phoneOtpMemory.get(phone) || [];
      const recent = memoryRows.filter((row) => row.createdAt > Date.now() - 15 * 60 * 1000);
      canSend = recent.length < 3;
    }
    if (!canSend) {
      res.status(429).json({ message: "Too many OTP requests. Try again later." });
      return;
    }

    const useMsg91Widget = providerOtp || (provider !== "twilio" && msg91Mode() === "widget");
    const otp = useMsg91Widget || provider === "twilio" ? "" : randomOtp6();
    const otpHash = hashOtp(phone, otp || `${useMsg91Widget ? "msg91" : "twilio"}:${Date.now()}`);
    const sent = useMsg91Widget
      ? await sendSmsOtp(phone, "", { forceWidget: true })
      : provider === "twilio"
        ? await sendTwilioVerifyOtp(phone)
        : await sendSmsOtp(phone, otp);

    try {
      await query(
        `
        INSERT INTO phone_otp_codes (phone, otp_hash, expires_at, attempts, used, channel, provider_request_id, provider_status, provider_message)
        VALUES ($1, $2, NOW() + INTERVAL '10 minutes', 0, false, $3, $4, $5, $6)
        `,
        [phone, otpHash, sent.channel, sent.providerRequestId || null, sent.providerStatus || null, sent.providerMessage || null]
      );
    } catch (_e) {
      const rows = phoneOtpMemory.get(phone) || [];
      rows.push({
        otpHash,
        expiresAt: Date.now() + 10 * 60 * 1000,
        attempts: 0,
        used: false,
        createdAt: Date.now()
      });
      phoneOtpMemory.set(phone, rows.slice(-5));
    }

    res.json({
      success: true,
      phone,
      provider,
      channel: sent.channel,
      requestId: sent.providerRequestId || null,
      providerStatus: sent.providerStatus || null,
      providerMessage: sent.providerMessage || null
    });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("send-otp failed", error);
    const errorMessage = String(error?.message || "");
    if (errorMessage.includes("SMS provider is not configured") || errorMessage.includes("Twilio Verify is not configured")) {
      res.status(503).json({
        message: "OTP service is not configured on this server",
        error: errorMessage
      });
      return;
    }
    res.status(502).json({ message: errorMessage || "Failed to send OTP" });
  }
});

router.post("/v1/auth/phone/verify-otp", async (req, res) => {
  try {
    const provider = otpProvider();
    const phone = normalizeIndiaPhone(req.body?.phone);
    const code = String(req.body?.code || "").replace(/\D/g, "");
    if (!phone || code.length !== 6) {
      res.status(400).json({ message: "Phone and 6-digit OTP are required" });
      return;
    }

    const isStaticOtp = matchesStaticOtp(code);

    let otpRow = null;
    let otpRowFromDb = false;
    if (!isStaticOtp) {
      try {
        await ensurePhoneOtpTable();
        const otpRows = await query(
          `
          SELECT id, otp_hash AS "otpHash", attempts, provider_request_id AS "providerRequestId"
          FROM phone_otp_codes
          WHERE phone = $1
            AND used = false
            AND expires_at > NOW()
            AND COALESCE(channel, 'sms') <> 'kyc'
          ORDER BY created_at DESC
          LIMIT 1
          `,
          [phone]
        );
        otpRow = otpRows.rows[0] || null;
        otpRowFromDb = Boolean(otpRow);
      } catch (_e) {
        const rows = phoneOtpMemory.get(phone) || [];
        otpRow = rows.find((row) => !row.used && row.expiresAt > Date.now()) || null;
        otpRowFromDb = false;
      }

      if (!otpRow && provider !== "twilio") {
        res.status(400).json({ message: "OTP expired. Please request a new code." });
        return;
      }

      if (otpRow && Number(otpRow.attempts || 0) >= 5) {
        res.status(429).json({ message: "Maximum attempts exceeded. Request OTP again." });
        return;
      }
    }

    let isValidOtp = false;
    if (isStaticOtp) {
      isValidOtp = true;
    } else if (msg91Mode() === "widget" && otpRow?.providerRequestId) {
      isValidOtp = await verifyMsg91WidgetOtp(otpRow.providerRequestId, code);
    } else if (provider === "twilio") {
      isValidOtp = await verifyTwilioOtp(phone, code);
    } else {
      const otpHash = hashOtp(phone, code);
      isValidOtp = otpHash === otpRow.otpHash;
    }

    if (!isValidOtp) {
      if (otpRowFromDb && otpRow?.id) {
        await query(`UPDATE phone_otp_codes SET attempts = attempts + 1 WHERE id = $1`, [otpRow.id]);
      } else if (otpRow) {
        otpRow.attempts = Number(otpRow.attempts || 0) + 1;
      }
      res.status(401).json({ message: "Invalid OTP" });
      return;
    }

    if (!isStaticOtp) {
      if (otpRowFromDb && otpRow?.id) {
        await query(`UPDATE phone_otp_codes SET used = true WHERE id = $1`, [otpRow.id]);
      } else if (otpRow) {
        otpRow.used = true;
      }
    }

    const syntheticEmail = `${phone.replace(/\D/g, "")}@phone.agrovibes`;
    let user = null;
    let isNewUser = false;
    try {
      await ensureLearnUsersTable();
      const lookup = await query(
        `
        SELECT ${authUserSelect}
        FROM learn_users
        WHERE phone = $1
        LIMIT 1
        `,
        [phone]
      );

      user = authUserFromRow(lookup.rows[0]);
      if (!user) {
        isNewUser = true;
        const tempPassword = crypto.randomBytes(24).toString("hex");
        const passwordHash = await bcrypt.hash(tempPassword, 10);
        const created = await query(
          `
          INSERT INTO learn_users (email, password_hash, full_name, role, phone)
          VALUES ($1, $2, $3, 'student', $4)
          RETURNING ${authUserSelect}
          `,
          [syntheticEmail, passwordHash, "Farmer", phone]
        );
        user = authUserFromRow(created.rows[0]);
      }
    } catch (_e) {
      user = phoneUserMemory.get(phone);
      if (!user) {
        isNewUser = true;
        user = {
          id: stableNumericId(`phone:${phone}`),
          email: syntheticEmail,
          fullName: "Farmer",
          role: "student",
          phone
        };
        phoneUserMemory.set(phone, user);
      }
    }

    const token = await issueAuthToken(user, req, req.body?.deviceInfo || req.body);
    res.json({ token, user, isNewUser });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("verify-otp failed", error);
    const message = String(error?.message || "");
    if (message.includes("duplicate key") || message.includes("unique")) {
      res.status(409).json({ message: "Phone number already linked to another account" });
      return;
    }
    res.status(500).json({ message: "Failed to verify OTP", error: error?.message || String(error) });
  }
});

async function applyPhonePasswordReset(phone, newPassword) {
  await ensureLearnUsersTable();
  const phoneDigits = phone.replace(/\D/g, "");
  const last10 = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;
  const passwordHash = await bcrypt.hash(newPassword, 10);
  return query(
    `
    UPDATE learn_users
    SET password_hash = $1
    WHERE phone = $2
       OR ($3 <> '' AND RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = $3)
    RETURNING id, email
    `,
    [passwordHash, phone, last10]
  );
}

router.post("/v1/auth/phone/reset-password", async (req, res) => {
  try {
    const provider = otpProvider();
    const phone = normalizeIndiaPhone(req.body?.phone);
    const code = String(req.body?.code || "").replace(/\D/g, "");
    const newPassword = String(req.body?.newPassword || "");

    if (!phone || code.length !== 6) {
      res.status(400).json({ message: "Phone and 6-digit OTP are required" });
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      res.status(400).json({ message: "New password (min 6 chars) is required" });
      return;
    }

    if (matchesStaticOtp(code)) {
      const updated = await applyPhonePasswordReset(phone, newPassword);
      if (!updated.rows?.length) {
        res.status(404).json({ message: "Phone number not registered" });
        return;
      }
      res.json({ success: true });
      return;
    }

    let otpRow = null;
    let otpRowFromDb = false;
    try {
      await ensurePhoneOtpTable();
      const otpRows = await query(
        `
        SELECT id, otp_hash AS "otpHash", attempts, provider_request_id AS "providerRequestId"
        FROM phone_otp_codes
        WHERE phone = $1
          AND used = false
          AND expires_at > NOW()
          AND COALESCE(channel, 'sms') <> 'kyc'
        ORDER BY created_at DESC
        LIMIT 1
        `,
        [phone]
      );
      otpRow = otpRows.rows[0] || null;
      otpRowFromDb = Boolean(otpRow);
    } catch (_e) {
      const rows = phoneOtpMemory.get(phone) || [];
      otpRow = rows.find((row) => !row.used && row.expiresAt > Date.now()) || null;
      otpRowFromDb = false;
    }

    if (!otpRow && provider !== "twilio") {
      res.status(400).json({ message: "OTP expired. Please request a new code." });
      return;
    }

    if (otpRow && Number(otpRow.attempts || 0) >= 5) {
      res.status(429).json({ message: "Maximum attempts exceeded. Request OTP again." });
      return;
    }

    let isValidOtp = false;
    if (msg91Mode() === "widget" && otpRow?.providerRequestId) {
      isValidOtp = await verifyMsg91WidgetOtp(otpRow.providerRequestId, code);
    } else if (provider === "twilio") {
      isValidOtp = await verifyTwilioOtp(phone, code);
    } else {
      const otpHash = hashOtp(phone, code);
      isValidOtp = otpRow && otpHash === otpRow.otpHash;
    }

    if (!isValidOtp) {
      if (otpRowFromDb && otpRow?.id) {
        await query(`UPDATE phone_otp_codes SET attempts = attempts + 1 WHERE id = $1`, [otpRow.id]);
      } else if (otpRow) {
        otpRow.attempts = Number(otpRow.attempts || 0) + 1;
      }
      res.status(401).json({ message: "Invalid OTP" });
      return;
    }

    if (otpRowFromDb && otpRow?.id) {
      await query(`UPDATE phone_otp_codes SET used = true WHERE id = $1`, [otpRow.id]);
    } else if (otpRow) {
      otpRow.used = true;
    }

    const updated = await applyPhonePasswordReset(phone, newPassword);

    if (!updated.rows?.length) {
      res.status(404).json({ message: "Phone number not registered" });
      return;
    }

    res.json({ success: true });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("reset-password failed", error);
    res.status(500).json({ message: "Failed to reset password", error: error?.message || String(error) });
  }
});

const { listStates, listDistricts, listCities } = require("../indiaLocations");
const { lookupPostalPin } = require("../postalPin");

router.get("/v1/locations/states", (_req, res) => {
  res.json({ states: listStates() });
});

router.get("/v1/locations/districts", (req, res) => {
  const state = String(req.query.state || "").trim();
  if (!state) {
    res.status(400).json({ message: "Choose a state first." });
    return;
  }
  res.json({ districts: listDistricts(state) });
});

router.get("/v1/locations/cities", (req, res) => {
  const state = String(req.query.state || "").trim();
  const district = String(req.query.district || "").trim();
  if (!state || !district) {
    res.status(400).json({ message: "Choose a state and district first." });
    return;
  }
  res.json({ cities: listCities(state, district) });
});

router.get("/v1/locations/pincode", async (req, res) => {
  const state = String(req.query.state || "").trim();
  const district = String(req.query.district || "").trim();
  const city = String(req.query.city || "").trim();
  if (!state || !district || !city) {
    res.status(400).json({ message: "Choose a state, district, and city first." });
    return;
  }
  const pinCode = await lookupPostalPin({ state, district, city });
  res.json({ pinCode });
});

router.get("/v1/places/maps-config", authRequired, mapsConfigHandler);

router.get("/v1/weather/places", authRequired, async (req, res) => {
  try {
    const places = await searchPlaces(req.query.q, 6);
    res.json({ places });
  } catch (error) {
    res.status(502).json({ message: "Could not search locations", error: error.message });
  }
});

router.get("/v1/weather", authRequired, async (req, res) => {
  try {
    await ensureLearnUsersTable();
    let fallbackLabel = "";
    let profileLat = null;
    let profileLng = null;
    if (req.user?.userId) {
      const result = await query(
        `SELECT location_label AS "locationLabel", location_lat AS "locationLat", location_lng AS "locationLng"
         FROM learn_users WHERE id = $1 LIMIT 1`,
        [req.user.userId]
      );
      const row = result.rows[0] || {};
      fallbackLabel = String(row.locationLabel || "").trim();
      profileLat = row.locationLat;
      profileLng = row.locationLng;
    }
    const queryHasCoords =
      Number.isFinite(Number(req.query.lat)) &&
      Number.isFinite(Number(req.query.lng)) &&
      !(Math.abs(Number(req.query.lat)) < 0.05 && Math.abs(Number(req.query.lng)) < 0.05);
    const profileHasCoords =
      Number.isFinite(Number(profileLat)) &&
      Number.isFinite(Number(profileLng)) &&
      !(Math.abs(Number(profileLat)) < 0.05 && Math.abs(Number(profileLng)) < 0.05);
    const place = await resolvePlace({
      q: req.query.q,
      lat: queryHasCoords ? req.query.lat : profileHasCoords ? profileLat : null,
      lng: queryHasCoords ? req.query.lng : profileHasCoords ? profileLng : null,
      fallbackLabel
    });
    const report = await loadForecast(place);
    res.json(report);
  } catch (error) {
    if (String(error?.message || "") === "LOCATION_REQUIRED") {
      res.status(400).json({ message: "Set a location to load weather" });
      return;
    }
    res.status(502).json({ message: "Could not load weather", error: error.message });
  }
});

router.get("/v1/auth/me", authRequired, async (req, res) => {
  try {
    await ensureLearnUsersTable();
    const result = await query(
      `SELECT ${authUserSelect}, password_updated_at AS "passwordUpdatedAt", created_at AS "createdAt" FROM learn_users WHERE id = $1 LIMIT 1`,
      [req.user.userId]
    );
    const user = authUserFromRow(result.rows[0]);
    if (!user) {
      res.status(404).json({ message: "User not found" });
      return;
    }
    const row = result.rows[0];
    res.json({
      user,
      passwordUpdatedAt: row.passwordUpdatedAt || row.createdAt || null,
      createdAt: row.createdAt || null
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to load profile", error: error.message });
  }
});

router.post("/v1/auth/me/deactivate", authRequired, async (req, res) => {
  try {
    await ensureLearnUsersTable();
    const password = String(req.body?.password || "");
    if (!password) {
      res.status(400).json({ message: "Password is required to deactivate your account" });
      return;
    }
    const ok = await verifyUserPassword(req.user.userId, password);
    if (!ok) {
      res.status(401).json({ message: "Password is incorrect" });
      return;
    }
    const result = await query(
      `
      UPDATE learn_users
      SET account_status = 'deactivated'
      WHERE id = $1
      RETURNING ${authUserSelect}
      `,
      [req.user.userId]
    );
    if (!result.rows[0]) {
      res.status(404).json({ message: "User not found" });
      return;
    }
    await cacheIncr("home:posts:gen");
    await cacheIncr("home:stories:gen");
    res.json({ success: true, user: authUserFromRow(result.rows[0]) });
  } catch (error) {
    res.status(500).json({ message: "Failed to deactivate account", error: error?.message || String(error) });
  }
});

router.post("/v1/auth/me/activate", authRequired, async (req, res) => {
  try {
    await ensureLearnUsersTable();
    const result = await query(
      `
      UPDATE learn_users
      SET account_status = 'active'
      WHERE id = $1
      RETURNING ${authUserSelect}
      `,
      [req.user.userId]
    );
    if (!result.rows[0]) {
      res.status(404).json({ message: "User not found" });
      return;
    }
    res.json({ success: true, user: authUserFromRow(result.rows[0]) });
  } catch (error) {
    res.status(500).json({ message: "Failed to activate account", error: error?.message || String(error) });
  }
});

router.delete("/v1/auth/me", authRequired, async (req, res) => {
  try {
    await ensureLearnUsersTable();
    const password = String(req.body?.password || "");
    if (!password) {
      res.status(400).json({ message: "Password is required to delete your account" });
      return;
    }
    const ok = await verifyUserPassword(req.user.userId, password);
    if (!ok) {
      res.status(401).json({ message: "Password is incorrect" });
      return;
    }
    await query(`DELETE FROM learn_users WHERE id = $1`, [req.user.userId]);
    await cacheIncr("home:posts:gen");
    await cacheIncr("home:stories:gen");
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to delete account", error: error?.message || String(error) });
  }
});

router.get("/v1/auth/sessions", authRequired, async (req, res) => {
  try {
    let currentSessionId = req.user.sessionId || null;
    const deviceInfo = {
      deviceName: req.query.deviceName,
      platform: req.query.platform,
      locationLabel: req.query.locationLabel
    };
    if (!currentSessionId || !(await isSessionActive(currentSessionId, req.user.userId))) {
      const created = await createAuthSession({
        userId: req.user.userId,
        deviceInfo,
        req
      });
      currentSessionId = created.sessionId;
      const token = signJwt({
        userId: req.user.userId,
        email: req.user.email,
        role: req.user.role,
        fullName: req.user.fullName,
        phone: req.user.phone,
        sessionId: currentSessionId
      });
      res.setHeader("x-refresh-auth-token", token);
    }

    const sessions = await listUserSessions(req.user.userId, currentSessionId);
    const summaries = sessionSummaryByPlatform(sessions);
    const unrecognizedCount = sessions.filter((s) => !s.isRecognized && !s.isCurrent).length;
    res.json({
      sessions,
      platformSummaries: summaries,
      unrecognizedLoginCount: unrecognizedCount,
      hasUnrecognizedLogins: unrecognizedCount > 0,
      refreshedToken: res.getHeader("x-refresh-auth-token") || undefined
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to load sessions", error: error?.message || String(error) });
  }
});

router.get("/v1/auth/sessions/:sessionId", authRequired, async (req, res) => {
  try {
    const session = await getUserSession(req.params.sessionId, req.user.userId);
    if (!session) {
      res.status(404).json({ message: "Session not found" });
      return;
    }
    res.json({
      session: {
        ...session,
        isCurrent: req.user.sessionId ? session.id === req.user.sessionId : false
      }
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to load session", error: error?.message || String(error) });
  }
});

router.post("/v1/auth/sessions/:sessionId/revoke", authRequired, async (req, res) => {
  try {
    const sessionId = String(req.params.sessionId || "");
    const revoked = await revokeSession(sessionId, req.user.userId);
    if (!revoked) {
      res.status(404).json({ message: "Session not found" });
      return;
    }
    res.json({ success: true, revokedSessionId: sessionId, isCurrent: sessionId === req.user.sessionId });
  } catch (error) {
    res.status(500).json({ message: "Failed to revoke session", error: error?.message || String(error) });
  }
});

router.post("/v1/auth/sessions/:sessionId/report", authRequired, async (req, res) => {
  try {
    const sessionId = String(req.params.sessionId || "");
    const reported = await markSessionUnrecognized(sessionId, req.user.userId);
    if (!reported) {
      res.status(404).json({ message: "Session not found" });
      return;
    }
    res.json({ success: true, revokedSessionId: sessionId, isCurrent: sessionId === req.user.sessionId });
  } catch (error) {
    res.status(500).json({ message: "Failed to report session", error: error?.message || String(error) });
  }
});

router.post("/v1/auth/sessions/revoke-others", authRequired, async (req, res) => {
  try {
    const count = await revokeOtherSessions(req.user.userId, req.user.sessionId || null);
    res.json({ success: true, revokedCount: count });
  } catch (error) {
    res.status(500).json({ message: "Failed to revoke other sessions", error: error?.message || String(error) });
  }
});

router.post("/v1/auth/sessions/reviewed", authRequired, async (req, res) => {
  try {
    await markDevicesReviewed(req.user.userId);
    res.json({ success: true, reviewedAt: new Date().toISOString() });
  } catch (error) {
    res.status(500).json({ message: "Failed to mark devices reviewed", error: error?.message || String(error) });
  }
});

router.get("/v1/auth/security-checkup", authRequired, async (req, res) => {
  try {
    const checkup = await getSecurityCheckup(req.user.userId, req.user.sessionId || null);
    if (!checkup) {
      res.status(404).json({ message: "User not found" });
      return;
    }
    res.json(checkup);
  } catch (error) {
    res.status(500).json({ message: "Failed to load security checkup", error: error?.message || String(error) });
  }
});

router.get("/v1/admin/users", authRequired, requireRole("admin"), async (req, res) => {
  try {
    await ensureLearnUsersTable();
    await ensureHomePostsTable();
    await ensureSocialFollowsTable();
    await ensureDirectMessagesTable();
    await ensureProviderKycTable();

    const limitRaw = Number(req.query.limit || 100);
    const offsetRaw = Number(req.query.offset || 0);
    const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 100, 1), 500);
    const offset = Math.max(Number.isFinite(offsetRaw) ? offsetRaw : 0, 0);
    const search = String(req.query.search || "").trim();
    const searchLike = `%${search.toLowerCase()}%`;

    const usersResult = await query(
      `
      SELECT
        u.id,
        u.email,
        u.full_name AS "fullName",
        u.role,
        u.phone,
        u.username,
        u.avatar_url AS "avatarUrl",
        u.bio,
        u.website,
        u.location_label AS "locationLabel",
        u.account_status AS "accountStatus",
        u.moderation_reason AS "moderationReason",
        u.moderation_until AS "moderationUntil",
        u.created_at AS "createdAt",
        kyc.status AS "kycStatus",
        kyc.document_summary AS "kycSummary",
        kyc.address AS "kycAddress",
        aadhaar.aadhaar_last4 AS "aadhaarLast4",
        COUNT(*) OVER()::INT AS "totalCount",
        COALESCE(posts.posts_count, 0)::INT AS "postsCount",
        COALESCE(posts.reels_count, 0)::INT AS "reelsCount",
        COALESCE(followers.followers_count, 0)::INT AS "followersCount",
        COALESCE(following.following_count, 0)::INT AS "followingCount",
        COALESCE(sent.messages_sent_count, 0)::INT AS "messagesSentCount",
        COALESCE(received.messages_received_count, 0)::INT AS "messagesReceivedCount"
      FROM learn_users u
      LEFT JOIN LATERAL (
        SELECT
          COUNT(*)::INT AS posts_count,
          COUNT(*) FILTER (WHERE video_url IS NOT NULL AND TRIM(video_url) <> '')::INT AS reels_count
        FROM home_posts p
        WHERE
          p.user_id = u.id
          OR LOWER(TRIM(p.user_name)) = LOWER(TRIM(u.full_name))
          OR (
            u.username IS NOT NULL AND TRIM(u.username) <> ''
            AND LOWER(TRIM(p.user_name)) = LOWER(TRIM(u.username))
          )
          OR (
            u.email IS NOT NULL AND TRIM(u.email) <> ''
            AND LOWER(TRIM(p.user_name)) = LOWER(TRIM(SPLIT_PART(u.email, '@', 1)))
          )
      ) posts ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::INT AS followers_count
        FROM social_follows f
        WHERE f.following_id = u.id AND f.status = 'accepted'
      ) followers ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::INT AS following_count
        FROM social_follows f
        WHERE f.follower_id = u.id AND f.status = 'accepted'
      ) following ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::INT AS messages_sent_count
        FROM direct_messages dm
        WHERE dm.sender_id = u.id
      ) sent ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::INT AS messages_received_count
        FROM direct_messages dm
        WHERE dm.receiver_id = u.id
      ) received ON TRUE
      LEFT JOIN LATERAL (
        SELECT k.status, k.document_summary, k.address
        FROM provider_kyc_submissions k
        WHERE k.user_id = u.id
        ORDER BY k.created_at DESC
        LIMIT 1
      ) kyc ON TRUE
      LEFT JOIN LATERAL (
        SELECT c.aadhaar_last4
        FROM provider_kyc_phone_checks c
        WHERE c.user_id = u.id
        LIMIT 1
      ) aadhaar ON TRUE
      WHERE (
        $1::TEXT = ''
        OR LOWER(COALESCE(u.full_name, '')) LIKE $2
        OR LOWER(COALESCE(u.email, '')) LIKE $2
        OR LOWER(COALESCE(u.username, '')) LIKE $2
        OR COALESCE(u.phone, '') LIKE $3
      )
      ORDER BY u.created_at DESC, u.id DESC
      LIMIT $4 OFFSET $5
      `,
      [search, searchLike, `%${search.replace(/\D/g, "")}%`, limit, offset]
    );

    const users = usersResult.rows.map(({ totalCount, ...user }) => user);
    const total = Number(usersResult.rows[0]?.totalCount || 0);
    res.json({ users, total, limit, offset });
  } catch (error) {
    res.status(500).json({ message: "Failed to list users", error: error.message });
  }
});

router.post("/v1/admin/users/:id/moderation", authRequired, requireRole("admin"), async (req, res) => {
  try {
    await ensureLearnUsersTable();
    const userId = Number(req.params.id);
    const action = String(req.body?.action || "").trim().toLowerCase();
    const reason = String(req.body?.reason || "").trim();
    const untilRaw = String(req.body?.until || "").trim();
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(400).json({ message: "Invalid user" });
      return;
    }
    if (!["suspend", "ban", "restore"].includes(action)) {
      res.status(400).json({ message: "Invalid action" });
      return;
    }
    if (action !== "restore" && reason.length < 3) {
      res.status(400).json({ message: "A reason is required" });
      return;
    }

    let status = "active";
    let until = null;
    if (action === "suspend") {
      status = "suspended";
      if (untilRaw) {
        const untilDate = new Date(untilRaw);
        if (Number.isNaN(untilDate.getTime()) || untilDate.getTime() <= Date.now()) {
          res.status(400).json({ message: "Choose a future end date" });
          return;
        }
        until = untilDate.toISOString();
      }
    } else if (action === "ban") {
      status = "banned";
    }

    const result = await query(
      `
      UPDATE learn_users
      SET account_status = $2,
          moderation_reason = $3,
          moderation_until = $4
      WHERE id = $1
        AND role <> 'admin'
      RETURNING id, account_status AS "accountStatus", moderation_reason AS "moderationReason", moderation_until AS "moderationUntil"
      `,
      [userId, status, action === "restore" ? null : reason, until]
    );
    if (!result.rows[0]) {
      res.status(404).json({ message: "User not found" });
      return;
    }
    res.json({ success: true, ...result.rows[0] });
  } catch (error) {
    res.status(500).json({ message: "Failed to update user", error: error.message });
  }
});

router.get("/v1/users", authRequired, async (req, res) => {
  try {
    await ensureLearnUsersTable();
    await ensureHomePostsTable();
    await ensureSocialFollowsTable();

    const viewerId = Number(req.user.userId);
    const limitRaw = Number(req.query.limit || 100);
    const offsetRaw = Number(req.query.offset || 0);
    const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 100, 1), 500);
    const offset = Math.max(Number.isFinite(offsetRaw) ? offsetRaw : 0, 0);
    const search = String(req.query.search || "").trim();
    const searchLike = `%${search.toLowerCase()}%`;

    const result = await query(
      `
      SELECT
        u.id,
        u.full_name AS "fullName",
        u.username,
        u.avatar_url AS "avatarUrl",
        u.bio,
        u.website,
        u.location_label AS "locationLabel",
        u.created_at AS "createdAt",
        COUNT(*) OVER()::INT AS "totalCount",
        COALESCE(posts.posts_count, 0)::INT AS "postsCount",
        COALESCE(posts.reels_count, 0)::INT AS "reelsCount",
        COALESCE(followers.followers_count, 0)::INT AS "followersCount",
        COALESCE(following.following_count, 0)::INT AS "followingCount",
        CASE
          WHEN u.id = $1 THEN 'self'
          ELSE COALESCE(viewer_follow.status, 'none')
        END AS "viewerStatus",
        COALESCE(reverse_follow.status, 'none') AS "reverseStatus"
      FROM learn_users u
      LEFT JOIN LATERAL (
        SELECT
          COUNT(*)::INT AS posts_count,
          COUNT(*) FILTER (WHERE video_url IS NOT NULL AND TRIM(video_url) <> '')::INT AS reels_count
        FROM home_posts p
        WHERE
          p.user_id = u.id
          OR LOWER(TRIM(p.user_name)) = LOWER(TRIM(u.full_name))
          OR (
            u.username IS NOT NULL AND TRIM(u.username) <> ''
            AND LOWER(TRIM(p.user_name)) = LOWER(TRIM(u.username))
          )
          OR (
            u.email IS NOT NULL AND TRIM(u.email) <> ''
            AND LOWER(TRIM(p.user_name)) = LOWER(TRIM(SPLIT_PART(u.email, '@', 1)))
          )
      ) posts ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::INT AS followers_count
        FROM social_follows f
        WHERE f.following_id = u.id AND f.status = 'accepted'
      ) followers ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::INT AS following_count
        FROM social_follows f
        WHERE f.follower_id = u.id AND f.status = 'accepted'
      ) following ON TRUE
      LEFT JOIN social_follows viewer_follow ON viewer_follow.follower_id = $1 AND viewer_follow.following_id = u.id
      LEFT JOIN social_follows reverse_follow ON reverse_follow.follower_id = u.id AND reverse_follow.following_id = $1
      WHERE (
        $2::TEXT = ''
        OR LOWER(COALESCE(u.full_name, '')) LIKE $3
        OR LOWER(COALESCE(u.username, '')) LIKE $3
      )
      AND (COALESCE(u.account_status, 'active') <> 'deactivated' OR u.id = $1)
      ORDER BY
        CASE WHEN u.id = $1 THEN 1 ELSE 0 END ASC,
        u.created_at DESC,
        u.id DESC
      LIMIT $4 OFFSET $5
      `,
      [viewerId, search, searchLike, limit, offset]
    );

    const users = result.rows.map(({ totalCount, reverseStatus, ...row }) => ({
      ...row,
      fullName: sanitizePersonDisplayName(row.fullName, row.username),
      canFollowBack: reverseStatus === "accepted" && row.viewerStatus !== "accepted" && row.viewerStatus !== "pending"
    }));
    const total = Number(result.rows[0]?.totalCount || 0);
    res.set("Cache-Control", "private, no-store");
    res.set("Vary", "Authorization");
    res.json({ users, total, limit, offset });
  } catch (error) {
    res.status(500).json({ message: "Failed to list users", error: error.message });
  }
});

function validateNewPassword(password) {
  const value = String(password || "");
  if (value.length < 6) return "New password must be at least 6 characters";
  if (!/[A-Za-z]/.test(value)) return "New password must include a letter";
  if (!/\d/.test(value)) return "New password must include a number";
  if (!/[!$%@#&*()_+\-=[\]{};':"\\|,.<>/?]/.test(value)) {
    return "New password must include a special character";
  }
  return null;
}

router.post("/v1/auth/me/change-password", authRequired, async (req, res) => {
  try {
    await ensureLearnUsersTable();
    const currentPassword = String(req.body?.currentPassword || "");
    const newPassword = String(req.body?.newPassword || "");
    const passwordError = validateNewPassword(newPassword);
    if (!currentPassword) {
      res.status(400).json({ message: "Current password is required" });
      return;
    }
    if (passwordError) {
      res.status(400).json({ message: passwordError });
      return;
    }
    if (currentPassword === newPassword) {
      res.status(400).json({ message: "New password must be different from your current password" });
      return;
    }

    const existing = await query(
      `SELECT password_hash AS "passwordHash" FROM learn_users WHERE id = $1 LIMIT 1`,
      [req.user.userId]
    );
    const row = existing.rows[0];
    if (!row) {
      res.status(404).json({ message: "User not found" });
      return;
    }

    const hash = String(row.passwordHash || "");
    let ok = await bcrypt.compare(currentPassword, hash);
    if (!ok) {
      ok = await bcrypt.compare(currentPassword.trim(), hash);
    }
    if (!ok) {
      res.status(401).json({ message: "Current password is incorrect" });
      return;
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await query(
      `
      UPDATE learn_users
      SET password_hash = $1, password_updated_at = NOW()
      WHERE id = $2
      `,
      [passwordHash, req.user.userId]
    );

    if (req.body?.logoutOtherDevices) {
      await revokeOtherSessions(req.user.userId, req.user.sessionId || null);
    }

    res.json({ success: true, passwordUpdatedAt: new Date().toISOString() });
  } catch (error) {
    res.status(500).json({ message: "Failed to change password", error: error?.message || String(error) });
  }
});

router.put("/v1/auth/me", authRequired, async (req, res) => {
  try {
    await ensureLearnUsersTable();
    const fullName = String(req.body?.fullName || "").trim();
    const hasUsernameField = Object.prototype.hasOwnProperty.call(req.body || {}, "username");
    const usernameRaw = hasUsernameField ? String(req.body?.username || "").trim().toLowerCase() : undefined;
    const username = usernameRaw
      ? usernameRaw
          .replace(/[^a-z0-9_.]+/g, "_")
          .replace(/^_+|_+$/g, "")
      : hasUsernameField
        ? null
        : undefined;
    const bio = String(req.body?.bio || "").trim().slice(0, 150) || null;
    const website = String(req.body?.website || "").trim().slice(0, 200) || null;
    const locationLabel = String(req.body?.locationLabel || "").trim().slice(0, 255) || null;
    const locationLat = locationLabel ? parseMapCoord(req.body?.locationLat, -90, 90) : null;
    const locationLng = locationLabel ? parseMapCoord(req.body?.locationLng, -180, 180) : null;
    const avatarUrl = stripLegacyCloudinaryUrl(String(req.body?.avatarUrl || "").trim().slice(0, 1000));
    // Older app builds never send coverUrl; only touch the column when the field is present.
    const hasCoverField = Object.prototype.hasOwnProperty.call(req.body || {}, "coverUrl");
    const coverUrl = hasCoverField
      ? stripLegacyCloudinaryUrl(String(req.body?.coverUrl || "").trim().slice(0, 1000)) || null
      : null;

    if (!fullName) {
      res.status(400).json({ message: "Name is required" });
      return;
    }
    if (usernameRaw && !username) {
      res.status(400).json({ message: "Username can only include letters, numbers, underscores, and dots" });
      return;
    }
    if (username && looksLikePhoneNumber(username)) {
      res.status(400).json({ message: "Username cannot be a phone number" });
      return;
    }

    const current = await query(`SELECT phone, email, username FROM learn_users WHERE id = $1 LIMIT 1`, [req.user.userId]);
    const currentRow = current.rows[0] || {};
    const nextUsername =
      username === undefined
        ? currentRow.username || null
        : username && isChosenUsername(username, currentRow.phone, currentRow.email)
          ? username
          : null;

    const updated = await query(
      `
      UPDATE learn_users
      SET
        full_name = $1,
        username = $2,
        bio = $3,
        website = $4,
        location_label = $5,
        location_lat = $6,
        location_lng = $7,
        avatar_url = $8,
        cover_url = CASE WHEN $10::BOOLEAN THEN $11 ELSE cover_url END
      WHERE id = $9
      RETURNING ${authUserSelect}
      `,
      [
        fullName,
        nextUsername,
        bio,
        website,
        locationLabel,
        locationLat,
        locationLng,
        avatarUrl,
        req.user.userId,
        hasCoverField,
        coverUrl
      ]
    );
    const user = authUserFromRow(updated.rows[0]);
    if (!user) {
      res.status(404).json({ message: "User not found" });
      return;
    }
    const token = signJwt({
      userId: user.id,
      email: user.email,
      role: user.role,
      fullName: user.fullName,
      phone: user.phone,
      sessionId: req.user.sessionId
    });
    res.json({ token, user });
  } catch (error) {
    const msg = String(error.message || "");
    if (msg.includes("duplicate key") || msg.includes("unique")) {
      res.status(409).json({ message: "Username already taken" });
      return;
    }
    res.status(500).json({ message: "Failed to update profile", error: error.message });
  }
});

router.put("/v1/auth/me/privacy", authRequired, async (req, res) => {
  try {
    await ensureLearnUsersTable();
    if (typeof req.body?.isPrivate !== "boolean") {
      res.status(400).json({ message: "isPrivate boolean is required" });
      return;
    }
    const isPrivate = Boolean(req.body.isPrivate);
    const result = await query(
      `
      UPDATE learn_users
      SET is_private = $1
      WHERE id = $2
      RETURNING ${authUserSelect}
      `,
      [isPrivate, req.user.userId]
    );
    const user = authUserFromRow(result.rows[0]);
    if (!user) {
      res.status(404).json({ message: "User not found" });
      return;
    }
    await cacheIncr("home:posts:gen");
    res.json({ user });
  } catch (error) {
    res.status(500).json({ message: "Failed to update privacy settings", error: error.message });
  }
});

router.get("/v1/social/profile-stats/:userId", authRequired, async (req, res) => {
  try {
    await ensureSocialNotificationsTable();
    await ensureLearnUsersTable();
    await ensureHomePostsTable();
    const targetUserId = Number(req.params.userId);
    if (!Number.isFinite(targetUserId)) {
      res.status(400).json({ message: "Valid userId is required" });
      return;
    }
    const viewerId = Number(req.user.userId);
    const userRes = await query(
      `
      SELECT
        u.id,
        u.full_name AS "fullName",
        u.username,
        u.avatar_url AS "avatarUrl",
        u.cover_url AS "coverUrl",
        u.bio,
        u.website,
        u.location_label AS "locationLabel",
        u.created_at AS "createdAt",
        u.account_status AS "accountStatus",
        COALESCE(u.is_private, false) AS "isPrivate"
      FROM learn_users u
      WHERE u.id = $1
      LIMIT 1
      `,
      [targetUserId]
    );
    if (!userRes.rows[0]) {
      res.status(404).json({ message: "User not found" });
      return;
    }
    const accountStatus = String(userRes.rows[0].accountStatus || "active").toLowerCase();
    if (accountStatus === "deactivated" && viewerId !== targetUserId) {
      res.status(404).json({ message: "This account is unavailable" });
      return;
    }
    const profile = userRes.rows[0];
    profile.fullName = sanitizePersonDisplayName(profile.fullName, profile.username);
    const [counts, postCounts] = await Promise.all([
      socialCountsForUser(targetUserId),
      countHomePostsForUser(targetUserId)
    ]);
    const relation =
      Number(req.user.userId) === targetUserId
        ? { viewerStatus: "self", reverseStatus: "self", canFollowBack: false }
        : await relationshipForUsers(req.user.userId, targetUserId);
    const canSeePrivateContent =
      !Boolean(profile.isPrivate) ||
      relation.viewerStatus === "self" ||
      relation.viewerStatus === "accepted";
    const lists = canSeePrivateContent
      ? await socialListsForUser(targetUserId)
      : { followers: [], following: [] };
    res.json({
      ...profile,
      ...counts,
      ...lists,
      ...relation,
      postsCount: postCounts.postsCount,
      reelsCount: postCounts.reelsCount,
      ...(canSeePrivateContent ? {} : { followers: [], following: [] })
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to load profile stats", error: error.message });
  }
});

/** Accepted followers + following + pending outgoing (for profile lists). Viewer must match userId. */
router.get("/v1/social/network/:userId", authRequired, async (req, res) => {
  try {
    await ensureSocialFollowsTable();
    const targetUserId = Number(req.params.userId);
    if (!Number.isFinite(targetUserId) || Number(req.user.userId) !== targetUserId) {
      res.status(403).json({ message: "You can only load your own follow network" });
      return;
    }

    const followersRes = await query(
      `
      SELECT u.id AS "userId", u.full_name AS "fullName", NULLIF(TRIM(u.avatar_url), '') AS "avatarUrl"
      FROM social_follows f
      JOIN learn_users u ON u.id = f.follower_id
      WHERE f.following_id = $1 AND f.status = 'accepted'
      ORDER BY u.full_name ASC
      `,
      [targetUserId]
    );
    const followingRes = await query(
      `
      SELECT u.id AS "userId", u.full_name AS "fullName", NULLIF(TRIM(u.avatar_url), '') AS "avatarUrl"
      FROM social_follows f
      JOIN learn_users u ON u.id = f.following_id
      WHERE f.follower_id = $1 AND f.status = 'accepted'
      ORDER BY u.full_name ASC
      `,
      [targetUserId]
    );
    const pendingOutRes = await query(
      `
      SELECT u.id AS "userId", u.full_name AS "fullName", NULLIF(TRIM(u.avatar_url), '') AS "avatarUrl"
      FROM social_follows f
      JOIN learn_users u ON u.id = f.following_id
      WHERE f.follower_id = $1 AND f.status = 'pending'
      ORDER BY u.full_name ASC
      `,
      [targetUserId]
    );

    const followingAcceptedIds = new Set(followingRes.rows.map((r) => Number(r.userId)));
    const pendingFollowingIds = new Set(pendingOutRes.rows.map((r) => Number(r.userId)));

    const followers = followersRes.rows.map((row) => {
      const uid = Number(row.userId);
      const iFollow = followingAcceptedIds.has(uid);
      const iPending = pendingFollowingIds.has(uid);
      const viewerStatus = iFollow ? "accepted" : iPending ? "pending" : "none";
      return {
        name: row.fullName,
        key: String(row.userId),
        avatarUrl: row.avatarUrl || undefined,
        viewerStatus,
        canFollowBack: viewerStatus === "none"
      };
    });

    const following = followingRes.rows.map((row) => ({
      name: row.fullName,
      key: String(row.userId),
      avatarUrl: row.avatarUrl || undefined,
      viewerStatus: "accepted",
      canFollowBack: false
    }));

    res.json({ followers, following });
  } catch (error) {
    res.status(500).json({ message: "Failed to load follow network", error: error.message });
  }
});

/** Public follower/following lists for any profile (read-only). */
router.get("/v1/social/public-lists/:userId", authRequired, async (req, res) => {
  try {
    await ensureSocialFollowsTable();
    await ensureLearnUsersTable();
    const targetUserId = Number(req.params.userId);
    const viewerId = Number(req.user.userId);
    if (!Number.isFinite(targetUserId) || targetUserId <= 0) {
      res.status(400).json({ message: "Valid userId is required" });
      return;
    }

    const privacyRes = await query(
      `SELECT COALESCE(is_private, false) AS "isPrivate" FROM learn_users WHERE id = $1 LIMIT 1`,
      [targetUserId]
    );
    const targetIsPrivate = Boolean(privacyRes.rows[0]?.isPrivate);
    if (targetIsPrivate && viewerId !== targetUserId) {
      const followRes = await query(
        `
        SELECT 1
        FROM social_follows
        WHERE follower_id = $1 AND following_id = $2 AND status = 'accepted'
        LIMIT 1
        `,
        [viewerId, targetUserId]
      );
      if (!followRes.rows[0]) {
        res.json({ followers: [], following: [], restricted: true });
        return;
      }
    }

    const lists = await socialListsForUser(targetUserId);
    res.json(lists);
  } catch (error) {
    res.status(500).json({ message: "Failed to load public follow lists", error: error.message });
  }
});

router.get("/v1/social/relationships", authRequired, async (req, res) => {
  try {
    await ensureSocialNotificationsTable();
    const raw = String(req.query.userIds || "");
    const ids = raw
      .split(",")
      .map((v) => Number(String(v).trim()))
      .filter((v) => Number.isFinite(v) && v > 0);
    const uniqueIds = [...new Set(ids)].filter((id) => id !== Number(req.user.userId)).slice(0, 80);
    if (!uniqueIds.length) {
      res.json({ relationships: {} });
      return;
    }

    const result = await query(
      `
      SELECT follower_id AS "followerId", following_id AS "followingId", status
      FROM social_follows
      WHERE (follower_id = $1 AND following_id = ANY($2::INT[]))
         OR (following_id = $1 AND follower_id = ANY($2::INT[]))
      `,
      [req.user.userId, uniqueIds]
    );
    const map = {};
    for (const uid of uniqueIds) {
      const viewerEdge = result.rows.find((r) => Number(r.followerId) === Number(req.user.userId) && Number(r.followingId) === uid);
      const reverseEdge = result.rows.find((r) => Number(r.followingId) === Number(req.user.userId) && Number(r.followerId) === uid);
      const viewerStatus = viewerEdge?.status || "none";
      const reverseStatus = reverseEdge?.status || "none";
      map[uid] = {
        viewerStatus,
        reverseStatus,
        canFollowBack: reverseStatus === "accepted" && viewerStatus !== "accepted" && viewerStatus !== "pending"
      };
    }
    res.json({ relationships: map });
  } catch (error) {
    res.status(500).json({ message: "Failed to load relationships", error: error.message });
  }
});

/** Instagram-style context: who you both know (people you follow who also follow them). */
router.post("/v1/social/mutual-connections", authRequired, async (req, res) => {
  try {
    await ensureSocialFollowsTable();
    const viewerId = Number(req.user.userId);
    const rawIds = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
    const userIds = [
      ...new Set(
        rawIds
          .map((v) => Number(v))
          .filter((id) => Number.isFinite(id) && id > 0 && id !== viewerId)
      )
    ].slice(0, 40);
    if (!userIds.length) {
      res.json({ connections: {} });
      return;
    }

    const connections = {};
    for (const uid of userIds) {
      connections[uid] = { followsYou: false, mutual: [], mutualCount: 0 };
    }

    const followsYouRes = await query(
      `
      SELECT follower_id AS "userId"
      FROM social_follows
      WHERE following_id = $1
        AND follower_id = ANY($2::INT[])
        AND status = 'accepted'
      `,
      [viewerId, userIds]
    );
    for (const row of followsYouRes.rows) {
      const uid = Number(row.userId);
      if (connections[uid]) connections[uid].followsYou = true;
    }

    const mutualRes = await query(
      `
      SELECT
        f_target.following_id AS "targetUserId",
        u.id AS "userId",
        u.full_name AS "fullName",
        NULLIF(TRIM(u.avatar_url), '') AS "avatarUrl"
      FROM social_follows f_viewer
      JOIN social_follows f_target
        ON f_target.follower_id = f_viewer.following_id
        AND f_target.following_id = ANY($2::INT[])
        AND f_target.status = 'accepted'
      JOIN learn_users u ON u.id = f_viewer.following_id
      WHERE f_viewer.follower_id = $1
        AND f_viewer.status = 'accepted'
      ORDER BY f_target.following_id ASC, u.full_name ASC
      `,
      [viewerId, userIds]
    );

    const grouped = {};
    for (const row of mutualRes.rows) {
      const tid = Number(row.targetUserId);
      if (!grouped[tid]) grouped[tid] = [];
      const uid = Number(row.userId);
      // Deduplicate — joins can theoretically repeat the same mutual person.
      if (grouped[tid].some((p) => p.userId === uid)) continue;
      grouped[tid].push({
        userId: uid,
        fullName: row.fullName,
        avatarUrl: stripLegacyCloudinaryUrl(row.avatarUrl) || undefined
      });
    }
    for (const tid of userIds) {
      const all = grouped[tid] || [];
      // Full mutual list for the sheet (UI still shows only 3 avatars in the header).
      connections[tid].mutual = all.slice(0, 40);
      connections[tid].mutualCount = all.length;
    }

    res.json({ connections });
  } catch (error) {
    res.status(500).json({ message: "Failed to load mutual connections", error: error.message });
  }
});

router.post("/v1/social/follow/request", authRequired, async (req, res) => {
  try {
    await ensureSocialNotificationsTable();
    await ensureSocialBlocksTable();
    const actorUserId = Number(req.user.userId);
    const targetUserId = Number(req.body?.targetUserId);
    if (!Number.isFinite(targetUserId)) {
      res.status(400).json({ message: "targetUserId is required" });
      return;
    }
    if (targetUserId === actorUserId) {
      res.status(400).json({ message: "You cannot follow yourself" });
      return;
    }

    const blockCheck = await query(
      `
      SELECT 1
      FROM social_blocks
      WHERE (blocker_id = $1 AND blocked_id = $2)
         OR (blocker_id = $2 AND blocked_id = $1)
      LIMIT 1
      `,
      [actorUserId, targetUserId]
    );
    if (blockCheck.rows[0]) {
      res.status(403).json({ message: "Cannot follow this user" });
      return;
    }

    const userExists = await query(
      `SELECT id, COALESCE(is_private, false) AS "isPrivate" FROM learn_users WHERE id = $1 LIMIT 1`,
      [targetUserId]
    );
    if (!userExists.rows[0]) {
      res.status(404).json({ message: "Target user not found" });
      return;
    }
    const targetIsPrivate = Boolean(userExists.rows[0].isPrivate);
    const initialStatus = targetIsPrivate ? "pending" : "accepted";

    const existing = await query(
      `SELECT id, status FROM social_follows WHERE follower_id = $1 AND following_id = $2 LIMIT 1`,
      [actorUserId, targetUserId]
    );

    let followRow = null;
    let becameAccepted = false;
    let createdPendingRequest = false;
    if (!existing.rows[0]) {
      const inserted = await query(
        `
        INSERT INTO social_follows (follower_id, following_id, status, updated_at, responded_at)
        VALUES ($1, $2, $3, NOW(), CASE WHEN $3 = 'accepted' THEN NOW() ELSE NULL END)
        RETURNING id, status
        `,
        [actorUserId, targetUserId, initialStatus]
      );
      followRow = inserted.rows[0];
      createdPendingRequest = followRow?.status === "pending";
      becameAccepted = followRow?.status === "accepted";
    } else if (existing.rows[0].status === "accepted") {
      followRow = existing.rows[0];
    } else if (existing.rows[0].status === "pending" && targetIsPrivate) {
      followRow = existing.rows[0];
    } else if (existing.rows[0].status === "pending" && !targetIsPrivate) {
      const updated = await query(
        `
        UPDATE social_follows
        SET status = 'accepted', updated_at = NOW(), responded_at = NOW()
        WHERE id = $1
        RETURNING id, status
        `,
        [existing.rows[0].id]
      );
      followRow = updated.rows[0];
      becameAccepted = true;
    } else {
      const updated = await query(
        `
        UPDATE social_follows
        SET status = $2, updated_at = NOW(), responded_at = CASE WHEN $2 = 'accepted' THEN NOW() ELSE NULL END
        WHERE id = $1
        RETURNING id, status
        `,
        [existing.rows[0].id, initialStatus]
      );
      followRow = updated.rows[0];
      createdPendingRequest = followRow?.status === "pending" && existing.rows[0].status !== "pending";
      becameAccepted = followRow?.status === "accepted" && existing.rows[0].status !== "accepted";
    }

    if (createdPendingRequest) {
      await query(
        `DELETE FROM social_notifications WHERE follow_id = $1 AND type = 'follow_request'`,
        [followRow.id]
      );
      await query(
        `
        INSERT INTO social_notifications (user_id, actor_id, follow_id, type, is_read)
        VALUES ($1, $2, $3, 'follow_request', false)
        `,
        [targetUserId, actorUserId, followRow.id]
      );
      fireSocialPush({
        userId: targetUserId,
        type: "follow_request",
        actorId: actorUserId,
        actorName: await actorDisplayName(actorUserId),
        followId: followRow.id
      });
    } else if (becameAccepted) {
      // Public account (or promoted to accepted): tell the person someone is now following them.
      await query(
        `
        INSERT INTO social_notifications (user_id, actor_id, follow_id, type, is_read)
        VALUES ($1, $2, $3, 'new_follow', false)
        `,
        [targetUserId, actorUserId, followRow.id]
      );
      fireSocialPush({
        userId: targetUserId,
        type: "new_follow",
        actorId: actorUserId,
        actorName: await actorDisplayName(actorUserId),
        followId: followRow.id
      });
    }

    const [actorCounts, targetCounts] = await Promise.all([socialCountsForUser(actorUserId), socialCountsForUser(targetUserId)]);
    res.status(201).json({
      follow: { id: followRow.id, status: followRow.status, followerId: actorUserId, followingId: targetUserId },
      actorCounts,
      targetCounts
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to request follow", error: error.message });
  }
});

router.get("/v1/social/blocks", authRequired, async (req, res) => {
  try {
    await ensureSocialBlocksTable();
    const blockerId = Number(req.user.userId);
    const result = await query(
      `
      SELECT
        u.id AS "userId",
        u.full_name AS "fullName",
        u.username,
        NULLIF(TRIM(u.avatar_url), '') AS "avatarUrl",
        sb.created_at AS "blockedAt"
      FROM social_blocks sb
      JOIN learn_users u ON u.id = sb.blocked_id
      WHERE sb.blocker_id = $1
      ORDER BY sb.created_at DESC, u.full_name ASC
      `,
      [blockerId]
    );
    const users = result.rows.map((row) => ({
      ...row,
      fullName: sanitizePersonDisplayName(row.fullName, row.username)
    }));
    res.json({ users });
  } catch (error) {
    res.status(500).json({ message: "Failed to load blocked users", error: error.message });
  }
});

router.post("/v1/social/block", authRequired, async (req, res) => {
  try {
    await ensureSocialBlocksTable();
    await ensureSocialFollowsTable();
    const blockerId = Number(req.user.userId);
    const targetUserId = Number(req.body?.targetUserId);
    if (!Number.isFinite(targetUserId) || targetUserId <= 0) {
      res.status(400).json({ message: "targetUserId is required" });
      return;
    }
    if (targetUserId === blockerId) {
      res.status(400).json({ message: "You cannot block yourself" });
      return;
    }
    const userExists = await query(`SELECT id FROM learn_users WHERE id = $1 LIMIT 1`, [targetUserId]);
    if (!userExists.rows[0]) {
      res.status(404).json({ message: "User not found" });
      return;
    }

    await query(
      `
      INSERT INTO social_blocks (blocker_id, blocked_id)
      VALUES ($1, $2)
      ON CONFLICT (blocker_id, blocked_id) DO NOTHING
      `,
      [blockerId, targetUserId]
    );

    // Remove follow relationships both ways
    await query(
      `
      DELETE FROM social_follows
      WHERE (follower_id = $1 AND following_id = $2)
         OR (follower_id = $2 AND following_id = $1)
      `,
      [blockerId, targetUserId]
    );

    await cacheIncr("home:posts:gen");
    res.json({ ok: true, blocked: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to block user", error: error.message });
  }
});

router.delete("/v1/social/block/:userId", authRequired, async (req, res) => {
  try {
    await ensureSocialBlocksTable();
    const blockerId = Number(req.user.userId);
    const targetUserId = Number(req.params.userId);
    if (!Number.isFinite(targetUserId) || targetUserId <= 0) {
      res.status(400).json({ message: "Valid userId is required" });
      return;
    }
    const result = await query(
      `DELETE FROM social_blocks WHERE blocker_id = $1 AND blocked_id = $2`,
      [blockerId, targetUserId]
    );
    await cacheIncr("home:posts:gen");
    res.json({ ok: true, unblocked: true, removed: result.rowCount || 0 });
  } catch (error) {
    res.status(500).json({ message: "Failed to unblock user", error: error.message });
  }
});

router.post("/v1/social/follow/unfollow", authRequired, async (req, res) => {
  try {
    await ensureSocialNotificationsTable();
    const actorUserId = Number(req.user.userId);
    const targetUserId = Number(req.body?.targetUserId);
    if (!Number.isFinite(targetUserId)) {
      res.status(400).json({ message: "targetUserId is required" });
      return;
    }
    if (targetUserId === actorUserId) {
      res.status(400).json({ message: "Invalid unfollow target" });
      return;
    }

    await query(
      `
      UPDATE social_follows
      SET status = 'declined', responded_at = NOW(), updated_at = NOW()
      WHERE follower_id = $1 AND following_id = $2 AND status IN ('accepted', 'pending')
      `,
      [actorUserId, targetUserId]
    );
    // Existing chat with someone you no longer follow → Message Requests.
    await demoteDmThreadAfterUnfollow(actorUserId, targetUserId).catch(() => {});

    const [actorCounts, targetCounts] = await Promise.all([socialCountsForUser(actorUserId), socialCountsForUser(targetUserId)]);
    res.json({ ok: true, actorCounts, targetCounts });
  } catch (error) {
    res.status(500).json({ message: "Failed to unfollow", error: error.message });
  }
});

router.post("/v1/social/follow/remove-follower", authRequired, async (req, res) => {
  try {
    await ensureSocialNotificationsTable();
    const actorUserId = Number(req.user.userId);
    const targetUserId = Number(req.body?.targetUserId);
    if (!Number.isFinite(targetUserId)) {
      res.status(400).json({ message: "targetUserId is required" });
      return;
    }
    if (targetUserId === actorUserId) {
      res.status(400).json({ message: "Invalid remove follower target" });
      return;
    }

    await query(
      `
      UPDATE social_follows
      SET status = 'declined', responded_at = NOW(), updated_at = NOW()
      WHERE follower_id = $1 AND following_id = $2 AND status IN ('accepted', 'pending')
      `,
      [targetUserId, actorUserId]
    );
    // If you don't follow them either, keep the thread under Requests.
    await demoteDmThreadAfterUnfollow(actorUserId, targetUserId).catch(() => {});

    const [actorCounts, targetCounts] = await Promise.all([socialCountsForUser(actorUserId), socialCountsForUser(targetUserId)]);
    res.json({ ok: true, actorCounts, targetCounts });
  } catch (error) {
    res.status(500).json({ message: "Failed to remove follower", error: error.message });
  }
});

/**
 * Upsert follow rows from client-side (AsyncStorage) history into social_follows.
 * Body: { edges: [{ peerFullName, relation: "i_follow" | "follows_me", status: "accepted" | "pending" }] }
 * peerFullName must match learn_users.full_name (case-insensitive). No notifications are created here.
 */
router.post("/v1/social/follow/sync-local", authRequired, async (req, res) => {
  try {
    await ensureSocialFollowsTable();
    const me = Number(req.user.userId);
    const raw = Array.isArray(req.body?.edges) ? req.body.edges : [];
    const edges = raw.slice(0, 120);
    let imported = 0;
    /** @type {{ peerFullName: string; relation: string; status: string }[]} */
    const synced = [];

    for (const edge of edges) {
      const peerFullName = String(edge.peerFullName || "").trim();
      const relation = String(edge.relation || "").trim();
      const status = edge.status === "accepted" ? "accepted" : edge.status === "pending" ? "pending" : null;
      if (!peerFullName || !status || !["i_follow", "follows_me"].includes(relation)) continue;

      const peerRes = await query(
        `SELECT id FROM learn_users WHERE LOWER(TRIM(full_name)) = LOWER(TRIM($1)) LIMIT 1`,
        [peerFullName]
      );
      const peerId = peerRes.rows[0]?.id != null ? Number(peerRes.rows[0].id) : null;
      if (!peerId || peerId === me) continue;

      const followerId = relation === "i_follow" ? me : peerId;
      const followingId = relation === "i_follow" ? peerId : me;

      await query(
        `
        INSERT INTO social_follows (follower_id, following_id, status, updated_at, responded_at)
        VALUES ($1, $2, $3, NOW(), CASE WHEN $3 = 'pending' THEN NULL ELSE NOW() END)
        ON CONFLICT (follower_id, following_id)
        DO UPDATE SET
          -- Never downgrade an accepted follow back to pending from client sync.
          status = CASE
            WHEN social_follows.status = 'accepted' THEN social_follows.status
            WHEN EXCLUDED.status = 'accepted' THEN 'accepted'
            ELSE EXCLUDED.status
          END,
          updated_at = NOW(),
          responded_at = CASE
            WHEN social_follows.status = 'accepted' OR EXCLUDED.status = 'accepted'
              THEN COALESCE(social_follows.responded_at, NOW())
            WHEN EXCLUDED.status = 'pending' THEN NULL
            ELSE COALESCE(social_follows.responded_at, NOW())
          END
        `,
        [followerId, followingId, status]
      );
      imported += 1;
      synced.push({ peerFullName, relation, status });
    }

    const counts = await socialCountsForUser(me);
    res.json({ ok: true, imported, synced, followersCount: counts.followersCount, followingCount: counts.followingCount });
  } catch (error) {
    res.status(500).json({ message: "Failed to sync local follows", error: error.message });
  }
});

router.post("/v1/social/follow/:followId/respond", authRequired, async (req, res) => {
  try {
    await ensureSocialNotificationsTable();
    const followId = Number(req.params.followId);
    const action = String(req.body?.action || "").trim().toLowerCase();
    if (!Number.isFinite(followId) || !["accept", "decline"].includes(action)) {
      res.status(400).json({ message: "Valid followId and action(accept/decline) are required" });
      return;
    }

    const followRes = await query(
      `
      SELECT id, follower_id AS "followerId", following_id AS "followingId", status
      FROM social_follows
      WHERE id = $1
      LIMIT 1
      `,
      [followId]
    );
    const follow = followRes.rows[0];
    if (!follow) {
      res.status(404).json({ message: "Follow request not found" });
      return;
    }
    if (Number(follow.followingId) !== Number(req.user.userId)) {
      res.status(403).json({ message: "You cannot respond to this request" });
      return;
    }
    if (follow.status !== "pending") {
      res.status(409).json({ message: "Request already resolved" });
      return;
    }

    const nextStatus = action === "accept" ? "accepted" : "declined";
    const updated = await query(
      `
      UPDATE social_follows
      SET status = $2, responded_at = NOW(), updated_at = NOW()
      WHERE id = $1
      RETURNING id, follower_id AS "followerId", following_id AS "followingId", status
      `,
      [followId, nextStatus]
    );
    const updatedFollow = updated.rows[0];

    await query(
      `
      UPDATE social_notifications
      SET is_read = true
      WHERE follow_id = $1 AND user_id = $2 AND type = 'follow_request'
      `,
      [followId, req.user.userId]
    );

    if (nextStatus === "accepted") {
      await query(
        `
        INSERT INTO social_notifications (user_id, actor_id, follow_id, type, is_read)
        VALUES ($1, $2, $3, 'follow_accept', false)
        `,
        [updatedFollow.followerId, updatedFollow.followingId, followId]
      );
      fireSocialPush({
        userId: updatedFollow.followerId,
        type: "follow_accept",
        actorId: updatedFollow.followingId,
        actorName: await actorDisplayName(updatedFollow.followingId),
        followId
      });
    }

    const [actorCounts, targetCounts] = await Promise.all([
      socialCountsForUser(updatedFollow.followerId),
      socialCountsForUser(updatedFollow.followingId)
    ]);

    res.json({
      follow: updatedFollow,
      actorCounts,
      targetCounts
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to respond to follow request", error: error.message });
  }
});

router.get("/v1/social/notifications", authRequired, async (req, res) => {
  try {
    await ensureSocialNotificationsTable();
    const currentUserId = Number(req.user.userId);
    await ensureHomePostsTable();
    await ensureHomePostLikesTable();
    const result = await query(
      `
      SELECT
        n.id,
        n.type,
        n.is_read AS "isRead",
        n.created_at AS "createdAt",
        n.follow_id AS "followId",
        n.actor_id AS "actorId",
        n.post_id AS "postId",
        n.comment_excerpt AS "commentExcerpt",
        COALESCE(NULLIF(TRIM(u.full_name), ''), 'Cropvibe') AS "actorName",
        NULLIF(TRIM(u.avatar_url), '') AS "actorAvatarUrl",
        COALESCE(f.status, 'pending') AS "followStatus",
        CASE
          WHEN p.video_url IS NOT NULL AND TRIM(COALESCE(p.video_url, '')) <> '' THEN true
          ELSE false
        END AS "postIsReel",
        COALESCE(
          NULLIF(TRIM(p.thumbnail_url), ''),
          NULLIF(TRIM(p.image_url), '')
        ) AS "postThumbnailUrl",
        p.image_url AS "postImageUrl",
        p.video_url AS "postVideoUrl",
        p.live_status AS "postLiveStatus",
        p.live_ended_at AS "postLiveEndedAt"
      FROM social_notifications n
      LEFT JOIN learn_users u ON u.id = n.actor_id
      LEFT JOIN social_follows f ON f.id = n.follow_id
      LEFT JOIN home_posts p ON p.id = n.post_id
      WHERE n.user_id = $1
        AND n.created_at <= NOW()
        AND (
          n.type <> 'post_like'
          OR EXISTS (
            SELECT 1
            FROM home_post_likes hpl
            WHERE hpl.post_id = n.post_id
              AND hpl.user_id = n.actor_id
          )
        )
      ORDER BY n.created_at DESC
      LIMIT 200
      `,
      [currentUserId]
    );

    // Rows are newest-first; keep one request per follow row (re-requests after decline reuse it).
    const seenFollowRequestIds = new Set();
    const staleFollowRequestRowIds = new Set();
    const followRequests = result.rows.filter((r) => {
      if (r.type !== "follow_request" || r.followStatus !== "pending") return false;
      const key = r.followId != null ? `f:${r.followId}` : `a:${r.actorId}`;
      if (seenFollowRequestIds.has(key)) {
        staleFollowRequestRowIds.add(r.id);
        return false;
      }
      seenFollowRequestIds.add(key);
      return true;
    });
    const followAccepted = result.rows.filter((r) => r.type === "follow_accept");
    const newFollows = result.rows.filter((r) => r.type === "new_follow");
    const postLikes = result.rows.filter((r) => r.type === "post_like" || r.type === "post_tag");
    const postComments = result.rows.filter(
      (r) => r.type === "post_comment" || r.type === "comment_reply"
    );
    const liveStarts = result.rows.filter(
      (r) =>
        r.type === "live_start" ||
        r.type === "live_scheduled" ||
        r.type === "live_reminder" ||
        r.type === "live_host_reminder"
    );
    const weatherAlerts = result.rows.filter((r) => r.type === "weather_alert");
    const providerUpdates = result.rows.filter(
      (r) =>
        r.type === "provider_kyc_submitted" ||
        r.type === "provider_kyc_approved" ||
        r.type === "provider_kyc_rejected" ||
        String(r.type || "").startsWith("rental_")
    );
    // Expire abandoned live_start posts so notifications don't keep showing "Join live".
    const staleLivePostIds = [];
    for (const row of liveStarts) {
      if (row.type !== "live_start") continue;
      const status = String(row.postLiveStatus || "").toLowerCase();
      if (status === "ended" || row.postLiveEndedAt) continue;
      const started = Date.parse(String(row.createdAt || ""));
      const postId = Number(row.postId);
      if (!Number.isFinite(started) || Date.now() - started <= MAX_LIVE_DURATION_MS) continue;
      row.postLiveStatus = "ended";
      if (!row.postLiveEndedAt) row.postLiveEndedAt = new Date().toISOString();
      if (Number.isFinite(postId) && postId > 0) staleLivePostIds.push(postId);
    }
    if (staleLivePostIds.length) {
      await query(
        `
        UPDATE home_posts
        SET live_status = 'ended', live_ended_at = COALESCE(live_ended_at, NOW())
        WHERE id = ANY($1::int[]) AND COALESCE(live_status, '') <> 'ended'
        `,
        [staleLivePostIds]
      );
      await cacheIncr("home:posts:gen");
    }
    const unreadCount = result.rows.filter((r) => {
      if (r.isRead) return false;
      if (r.type === "follow_request") return r.followStatus === "pending" && !staleFollowRequestRowIds.has(r.id);
      return (
        r.type === "follow_accept" ||
        r.type === "new_follow" ||
        r.type === "post_like" ||
        r.type === "post_tag" ||
        r.type === "post_comment" ||
        r.type === "comment_reply" ||
        r.type === "live_start" ||
        r.type === "live_scheduled" ||
        r.type === "live_reminder" ||
        r.type === "live_host_reminder" ||
        r.type === "weather_alert" ||
        r.type === "provider_kyc_submitted" ||
        r.type === "provider_kyc_approved" ||
        r.type === "provider_kyc_rejected" ||
        String(r.type || "").startsWith("rental_")
      );
    }).length;
    res.json({
      followRequests,
      followAccepted,
      newFollows,
      postLikes,
      postComments,
      liveStarts,
      weatherAlerts,
      providerUpdates,
      unreadCount
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to load notifications", error: error.message });
  }
});

router.get("/v1/push/config", authRequired, async (_req, res) => {
  res.json({
    provider: "fcm",
    configured: isPushConfigured()
  });
});

router.get("/v1/push/settings", authRequired, async (req, res) => {
  try {
    const settings = await getPushSettings(Number(req.user.userId));
    res.json(settings);
  } catch (error) {
    res.status(500).json({ message: "Failed to load push settings", error: error.message });
  }
});

router.put("/v1/push/settings", authRequired, async (req, res) => {
  try {
    const pushEnabled = req.body?.pushEnabled;
    const messagesEnabled = req.body?.messagesEnabled;
    const activityEnabled = req.body?.activityEnabled;
    if (
      typeof pushEnabled !== "boolean" ||
      typeof messagesEnabled !== "boolean" ||
      typeof activityEnabled !== "boolean"
    ) {
      res.status(400).json({
        message: "pushEnabled, messagesEnabled and activityEnabled booleans are required"
      });
      return;
    }
    const current = await getPushSettings(Number(req.user.userId));
    const sleepMode =
      typeof req.body?.sleepMode === "boolean" ? req.body.sleepMode : Boolean(current.sleepMode);
    const pauseAii = typeof req.body?.pauseAii === "boolean" ? req.body.pauseAii : Boolean(current.pauseAii);
    const followingAndFollowers =
      typeof req.body?.followingAndFollowers === "boolean"
        ? req.body.followingAndFollowers
        : Boolean(current.followingAndFollowers);
    const liveAndDrops =
      typeof req.body?.liveAndDrops === "boolean" ? req.body.liveAndDrops : Boolean(current.liveAndDrops);
    const settings = await setPushSettings(Number(req.user.userId), {
      pushEnabled,
      messagesEnabled,
      activityEnabled,
      sleepMode,
      pauseAii,
      followingAndFollowers,
      liveAndDrops
    });
    res.json(settings);
  } catch (error) {
    res.status(500).json({ message: "Failed to save push settings", error: error.message });
  }
});

router.post("/v1/push/register", authRequired, async (req, res) => {
  try {
    const token = String(req.body?.token || "").trim();
    const platform = String(req.body?.platform || "android").trim().slice(0, 16) || "android";
    if (!token) {
      res.status(400).json({ message: "token is required" });
      return;
    }
    await registerPushDeviceToken({
      userId: Number(req.user.userId),
      token,
      platform
    });
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to register push token", error: error.message });
  }
});

router.delete("/v1/push/register", authRequired, async (req, res) => {
  try {
    const token = String(req.body?.token || req.query?.token || "").trim();
    if (!token) {
      res.status(400).json({ message: "token is required" });
      return;
    }
    const result = await unregisterPushDeviceToken({
      userId: Number(req.user.userId),
      token
    });
    res.json(result);
  } catch (error) {
    res.status(500).json({ message: "Failed to unregister push token", error: error.message });
  }
});

router.post("/v1/social/notifications/:notificationId/read", authRequired, async (req, res) => {
  try {
    await ensureSocialNotificationsTable();
    const notificationId = Number(req.params.notificationId);
    if (!Number.isFinite(notificationId)) {
      res.status(400).json({ message: "Valid notificationId is required" });
      return;
    }
    const updated = await query(
      `
      UPDATE social_notifications
      SET is_read = true
      WHERE id = $1 AND user_id = $2
      RETURNING id
      `,
      [notificationId, req.user.userId]
    );
    if (!updated.rows[0]) {
      res.status(404).json({ message: "Notification not found" });
      return;
    }
    emitNotificationSync(Number(req.user.userId), { unreadDelta: -1 });
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to update notification", error: error.message });
  }
});

router.post("/v1/social/notifications/read-all", authRequired, async (req, res) => {
  try {
    await ensureSocialNotificationsTable();
    const me = Number(req.user.userId);
    const updated = await query(
      `
      UPDATE social_notifications n
      SET is_read = true
      WHERE n.user_id = $1
        AND n.is_read = false
      RETURNING n.id
      `,
      [me]
    );
    emitNotificationSync(me, { unreadCount: 0 });
    res.json({ ok: true, marked: updated.rows.length });
  } catch (error) {
    res.status(500).json({ message: "Failed to mark notifications read", error: error.message });
  }
});

router.get("/v1/messages/threads", authRequired, async (req, res) => {
  try {
    await ensureDirectMessagesTable();
    const me = Number(req.user.userId);
    // Inbox sync = device has the messages → double grey ticks for senders.
    await flushDeliveriesForReceiver(me);
    await reconcileUnfollowedDmThreads(me);
    const bucketFilter = String(req.query.bucket || "").trim().toLowerCase();
    const result = await query(
      `
      WITH thread_rows AS (
        SELECT
          CASE WHEN dm.sender_id = $1 THEN dm.receiver_id ELSE dm.sender_id END AS peer_id,
          dm.id,
          dm.sender_id,
          dm.receiver_id,
          dm.body,
          dm.created_at,
          COALESCE(dm.is_read, false) AS is_read,
          ROW_NUMBER() OVER (
            PARTITION BY CASE WHEN dm.sender_id = $1 THEN dm.receiver_id ELSE dm.sender_id END
            ORDER BY dm.created_at DESC
          ) AS rn
        FROM direct_messages dm
        WHERE (dm.sender_id = $1 OR dm.receiver_id = $1)
          AND ${dmVisibleToUserSql("dm", "$1")}
      ),
      classified AS (
      SELECT
        t.peer_id AS "peerUserId",
        u.full_name AS "peerName",
        u.email AS "peerEmail",
        NULLIF(TRIM(u.username), '') AS "peerUsername",
        NULLIF(TRIM(u.avatar_url), '') AS "peerAvatarUrl",
        t.sender_id AS "lastSenderId",
        t.receiver_id AS "lastReceiverId",
        t.body AS "lastMessage",
        t.created_at AS "lastAt",
          t.is_read AS "lastMessageIsRead",
        COALESCE((
          SELECT COUNT(*)::INT
          FROM direct_messages dm2
          WHERE dm2.sender_id = t.peer_id
            AND dm2.receiver_id = $1
            AND dm2.is_read = false
              AND ${dmVisibleToUserSql("dm2", "$1")}
          ), 0) AS "unreadCount",
          CASE
            WHEN COALESCE(me_user.is_private, false) = false THEN false
            WHEN sf.id IS NOT NULL THEN false
            WHEN dts.bucket IN ('primary', 'accepted') THEN false
            ELSE true
          END AS "isMessageRequest"
      FROM thread_rows t
      JOIN learn_users u ON u.id = t.peer_id
        JOIN learn_users me_user ON me_user.id = $1
        LEFT JOIN dm_thread_states dts
          ON dts.user_id = $1 AND dts.peer_id = t.peer_id
        LEFT JOIN social_follows sf
          ON sf.follower_id = $1
          AND sf.following_id = t.peer_id
          AND sf.status = 'accepted'
      WHERE t.rn = 1
      )
      SELECT *
      FROM classified
      WHERE (
        $2::text = ''
        OR ($2::text = 'requests' AND "isMessageRequest" = true)
        OR ($2::text = 'primary' AND "isMessageRequest" = false)
      )
      ORDER BY "lastAt" DESC
      `
      ,
      [me, bucketFilter === "requests" || bucketFilter === "primary" ? bucketFilter : ""]
    );
    const threads = result.rows;
    const requestCount = threads.filter((row) => row.isMessageRequest).length;
    // When unfiltered, also report requestCount for the Request badge.
    let requestCountOut = requestCount;
    if (!bucketFilter) {
      // already counted from full list
    } else if (bucketFilter === "primary") {
      const reqOnly = await query(
        `
        WITH thread_rows AS (
          SELECT
            CASE WHEN dm.sender_id = $1 THEN dm.receiver_id ELSE dm.sender_id END AS peer_id,
            ROW_NUMBER() OVER (
              PARTITION BY CASE WHEN dm.sender_id = $1 THEN dm.receiver_id ELSE dm.sender_id END
              ORDER BY dm.created_at DESC
            ) AS rn
          FROM direct_messages dm
          WHERE (dm.sender_id = $1 OR dm.receiver_id = $1)
            AND ${dmVisibleToUserSql("dm", "$1")}
        )
        SELECT COUNT(*)::INT AS count
        FROM thread_rows t
        LEFT JOIN dm_thread_states dts ON dts.user_id = $1 AND dts.peer_id = t.peer_id
        LEFT JOIN social_follows sf
          ON sf.follower_id = $1 AND sf.following_id = t.peer_id AND sf.status = 'accepted'
        WHERE t.rn = 1
          AND COALESCE((SELECT is_private FROM learn_users WHERE id = $1), false) = true
          AND (
            (sf.id IS NULL AND COALESCE(dts.bucket, '') NOT IN ('primary', 'accepted'))
            OR dts.bucket = 'request'
          )
        `,
      [me]
    );
      requestCountOut = Number(reqOnly.rows[0]?.count || 0);
    }
    res.json({ threads, requestCount: requestCountOut });
  } catch (error) {
    res.status(500).json({ message: "Failed to load message threads", error: error.message });
  }
});

router.get("/v1/messages/thread/:peerUserId", authRequired, async (req, res) => {
  try {
    await ensureDirectMessagesTable();
    const me = Number(req.user.userId);
    const peerUserId = Number(req.params.peerUserId);
    if (!Number.isFinite(peerUserId) || peerUserId <= 0 || peerUserId === me) {
      res.status(400).json({ message: "Valid peerUserId is required" });
      return;
    }

    const peerRes = await query(
      `SELECT id, full_name AS "fullName", email, phone, NULLIF(TRIM(avatar_url), '') AS "avatarUrl" FROM learn_users WHERE id = $1 LIMIT 1`,
      [peerUserId]
    );
    if (!peerRes.rows[0]) {
      res.status(404).json({ message: "Peer user not found" });
      return;
    }

    const newlyRead = await query(
      `
      UPDATE direct_messages
      SET is_read = true, is_delivered = TRUE
      WHERE sender_id = $1 AND receiver_id = $2 AND is_read = false
      RETURNING id
      `,
      [peerUserId, me]
    );
    const newlyDelivered = await query(
      `
      UPDATE direct_messages
      SET is_delivered = TRUE
      WHERE receiver_id = $1
        AND sender_id = $2
        AND COALESCE(is_delivered, FALSE) = FALSE
      RETURNING id
      `,
      [me, peerUserId]
    );
    const deliveredIds = [
      ...newlyRead.rows.map((row) => Number(row.id)),
      ...newlyDelivered.rows.map((row) => Number(row.id))
    ].filter((id) => Number.isFinite(id) && id > 0);
    emitDeliveryReceipts({ receiverId: me, peerUserId, messageIds: deliveredIds });
    emitMessagesRead({ readerId: me, peerUserId });

    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const beforeId = Number(req.query.beforeId);
    const beforeClause =
      Number.isFinite(beforeId) && beforeId > 0 ? `AND dm.id < $3` : "";
    const params = Number.isFinite(beforeId) && beforeId > 0 ? [me, peerUserId, beforeId, limit] : [me, peerUserId, limit];

    const rows = await query(
      `
      SELECT
        id,
        sender_id AS "senderId",
        receiver_id AS "receiverId",
        body,
        created_at AS "createdAt",
        COALESCE(dm.is_read, false) AS "isRead",
        COALESCE(dm.is_delivered, true) AS "isDelivered",
        COALESCE(dm.is_forwarded, false) AS "isForwarded"
      FROM direct_messages dm
      WHERE ((dm.sender_id = $1 AND dm.receiver_id = $2)
         OR (dm.sender_id = $2 AND dm.receiver_id = $1))
        AND ${dmVisibleToUserSql("dm", "$1")}
      ${beforeClause}
      ORDER BY dm.created_at DESC
      LIMIT ${Number.isFinite(beforeId) && beforeId > 0 ? "$4" : "$3"}
      `,
      params
    );

    const messages = rows.rows.slice().reverse();
    const oldestId = messages.length ? Number(messages[0].id) : null;
    let hasMore = false;
    if (oldestId) {
      const older = await query(
        `
        SELECT 1 FROM direct_messages dm
        WHERE ((dm.sender_id = $1 AND dm.receiver_id = $2) OR (dm.sender_id = $2 AND dm.receiver_id = $1))
          AND dm.id < $3
          AND ${dmVisibleToUserSql("dm", "$1")}
        LIMIT 1
        `,
        [me, peerUserId, oldestId]
      );
      hasMore = older.rows.length > 0;
    }

    res.json({
      peer: {
        id: peerRes.rows[0].id,
        fullName: peerRes.rows[0].fullName,
        email: peerRes.rows[0].email,
        phone: peerRes.rows[0].phone,
        avatarUrl: peerRes.rows[0].avatarUrl || undefined
      },
      messages,
      hasMore,
      isMessageRequest: await resolveIsMessageRequest(me, peerUserId)
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to load message thread", error: error.message });
  }
});

router.post("/v1/messages/thread/:peerUserId/read", authRequired, async (req, res) => {
  try {
    await ensureDirectMessagesTable();
    const me = Number(req.user.userId);
    const peerUserId = Number(req.params.peerUserId);
    if (!Number.isFinite(peerUserId) || peerUserId <= 0 || peerUserId === me) {
      res.status(400).json({ message: "Valid peerUserId is required" });
      return;
    }
    const newlyRead = await query(
      `
      UPDATE direct_messages
      SET is_read = true, is_delivered = TRUE
      WHERE sender_id = $1 AND receiver_id = $2 AND is_read = false
      RETURNING id
      `,
      [peerUserId, me]
    );
    const newlyDelivered = await query(
      `
      UPDATE direct_messages
      SET is_delivered = TRUE
      WHERE receiver_id = $1
        AND sender_id = $2
        AND COALESCE(is_delivered, FALSE) = FALSE
      RETURNING id
      `,
      [me, peerUserId]
    );
    const deliveredIds = [
      ...newlyRead.rows.map((row) => Number(row.id)),
      ...newlyDelivered.rows.map((row) => Number(row.id))
    ].filter((id) => Number.isFinite(id) && id > 0);
    emitDeliveryReceipts({ receiverId: me, peerUserId, messageIds: deliveredIds });
    emitMessagesRead({ readerId: me, peerUserId });
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to mark messages read", error: error.message });
  }
});

/** Device received DMs (push / socket / inbox) → double ticks for senders, without opening chat. */
router.post("/v1/messages/delivered", authRequired, async (req, res) => {
  try {
    await ensureDirectMessagesTable();
    const me = Number(req.user.userId);
    const rawIds = req.body?.messageIds ?? req.body?.messageId;
    const messageIds = (Array.isArray(rawIds) ? rawIds : rawIds != null ? [rawIds] : [])
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id) && id > 0);
    if (messageIds.length) {
      await markMessagesDeliveredByIds(me, messageIds);
    } else {
      await flushDeliveriesForReceiver(me);
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to mark messages delivered", error: error.message });
  }
});

/** Move a message request into the primary inbox (Instagram Accept). */
router.post("/v1/messages/thread/:peerUserId/accept-request", authRequired, async (req, res) => {
  try {
    await ensureDirectMessagesTable();
    const me = Number(req.user.userId);
    const peerUserId = Number(req.params.peerUserId);
    if (!Number.isFinite(peerUserId) || peerUserId <= 0 || peerUserId === me) {
      res.status(400).json({ message: "Valid peerUserId is required" });
      return;
    }
    await upsertDmThreadBucket(me, peerUserId, "accepted");
    const bucket = await getDmThreadBucket(me, peerUserId);
    if (bucket !== "accepted") {
      res.status(500).json({
        message: "Failed to persist message request accept",
        ok: false,
        isMessageRequest: true
      });
      return;
    }
    res.json({
      ok: true,
      isMessageRequest: false,
      bucket
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to accept message request", error: error.message });
  }
});

/** Delete / decline a message request (hide thread for me). */
router.post("/v1/messages/thread/:peerUserId/decline-request", authRequired, async (req, res) => {
  try {
    await ensureDirectMessagesTable();
    const me = Number(req.user.userId);
    const peerUserId = Number(req.params.peerUserId);
    if (!Number.isFinite(peerUserId) || peerUserId <= 0 || peerUserId === me) {
      res.status(400).json({ message: "Valid peerUserId is required" });
      return;
    }
    await hideDmThreadForUser(me, peerUserId);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to decline message request", error: error.message });
  }
});

router.post("/v1/calls/ring", authRequired, async (req, res) => {
  try {
    const cfg = readLiveKitConfig();
    if (!cfg.livekitUrl || !cfg.apiKey || !cfg.apiSecret) {
      res.status(503).json({
        message: "LiveKit is not configured. Set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET."
      });
      return;
    }
    const me = Number(req.user.userId);
    const peerUserId = Number(req.body?.peerUserId);
    const mode = String(req.body?.mode || "voice").trim() === "video" ? "video" : "voice";
    if (!Number.isFinite(peerUserId) || peerUserId <= 0 || peerUserId === me) {
      res.status(400).json({ message: "Valid peerUserId is required" });
      return;
    }
    const peerRes = await query(`SELECT id FROM learn_users WHERE id = $1 LIMIT 1`, [peerUserId]);
    if (!peerRes.rows[0]) {
      res.status(404).json({ message: "Peer user not found" });
      return;
    }
    if (isUserBusy(peerUserId)) {
      res.status(409).json({ message: "User is busy on another call", code: "busy" });
      return;
    }
    if (isUserBusy(me)) {
      res.status(409).json({ message: "You are already on a call", code: "busy_self" });
      return;
    }
    const low = Math.min(me, peerUserId);
    const high = Math.max(me, peerUserId);
    const roomName = `dmcall-${low}-${high}-${Date.now()}`;
    const callerRes = await query(
      `
      SELECT
        COALESCE(NULLIF(TRIM(full_name), ''), 'Someone') AS full_name,
        NULLIF(TRIM(avatar_url), '') AS avatar_url
      FROM learn_users
      WHERE id = $1
      LIMIT 1
      `,
      [me]
    );
    const callerName = String(callerRes.rows[0]?.full_name || "Someone").trim() || "Someone";
    const callerAvatarUrl = String(callerRes.rows[0]?.avatar_url || "").trim() || "";
    const pushResult = await sendIncomingCallPush({
      userId: peerUserId,
      callerName,
      mode,
      roomName,
      callerId: me,
      callerAvatarUrl
    }).catch((error) => {
      console.warn("[push] incoming call:", error?.message || error);
      return { sent: 0, failed: 0, skipped: "error" };
    });
    setCallSession(me, peerUserId, roomName, "ringing");
    res.status(201).json({ roomName, mode, peerUserId, push: pushResult });
  } catch (error) {
    res.status(500).json({ message: "Failed to start call", error: error.message });
  }
});

router.post("/v1/calls/cancel", authRequired, async (req, res) => {
  try {
    const me = Number(req.user.userId);
    const peerUserId = Number(req.body?.peerUserId);
    const roomName = String(req.body?.roomName || "").trim();
    if (!Number.isFinite(peerUserId) || peerUserId <= 0 || peerUserId === me) {
      res.status(400).json({ message: "Valid peerUserId is required" });
      return;
    }
    if (!roomName) {
      res.status(400).json({ message: "roomName is required" });
      return;
    }
    const peerRes = await query(`SELECT id FROM learn_users WHERE id = $1 LIMIT 1`, [peerUserId]);
    if (!peerRes.rows[0]) {
      res.status(404).json({ message: "Peer user not found" });
      return;
    }
    clearCallSession(me, roomName);
    const pushResult = await sendCallCancelledPush({
      userId: peerUserId,
      roomName,
      callerId: me
    }).catch((error) => {
      console.warn("[push] call cancel:", error?.message || error);
      return { sent: 0, failed: 0, skipped: "error" };
    });
    res.status(200).json({ ok: true, peerUserId, roomName, push: pushResult });
  } catch (error) {
    res.status(500).json({ message: "Failed to cancel call", error: error.message });
  }
});

router.get("/v1/calls/ringing", authRequired, async (req, res) => {
  try {
    const roomName = String(req.query?.roomName || "").trim();
    if (!roomName) {
      res.status(400).json({ message: "roomName is required" });
      return;
    }
    res.status(200).json({ roomName, ringing: isRoomRinging(roomName) });
  } catch (error) {
    res.status(500).json({ message: "Failed to check call status", error: error.message });
  }
});

router.post("/v1/calls/session", authRequired, async (req, res) => {
  try {
    const me = Number(req.user.userId);
    const peerUserId = Number(req.body?.peerUserId);
    const roomName = String(req.body?.roomName || "").trim();
    const state = String(req.body?.state || "").trim().toLowerCase();
    if (!Number.isFinite(peerUserId) || peerUserId <= 0 || peerUserId === me) {
      res.status(400).json({ message: "Valid peerUserId is required" });
      return;
    }
    if (!roomName) {
      res.status(400).json({ message: "roomName is required" });
      return;
    }
    if (state === "ended") {
      clearCallSession(me, roomName);
      res.status(200).json({ ok: true, state });
      return;
    }
    if (state === "active") {
      setCallSession(me, peerUserId, roomName, "active");
      res.status(200).json({ ok: true, state });
      return;
    }
    res.status(400).json({ message: "state must be active or ended" });
  } catch (error) {
    res.status(500).json({ message: "Failed to update call session", error: error.message });
  }
});

router.post("/v1/messages/thread/:peerUserId", authRequired, async (req, res) => {
  try {
    await ensureDirectMessagesTable();
    const me = Number(req.user.userId);
    const peerUserId = Number(req.params.peerUserId);
    const body = String(req.body?.text || "").trim();
    const isForwarded = req.body?.forwarded === true;
    if (!Number.isFinite(peerUserId) || peerUserId <= 0 || peerUserId === me) {
      res.status(400).json({ message: "Valid peerUserId is required" });
      return;
    }
    if (!body) {
      res.status(400).json({ message: "Message text is required" });
      return;
    }

    const peerRes = await query(
      `SELECT id, COALESCE(account_status, 'active') AS status FROM learn_users WHERE id = $1 LIMIT 1`,
      [peerUserId]
    );
    if (!peerRes.rows[0]) {
      res.status(404).json({ message: "Peer user not found" });
      return;
    }
    if (await isUserAccountDeactivated(me)) {
      res.status(403).json({ message: "Activate your account to send messages" });
      return;
    }
    if (String(peerRes.rows[0].status || "active").toLowerCase() === "deactivated") {
      res.status(404).json({ message: "Peer user not found" });
      return;
    }

    const ins = await query(
      `
      INSERT INTO direct_messages (sender_id, receiver_id, body, is_read, is_delivered, is_forwarded)
      VALUES ($1, $2, $3, false, false, $4)
      RETURNING
        id,
        sender_id AS "senderId",
        receiver_id AS "receiverId",
        body,
        created_at AS "createdAt",
        COALESCE(is_read, false) AS "isRead",
        COALESCE(is_delivered, false) AS "isDelivered",
        COALESCE(is_forwarded, false) AS "isForwarded"
      `,
      [me, peerUserId, body, isForwarded]
    );
    const message = await attachDeliveryStatus(ins.rows[0], peerUserId);
    await ensureDmInboxBucketsOnSend({ senderId: me, receiverId: peerUserId });
    const isLiveShare = String(body).startsWith("[Cropvibe Live]");
    let livePostId;
    if (isLiveShare) {
      try {
        const parsed = JSON.parse(String(body).slice("[Cropvibe Live]".length).trim());
        const pid = Number(parsed?.postId);
        if (Number.isFinite(pid) && pid > 0) livePostId = pid;
      } catch {
        // no-op
      }
    }
    const dmPush = directMessagePushPayload(body);
    const pushExcerpt = !isForwarded
      ? dmPush.excerpt
      : String(body).startsWith("[Cropvibe Story]")
        ? "Forwarded a story"
        : /^(photo|video)$/i.test(String(dmPush.excerpt || ""))
          ? `Forwarded ${String(dmPush.excerpt).toLowerCase()}`
          : `Forwarded: ${dmPush.excerpt}`;
    const isCallHistory = String(body).startsWith("[Cropvibe Call]");
    if (!isCallHistory) {
      fireSocialPush({
        userId: peerUserId,
        type: isLiveShare ? "live_share" : "direct_message",
        actorId: me,
        actorName: await actorDisplayName(me),
        postId: livePostId,
        commentExcerpt: pushExcerpt,
        imageUrl: dmPush.imageUrl,
        messageId: message?.id
      });
    }
    emitDirectMessage({
      senderId: me,
      receiverId: peerUserId,
      message
    });
    res.status(201).json({ message });
  } catch (error) {
    res.status(500).json({ message: "Failed to send message", error: error.message });
  }
});

router.delete("/v1/messages/:messageId", authRequired, async (req, res) => {
  try {
    await ensureDirectMessagesTable();
    const me = Number(req.user.userId);
    const messageId = Number(req.params.messageId);
    if (!Number.isFinite(messageId) || messageId <= 0) {
      res.status(400).json({ message: "Valid messageId is required" });
      return;
    }

    const modeRaw = String(req.body?.mode || req.query?.mode || "everyone").toLowerCase();
    const mode = modeRaw === "me" ? "me" : "everyone";

    const rowRes = await query(
      `SELECT id, sender_id, receiver_id, hidden_for_sender, hidden_for_receiver FROM direct_messages WHERE id = $1 LIMIT 1`,
      [messageId]
    );
    const row = rowRes.rows[0];
    if (!row) {
      res.status(404).json({ message: "Message not found" });
      return;
    }
    const senderId = Number(row.sender_id);
    const receiverId = Number(row.receiver_id);
    if (me !== senderId && me !== receiverId) {
      res.status(403).json({ message: "You can only delete messages in this chat" });
      return;
    }

    if (mode === "everyone") {
      if (senderId !== me) {
        res.status(403).json({ message: "Only the sender can delete this message for everyone" });
        return;
      }
    await query(`DELETE FROM direct_messages WHERE id = $1`, [messageId]);
      emitDirectMessageDeleted({ messageId, senderId, receiverId, scope: "everyone" });
      res.json({ ok: true, messageId, mode });
      return;
    }

    if (senderId === me) {
      await query(`UPDATE direct_messages SET hidden_for_sender = true WHERE id = $1`, [messageId]);
    } else {
      await query(`UPDATE direct_messages SET hidden_for_receiver = true WHERE id = $1`, [messageId]);
    }

    const updated = await query(
      `SELECT hidden_for_sender AS "hiddenForSender", hidden_for_receiver AS "hiddenForReceiver" FROM direct_messages WHERE id = $1 LIMIT 1`,
      [messageId]
    );
    if (updated.rows[0]?.hiddenForSender && updated.rows[0]?.hiddenForReceiver) {
      await query(`DELETE FROM direct_messages WHERE id = $1`, [messageId]);
    }

    emitDirectMessageDeleted({
      messageId,
      senderId,
      receiverId,
      onlyUserId: me,
      scope: "me"
    });
    res.json({ ok: true, messageId, mode });
  } catch (error) {
    res.status(500).json({ message: "Failed to delete message", error: error.message });
  }
});

const MARKETPLACE_LISTINGS_CACHE_KEY = "v1:marketplace:listings";

router.get("/v1/marketplace/listings", async (_req, res) => {
  try {
    await cacheDel(MARKETPLACE_LISTINGS_CACHE_KEY);
    await ensureProviderListingsTable();
    await listingProofs.ensureListingProofTables();
    await listingProofs.pauseExpiredListings(notifyRentalUser);
    const result = await query(
      `
      SELECT
        l.id,
        l.title AS "cropName",
        COALESCE(NULLIF(u.full_name, ''), NULLIF(l.category, ''), l.channel, 'Provider') AS district,
        COALESCE(l.daily_rate, 0)::numeric AS "pricePerKg",
        EXISTS (
          SELECT 1 FROM listing_proof_packets p
          WHERE p.listing_id = l.id AND p.status = 'verified'
        ) AS "verifiedOnly",
        CASE
          WHEN lower(COALESCE(l.channel, '')) IN ('services', 'service') THEN 'services'
          WHEN lower(COALESCE(l.channel, '')) IN ('educators', 'education') THEN 'knowledge'
          WHEN lower(COALESCE(l.channel, '')) = 'rental' THEN 'machinery'
          ELSE 'produce'
        END AS "listingType"
      FROM provider_listings l
      LEFT JOIN learn_users u ON u.id = l.user_id
      WHERE lower(COALESCE(l.status, '')) = 'approved'
      ORDER BY l.created_at DESC
      LIMIT 100
      `
    );

    res.json({ listings: result.rows });
  } catch (error) {
    res.json({
      listings: [],
      source: "fallback",
      message: error.message
    });
  }
});

router.get("/v1/community/questions", async (_req, res) => {
  try {
    const cacheKey = "v1:community:questions";
    const cached = await cacheGetJson(cacheKey);
    if (cached && Array.isArray(cached.questions)) {
      res.json(cached);
      return;
    }
    const result = await query(
      `
      SELECT
        q.id,
        u.full_name AS "userName",
        COALESCE(d.name, 'Unknown') AS district,
        q.text_content AS "textContent",
        q.created_at AS "createdAt",
        COALESCE(SUM(a.upvotes), 0)::INT AS upvotes,
        COALESCE(COUNT(a.id), 0)::INT AS "answersCount",
        COALESCE(BOOL_OR(a.is_resolved), false) AS "isResolved"
      FROM community_questions q
      JOIN users u ON u.id = q.user_id
      LEFT JOIN districts d ON d.id = q.district_id
      LEFT JOIN community_answers a ON a.question_id = q.id
      GROUP BY q.id, u.full_name, d.name
      ORDER BY q.created_at DESC
      LIMIT 30
      `
    );

    const body = { questions: result.rows };
    res.json(body);
    await cacheSetJson(cacheKey, body, 90);
  } catch (error) {
    res.json({
      questions: [],
      source: "fallback",
      message: error.message
    });
  }
});

const STORY_TTL_SQL = "24 hours";

async function loadVisibleStoriesForViewer(viewerId, { authorUserIds = null, authorUserId = null, limit = 40 } = {}) {
  await ensureHomeStoriesTable();
  await ensureHomeStoryViewsTable();
  await ensureSocialFollowsTable();
  await ensureLearnUsersTable();
  await query(`DELETE FROM home_stories WHERE created_at < NOW() - INTERVAL '${STORY_TTL_SQL}'`);

  const viewer = Number(viewerId);
  if (!Number.isFinite(viewer) || viewer <= 0) return [];

  const safeLimit = Math.max(1, Math.min(Number(limit) || 40, 80));
  const params = [viewer];
  let authorFilter = "";
  if (Number.isFinite(authorUserId) && authorUserId > 0) {
    params.push(Number(authorUserId));
    authorFilter = `AND COALESCE(s.user_id, lu.id) = $${params.length}::integer`;
  } else if (Array.isArray(authorUserIds) && authorUserIds.length) {
    const ids = [...new Set(authorUserIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))].slice(0, 80);
    if (!ids.length) return [];
    params.push(ids);
    authorFilter = `AND COALESCE(s.user_id, lu.id) = ANY($${params.length}::integer[])`;
  }

  const result = await query(
    `
    SELECT
      s.id,
      COALESCE(s.user_id, lu.id) AS "userId",
      s.user_name AS "userName",
      s.district,
      s.avatar_label AS "avatarLabel",
      s.has_new AS "hasNew",
      EXISTS (
        SELECT 1
        FROM home_story_views hsv
        WHERE hsv.story_id = s.id
          AND hsv.viewer_id = $1::integer
      ) AS viewed,
      EXISTS (
        SELECT 1
        FROM home_story_likes hsl
        WHERE hsl.story_id = s.id
          AND hsl.user_id = $1::integer
      ) AS "viewerHasLiked",
      s.video_url AS "videoUrl",
      s.image_url AS "imageUrl",
      s.creative_meta AS "creativeMeta",
      s.created_at AS "createdAt",
      COALESCE(
        NULLIF(TRIM(lu.avatar_url), ''),
        NULLIF(TRIM(nm.avatar_url), '')
      ) AS "avatarUrl"
    FROM home_stories s
    LEFT JOIN learn_users lu ON lu.id = s.user_id
    LEFT JOIN LATERAL (
      SELECT u2.avatar_url, COALESCE(u2.is_private, false) AS is_private
      FROM learn_users u2
      WHERE
        LOWER(TRIM(u2.full_name)) = LOWER(TRIM(s.user_name))
        OR LOWER(TRIM(SPLIT_PART(u2.full_name, ' ', 1))) = LOWER(TRIM(s.user_name))
        OR LOWER(TRIM(u2.full_name)) LIKE LOWER(TRIM(s.user_name)) || ' %'
        OR LOWER(TRIM(REGEXP_REPLACE(COALESCE(u2.username, ''), '^@+', '', 'g'))) = LOWER(TRIM(s.user_name))
      ORDER BY
        CASE
          WHEN LOWER(TRIM(u2.full_name)) = LOWER(TRIM(s.user_name)) THEN 0
          WHEN LOWER(TRIM(SPLIT_PART(u2.full_name, ' ', 1))) = LOWER(TRIM(s.user_name)) THEN 1
          WHEN LOWER(TRIM(u2.full_name)) LIKE LOWER(TRIM(s.user_name)) || ' %' THEN 2
          ELSE 3
        END,
        u2.id ASC
      LIMIT 1
    ) nm ON TRUE
    WHERE s.created_at >= NOW() - INTERVAL '${STORY_TTL_SQL}'
      AND COALESCE(s.user_id, lu.id) IS NOT NULL
      AND COALESCE(lu.account_status, 'active') <> 'deactivated'
      AND (
        COALESCE(s.user_id, lu.id) = $1::integer
        OR EXISTS (
          SELECT 1
          FROM social_follows sf
          WHERE sf.follower_id = $1::integer
            AND sf.following_id = COALESCE(s.user_id, lu.id)
            AND sf.status = 'accepted'
        )
      )
      ${authorFilter}
    ORDER BY
      CASE
        WHEN COALESCE(s.user_id, lu.id) = $1::integer THEN 0
        WHEN EXISTS (
          SELECT 1 FROM social_follows sf
          WHERE sf.follower_id = $1::integer
            AND sf.following_id = COALESCE(s.user_id, lu.id)
            AND sf.status = 'accepted'
        ) THEN 1
        ELSE 2
      END ASC,
      s.created_at DESC
    LIMIT ${safeLimit}
    `,
    params
  );
  return result.rows.map(sanitizeStoryRowMedia);
}

router.get("/v1/home/stories", authOptional, async (req, res) => {
  try {
    const viewerIdRaw = req.user && req.user.userId != null ? Number(req.user.userId) : null;
    const viewerId = Number.isFinite(viewerIdRaw) && viewerIdRaw > 0 ? viewerIdRaw : null;
    const viewerKey = viewerId != null ? String(viewerId) : "anon";
    const gen = await cacheGenString("home:stories:gen");
    const cacheKey = `v3:home:stories:${gen}:${viewerKey}`;
    const cached = await cacheGetJson(cacheKey);
    if (cached && Array.isArray(cached.stories)) {
      res.json(cached);
      return;
    }
    if (!viewerId) {
      res.json({ stories: [] });
      return;
    }
    const stories = await loadVisibleStoriesForViewer(viewerId, { limit: 60 });
    const body = { stories };
    res.json(body);
    await cacheSetJson(cacheKey, body, 45);
  } catch (error) {
    res.json({
      stories: [],
      source: "fallback",
      message: error.message
    });
  }
});

router.get("/v1/home/stories/user/:userId", authRequired, async (req, res) => {
  try {
    const me = Number(req.user.userId);
    const authorUserId = Number(req.params.userId);
    if (!Number.isFinite(authorUserId) || authorUserId <= 0) {
      res.status(400).json({ message: "Valid userId is required" });
      return;
    }
    const stories = await loadVisibleStoriesForViewer(me, { authorUserId, limit: 40 });
    res.json({ stories });
  } catch (error) {
    res.status(500).json({ message: "Failed to load user stories", error: error.message });
  }
});

router.get("/v1/home/stories/active", authRequired, async (req, res) => {
  try {
    const me = Number(req.user.userId);
    const raw = String(req.query.userIds || "");
    const ids = raw
      .split(",")
      .map((v) => Number(String(v).trim()))
      .filter((v) => Number.isFinite(v) && v > 0);
    const uniqueIds = [...new Set(ids)].slice(0, 80);
    if (!uniqueIds.length) {
      res.json({ stories: [] });
      return;
    }
    const stories = await loadVisibleStoriesForViewer(me, { authorUserIds: uniqueIds, limit: 80 });
    res.json({ stories });
  } catch (error) {
    res.status(500).json({ message: "Failed to load active stories", error: error.message });
  }
});

router.post("/v1/home/stories", authOptional, async (req, res) => {
  try {
    await ensureHomeStoriesTable();
    const { userName, district, videoUrl, imageUrl } = req.body || {};
    const creativeMeta = sanitizeStoryCreativeMeta(req.body?.creativeMeta);
    if (!userName || !district) {
      res.status(400).json({ message: "userName and district are required" });
      return;
    }
    if (!videoUrl && !imageUrl) {
      res.status(400).json({ message: "one of videoUrl/imageUrl is required" });
      return;
    }

    const avatarLabel = String(userName).trim().charAt(0).toUpperCase() || "U";
    const actorUserIdRaw = req.user && req.user.userId != null ? Number(req.user.userId) : null;
    const actorUserId = Number.isFinite(actorUserIdRaw) && actorUserIdRaw > 0 ? actorUserIdRaw : null;
    if (actorUserId && (await isUserAccountDeactivated(actorUserId))) {
      res.status(403).json({ message: "Activate your account to create stories" });
      return;
    }
    const result = await query(
      `
      INSERT INTO home_stories (user_id, user_name, district, avatar_label, has_new, viewed, video_url, image_url, creative_meta)
      VALUES ($1, $2, $3, $4, true, false, $5, $6, $7::jsonb)
      RETURNING
        id,
        user_id AS "userId",
        user_name AS "userName",
        district,
        avatar_label AS "avatarLabel",
        has_new AS "hasNew",
        viewed,
        video_url AS "videoUrl",
        image_url AS "imageUrl",
        creative_meta AS "creativeMeta",
        created_at AS "createdAt"
      `,
      [
        actorUserId,
        userName,
        district,
        avatarLabel,
        stripLegacyCloudinaryUrl(videoUrl),
        stripLegacyCloudinaryUrl(imageUrl),
        creativeMeta ? JSON.stringify(creativeMeta) : null
      ]
    );

    let storyAvatarUrl = null;
    if (actorUserId) {
      const av = await query(`SELECT NULLIF(TRIM(avatar_url), '') AS "avatarUrl" FROM learn_users WHERE id = $1 LIMIT 1`, [
        actorUserId
      ]);
      storyAvatarUrl = av.rows[0]?.avatarUrl || null;
    } else {
      const av = await query(
        `
        SELECT NULLIF(TRIM(avatar_url), '') AS "avatarUrl"
        FROM learn_users
        WHERE LOWER(TRIM(full_name)) = LOWER(TRIM($1))
        ORDER BY id ASC
        LIMIT 1
        `,
        [userName]
      );
      storyAvatarUrl = av.rows[0]?.avatarUrl || null;
    }

    await cacheIncr("home:stories:gen");
    res.status(201).json({ story: { ...result.rows[0], avatarUrl: storyAvatarUrl } });
  } catch (error) {
    res.status(500).json({ message: "Failed to create story", error: error.message });
  }
});

router.delete("/v1/home/stories/:storyId", authRequired, async (req, res) => {
  try {
    await ensureHomeStoriesTable();
    const storyId = Number(req.params.storyId);
    const me = Number(req.user.userId);
    if (!Number.isFinite(storyId) || storyId <= 0) {
      res.status(400).json({ message: "Valid storyId is required" });
      return;
    }
    const existing = await query(
      `SELECT id, user_id AS "userId", user_name AS "userName" FROM home_stories WHERE id = $1 LIMIT 1`,
      [storyId]
    );
    if (!existing.rows[0]) {
      res.status(404).json({ message: "Story not found" });
      return;
    }
    const ownerId = Number(existing.rows[0].userId);
    if (!Number.isFinite(ownerId) || ownerId <= 0 || ownerId !== me) {
      res.status(403).json({ message: "You can only delete your own story" });
      return;
    }
    await query(`DELETE FROM home_stories WHERE id = $1`, [storyId]);
    await cacheIncr("home:stories:gen");
    res.json({ ok: true, deleted: true, storyId });
  } catch (error) {
    res.status(500).json({ message: "Failed to delete story", error: error.message });
  }
});

router.post("/v1/home/stories/:storyId/view", authRequired, async (req, res) => {
  try {
    await ensureHomeStoryViewsTable();
    const storyId = Number(req.params.storyId);
    const me = Number(req.user.userId);
    if (!Number.isFinite(storyId) || storyId <= 0) {
      res.status(400).json({ message: "Valid storyId is required" });
      return;
    }
    const storyRes = await query(
      `SELECT id, user_id AS "userId" FROM home_stories WHERE id = $1 LIMIT 1`,
      [storyId]
    );
    if (!storyRes.rows[0]) {
      res.status(404).json({ message: "Story not found" });
      return;
    }
    const ownerId = Number(storyRes.rows[0].userId);
    if (Number.isFinite(ownerId) && ownerId === me) {
      res.json({ ok: true, viewed: false, own: true });
      return;
    }
    await query(
      `
      INSERT INTO home_story_views (story_id, viewer_id)
      VALUES ($1, $2)
      ON CONFLICT (story_id, viewer_id) DO UPDATE SET created_at = NOW()
      `,
      [storyId, me]
    );
    const gen = await cacheGenString("home:stories:gen");
    await cacheDel(`v3:home:stories:${gen}:${me}`);
    emitStoryViewed({ viewerId: me, storyId, storyUserId: ownerId });
    res.json({ ok: true, viewed: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to record story view", error: error.message });
  }
});

router.get("/v1/home/stories/:storyId/viewers", authRequired, async (req, res) => {
  try {
    await ensureHomeStoryViewsTable();
    const storyId = Number(req.params.storyId);
    const me = Number(req.user.userId);
    if (!Number.isFinite(storyId) || storyId <= 0) {
      res.status(400).json({ message: "Valid storyId is required" });
      return;
    }
    const storyRes = await query(
      `SELECT id, user_id AS "userId", user_name AS "userName" FROM home_stories WHERE id = $1 LIMIT 1`,
      [storyId]
    );
    if (!storyRes.rows[0]) {
      res.status(404).json({ message: "Story not found" });
      return;
    }
    const ownerId = await resolveHomeStoryOwnerId(storyRes.rows[0]);
    if (!Number.isFinite(ownerId) || ownerId <= 0 || ownerId !== me) {
      res.status(403).json({ message: "Only the story author can see viewers" });
      return;
    }
    const [result, countRes] = await Promise.all([
      query(
      `
      SELECT
        u.id AS "userId",
        u.full_name AS "fullName",
        NULLIF(TRIM(u.username), '') AS "username",
        NULLIF(TRIM(u.avatar_url), '') AS "avatarUrl",
          v.created_at AS "viewedAt",
          l.created_at AS "likedAt"
      FROM home_story_views v
      JOIN learn_users u ON u.id = v.viewer_id
        LEFT JOIN home_story_likes l ON l.story_id = v.story_id AND l.user_id = v.viewer_id
      WHERE v.story_id = $1
        ORDER BY (l.created_at IS NOT NULL) DESC, v.created_at DESC
      LIMIT 200
      `,
      [storyId]
      ),
      query(
        `
        SELECT
          (SELECT COUNT(*)::int FROM home_story_views WHERE story_id = $1) AS count,
          (SELECT COUNT(*)::int FROM home_story_likes WHERE story_id = $1) AS "likesCount"
        `,
        [storyId]
      )
    ]);
    const viewers = result.rows.map((row) => ({
      userId: row.userId,
      fullName: sanitizePersonDisplayName(row.fullName, row.username),
      username: row.username || null,
      avatarUrl: row.avatarUrl || null,
      viewedAt: row.viewedAt,
      liked: row.likedAt != null,
      likedAt: row.likedAt || null
    }));
    res.json({
      viewers,
      count: Number(countRes.rows[0]?.count) || viewers.length,
      likesCount: Number(countRes.rows[0]?.likesCount) || 0
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to load story viewers", error: error.message });
  }
});

router.post("/v1/home/stories/:storyId/reply", authRequired, async (req, res) => {
  try {
    await ensureHomeStoriesTable();
    await ensureDirectMessagesTable();
    const storyId = Number(req.params.storyId);
    const me = Number(req.user.userId);
    const text = String(req.body?.text || "").trim();
    if (!Number.isFinite(storyId) || storyId <= 0) {
      res.status(400).json({ message: "Valid storyId is required" });
      return;
    }
    if (!text) {
      res.status(400).json({ message: "Reply text is required" });
      return;
    }
    if (text.length > 500) {
      res.status(400).json({ message: "Reply is too long" });
      return;
    }
    if (await isUserAccountDeactivated(me)) {
      res.status(403).json({ message: "Activate your account to reply to stories" });
      return;
    }
    const story = await loadStoryForDm(storyId);
    if (!story) {
      res.status(404).json({ message: "Story not found" });
      return;
    }
    if (story.ownerId === me) {
      res.status(400).json({ message: "You cannot reply to your own story" });
      return;
    }
    const message = await insertStoryDm({
      me,
      ownerId: story.ownerId,
      storyId,
      text,
      previewUrl: story.imageUrl || story.previewUrl,
      imageUrl: story.imageUrl,
      videoUrl: story.videoUrl,
      userName: story.userName,
      kind: "reply"
    });
    res.status(201).json({ ok: true, message });
  } catch (error) {
    if (error && error.statusCode === 404) {
      res.status(404).json({ message: error.message || "Story author not found" });
      return;
    }
    res.status(500).json({ message: "Failed to reply to story", error: error.message });
  }
});

router.post("/v1/home/stories/:storyId/like", authRequired, async (req, res) => {
  try {
    await ensureHomeStoriesTable();
    await ensureDirectMessagesTable();
    const storyId = Number(req.params.storyId);
    const me = Number(req.user.userId);
    if (!Number.isFinite(storyId) || storyId <= 0) {
      res.status(400).json({ message: "Valid storyId is required" });
      return;
    }
    if (await isUserAccountDeactivated(me)) {
      res.status(403).json({ message: "Activate your account to like stories" });
      return;
    }
    const story = await loadStoryForDm(storyId);
    if (!story) {
      res.status(404).json({ message: "Story not found" });
      return;
    }
    if (story.ownerId === me) {
      res.status(400).json({ message: "You cannot like your own story" });
      return;
    }
    await ensureHomeStoryViewsTable();
    // Likes show next to the viewer in the author's viewers list (not as a DM).
    await query(
      `INSERT INTO home_story_views (story_id, viewer_id) VALUES ($1, $2) ON CONFLICT (story_id, viewer_id) DO NOTHING`,
      [storyId, me]
    );
    await query(
      `INSERT INTO home_story_likes (story_id, user_id) VALUES ($1, $2) ON CONFLICT (story_id, user_id) DO NOTHING`,
      [storyId, me]
    );
    const gen = await cacheGenString("home:stories:gen");
    await cacheDel(`v3:home:stories:${gen}:${me}`);
    emitStoryViewed({ viewerId: me, storyId, storyUserId: story.ownerId });
    res.status(201).json({ ok: true, liked: true });
  } catch (error) {
    if (error && error.statusCode === 404) {
      res.status(404).json({ message: error.message || "Story author not found" });
      return;
    }
    res.status(500).json({ message: "Failed to like story", error: error.message });
  }
});

router.delete("/v1/home/stories/:storyId/like", authRequired, async (req, res) => {
  try {
    await ensureHomeStoryLikesTable();
    const storyId = Number(req.params.storyId);
    const me = Number(req.user.userId);
    if (!Number.isFinite(storyId) || storyId <= 0) {
      res.status(400).json({ message: "Valid storyId is required" });
      return;
    }
    await query(`DELETE FROM home_story_likes WHERE story_id = $1 AND user_id = $2`, [storyId, me]);
    const gen = await cacheGenString("home:stories:gen");
    await cacheDel(`v3:home:stories:${gen}:${me}`);
    res.json({ ok: true, liked: false });
  } catch (error) {
    res.status(500).json({ message: "Failed to unlike story", error: error.message });
  }
});

async function loadStoryForDm(storyId) {
  const storyRes = await query(
    `
    SELECT
      id,
      user_id AS "userId",
      user_name AS "userName",
      video_url AS "videoUrl",
      image_url AS "imageUrl"
    FROM home_stories
    WHERE id = $1
    LIMIT 1
    `,
    [storyId]
  );
  if (!storyRes.rows[0]) return null;
  let ownerId = Number(storyRes.rows[0].userId);
  if (!Number.isFinite(ownerId) || ownerId <= 0) {
    ownerId = Number(await findLearnUserIdForPostAuthor(storyRes.rows[0].userName)) || 0;
  }
  if (!Number.isFinite(ownerId) || ownerId <= 0) {
    const err = new Error("Story author not found");
    err.statusCode = 404;
    throw err;
  }
  return {
    ownerId,
    userName: String(storyRes.rows[0].userName || "").trim() || "Story",
    imageUrl: String(storyRes.rows[0].imageUrl || "").trim() || null,
    videoUrl: String(storyRes.rows[0].videoUrl || "").trim() || null,
    previewUrl:
      String(storyRes.rows[0].imageUrl || "").trim() ||
      String(storyRes.rows[0].videoUrl || "").trim() ||
      null
  };
}

async function insertStoryDm({ me, ownerId, storyId, text, previewUrl, imageUrl, videoUrl, userName, kind }) {
  const payload = {
    storyId,
    ownerId,
    text,
    previewUrl: imageUrl || previewUrl || null,
    imageUrl: imageUrl || null,
    videoUrl: videoUrl || null,
    userName,
    kind: kind === "like" ? "like" : "reply"
  };
  const body = `[Cropvibe Story] ${JSON.stringify(payload)}`;
  const ins = await query(
    `
    INSERT INTO direct_messages (sender_id, receiver_id, body, is_read, is_delivered)
    VALUES ($1, $2, $3, false, false)
    RETURNING
      id,
      sender_id AS "senderId",
      receiver_id AS "receiverId",
      body,
      created_at AS "createdAt",
      COALESCE(is_read, false) AS "isRead",
      COALESCE(is_delivered, false) AS "isDelivered"
    `,
    [me, ownerId, body]
  );
  const message = await attachDeliveryStatus(ins.rows[0], ownerId);
  await ensureDmInboxBucketsOnSend({ senderId: me, receiverId: ownerId });
  const excerpt = kind === "like" ? "Liked your story" : String(text || "").slice(0, 80);
  const pushImage = String(imageUrl || "").trim() || undefined;
  fireSocialPush({
    userId: ownerId,
    type: "direct_message",
    actorId: me,
    actorName: await actorDisplayName(me),
    commentExcerpt: excerpt,
    imageUrl: pushImage,
    messageId: message?.id
  });
  emitDirectMessage({
    senderId: me,
    receiverId: ownerId,
    message
  });
  return message;
}

router.get("/v1/home/posts", authOptional, async (req, res) => {
  try {
    const viewerIdRaw = req.user && req.user.userId != null ? Number(req.user.userId) : null;
    const viewerId = Number.isFinite(viewerIdRaw) ? viewerIdRaw : null;
    const viewerKey = viewerId != null ? String(viewerId) : "anon";
    const { limit, cursor } = parseHomeFeedPagination(req);
    const gen = await cacheGenString("home:posts:gen");
    const cacheKey = `v2:home:posts:${gen}:${viewerKey}:${limit}:${cursor || "start"}`;
    const cached = await cacheGetJson(cacheKey);
    if (cached && Array.isArray(cached.posts)) {
      res.set("Cache-Control", "private, max-age=60");
      res.json(cached);
      return;
    }

    scheduleHomeFeedMaintenance();
    await Promise.all([
      ensureHomePostsTable(),
      ensureLearnUsersTable(),
      ensureSocialFollowsTable(),
      ensureSocialBlocksTable(),
      ensureHomePostLikesTable(),
      ensureHomePostSavesTable(),
      ensureHomePostResharesTable()
    ]);
    const params = [viewerId];
    if (cursor != null) params.push(cursor);
    params.push(limit + 1);
    const limitIdx = params.length;
    const result = await query(
      `${homeFeedListSql({ cursorParamIndex: cursor != null ? 2 : null })}
      LIMIT $${limitIdx}`,
      params
    );

    const { page, nextCursor, hasMore } = paginateHomeFeedRows(result.rows, limit);
    const enriched = await enrichHomePostsLiveState(dedupeHomePostRows(page));
    const posts = await redactPrivateAccountPostsForViewer(enriched, viewerId);
    const body = {
      posts,
      nextCursor: hasMore ? nextCursor : null,
      hasMore
    };
    res.set("Cache-Control", "private, max-age=60");
    res.json(body);
    await cacheSetJson(cacheKey, body, 90);
  } catch (error) {
    res.json({
      posts: [],
      nextCursor: null,
      hasMore: false,
      source: "fallback",
      message: error.message
    });
  }
});

router.get("/v1/home/posts/reels", authOptional, async (req, res) => {
  try {
    const viewerIdRaw = req.user && req.user.userId != null ? Number(req.user.userId) : null;
    const viewerId = Number.isFinite(viewerIdRaw) ? viewerIdRaw : null;
    const viewerKey = viewerId != null ? String(viewerId) : "anon";
    const limitRaw = Number(req.query.limit);
    const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 24, 1), 48);
    const cursorRaw = Number(req.query.cursor);
    const cursor = Number.isFinite(cursorRaw) && cursorRaw > 0 ? cursorRaw : null;
    const gen = await cacheGenString("home:posts:gen");
    const cacheKey = `v2:home:posts:reels:${gen}:${viewerKey}:${limit}:${cursor || "start"}`;
    const cached = await cacheGetJson(cacheKey);
    if (cached && Array.isArray(cached.posts)) {
      res.json(cached);
      return;
    }

    scheduleHomeFeedMaintenance();
    await Promise.all([
      ensureHomePostsTable(),
      ensureLearnUsersTable(),
      ensureSocialFollowsTable(),
      ensureSocialBlocksTable(),
      ensureHomePostLikesTable(),
      ensureHomePostSavesTable(),
      ensureHomePostResharesTable()
    ]);
    const params = [viewerId];
    if (cursor != null) params.push(cursor);
    params.push(limit + 1);
    const limitIdx = params.length;
    const result = await query(
      `${homeFeedListSql({ cursorParamIndex: cursor != null ? 2 : null, videoOnly: true })}
      LIMIT $${limitIdx}`,
      params
    );

    const { page, nextCursor, hasMore } = paginateHomeFeedRows(result.rows, limit);
    const enriched = await enrichHomePostsLiveState(dedupeHomePostRows(page));
    const posts = await redactPrivateAccountPostsForViewer(enriched, viewerId);
    const body = {
      posts,
      nextCursor: hasMore ? nextCursor : null,
      hasMore
    };
    res.json(body);
    await cacheSetJson(cacheKey, body, 90);
  } catch (error) {
    res.status(500).json({ message: "Failed to load reels", error: error.message });
  }
});

router.post("/v1/home/posts", authOptional, async (req, res) => {
  try {
    await ensureHomePostsTable();
    const {
      userId,
      userName,
      location,
      caption,
      videoUrl,
      imageUrl,
      imageUrls,
      thumbnailUrl,
      taggedUserIds,
      musicLabel,
      musicAudioUrl,
      creativeMeta,
      farmingTopic,
      farmingConfirmed
    } = req.body || {};

    let urlList = Array.isArray(imageUrls)
      ? imageUrls.map((u) => stripLegacyCloudinaryUrl(u)).filter(Boolean)
      : [];
    if (!urlList.length) {
      const single = stripLegacyCloudinaryUrl(imageUrl);
      if (single) urlList = [single];
    }
    const primaryImage = urlList[0] || null;
    const imageUrlsJson = urlList.length > 1 ? JSON.stringify(urlList) : null;
    const cleanVideoUrl = stripLegacyCloudinaryUrl(videoUrl);
    const cleanThumbnailUrl = stripLegacyCloudinaryUrl(thumbnailUrl);
    let cleanHlsUrl = stripLegacyCloudinaryUrl(req.body?.hlsUrl);
    if (!cleanHlsUrl && cleanVideoUrl) {
      try {
        await ensureMediaHlsJobsTable();
        cleanHlsUrl = await resolveCompletedHlsUrlForVideo(query, cleanVideoUrl);
      } catch {
        cleanHlsUrl = null;
      }
    }
    const hasVideo = !!cleanVideoUrl;
    const hasImage = !!primaryImage;
    const isLivePost = /^\[LIVE\]/i.test(String(caption || "").trim());

    if (!userName || !location || !caption || (!hasVideo && !hasImage && !isLivePost)) {
      res.status(400).json({
        message:
          "userName, location, caption and one of videoUrl, imageUrl, imageUrls, or a [LIVE] caption are required"
      });
      return;
    }
    if (hasVideo && hasImage) {
      res.status(400).json({ message: "Send either a video or images for one post, not both" });
      return;
    }

    const farmingPolicy = evaluateFarmingPostPolicy({
      caption,
      farmingTopic,
      farmingConfirmed: farmingConfirmed === true || farmingConfirmed === "true" || farmingConfirmed === 1,
      isLivePost
    });
    if (!farmingPolicy.ok) {
      res.status(farmingPolicy.status).json({ message: farmingPolicy.message });
      return;
    }

    const ownerIdRaw = req.user?.userId != null ? Number(req.user.userId) : Number(userId);
    const ownerId = Number.isFinite(ownerIdRaw) && ownerIdRaw > 0 ? ownerIdRaw : null;

    if (ownerId && (await isUserAccountDeactivated(ownerId))) {
      res.status(403).json({ message: "Activate your account to create posts" });
      return;
    }

    const cleanTagged = Array.isArray(taggedUserIds)
      ? [...new Set(taggedUserIds.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v > 0))]
      : [];
    const taggedJson = JSON.stringify(cleanTagged);
    const cleanMusicLabel =
      typeof musicLabel === "string" && musicLabel.trim() ? musicLabel.trim().slice(0, 240) : null;
    const cleanMusicAudioUrl =
      typeof musicAudioUrl === "string" && musicAudioUrl.trim() ? musicAudioUrl.trim().slice(0, 2000) : null;
    const cleanCreativeMeta =
      creativeMeta && typeof creativeMeta === "object" && !Array.isArray(creativeMeta)
        ? {
            ...(typeof creativeMeta.filter === "string" && creativeMeta.filter.trim()
              ? { filter: creativeMeta.filter.trim().slice(0, 32) }
              : {}),
            ...(typeof creativeMeta.overlayText === "string" && creativeMeta.overlayText.trim()
              ? { overlayText: creativeMeta.overlayText.trim().slice(0, 240) }
              : {}),
            ...(typeof creativeMeta.textColor === "string" && creativeMeta.textColor.trim()
              ? { textColor: creativeMeta.textColor.trim().slice(0, 32) }
              : {}),
            ...(typeof creativeMeta.font === "string" && creativeMeta.font.trim()
              ? { font: creativeMeta.font.trim().slice(0, 32) }
              : {}),
            ...(typeof creativeMeta.textBackground === "boolean" ? { textBackground: creativeMeta.textBackground } : {}),
            ...(() => {
              const stickers = sanitizeStickerList(creativeMeta.stickers);
              return stickers.length ? { stickers } : {};
            })()
          }
        : {};

    const result = await query(
      `
      INSERT INTO home_posts (user_id, user_name, location, caption, video_url, hls_url, image_url, image_urls, thumbnail_url, tagged_user_ids, music_label, music_audio_url, creative_meta, farming_topic)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13::jsonb, $14)
      RETURNING
        id,
        user_id AS "userId",
        user_name AS "userName",
        location,
        caption,
        likes_count AS "likesCount",
        comments_count AS "commentsCount",
        video_url AS "videoUrl",
        hls_url AS "hlsUrl",
        playback_url AS "playbackUrl",
        image_url AS "imageUrl",
        image_urls AS "image_urls",
        thumbnail_url AS "thumbnailUrl",
        tagged_user_ids AS "tagged_user_ids",
        music_label AS "musicLabel",
        music_audio_url AS "musicAudioUrl",
        creative_meta AS "creativeMeta",
        farming_topic AS "farmingTopic",
        created_at AS "createdAt"
      `,
      [
        ownerId,
        userName,
        location,
        caption,
        cleanVideoUrl,
        cleanHlsUrl,
        primaryImage,
        imageUrlsJson,
        cleanThumbnailUrl,
        taggedJson,
        cleanMusicLabel,
        cleanMusicAudioUrl,
        JSON.stringify(cleanCreativeMeta),
        farmingPolicy.farmingTopic
      ]
    );

    const normalizedPost = normalizeHomePostRow(result.rows[0]);
    const actorId = ownerId || Number(userId || 0);
    if (isLivePost && Number.isFinite(actorId) && actorId > 0) {
      await query(`UPDATE home_posts SET live_status = 'active' WHERE id = $1`, [normalizedPost.id]);
      normalizedPost.liveStatus = "active";
      normalizedPost.liveStartedAt = normalizedPost.createdAt;
      normalizedPost.liveViewerCount = 0;
      await ensureSocialNotificationsTable();
      await query(
        `
        INSERT INTO social_notifications (user_id, actor_id, follow_id, type, is_read, post_id, comment_excerpt)
        SELECT f.follower_id, $1, f.id, 'live_start', false, $2, $3
        FROM social_follows f
        WHERE f.following_id = $1
          AND f.status = 'accepted'
          AND f.follower_id <> $1
        `,
        [actorId, normalizedPost.id, "started live"]
      );
      fireSocialPushToFollowers({
        hostUserId: actorId,
        type: "live_start",
        postId: normalizedPost.id,
        commentExcerpt: "started live"
      });
    }

    if (cleanTagged.length > 0 && Number.isFinite(actorId) && actorId > 0) {
      await ensureSocialNotificationsTable();
      const tagActorName = await actorDisplayName(actorId);
      const hasVideo =
        typeof normalizedPost.videoUrl === "string" && String(normalizedPost.videoUrl).trim().length > 0;
      const tagExcerpt = hasVideo ? "tagged you in a reel" : "tagged you in a post";
      for (const taggedId of cleanTagged) {
        if (!Number.isFinite(taggedId) || taggedId <= 0 || taggedId === actorId) continue;
        await query(
          `INSERT INTO social_notifications (user_id, actor_id, follow_id, type, is_read, post_id, comment_excerpt)
           VALUES ($1, $2, NULL, 'post_tag', false, $3, $4)`,
          [taggedId, actorId, normalizedPost.id, tagExcerpt]
        );
        fireSocialPush({
          userId: taggedId,
          type: "post_tag",
          actorName: tagActorName,
          actorId,
          postId: normalizedPost.id,
          commentExcerpt: tagExcerpt
        });
      }
    }

    await cacheIncr("home:posts:gen");
    await invalidateProfilePostsCache(actorId);
    res.status(201).json({ post: normalizedPost });
  } catch (error) {
    res.status(500).json({ message: "Failed to create home post", error: error.message });
  }
});

router.put("/v1/home/posts/:postId/live-video", authRequired, async (req, res) => {
  try {
    await ensureHomePostsTable();
    const postId = Number(req.params.postId);
    const me = Number(req.user.userId);
    const { videoUrl, thumbnailUrl } = req.body || {};
    const cleanVideoUrl = typeof videoUrl === "string" ? videoUrl.trim() : "";
    if (!Number.isFinite(postId) || postId <= 0 || !cleanVideoUrl) {
      res.status(400).json({ message: "Valid postId and videoUrl are required" });
      return;
    }
    const updated = await query(
      `
      UPDATE home_posts
      SET video_url = $1, thumbnail_url = $2, deleted_at = NULL
      WHERE id = $3 AND user_id = $4 AND caption ~* '^\\[LIVE\\]'
      RETURNING
        id,
        user_id AS "userId",
        user_name AS "userName",
        location,
        caption,
        likes_count AS "likesCount",
        comments_count AS "commentsCount",
        video_url AS "videoUrl",
        hls_url AS "hlsUrl",
        playback_url AS "playbackUrl",
        image_url AS "imageUrl",
        image_urls AS "image_urls",
        thumbnail_url AS "thumbnailUrl",
        tagged_user_ids AS "tagged_user_ids",
        music_label AS "musicLabel",
        music_audio_url AS "musicAudioUrl",
        creative_meta AS "creativeMeta",
        live_status AS "liveStatus",
        live_ended_at AS "liveEndedAt",
        created_at AS "createdAt"
      `,
      [cleanVideoUrl, typeof thumbnailUrl === "string" && thumbnailUrl.trim() ? thumbnailUrl.trim() : null, postId, me]
    );
    if (!updated.rows[0]) {
      res.status(404).json({ message: "Live post not found" });
      return;
    }
    await cacheIncr("home:posts:gen");
    await invalidateProfilePostsCache(me);
    const post = normalizeHomePostRow(updated.rows[0]);
    if (post.liveStatus !== "ended") post.liveStatus = "ended";
    if (cleanVideoUrl && isHlsTranscodeConfigured()) {
      void (async () => {
        try {
          await ensureMediaHlsJobsTable();
          await startHlsJobForUploadedVideo(query, {
            sourceKey: extractS3ObjectKeyFromUrl(cleanVideoUrl),
            videoUrl: cleanVideoUrl
          });
        } catch (error) {
          console.warn("[hls] live-video enqueue failed:", error?.message || error);
        }
      })();
    }
    res.json({ post });
  } catch (error) {
    res.status(500).json({ message: "Failed to update live video", error: error.message });
  }
});

router.post("/v1/home/posts/:postId/end-live", authRequired, async (req, res) => {
  try {
    await ensureHomePostsTable();
    const postId = Number(req.params.postId);
    const me = Number(req.user.userId);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const existing = await query(
      `
      SELECT id, user_id, caption
      FROM home_posts
      WHERE id = $1
      LIMIT 1
      `,
      [postId]
    );
    const row = existing.rows[0];
    if (!row) {
      res.status(404).json({ message: "Live post not found" });
      return;
    }
    if (Number(row.user_id) !== me) {
      res.status(403).json({ message: "Only the host can end this live" });
      return;
    }
    if (!/^\[LIVE\]/i.test(String(row.caption || "").trim())) {
      res.status(400).json({ message: "Post is not a live stream" });
      return;
    }
    const roomName = `agrovibes-live-${postId}`;
    const lkCfg = readLiveKitConfig();
    let savedVideoUrl = null;
    let savedThumbUrl = null;
    let egressStarted = false;
    let egressError = null;
    const egressConfigured = isEgressConfigured();
    // RESTORE WHEN SUPABASE PAID — uncomment block below (LiveKit egress → Supabase storage).
    // if (lkCfg.ok) {
    //   if (egressConfigured) {
    //     const startResult = await startLiveRoomRecording(lkCfg, roomName);
    //     egressStarted = !!startResult?.egressId;
    //     egressError = startResult?.error || null;
    //   } else {
    //     egressError = "egress_s3_not_configured";
    //   }
    //   savedVideoUrl = await stopLiveRoomRecordingAndGetVideoUrl(lkCfg, roomName);
    //   if (!savedVideoUrl) {
    //     console.warn("[livekit-egress] end-live no video", {
    //       postId,
    //       roomName,
    //       egressConfigured,
    //       egressStarted,
    //       egressError
    //     });
    //   }
    // }
    await deleteLiveKitRoom(roomName);
    const updated = await query(
      `
      UPDATE home_posts
      SET live_status = 'ended',
          live_ended_at = NOW(),
          video_url = COALESCE($2, video_url),
          thumbnail_url = COALESCE($3, thumbnail_url)
      WHERE id = $1
      RETURNING
        id,
        user_id AS "userId",
        user_name AS "userName",
        location,
        caption,
        likes_count AS "likesCount",
        comments_count AS "commentsCount",
        video_url AS "videoUrl",
        hls_url AS "hlsUrl",
        playback_url AS "playbackUrl",
        image_url AS "imageUrl",
        image_urls AS "image_urls",
        thumbnail_url AS "thumbnailUrl",
        tagged_user_ids AS "tagged_user_ids",
        music_label AS "musicLabel",
        music_audio_url AS "musicAudioUrl",
        creative_meta AS "creativeMeta",
        live_status AS "liveStatus",
        live_ended_at AS "liveEndedAt",
        created_at AS "createdAt"
      `,
      [postId, savedVideoUrl, savedThumbUrl]
    );
    await cacheIncr("home:posts:gen");
    await invalidateProfilePostsCache(me);
    const post = normalizeHomePostRow(updated.rows[0]);
    post.liveStatus = "ended";
    post.liveViewerCount = 0;
    const recordingSaved = !!String(post.videoUrl || "").trim();
    let recordingMessage = recordingSaved
      ? "Recording saved."
      : "Recording was not saved for this live.";
    if (!recordingSaved && !egressConfigured) {
      recordingMessage =
        "Recording was not saved — add LIVEKIT_EGRESS_S3_* and SUPABASE_URL on the API server (Render env).";
    } else if (!recordingSaved && egressError) {
      recordingMessage = `Recording was not saved — server error: ${egressError}`;
    }
    res.json({
      post,
      liveRecording: {
        saved: recordingSaved,
        egressConfigured,
        egressStarted,
        egressError,
        message: recordingMessage
      }
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to end live", error: error.message });
  }
});

async function handleScheduleLive(req, res) {
  try {
    await ensureSocialNotificationsTable();
    await ensureScheduledLivesTable();
    const actorId = Number(req.user.userId);
    const topic = String(req.body?.topic || "").trim();
    const scheduledAtRaw = String(req.body?.scheduledAt || "").trim();
    const scheduledAtMs = Date.parse(scheduledAtRaw);
    if (!topic || !Number.isFinite(scheduledAtMs)) {
      res.status(400).json({ message: "Topic and valid scheduledAt are required" });
      return;
    }
    if (scheduledAtMs <= Date.now()) {
      res.status(400).json({ message: "Scheduled time must be in the future" });
      return;
    }
    const scheduledAtIso = new Date(scheduledAtMs).toISOString();
    const excerpt = liveScheduleExcerpt(topic, scheduledAtIso);
    const reminderAtMs = scheduledAtMs - 10 * 60 * 1000;
    const reminderScheduled = reminderAtMs > Date.now();

    const saved = await query(
      `
      INSERT INTO scheduled_lives (host_id, topic, scheduled_at, status)
      VALUES ($1, $2, $3::timestamptz, 'scheduled')
      RETURNING id, topic, scheduled_at AS "scheduledAt", status, created_at AS "createdAt"
      `,
      [actorId, topic.slice(0, 160), scheduledAtIso]
    );

    await query(
      `
      INSERT INTO social_notifications (user_id, actor_id, follow_id, type, is_read, post_id, comment_excerpt)
      SELECT f.follower_id, $1, f.id, 'live_scheduled', false, NULL, $2
      FROM social_follows f
      WHERE f.following_id = $1
        AND f.status = 'accepted'
        AND f.follower_id <> $1
      `,
      [actorId, excerpt]
    );
    fireSocialPushToFollowers({
      hostUserId: actorId,
      type: "live_scheduled",
      commentExcerpt: topic
    });

    if (reminderScheduled) {
      await query(
        `
        INSERT INTO social_notifications (user_id, actor_id, follow_id, type, is_read, post_id, comment_excerpt, created_at)
        SELECT f.follower_id, $1, f.id, 'live_reminder', false, NULL, $2, $3::timestamptz
        FROM social_follows f
        WHERE f.following_id = $1
          AND f.status = 'accepted'
          AND f.follower_id <> $1
        `,
        [actorId, excerpt, new Date(reminderAtMs).toISOString()]
      );
    }

    const row = saved.rows[0] || {};
    const scheduleId = Number(row.id);
    const hostExcerpt = JSON.stringify({
      topic,
      scheduledAt: scheduledAtIso,
      scheduleId: Number.isFinite(scheduleId) && scheduleId > 0 ? scheduleId : undefined
    });
    await query(
      `
      INSERT INTO social_notifications (user_id, actor_id, follow_id, type, is_read, post_id, comment_excerpt, created_at)
      VALUES ($1, $1, NULL, 'live_host_reminder', false, NULL, $2, $3::timestamptz)
      `,
      [actorId, hostExcerpt, scheduledAtIso]
    );

    res.status(201).json({
      ok: true,
      id: row.id,
      topic,
      scheduledAt: scheduledAtIso,
      reminderScheduled
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to schedule live", error: error.message });
  }
}

async function handleMyScheduledLives(req, res) {
  try {
    await ensureScheduledLivesTable();
    const hostId = Number(req.user.userId);
    const result = await query(
      `
      SELECT id, topic, scheduled_at AS "scheduledAt", status, post_id AS "postId", created_at AS "createdAt", started_at AS "startedAt"
      FROM scheduled_lives
      WHERE host_id = $1
        AND status = 'scheduled'
        AND scheduled_at >= NOW() - INTERVAL '2 hours'
      ORDER BY scheduled_at ASC
      LIMIT 20
      `,
      [hostId]
    );
    res.json({ scheduledLives: result.rows });
  } catch (error) {
    res.status(500).json({ message: "Failed to load scheduled lives", error: error.message });
  }
}

async function handleStartScheduledLive(req, res) {
  try {
    await ensureScheduledLivesTable();
    const hostId = Number(req.user.userId);
    const scheduleId = Number(req.params.scheduleId);
    const postIdRaw = req.body?.postId;
    const postId = postIdRaw != null ? Number(postIdRaw) : null;
    if (!Number.isFinite(scheduleId) || scheduleId <= 0) {
      res.status(400).json({ message: "Valid scheduleId is required" });
      return;
    }
    const updated = await query(
      `
      UPDATE scheduled_lives
      SET status = 'started', started_at = NOW(), post_id = COALESCE($3, post_id)
      WHERE id = $1 AND host_id = $2 AND status = 'scheduled'
      RETURNING id, topic, scheduled_at AS "scheduledAt", status, post_id AS "postId", started_at AS "startedAt"
      `,
      [scheduleId, hostId, Number.isFinite(postId) && postId > 0 ? postId : null]
    );
    if (!updated.rows.length) {
      res.status(404).json({ message: "Scheduled live not found" });
      return;
    }
    res.json({ scheduledLive: updated.rows[0] });
  } catch (error) {
    res.status(500).json({ message: "Failed to start scheduled live", error: error.message });
  }
}

router.post("/v1/live/schedule", authRequired, handleScheduleLive);
router.post("/v1/social/live/schedule", authRequired, handleScheduleLive);
router.get("/v1/live/scheduled/mine", authRequired, handleMyScheduledLives);
router.post("/v1/live/scheduled/:scheduleId/start", authRequired, handleStartScheduledLive);

function stripEnvValue(value) {
  return String(value || "")
    .trim()
    .replace(/^["']|["']$/g, "");
}

function readLiveKitConfig() {
  const livekitUrl = stripEnvValue(process.env.LIVEKIT_URL).replace(/\/+$/, "");
  const apiKey = stripEnvValue(process.env.LIVEKIT_API_KEY);
  const apiSecret = stripEnvValue(process.env.LIVEKIT_API_SECRET);
  const issues = [];

  if (!livekitUrl || !apiKey || !apiSecret) {
    issues.push("Set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET on the server.");
    return { livekitUrl, apiKey, apiSecret, issues, ok: false, isCloud: false };
  }

  const isCloud = /livekit\.cloud/i.test(livekitUrl);
  const isDevPair = apiKey === "devkey" && apiSecret === "secret";

  if (isCloud && !livekitUrl.startsWith("wss://")) {
    issues.push("LiveKit Cloud LIVEKIT_URL must start with wss:// (copy the WebSocket URL from cloud.livekit.io).");
  }
  if (isCloud && isDevPair) {
    issues.push("devkey/secret only work with local Docker LiveKit. Create API keys in LiveKit Cloud for wss://*.livekit.cloud.");
  }
  if (!isCloud && isDevPair && livekitUrl.startsWith("wss://")) {
    issues.push("LIVEKIT_URL points to LiveKit Cloud but keys are devkey/secret. Use LiveKit Cloud API key + secret.");
  }
  if (livekitUrl.startsWith("https://")) {
    issues.push("LIVEKIT_URL must be a WebSocket URL (wss://...), not https://.");
  }

  let urlHost = "";
  try {
    urlHost = new URL(livekitUrl).host;
  } catch {
    issues.push("LIVEKIT_URL is not a valid URL.");
  }

  return { livekitUrl, apiKey, apiSecret, issues, ok: issues.length === 0, isCloud, urlHost };
}

router.get("/v1/live/setup-check", authRequired, async (_req, res) => {
  const cfg = readLiveKitConfig();
  res.json({
    configured: !!(cfg.livekitUrl && cfg.apiKey && cfg.apiSecret),
    ok: cfg.ok,
    urlHost: cfg.urlHost || null,
    isCloud: cfg.isCloud,
    apiKeyPrefix: cfg.apiKey ? `${cfg.apiKey.slice(0, 6)}...` : null,
    issues: cfg.issues,
    egressRecording: isEgressConfigured()
  });
});

router.post("/v1/live/start-recording", authRequired, async (req, res) => {
  try {
    const cfg = readLiveKitConfig();
    if (!cfg.ok) {
      res.status(503).json({
        message: cfg.issues[0] || "LiveKit is not configured.",
        issues: cfg.issues
      });
      return;
    }
    const roomName = String(req.body?.roomName || "").trim().slice(0, 120);
    if (!roomName || !/^[a-zA-Z0-9_-]+$/.test(roomName)) {
      res.status(400).json({ message: "Valid roomName is required" });
      return;
    }
    res.json({ started: false, egressRecording: false, egressId: null });
    return;
    // RESTORE WHEN SUPABASE PAID — uncomment block below (remove early return above).
    // if (!isEgressConfigured()) {
    //   res.json({ started: false, egressRecording: false, egressId: null });
    //   return;
    // }
    // const startResult = await startLiveRoomRecording(cfg, roomName);
    // res.json({
    //   started: !!startResult?.egressId,
    //   egressId: startResult?.egressId || null,
    //   egressRecording: true,
    //   error: startResult?.error || null
    // });
  } catch (error) {
    res.status(500).json({ message: "Failed to start live recording", error: error.message });
  }
});

router.post("/v1/live/token", authRequired, async (req, res) => {
  try {
    const cfg = readLiveKitConfig();
    if (!cfg.livekitUrl || !cfg.apiKey || !cfg.apiSecret) {
      res.status(503).json({
        message: "LiveKit is not configured. Set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET.",
        issues: cfg.issues
      });
      return;
    }
    if (!cfg.ok) {
      res.status(503).json({
        message: cfg.issues[0] || "LiveKit configuration looks invalid.",
        issues: cfg.issues
      });
      return;
    }
    const roomName = String(req.body?.roomName || "").trim().slice(0, 120);
    if (!roomName || !/^[a-zA-Z0-9_-]+$/.test(roomName)) {
      res.status(400).json({ message: "Valid roomName is required" });
      return;
    }
    const canPublish = req.body?.canPublish === true || req.body?.canPublish === "true";
    const userId = Number(req.user.userId);
    const userRes = await query(`SELECT full_name FROM learn_users WHERE id = $1 LIMIT 1`, [userId]);
    const displayName = String(userRes.rows[0]?.full_name || `User ${userId}`).trim();
    const sessionIdentity = `${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const token = new AccessToken(cfg.apiKey, cfg.apiSecret, {
      identity: sessionIdentity,
      name: displayName,
      ttl: "6h"
    });
    token.addGrant({
      room: roomName,
      roomJoin: true,
      roomCreate: canPublish,
      canPublish,
      canSubscribe: true,
      canPublishData: true
    });
    const jwt = await token.toJwt();
    // RESTORE WHEN SUPABASE PAID — uncomment block below (host live egress → Supabase).
    // if (canPublish) {
    //   void startLiveRoomRecording(cfg, roomName).then((result) => {
    //     if (!result?.egressId) {
    //       console.warn("[livekit-egress] host start:", result?.error || "unknown");
    //     }
    //   });
    // }
    res.json({
      token: jwt,
      url: cfg.livekitUrl,
      roomName,
      identity: sessionIdentity,
      name: displayName,
      livekitHost: cfg.urlHost || null
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to create live token", error: error.message });
  }
});

router.delete("/v1/home/posts/:postId", authRequired, async (req, res) => {
  try {
    await ensureHomePostsTable();
    await purgeExpiredDeletedHomePosts();
    const postId = Number(req.params.postId);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const me = Number(req.user.userId);
    if (!Number.isFinite(me) || me <= 0) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }
    const postRes = await query(
      `
      SELECT
        p.id,
        p.user_id AS "userId",
        p.user_name AS "userName",
        COALESCE(
          p.user_id,
          (
            SELECT u.id
            FROM learn_users u
            WHERE LOWER(TRIM(u.full_name)) = LOWER(TRIM(p.user_name))
            ORDER BY u.id ASC
            LIMIT 1
          )
        ) AS "effectiveUserId"
      FROM home_posts p
      WHERE p.id = $1
      LIMIT 1
      `,
      [postId]
    );
    const row = postRes.rows[0];
    if (!row) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    const effectiveOwnerId = row.effectiveUserId != null ? Number(row.effectiveUserId) : NaN;
    const meRow = await query(`SELECT full_name FROM learn_users WHERE id = $1 LIMIT 1`, [me]);
    const myName = normalizeUserLabelForHomePostAuth(meRow.rows[0]?.full_name || req.user?.fullName || "");
    const authorName = normalizeUserLabelForHomePostAuth(row.userName || "");

    const isOwner =
      (Number.isFinite(effectiveOwnerId) && effectiveOwnerId > 0 && effectiveOwnerId === me) ||
      ((!Number.isFinite(effectiveOwnerId) || effectiveOwnerId <= 0) &&
        authorName.length > 0 &&
        authorName === myName);

    if (!isOwner) {
      res.status(403).json({ message: "You can only delete your own posts" });
      return;
    }

    await query(`UPDATE home_posts SET deleted_at = NOW() WHERE id = $1`, [postId]);
    await cacheIncr("home:posts:gen");
    await invalidateProfilePostsCache(me);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to delete post", error: error.message });
  }
});

router.get("/v1/home/posts/recently-deleted", authRequired, async (req, res) => {
  try {
    await ensureHomePostsTable();
    await ensureLearnUsersTable();
    await ensureHomePostLikesTable();
    await ensureHomePostSavesTable();
    await purgeExpiredDeletedHomePosts();
    const viewerId = Number(req.user.userId);
    const userRes = await query(`SELECT full_name, username, email FROM learn_users WHERE id = $1 LIMIT 1`, [viewerId]);
    const fullName = String(userRes.rows[0]?.full_name || "").trim();
    const username = String(userRes.rows[0]?.username || "").trim();
    const emailLocal = String(userRes.rows[0]?.email || "")
      .split("@")[0]
      .trim();
    const result = await query(
      `
      SELECT
        p.id,
        COALESCE(p.user_id, owner.id) AS "userId",
        COALESCE(NULLIF(TRIM(owner.full_name), ''), p.user_name) AS "userName",
        owner.username AS "username",
        p.location,
        p.caption,
        p.likes_count AS "likesCount",
        p.comments_count AS "commentsCount",
        ${HOME_POST_RESHARES_COUNT_SQL},
        ${HOME_POST_RECENT_RESHARERS_SQL},
        p.video_url AS "videoUrl",
        p.hls_url AS "hlsUrl",
      p.playback_url AS "playbackUrl",
        p.image_url AS "imageUrl",
        p.image_urls AS "image_urls",
        p.thumbnail_url AS "thumbnailUrl",
        p.created_at AS "createdAt",
        p.tagged_user_ids AS "tagged_user_ids",
        p.music_label AS "musicLabel",
        p.music_audio_url AS "musicAudioUrl",
        p.creative_meta AS "creativeMeta",
        p.deleted_at AS "deletedAt",
        COALESCE(NULLIF(TRIM(owner.avatar_url), ''), NULLIF(TRIM(nm.avatar_url), '')) AS "authorAvatarUrl",
        EXISTS (
          SELECT 1 FROM home_post_likes hpl
          WHERE hpl.post_id = p.id AND hpl.user_id = $1
        ) AS "viewerHasLiked",
        EXISTS (
          SELECT 1 FROM home_post_saves hps
          WHERE hps.post_id = p.id AND hps.user_id = $1
        ) AS "viewerHasSaved"
      FROM home_posts p
      LEFT JOIN learn_users owner ON owner.id = p.user_id
      LEFT JOIN LATERAL (
        SELECT avatar_url
        FROM learn_users
        WHERE LOWER(TRIM(full_name)) = LOWER(TRIM(p.user_name))
        ORDER BY id ASC
        LIMIT 1
      ) nm ON TRUE
      WHERE p.deleted_at IS NOT NULL
        AND p.deleted_at > (NOW() - INTERVAL '30 days')
        AND (
          p.user_id = $1
          OR LOWER(TRIM(p.user_name)) = LOWER(TRIM($2))
          OR ($3::text IS NOT NULL AND $3 <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($3)))
          OR ($4::text IS NOT NULL AND $4 <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($4)))
        )
      ORDER BY p.deleted_at DESC
      LIMIT 200
      `,
      [viewerId, fullName, username || null, emailLocal || null]
    );
    const posts = result.rows.map((row) => {
      const p = normalizeHomePostRow(row);
      const deletedAtMs = Date.parse(String(row.deletedAt || ""));
      return {
        ...p,
        deletedAt: row.deletedAt || null,
        expiresAt: Number.isFinite(deletedAtMs) ? new Date(deletedAtMs + 30 * 24 * 60 * 60 * 1000).toISOString() : null
      };
    });
    res.json({ posts });
  } catch (error) {
    res.status(500).json({ message: "Failed to load recently deleted posts", error: error.message });
  }
});

router.post("/v1/home/posts/:postId/restore", authRequired, async (req, res) => {
  try {
    await ensureHomePostsTable();
    await purgeExpiredDeletedHomePosts();
    const postId = Number(req.params.postId);
    const me = Number(req.user.userId);
    const userRes = await query(`SELECT full_name, username, email FROM learn_users WHERE id = $1 LIMIT 1`, [me]);
    const fullName = String(userRes.rows[0]?.full_name || "").trim();
    const username = String(userRes.rows[0]?.username || "").trim();
    const emailLocal = String(userRes.rows[0]?.email || "")
      .split("@")[0]
      .trim();
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const result = await query(
      `
      UPDATE home_posts p
      SET deleted_at = NULL
      WHERE p.id = $1
        AND p.deleted_at IS NOT NULL
        AND p.deleted_at > (NOW() - INTERVAL '30 days')
        AND (
          p.user_id = $2
          OR LOWER(TRIM(p.user_name)) = LOWER(TRIM($3))
          OR ($4::text IS NOT NULL AND $4 <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($4)))
          OR ($5::text IS NOT NULL AND $5 <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($5)))
        )
      RETURNING p.*
      `,
      [postId, me, fullName, username || null, emailLocal || null]
    );
    if (!result.rows.length) {
      res.status(404).json({ message: "Deleted post not found or expired" });
      return;
    }
    await cacheIncr("home:posts:gen");
    await invalidateProfilePostsCache(me);
    res.json({ ok: true, post: normalizeHomePostRow(result.rows[0]) });
  } catch (error) {
    res.status(500).json({ message: "Failed to restore post", error: error.message });
  }
});

router.delete("/v1/home/posts/:postId/permanent", authRequired, async (req, res) => {
  try {
    await ensureHomePostsTable();
    const postId = Number(req.params.postId);
    const me = Number(req.user.userId);
    const userRes = await query(`SELECT full_name, username, email FROM learn_users WHERE id = $1 LIMIT 1`, [me]);
    const fullName = String(userRes.rows[0]?.full_name || "").trim();
    const username = String(userRes.rows[0]?.username || "").trim();
    const emailLocal = String(userRes.rows[0]?.email || "")
      .split("@")[0]
      .trim();
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const deleted = await query(
      `
      DELETE FROM home_posts p
      WHERE p.id = $1
        AND p.deleted_at IS NOT NULL
        AND (
          p.user_id = $2
          OR LOWER(TRIM(p.user_name)) = LOWER(TRIM($3))
          OR ($4::text IS NOT NULL AND $4 <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($4)))
          OR ($5::text IS NOT NULL AND $5 <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($5)))
        )
      RETURNING p.id
      `,
      [postId, me, fullName, username || null, emailLocal || null]
    );
    if (!deleted.rows.length) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    await cacheIncr("home:posts:gen");
    await invalidateProfilePostsCache(me);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to permanently delete post", error: error.message });
  }
});

async function handleSubmitHomePostReport(req, res, postIdOverride) {
  try {
    await ensureHomePostsTable();
    await ensureLearnUsersTable();
    await ensurePostReportsTable();
    const postId = Number(postIdOverride ?? req.params.postId);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const me = Number(req.user.userId);
    if (!Number.isFinite(me) || me <= 0) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }
    const existsRes = await query(
      `
      SELECT id, user_id AS "userId", user_name AS "userName", caption
      FROM home_posts
      WHERE id = $1 AND deleted_at IS NULL
      LIMIT 1
      `,
      [postId]
    );
    if (!existsRes.rows.length) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    const postRow = existsRes.rows[0];
    if (Number(postRow.userId) === me) {
      res.status(400).json({ message: "You cannot report your own post" });
      return;
    }

    const rawReason =
      typeof req.body?.reason === "string"
        ? req.body.reason.trim()
        : typeof req.body?.reasonKey === "string"
          ? req.body.reasonKey.trim()
          : "";
    const reasonKey = rawReason.includes(":") ? rawReason.split(":")[0].trim() : rawReason;
    if (!reasonKey || !POST_REPORT_VALID_REASONS.has(reasonKey)) {
      res.status(400).json({ message: "Valid report reason is required" });
      return;
    }
    let description =
      typeof req.body?.description === "string" ? req.body.description.trim().slice(0, 500) : "";
    if (!description && rawReason.includes(":")) {
      description = rawReason.slice(rawReason.indexOf(":") + 1).trim().slice(0, 500);
    }

    const existing = await query(
      `
      SELECT id, status
      FROM post_reports
      WHERE post_id = $1 AND reporter_user_id = $2
      LIMIT 1
      `,
      [postId, me]
    );
    const isUpdate = Boolean(existing.rows.length);

    if (existing.rows.length) {
      await query(
        `
        UPDATE post_reports
        SET reason = $2, description = $3, status = 'pending', updated_at = NOW(), created_at = NOW()
        WHERE id = $1
        `,
        [existing.rows[0].id, reasonKey, description || null]
      );
    } else {
      try {
        await query(
          `
          INSERT INTO post_reports (post_id, reporter_user_id, reason, description, status)
          VALUES ($1, $2, $3, $4, 'pending')
          `,
          [postId, me, reasonKey, description || null]
        );
      } catch (error) {
        // Race / unique index: treat as update so submit still succeeds.
        if (String(error?.code || "") === "23505") {
          await query(
            `
            UPDATE post_reports
            SET reason = $3, description = $4, status = 'pending', updated_at = NOW(), created_at = NOW()
            WHERE post_id = $1 AND reporter_user_id = $2
            `,
            [postId, me, reasonKey, description || null]
          );
        } else {
          throw error;
        }
      }
    }

    const reportCount = await refreshPostReportCount(postId);
    const autoHidden = reportCount >= POST_REPORT_AUTO_HIDE_THRESHOLD;
    await cacheIncr("home:posts:gen");

    let mail = { ok: false };
    try {
      mail = await notifyAdminOfPostReport({
        postId,
        reason: reasonKey,
        description,
        reportCount,
        autoHidden,
        reporterId: me,
        uploaderId: postRow.userId,
        uploaderName: postRow.userName,
        caption: postRow.caption
      });
    } catch (error) {
      console.warn("[reports] admin email notify failed:", error?.message || error);
      mail = { ok: false, error: String(error?.message || error) };
    }

    res.json({
      success: true,
      ok: true,
      reportCount,
      autoHidden,
      alreadyReported: isUpdate,
      emailSent: Boolean(mail?.ok),
      ...(mail?.error ? { emailError: mail.error } : {}),
      ...(mail?.via ? { emailVia: mail.via } : {})
    });
  } catch (error) {
    console.error("[reports] submit failed:", error?.message || error, error?.code || "");
    res.status(500).json({ message: "Failed to submit report", error: error.message });
  }
}

router.post("/v1/home/posts/:postId/report", authRequired, async (req, res) => {
  await handleSubmitHomePostReport(req, res);
});

/** Alias matching product docs: POST /v1/reports { reelId|postId, reason, description } */
router.post("/v1/reports", authRequired, async (req, res) => {
  const reelId = Number(req.body?.reelId ?? req.body?.postId);
  if (!Number.isFinite(reelId) || reelId <= 0) {
    res.status(400).json({ message: "Valid reelId/postId is required" });
    return;
  }
  await handleSubmitHomePostReport(req, res, reelId);
});

router.post("/v1/home/posts/:postId/report/withdraw", authRequired, async (req, res) => {
  try {
    await ensurePostReportsTable();
    await ensureHomePostsTable();
    const postId = Number(req.params.postId);
    const me = Number(req.user.userId);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    if (!Number.isFinite(me) || me <= 0) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }
    const updated = await query(
      `
      UPDATE post_reports
      SET status = 'withdrawn', updated_at = NOW()
      WHERE post_id = $1 AND reporter_user_id = $2 AND status = 'pending'
      RETURNING id
      `,
      [postId, me]
    );
    if (!updated.rows.length) {
      res.status(404).json({ message: "No pending report to withdraw" });
      return;
    }
    const reportCount = await refreshPostReportCount(postId);
    await cacheIncr("home:posts:gen");
    res.json({ success: true, ok: true, reportCount });
  } catch (error) {
    res.status(500).json({ message: "Failed to withdraw report", error: error.message });
  }
});

function requireAdmin(req, res) {
  if (req.user?.role !== "admin") {
    res.status(403).json({ message: "Admin access required" });
    return false;
  }
  return true;
}

router.get("/v1/admin/reports/posts", authRequired, async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    await ensureHomePostsTable();
    await ensurePostReportsTable();
    await ensureLearnUsersTable();
    const status = String(req.query.status || "pending").trim().toLowerCase();
    const limitRaw = Number(req.query.limit);
    const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 40, 1), 100);

    const result = await query(
      `
      SELECT
        p.id,
        p.user_id AS "userId",
        p.user_name AS "userName",
        p.caption,
        p.video_url AS "videoUrl",
        p.hls_url AS "hlsUrl",
      p.playback_url AS "playbackUrl",
        p.image_url AS "imageUrl",
        p.thumbnail_url AS "thumbnailUrl",
        p.report_count AS "reportCount",
        p.feed_hidden_at AS "feedHiddenAt",
        p.created_at AS "createdAt",
        (
          SELECT pr.reason
          FROM post_reports pr
          WHERE pr.post_id = p.id AND pr.status = 'pending'
          ORDER BY
            CASE
              WHEN pr.reason = ANY($2::text[]) THEN 0
              ELSE 1
            END,
            pr.created_at DESC
          LIMIT 1
        ) AS "latestReason",
        (
          SELECT MAX(pr.created_at)
          FROM post_reports pr
          WHERE pr.post_id = p.id AND pr.status = 'pending'
        ) AS "latestReportAt"
      FROM home_posts p
      WHERE p.deleted_at IS NULL
        AND p.report_count > 0
        AND EXISTS (
          SELECT 1 FROM post_reports pr
          WHERE pr.post_id = p.id AND pr.status = $1
        )
      ORDER BY
        CASE
          WHEN EXISTS (
            SELECT 1 FROM post_reports pr
            WHERE pr.post_id = p.id AND pr.status = 'pending' AND pr.reason = ANY($2::text[])
          ) THEN 0
          ELSE 1
        END,
        p.report_count DESC,
        p.id DESC
      LIMIT $3
      `,
      [status === "pending" ? "pending" : status, [...POST_REPORT_PRIORITY_REASONS], limit]
    );

    res.json({ posts: result.rows.map((row) => normalizeHomePostRow(row)) });
  } catch (error) {
    res.status(500).json({ message: "Failed to load reported posts", error: error.message });
  }
});

router.get("/v1/admin/reports/posts/:postId", authRequired, async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    await ensureHomePostsTable();
    await ensurePostReportsTable();
    await ensureLearnUsersTable();
    const postId = Number(req.params.postId);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const postRes = await query(
      `
      SELECT
        p.id,
        p.user_id AS "userId",
        p.user_name AS "userName",
        p.caption,
        p.video_url AS "videoUrl",
        p.hls_url AS "hlsUrl",
      p.playback_url AS "playbackUrl",
        p.image_url AS "imageUrl",
        p.thumbnail_url AS "thumbnailUrl",
        p.report_count AS "reportCount",
        p.feed_hidden_at AS "feedHiddenAt",
        p.created_at AS "createdAt"
      FROM home_posts p
      WHERE p.id = $1
      LIMIT 1
      `,
      [postId]
    );
    if (!postRes.rows.length) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    const reportsRes = await query(
      `
      SELECT
        pr.id,
        pr.reason,
        pr.description,
        pr.status,
        pr.created_at AS "createdAt",
        pr.reporter_user_id AS "reporterUserId",
        COALESCE(u.full_name, 'User') AS "reporterName"
      FROM post_reports pr
      LEFT JOIN learn_users u ON u.id = pr.reporter_user_id
      WHERE pr.post_id = $1
      ORDER BY pr.created_at DESC
      `,
      [postId]
    );
    res.json({
      post: normalizeHomePostRow(postRes.rows[0]),
      reports: reportsRes.rows
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to load report details", error: error.message });
  }
});

router.post("/v1/admin/reports/posts/:postId/dismiss", authRequired, async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    await ensureHomePostsTable();
    await ensurePostReportsTable();
    const postId = Number(req.params.postId);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    await query(
      `
      UPDATE post_reports
      SET status = 'dismissed', updated_at = NOW()
      WHERE post_id = $1 AND status = 'pending'
      `,
      [postId]
    );
    await query(
      `
      UPDATE home_posts
      SET report_count = 0, feed_hidden_at = NULL
      WHERE id = $1
      `,
      [postId]
    );
    await cacheIncr("home:posts:gen");
    res.json({ success: true, ok: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to dismiss reports", error: error.message });
  }
});

router.post("/v1/admin/reports/posts/:postId/remove", authRequired, async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    await ensureHomePostsTable();
    await ensurePostReportsTable();
    await ensureSocialNotificationsTable();
    const postId = Number(req.params.postId);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const postRes = await query(
      `
      SELECT id, user_id AS "userId", user_name AS "userName"
      FROM home_posts
      WHERE id = $1 AND deleted_at IS NULL
      LIMIT 1
      `,
      [postId]
    );
    if (!postRes.rows.length) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    const reasonRes = await query(
      `
      SELECT reason
      FROM post_reports
      WHERE post_id = $1 AND status = 'pending'
      ORDER BY
        CASE WHEN reason = ANY($2::text[]) THEN 0 ELSE 1 END,
        created_at DESC
      LIMIT 1
      `,
      [postId, [...POST_REPORT_PRIORITY_REASONS]]
    );
    const reason = String(reasonRes.rows[0]?.reason || "policy").slice(0, 80);

    await query(`UPDATE home_posts SET deleted_at = NOW() WHERE id = $1`, [postId]);
    await query(
      `
      UPDATE post_reports
      SET status = 'actioned', updated_at = NOW()
      WHERE post_id = $1 AND status = 'pending'
      `,
      [postId]
    );
    await query(
      `UPDATE home_posts SET report_count = 0, feed_hidden_at = NULL WHERE id = $1`,
      [postId]
    );

    const ownerId = Number(postRes.rows[0].userId);
    const adminId = Number(req.user.userId);
    if (Number.isFinite(ownerId) && ownerId > 0 && Number.isFinite(adminId) && adminId > 0) {
      await query(
        `
        INSERT INTO social_notifications (user_id, actor_id, type, is_read, post_id, comment_excerpt)
        VALUES ($1, $2, 'moderation_remove', false, $3, $4)
        `,
        [ownerId, adminId, postId, `Your reel was removed. Reason: ${reason}`]
      );
    }

    await cacheIncr("home:posts:gen");
    res.json({ success: true, ok: true, reason });
  } catch (error) {
    res.status(500).json({ message: "Failed to remove reported post", error: error.message });
  }
});

router.post("/v1/users/:userId/report", authRequired, async (req, res) => {
  try {
    await ensureLearnUsersTable();
    await ensureUserReportsTable();
    const reportedUserId = Number(req.params.userId);
    const reporterId = Number(req.user.userId);
    if (!Number.isFinite(reportedUserId) || reportedUserId <= 0) {
      res.status(400).json({ message: "Valid userId is required" });
      return;
    }
    if (!Number.isFinite(reporterId) || reporterId <= 0) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }
    if (reportedUserId === reporterId) {
      res.status(400).json({ message: "You cannot report yourself" });
      return;
    }
    const existsRes = await query(`SELECT 1 FROM learn_users WHERE id = $1 LIMIT 1`, [reportedUserId]);
    if (!existsRes.rows.length) {
      res.status(404).json({ message: "User not found" });
      return;
    }
    const rawReason = req.body && typeof req.body.reason === "string" ? req.body.reason.trim() : "";
    const reason = rawReason ? rawReason.slice(0, 500) : null;
    const existing = await query(
      `
      SELECT id FROM user_reports
      WHERE reported_user_id = $1::integer AND reporter_user_id = $2::integer
      LIMIT 1
      `,
      [reportedUserId, reporterId]
    );
    if (existing.rows.length) {
      res.status(409).json({ message: "You already reported this account", alreadyReported: true });
      return;
    }
    await query(
      `
      INSERT INTO user_reports (reported_user_id, reporter_user_id, reason)
      VALUES ($1::integer, $2::integer, $3::text)
      `,
      [reportedUserId, reporterId, reason]
    );

    void (async () => {
      try {
        const toEmail = adminReportsNotifyTo();
        const people = await query(
          `
          SELECT id, full_name AS "fullName", email, username
          FROM learn_users
          WHERE id = ANY($1::int[])
          `,
          [[reportedUserId, reporterId]]
        );
        const byId = new Map(people.rows.map((r) => [Number(r.id), r]));
        const reporter = byId.get(reporterId) || {};
        const reported = byId.get(reportedUserId) || {};
        const label = (u, fallback) =>
          String(u.fullName || "").trim() || String(u.username || "").trim() || fallback;
        const textBody = [
          "New user/account report on Cropvibe",
          "",
          `Reported account: ${label(reported, `#${reportedUserId}`)} (userId=${reportedUserId})`,
          `Reporter: ${label(reporter, `#${reporterId}`)} (userId=${reporterId})`,
          `Reporter email: ${String(reporter.email || "").trim() || "-"}`,
          `Reason: ${String(reason || "").trim() || "-"}`,
          "",
          `Admin queue: ${String(process.env.WEB_APP_ORIGIN || "https://cropvibe.com").replace(/\/$/, "")}/admin/reports`
        ].join("\n");
        const resendKey = String(process.env.RESEND_API_KEY || "").trim();
        if (resendKey) {
          await sendResendEmail({
            to: toEmail,
            subject: `[Cropvibe Report] Account #${reportedUserId}`,
            text: textBody,
            replyTo: String(reporter.email || "").trim() || undefined
          });
        }
      } catch (error) {
        console.warn("[reports] user report email notify failed:", error?.message || error);
      }
    })();

    res.json({ success: true, ok: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to submit user report", error: error.message });
  }
});

router.get("/v1/home/posts/mine", authRequired, async (req, res) => {
  try {
    await backfillHomePostUserIds();
    await ensureHomePostsTable();
    await purgeExpiredDeletedHomePosts();
    await ensureLearnUsersTable();
    await ensureHomePostLikesTable();
    await ensureHomePostSavesTable();
    await ensureHomePostResharesTable();
    const viewerId = Number(req.user.userId);
    const cacheKey = `v1:home:posts:mine:${viewerId}`;
    const cached = await cacheGetJson(cacheKey);
    if (cached && Array.isArray(cached.posts)) {
      res.json(cached);
      return;
    }

    const userRes = await query(`SELECT full_name, username, email FROM learn_users WHERE id = $1 LIMIT 1`, [viewerId]);
    const fullName = String(userRes.rows[0]?.full_name || "").trim();
    const username = String(userRes.rows[0]?.username || "").trim();
    const emailLocal = String(userRes.rows[0]?.email || "")
      .split("@")[0]
      .trim();

    const result = await query(
      `
      SELECT
        p.id,
        COALESCE(p.user_id, owner.id) AS "userId",
        COALESCE(NULLIF(TRIM(owner.full_name), ''), p.user_name) AS "userName",
        owner.username AS "username",
        p.location,
        p.caption,
        (SELECT COUNT(*)::int FROM home_post_likes hpl_count WHERE hpl_count.post_id = p.id) AS "likesCount",
        p.comments_count AS "commentsCount",
        ${HOME_POST_RESHARES_COUNT_SQL},
        ${HOME_POST_RECENT_RESHARERS_SQL},
        p.video_url AS "videoUrl",
        p.hls_url AS "hlsUrl",
      p.playback_url AS "playbackUrl",
        p.image_url AS "imageUrl",
        p.image_urls AS "image_urls",
        p.thumbnail_url AS "thumbnailUrl",
        p.created_at AS "createdAt",
        p.tagged_user_ids AS "tagged_user_ids",
        p.music_label AS "musicLabel",
        p.music_audio_url AS "musicAudioUrl",
        p.creative_meta AS "creativeMeta",
        p.live_status AS "liveStatus",
        p.live_ended_at AS "liveEndedAt",
        COALESCE(NULLIF(TRIM(owner.avatar_url), ''), NULLIF(TRIM(nm.avatar_url), '')) AS "authorAvatarUrl",
        EXISTS (
          SELECT 1 FROM home_post_likes hpl
          WHERE hpl.post_id = p.id AND hpl.user_id = $1
        ) AS "viewerHasLiked",
        EXISTS (
          SELECT 1 FROM home_post_saves hps
          WHERE hps.post_id = p.id AND hps.user_id = $1
        ) AS "viewerHasSaved",
        EXISTS (
          SELECT 1 FROM home_post_reshares hpr
          WHERE hpr.post_id = p.id AND hpr.user_id = $1
        ) AS "viewerHasReshared"
      FROM home_posts p
      LEFT JOIN learn_users owner ON owner.id = p.user_id
      LEFT JOIN LATERAL (
        SELECT avatar_url
        FROM learn_users
        WHERE LOWER(TRIM(full_name)) = LOWER(TRIM(p.user_name))
        ORDER BY id ASC
        LIMIT 1
      ) nm ON TRUE
      WHERE
        p.deleted_at IS NULL
        ${hideEndedEmptyLivePostsClause}
        AND (
        p.user_id = $1
        OR LOWER(TRIM(p.user_name)) = LOWER(TRIM($2))
        OR ($3::text IS NOT NULL AND $3 <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($3)))
        OR ($4::text IS NOT NULL AND $4 <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($4)))
        )
      ORDER BY p.created_at DESC
      LIMIT 100
      `,
      [viewerId, fullName, username || null, emailLocal || null]
    );

    const body = { posts: await enrichHomePostsLiveState(dedupeHomePostRows(result.rows)) };
    res.json(body);
    await cacheSetJson(cacheKey, body, 30);
  } catch (error) {
    res.status(500).json({ message: "Failed to load profile posts", error: error.message });
  }
});

router.get("/v1/home/posts/tagged", authRequired, async (req, res) => {
  try {
    await ensureHomePostsTable();
    await ensureLearnUsersTable();
    await ensureHomePostLikesTable();
    await ensureHomePostSavesTable();
    await ensureHomePostResharesTable();
    const viewerId = Number(req.user.userId);
    const result = await query(
      `
      SELECT
        p.id,
        COALESCE(p.user_id, owner.id) AS "userId",
        COALESCE(NULLIF(TRIM(owner.full_name), ''), p.user_name) AS "userName",
        owner.username AS "username",
        p.location,
        p.caption,
        p.likes_count AS "likesCount",
        p.comments_count AS "commentsCount",
        ${HOME_POST_RESHARES_COUNT_SQL},
        ${HOME_POST_RECENT_RESHARERS_SQL},
        p.video_url AS "videoUrl",
        p.hls_url AS "hlsUrl",
      p.playback_url AS "playbackUrl",
        p.image_url AS "imageUrl",
        p.image_urls AS "image_urls",
        p.thumbnail_url AS "thumbnailUrl",
        p.created_at AS "createdAt",
        p.tagged_user_ids AS "tagged_user_ids",
        p.music_label AS "musicLabel",
        p.music_audio_url AS "musicAudioUrl",
        p.creative_meta AS "creativeMeta",
        COALESCE(NULLIF(TRIM(owner.avatar_url), ''), NULLIF(TRIM(nm.avatar_url), '')) AS "authorAvatarUrl",
        EXISTS (
          SELECT 1 FROM home_post_likes hpl
          WHERE hpl.post_id = p.id AND hpl.user_id = $1
        ) AS "viewerHasLiked",
        EXISTS (
          SELECT 1 FROM home_post_saves hps
          WHERE hps.post_id = p.id AND hps.user_id = $1
        ) AS "viewerHasSaved",
        EXISTS (
          SELECT 1 FROM home_post_reshares hpr
          WHERE hpr.post_id = p.id AND hpr.user_id = $1
        ) AS "viewerHasReshared"
      FROM home_posts p
      LEFT JOIN learn_users owner ON owner.id = p.user_id
      LEFT JOIN LATERAL (
        SELECT avatar_url
        FROM learn_users
        WHERE LOWER(TRIM(full_name)) = LOWER(TRIM(p.user_name))
        ORDER BY id ASC
        LIMIT 1
      ) nm ON TRUE
      WHERE p.deleted_at IS NULL
        ${hideEndedEmptyLivePostsClause}
        AND p.tagged_user_ids @> to_jsonb($1::integer)
      ORDER BY p.created_at DESC
      LIMIT 100
      `,
      [viewerId]
    );
    res.json({ posts: result.rows.map(normalizeHomePostRow) });
  } catch (error) {
    res.status(500).json({ message: "Failed to load tagged posts", error: error.message });
  }
});

router.get("/v1/home/posts/saved", authRequired, async (req, res) => {
  try {
    await ensureHomePostSavesTable();
    const viewerId = Number(req.user.userId);
    const result = await query(
      `
      SELECT
        p.id,
        COALESCE(p.user_id, owner.id) AS "userId",
        COALESCE(NULLIF(TRIM(owner.full_name), ''), p.user_name) AS "userName",
        owner.username AS "username",
        p.location,
        p.caption,
        p.likes_count AS "likesCount",
        p.comments_count AS "commentsCount",
        ${HOME_POST_RESHARES_COUNT_SQL},
        ${HOME_POST_RECENT_RESHARERS_SQL},
        p.video_url AS "videoUrl",
        p.hls_url AS "hlsUrl",
      p.playback_url AS "playbackUrl",
        p.image_url AS "imageUrl",
        p.image_urls AS "image_urls",
        p.thumbnail_url AS "thumbnailUrl",
        p.created_at AS "createdAt",
        p.tagged_user_ids AS "tagged_user_ids",
        p.music_label AS "musicLabel",
        p.music_audio_url AS "musicAudioUrl",
        p.creative_meta AS "creativeMeta",
        COALESCE(NULLIF(TRIM(owner.avatar_url), ''), NULLIF(TRIM(nm.avatar_url), '')) AS "authorAvatarUrl",
        EXISTS (
          SELECT 1 FROM home_post_likes hpl
          WHERE hpl.post_id = p.id AND hpl.user_id = $1
        ) AS "viewerHasLiked",
        true AS "viewerHasSaved",
        hps.created_at AS "savedAt"
      FROM home_post_saves hps
      JOIN home_posts p ON p.id = hps.post_id
      LEFT JOIN learn_users owner ON owner.id = p.user_id
      LEFT JOIN LATERAL (
        SELECT avatar_url
        FROM learn_users
        WHERE LOWER(TRIM(full_name)) = LOWER(TRIM(p.user_name))
        ORDER BY id ASC
        LIMIT 1
      ) nm ON TRUE
      WHERE hps.user_id = $1
        AND p.deleted_at IS NULL
        ${hideEndedEmptyLivePostsClause}
      ORDER BY hps.created_at DESC
      LIMIT 100
      `,
      [viewerId]
    );
    res.json({ posts: result.rows.map(normalizeHomePostRow) });
  } catch (error) {
    res.status(500).json({ message: "Failed to load saved posts", error: error.message });
  }
});

router.get("/v1/home/posts/liked", authRequired, async (req, res) => {
  try {
    await ensureHomePostLikesTable();
    await ensureHomePostsTable();
    await ensureLearnUsersTable();
    const viewerId = Number(req.user.userId);
    const result = await query(
      `
      SELECT
        p.id,
        COALESCE(p.user_id, owner.id) AS "userId",
        COALESCE(NULLIF(TRIM(owner.full_name), ''), p.user_name) AS "userName",
        owner.username AS "username",
        p.location,
        p.caption,
        p.likes_count AS "likesCount",
        p.comments_count AS "commentsCount",
        ${HOME_POST_RESHARES_COUNT_SQL},
        ${HOME_POST_RECENT_RESHARERS_SQL},
        p.video_url AS "videoUrl",
        p.hls_url AS "hlsUrl",
      p.playback_url AS "playbackUrl",
        p.image_url AS "imageUrl",
        p.image_urls AS "image_urls",
        p.thumbnail_url AS "thumbnailUrl",
        p.created_at AS "createdAt",
        p.tagged_user_ids AS "tagged_user_ids",
        p.music_label AS "musicLabel",
        p.music_audio_url AS "musicAudioUrl",
        p.creative_meta AS "creativeMeta",
        COALESCE(NULLIF(TRIM(owner.avatar_url), ''), NULLIF(TRIM(nm.avatar_url), '')) AS "authorAvatarUrl",
        true AS "viewerHasLiked",
        EXISTS (
          SELECT 1 FROM home_post_saves hps
          WHERE hps.post_id = p.id AND hps.user_id = $1
        ) AS "viewerHasSaved",
        hpl.created_at AS "likedAt"
      FROM home_post_likes hpl
      JOIN home_posts p ON p.id = hpl.post_id
      LEFT JOIN learn_users owner ON owner.id = p.user_id
      LEFT JOIN LATERAL (
        SELECT avatar_url
        FROM learn_users
        WHERE LOWER(TRIM(full_name)) = LOWER(TRIM(p.user_name))
        ORDER BY id ASC
        LIMIT 1
      ) nm ON TRUE
      WHERE hpl.user_id = $1
      AND p.deleted_at IS NULL
      ${hideEndedEmptyLivePostsClause}
      ${hideDeactivatedPostOwnersClause}
      ORDER BY hpl.created_at DESC
      LIMIT 200
      `,
      [viewerId]
    );
    res.json({ posts: result.rows.map(normalizeHomePostRow) });
  } catch (error) {
    res.status(500).json({ message: "Failed to load liked posts", error: error.message });
  }
});

router.post("/v1/home/posts/:postId/save", authRequired, async (req, res) => {
  try {
    await ensureHomePostSavesTable();
    const postId = Number(req.params.postId);
    const userId = Number(req.user.userId);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const post = await query(`SELECT id FROM home_posts WHERE id = $1 AND deleted_at IS NULL LIMIT 1`, [postId]);
    if (!post.rows[0]) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    await query(
      `
      INSERT INTO home_post_saves (post_id, user_id)
      VALUES ($1, $2)
      ON CONFLICT (post_id, user_id) DO NOTHING
      `,
      [postId, userId]
    );
    await cacheIncr("home:posts:gen");
    res.json({ saved: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to save post", error: error.message });
  }
});

router.post("/v1/home/posts/:postId/unsave", authRequired, async (req, res) => {
  try {
    await ensureHomePostSavesTable();
    const postId = Number(req.params.postId);
    const userId = Number(req.user.userId);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    await query(`DELETE FROM home_post_saves WHERE post_id = $1 AND user_id = $2`, [postId, userId]);
    await cacheIncr("home:posts:gen");
    res.json({ saved: false });
  } catch (error) {
    res.status(500).json({ message: "Failed to unsave post", error: error.message });
  }
});

router.get("/v1/home/posts/reshared", authRequired, async (req, res) => {
  try {
    await ensureHomePostResharesTable();
    const viewerId = Number(req.user.userId);
    const result = await query(
      `
      SELECT
        p.id,
        COALESCE(p.user_id, owner.id) AS "userId",
        COALESCE(NULLIF(TRIM(owner.full_name), ''), p.user_name) AS "userName",
        owner.username AS "username",
        p.location,
        p.caption,
        p.likes_count AS "likesCount",
        p.comments_count AS "commentsCount",
        ${HOME_POST_RESHARES_COUNT_SQL},
        ${HOME_POST_RECENT_RESHARERS_SQL},
        p.video_url AS "videoUrl",
        p.hls_url AS "hlsUrl",
      p.playback_url AS "playbackUrl",
        p.image_url AS "imageUrl",
        p.image_urls AS "image_urls",
        p.thumbnail_url AS "thumbnailUrl",
        p.created_at AS "createdAt",
        p.tagged_user_ids AS "tagged_user_ids",
        p.music_label AS "musicLabel",
        p.music_audio_url AS "musicAudioUrl",
        p.creative_meta AS "creativeMeta",
        COALESCE(NULLIF(TRIM(owner.avatar_url), ''), NULLIF(TRIM(nm.avatar_url), '')) AS "authorAvatarUrl",
        EXISTS (
          SELECT 1 FROM home_post_likes hpl
          WHERE hpl.post_id = p.id AND hpl.user_id = $1
        ) AS "viewerHasLiked",
        EXISTS (
          SELECT 1 FROM home_post_saves hps
          WHERE hps.post_id = p.id AND hps.user_id = $1
        ) AS "viewerHasSaved",
        true AS "viewerHasReshared",
        hpr.quote_caption AS "reshareQuoteCaption",
        hpr.created_at AS "resharedAt"
      FROM home_post_reshares hpr
      JOIN home_posts p ON p.id = hpr.post_id
      LEFT JOIN learn_users owner ON owner.id = p.user_id
      LEFT JOIN LATERAL (
        SELECT avatar_url
        FROM learn_users
        WHERE LOWER(TRIM(full_name)) = LOWER(TRIM(p.user_name))
        ORDER BY id ASC
        LIMIT 1
      ) nm ON TRUE
      WHERE hpr.user_id = $1
      ORDER BY hpr.created_at DESC
      LIMIT 100
      `,
      [viewerId]
    );
    res.json({ posts: result.rows.map(normalizeHomePostRow) });
  } catch (error) {
    res.status(500).json({ message: "Failed to load reshared posts", error: error.message });
  }
});

router.post("/v1/home/posts/:postId/reshare", authRequired, async (req, res) => {
  try {
    await ensureHomePostResharesTable();
    const postId = Number(req.params.postId);
    const userId = Number(req.user.userId);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const post = await query(`SELECT id FROM home_posts WHERE id = $1 LIMIT 1`, [postId]);
    if (!post.rows[0]) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    const quoteRaw = req.body && typeof req.body.quoteCaption === "string" ? req.body.quoteCaption.trim() : "";
    const quoteCaption = quoteRaw ? quoteRaw.slice(0, 2200) : null;
    await query(
      `
      INSERT INTO home_post_reshares (post_id, user_id, quote_caption)
      VALUES ($1, $2, $3)
      ON CONFLICT (post_id, user_id) DO UPDATE SET
        quote_caption = EXCLUDED.quote_caption,
        created_at = NOW()
      `,
      [postId, userId, quoteCaption]
    );
    await cacheIncr("home:posts:gen");
    const [resharesCount, recentResharers] = await Promise.all([
      getHomePostResharesCount(postId),
      getHomePostRecentResharers(postId, 4)
    ]);
    res.json({ reshared: true, quoteCaption, resharesCount, recentResharers });
  } catch (error) {
    res.status(500).json({ message: "Failed to reshare post", error: error.message });
  }
});

router.post("/v1/home/posts/:postId/unreshare", authRequired, async (req, res) => {
  try {
    await ensureHomePostResharesTable();
    const postId = Number(req.params.postId);
    const userId = Number(req.user.userId);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    await query(`DELETE FROM home_post_reshares WHERE post_id = $1 AND user_id = $2`, [postId, userId]);
    await cacheIncr("home:posts:gen");
    const [resharesCount, recentResharers] = await Promise.all([
      getHomePostResharesCount(postId),
      getHomePostRecentResharers(postId, 4)
    ]);
    res.json({ reshared: false, resharesCount, recentResharers });
  } catch (error) {
    res.status(500).json({ message: "Failed to unreshare post", error: error.message });
  }
});

router.get("/v1/home/posts/repost-feed", authRequired, async (req, res) => {
  try {
    await ensureHomePostResharesTable();
    await ensureSocialFollowsTable();
    await ensureSocialBlocksTable();
    await ensureHomePostsTable();
    await ensureLearnUsersTable();
    await ensureHomePostLikesTable();
    await ensureHomePostSavesTable();
    const viewerId = Number(req.user.userId);
    const limitRaw = Number(req.query.limit);
    const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 24, 1), 48);
    const result = await query(
      `
      SELECT
        p.id,
        COALESCE(p.user_id, owner.id) AS "userId",
        COALESCE(NULLIF(TRIM(owner.full_name), ''), p.user_name) AS "userName",
        owner.username AS "username",
        p.location,
        p.caption,
        p.likes_count AS "likesCount",
        p.comments_count AS "commentsCount",
        ${HOME_POST_RESHARES_COUNT_SQL},
        ${HOME_POST_RECENT_RESHARERS_SQL},
        p.video_url AS "videoUrl",
        p.hls_url AS "hlsUrl",
      p.playback_url AS "playbackUrl",
        p.image_url AS "imageUrl",
        p.image_urls AS "image_urls",
        p.thumbnail_url AS "thumbnailUrl",
        p.created_at AS "createdAt",
        p.tagged_user_ids AS "tagged_user_ids",
        p.music_label AS "musicLabel",
        p.music_audio_url AS "musicAudioUrl",
        p.creative_meta AS "creativeMeta",
        COALESCE(NULLIF(TRIM(owner.avatar_url), ''), NULLIF(TRIM(nm.avatar_url), '')) AS "authorAvatarUrl",
        EXISTS (
          SELECT 1 FROM home_post_likes hpl
          WHERE hpl.post_id = p.id AND hpl.user_id = $1
        ) AS "viewerHasLiked",
        EXISTS (
          SELECT 1 FROM home_post_saves hps
          WHERE hps.post_id = p.id AND hps.user_id = $1
        ) AS "viewerHasSaved",
        EXISTS (
          SELECT 1 FROM home_post_reshares hpr_self
          WHERE hpr_self.post_id = p.id AND hpr_self.user_id = $1
        ) AS "viewerHasReshared",
        hpr.created_at AS "repostedAt",
        hpr.quote_caption AS "repostQuoteCaption",
        hpr.user_id AS "repostByUserId",
        COALESCE(NULLIF(TRIM(reposter.full_name), ''), 'User') AS "repostByUserName",
        reposter.avatar_url AS "repostByAvatarUrl"
      FROM home_post_reshares hpr
      JOIN home_posts p ON p.id = hpr.post_id
      JOIN learn_users reposter ON reposter.id = hpr.user_id
      LEFT JOIN learn_users owner ON owner.id = p.user_id
      LEFT JOIN LATERAL (
        SELECT avatar_url
        FROM learn_users
        WHERE LOWER(TRIM(full_name)) = LOWER(TRIM(p.user_name))
        ORDER BY id ASC
        LIMIT 1
      ) nm ON TRUE
      WHERE EXISTS (
        SELECT 1 FROM social_follows sf
        WHERE sf.follower_id = $1
          AND sf.following_id = hpr.user_id
          AND sf.status = 'accepted'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM social_blocks sb
        WHERE (sb.blocker_id = $1 OR sb.blocked_id = $1)
          AND (
            (sb.blocker_id = $1 AND sb.blocked_id = hpr.user_id)
            OR (sb.blocked_id = $1 AND sb.blocker_id = hpr.user_id)
            OR (
              COALESCE(p.user_id, owner.id) IS NOT NULL
              AND (
                (sb.blocker_id = $1 AND sb.blocked_id = COALESCE(p.user_id, owner.id))
                OR (sb.blocked_id = $1 AND sb.blocker_id = COALESCE(p.user_id, owner.id))
              )
            )
          )
      )
      AND p.deleted_at IS NULL
      ${hidePrivateAccountPostsClause}
      ORDER BY hpr.created_at DESC
      LIMIT $2
      `,
      [viewerId, limit]
    );
    res.json({ posts: await redactPrivateAccountPostsForViewer(result.rows.map(normalizeHomePostRow), viewerId) });
  } catch (error) {
    res.status(500).json({ message: "Failed to load repost feed", error: error.message });
  }
});

router.get("/v1/home/posts/user/:userId", authOptional, async (req, res) => {
  try {
    await backfillHomePostUserIds();
    await ensureHomePostsTable();
    await ensureLearnUsersTable();
    await ensureSocialFollowsTable();
    await ensureSocialBlocksTable();
    await ensureHomePostLikesTable();
    await ensureHomePostSavesTable();
    await ensureHomePostResharesTable();

    const targetUserId = Number(req.params.userId);
    if (!Number.isFinite(targetUserId) || targetUserId <= 0) {
      res.status(400).json({ message: "Valid userId is required" });
      return;
    }

    const viewerIdRaw = req.user && req.user.userId != null ? Number(req.user.userId) : null;
    const viewerId = Number.isFinite(viewerIdRaw) ? viewerIdRaw : null;

    const userRes = await query(
      `SELECT full_name, username, email, COALESCE(account_status, 'active') AS status FROM learn_users WHERE id = $1 LIMIT 1`,
      [targetUserId]
    );
    if (!userRes.rows.length) {
      res.json({ posts: [] });
      return;
    }
    if (
      String(userRes.rows[0]?.status || "active").toLowerCase() === "deactivated" &&
      viewerId !== targetUserId
    ) {
      res.json({ posts: [] });
      return;
    }

    if (viewerId != null && viewerId !== targetUserId) {
      const blockRes = await query(
        `
        SELECT 1
        FROM social_blocks
        WHERE (blocker_id = $1 AND blocked_id = $2)
           OR (blocker_id = $2 AND blocked_id = $1)
        LIMIT 1
        `,
        [viewerId, targetUserId]
      );
      if (blockRes.rows[0]) {
        const postCounts = await countHomePostsForUser(targetUserId);
        res.json({ posts: [], restricted: true, postsCount: postCounts.postsCount, reelsCount: postCounts.reelsCount });
        return;
      }
    }

    const privacyRes = await query(
      `SELECT COALESCE(is_private, false) AS "isPrivate" FROM learn_users WHERE id = $1 LIMIT 1`,
      [targetUserId]
    );
    const targetIsPrivate = Boolean(privacyRes.rows[0]?.isPrivate);
    if (targetIsPrivate && viewerId !== targetUserId) {
      const postCounts = await countHomePostsForUser(targetUserId);
      if (viewerId == null) {
        res.json({ posts: [], restricted: true, postsCount: postCounts.postsCount, reelsCount: postCounts.reelsCount });
        return;
      }
      const followRes = await query(
        `
        SELECT 1
        FROM social_follows
        WHERE follower_id = $1 AND following_id = $2 AND status = 'accepted'
        LIMIT 1
        `,
        [viewerId, targetUserId]
      );
      if (!followRes.rows[0]) {
        res.json({ posts: [], restricted: true, postsCount: postCounts.postsCount, reelsCount: postCounts.reelsCount });
        return;
      }
    }

    const fullName = String(userRes.rows[0]?.full_name || "").trim();
    const username = String(userRes.rows[0]?.username || "").trim();
    const emailLocal = String(userRes.rows[0]?.email || "")
      .split("@")[0]
      .trim();
    const userNameParam = String(req.query.userName || "").trim();

    const result = await query(
      `
      SELECT
        p.id,
        COALESCE(p.user_id, owner.id) AS "userId",
        COALESCE(NULLIF(TRIM(owner.full_name), ''), p.user_name) AS "userName",
        owner.username AS "username",
        p.location,
        p.caption,
        (SELECT COUNT(*)::int FROM home_post_likes hpl_count WHERE hpl_count.post_id = p.id) AS "likesCount",
        p.comments_count AS "commentsCount",
        ${HOME_POST_RESHARES_COUNT_SQL},
        ${HOME_POST_RECENT_RESHARERS_SQL},
        p.video_url AS "videoUrl",
        p.hls_url AS "hlsUrl",
      p.playback_url AS "playbackUrl",
        p.image_url AS "imageUrl",
        p.image_urls AS "image_urls",
        p.thumbnail_url AS "thumbnailUrl",
        p.created_at AS "createdAt",
        p.tagged_user_ids AS "tagged_user_ids",
        p.music_label AS "musicLabel",
        p.music_audio_url AS "musicAudioUrl",
        p.creative_meta AS "creativeMeta",
        p.live_status AS "liveStatus",
        p.live_ended_at AS "liveEndedAt",
        COALESCE(NULLIF(TRIM(owner.avatar_url), ''), NULLIF(TRIM(nm.avatar_url), '')) AS "authorAvatarUrl",
        CASE
          WHEN $1::integer IS NULL THEN false
          ELSE EXISTS (
            SELECT 1 FROM home_post_likes hpl
            WHERE hpl.post_id = p.id AND hpl.user_id = $1::integer
          )
        END AS "viewerHasLiked",
        CASE
          WHEN $1::integer IS NULL THEN false
          ELSE EXISTS (
            SELECT 1 FROM home_post_saves hps
            WHERE hps.post_id = p.id AND hps.user_id = $1::integer
          )
        END AS "viewerHasSaved",
        CASE
          WHEN $1::integer IS NULL THEN false
          ELSE EXISTS (
            SELECT 1 FROM home_post_reshares hpr
            WHERE hpr.post_id = p.id AND hpr.user_id = $1::integer
          )
        END AS "viewerHasReshared"
      FROM home_posts p
      LEFT JOIN learn_users owner ON owner.id = p.user_id
      LEFT JOIN LATERAL (
        SELECT avatar_url
        FROM learn_users
        WHERE LOWER(TRIM(full_name)) = LOWER(TRIM(p.user_name))
        ORDER BY id ASC
        LIMIT 1
      ) nm ON TRUE
      WHERE
        p.deleted_at IS NULL
        ${hideEndedEmptyLivePostsClause}
        AND (
          p.user_id = $2
          OR LOWER(TRIM(p.user_name)) = LOWER(TRIM($3))
          OR LOWER(TRIM(SPLIT_PART(p.user_name, ' ', 1))) = LOWER(TRIM(SPLIT_PART($3, ' ', 1)))
          OR ($4::text IS NOT NULL AND $4 <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($4)))
          OR ($5::text IS NOT NULL AND $5 <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($5)))
          OR ($6::text IS NOT NULL AND $6 <> '' AND LOWER(TRIM(p.user_name)) = LOWER(TRIM($6)))
        )
      ORDER BY p.created_at DESC
      LIMIT 100
      `,
      [viewerId, targetUserId, fullName, username || null, emailLocal || null, userNameParam || null]
    );

    const body = { posts: await enrichHomePostsLiveState(dedupeHomePostRows(result.rows)) };
    res.json(body);
  } catch (error) {
    res.status(500).json({ message: "Failed to load user posts", error: error.message });
  }
});

router.get("/v1/home/posts/:postId", authOptional, async (req, res) => {
  try {
    await ensureHomePostsTable();
    await ensureLearnUsersTable();
    await ensureSocialFollowsTable();
    await ensureSocialBlocksTable();
    await ensureHomePostLikesTable();
    await ensureHomePostSavesTable();
    await ensureHomePostResharesTable();
    const postId = Number(req.params.postId);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const viewerId = req.user?.userId ? Number(req.user.userId) : null;
    const result = await query(
      `
      SELECT
        p.id,
        COALESCE(p.user_id, u.id) AS "userId",
        COALESCE(NULLIF(TRIM(owner.full_name), ''), p.user_name) AS "userName",
        owner.username AS "username",
        p.location,
        p.caption,
        (SELECT COUNT(*)::int FROM home_post_likes hpl_count WHERE hpl_count.post_id = p.id) AS "likesCount",
        p.comments_count AS "commentsCount",
        ${HOME_POST_RESHARES_COUNT_SQL},
        ${HOME_POST_RECENT_RESHARERS_SQL},
        p.video_url AS "videoUrl",
        p.hls_url AS "hlsUrl",
      p.playback_url AS "playbackUrl",
        p.image_url AS "imageUrl",
        p.image_urls AS "image_urls",
        p.thumbnail_url AS "thumbnailUrl",
        p.created_at AS "createdAt",
        p.tagged_user_ids AS "tagged_user_ids",
        p.music_label AS "musicLabel",
        p.music_audio_url AS "musicAudioUrl",
        p.creative_meta AS "creativeMeta",
        p.live_status AS "liveStatus",
        p.live_ended_at AS "liveEndedAt",
        COALESCE(NULLIF(TRIM(owner.avatar_url), ''), NULLIF(TRIM(u.avatar_url), '')) AS "authorAvatarUrl",
        CASE
          WHEN $1::integer IS NULL THEN false
          ELSE EXISTS (
            SELECT 1 FROM home_post_likes hpl
            WHERE hpl.post_id = p.id AND hpl.user_id = $1::integer
          )
        END AS "viewerHasLiked",
        CASE
          WHEN $1::integer IS NULL THEN false
          ELSE EXISTS (
            SELECT 1 FROM home_post_saves hps
            WHERE hps.post_id = p.id AND hps.user_id = $1::integer
          )
        END AS "viewerHasSaved",
        CASE
          WHEN $1::integer IS NULL THEN false
          ELSE EXISTS (
            SELECT 1 FROM home_post_reshares hpr
            WHERE hpr.post_id = p.id AND hpr.user_id = $1::integer
          )
        END AS "viewerHasReshared"
      FROM home_posts p
      LEFT JOIN learn_users owner ON owner.id = p.user_id
      LEFT JOIN LATERAL (
        SELECT id, avatar_url, COALESCE(is_private, false) AS is_private
        FROM learn_users
        WHERE
          LOWER(TRIM(full_name)) = LOWER(TRIM(p.user_name))
          OR LOWER(TRIM(SPLIT_PART(full_name, ' ', 1))) = LOWER(TRIM(p.user_name))
          OR LOWER(TRIM(full_name)) LIKE LOWER(TRIM(p.user_name)) || ' %'
          OR (
            username IS NOT NULL AND TRIM(username) <> ''
            AND LOWER(TRIM(REGEXP_REPLACE(username, '^@+', '', 'g')))
              = LOWER(TRIM(REGEXP_REPLACE(COALESCE(p.user_name, ''), '^@+', '', 'g')))
          )
          OR (
            email IS NOT NULL AND TRIM(email) <> ''
            AND LOWER(TRIM(SPLIT_PART(email, '@', 1))) = LOWER(TRIM(p.user_name))
          )
        ORDER BY
          CASE
            WHEN LOWER(TRIM(full_name)) = LOWER(TRIM(p.user_name)) THEN 0
            WHEN username IS NOT NULL AND LOWER(TRIM(REGEXP_REPLACE(username, '^@+', '', 'g')))
              = LOWER(TRIM(REGEXP_REPLACE(COALESCE(p.user_name, ''), '^@+', '', 'g'))) THEN 1
            WHEN LOWER(TRIM(SPLIT_PART(full_name, ' ', 1))) = LOWER(TRIM(p.user_name)) THEN 2
            ELSE 3
          END,
          id ASC
        LIMIT 1
      ) u ON TRUE
      WHERE p.id = $2
      AND p.deleted_at IS NULL
      ${hideDeactivatedPostOwnersClause}
      ${hidePrivateAccountPostsClause}
      ${hideBlockedUsersPostsClause}
      LIMIT 1
      `,
      [viewerId, postId]
    );
    if (!result.rows[0]) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    const posts = await enrichHomePostsLiveState(dedupeHomePostRows(result.rows));
    if (!posts[0]) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    res.json({ post: posts[0] });
  } catch (error) {
    res.status(500).json({ message: "Failed to load post", error: error.message });
  }
});

router.get("/v1/home/posts/:postId/likes", async (req, res) => {
  try {
    await ensureHomePostLikesTable();
    const postId = Number(req.params.postId);
    if (!Number.isFinite(postId)) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const result = await query(
      `
      SELECT
        lu.id AS "userId",
        lu.full_name AS "fullName",
        lu.username,
        lu.avatar_url AS "avatarUrl",
        hpl.created_at AS "createdAt"
      FROM home_post_likes hpl
      JOIN learn_users lu ON lu.id = hpl.user_id
      WHERE hpl.post_id = $1
      ORDER BY hpl.created_at DESC
      LIMIT 200
      `,
      [postId]
    );
    res.json({ likers: result.rows });
  } catch (error) {
    res.status(500).json({ message: "Failed to load post likes", error: error.message });
  }
});

router.post("/v1/home/posts/:postId/like", authRequired, async (req, res) => {
  try {
    await ensureHomePostLikesTable();
    await ensureSocialNotificationsTable();
    const postId = Number(req.params.postId);
    if (!Number.isFinite(postId)) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const actorUserId = Number(req.user.userId);
    const postRes = await query(
      `SELECT id, user_id, user_name, likes_count, video_url FROM home_posts WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [postId]
    );
    if (!postRes.rows[0]) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    const post = postRes.rows[0];
    const insertLike = await query(
      `INSERT INTO home_post_likes (post_id, user_id) VALUES ($1, $2) ON CONFLICT (post_id, user_id) DO NOTHING RETURNING post_id`,
      [postId, actorUserId]
    );
    if (!insertLike.rows[0]) {
      const cur = await query(`SELECT likes_count AS "likesCount" FROM home_posts WHERE id = $1 AND deleted_at IS NULL`, [postId]);
      const liked = await query(`SELECT 1 FROM home_post_likes WHERE post_id = $1 AND user_id = $2`, [postId, actorUserId]);
      res.json({
        liked: !!liked.rows[0],
        likesCount: Number(cur.rows[0]?.likesCount || 0)
      });
      return;
    }
    const updated = await query(
      `UPDATE home_posts SET likes_count = likes_count + 1 WHERE id = $1 RETURNING likes_count AS "likesCount"`,
      [postId]
    );
    const authorUserId = await resolveHomePostAuthorUserId(post);
    if (authorUserId && authorUserId !== actorUserId) {
      await upsertPostLikeNotification(authorUserId, actorUserId, postId);
      fireSocialPush({
        userId: authorUserId,
        type: "post_like",
        actorName: await actorDisplayName(actorUserId),
        postId
      });
    }
    await cacheIncr("home:posts:gen");
    res.json({ liked: true, likesCount: Number(updated.rows[0]?.likesCount || 0) });
  } catch (error) {
    res.status(500).json({ message: "Failed to like post", error: error.message });
  }
});

router.post("/v1/home/posts/:postId/unlike", authRequired, async (req, res) => {
  try {
    await ensureHomePostLikesTable();
    const postId = Number(req.params.postId);
    if (!Number.isFinite(postId)) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const actorUserId = Number(req.user.userId);
    const postRes = await query(
      `SELECT id, user_id, user_name FROM home_posts WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [postId]
    );
    const del = await query(`DELETE FROM home_post_likes WHERE post_id = $1 AND user_id = $2 RETURNING post_id`, [
      postId,
      actorUserId
    ]);
    if (del.rows[0]) {
      await query(`UPDATE home_posts SET likes_count = GREATEST(likes_count - 1, 0) WHERE id = $1`, [postId]);
      const post = postRes.rows[0];
      if (post) {
        const authorUserId = await resolveHomePostAuthorUserId(post);
        if (authorUserId) {
          await removePostLikeNotification(authorUserId, actorUserId, postId);
        }
      }
    }
    const cur = await query(`SELECT likes_count AS "likesCount" FROM home_posts WHERE id = $1 AND deleted_at IS NULL`, [postId]);
    await cacheIncr("home:posts:gen");
    res.json({ liked: false, likesCount: Number(cur.rows[0]?.likesCount || 0) });
  } catch (error) {
    res.status(500).json({ message: "Failed to unlike post", error: error.message });
  }
});

router.get("/v1/home/posts/:postId/comments", async (req, res) => {
  try {
    await ensureHomePostCommentsTable();
    const postId = Number(req.params.postId);
    if (!Number.isFinite(postId)) {
      res.status(400).json({ message: "Valid postId is required" });
      return;
    }
    const postCheck = await query(`SELECT id FROM home_posts WHERE id = $1 AND deleted_at IS NULL LIMIT 1`, [postId]);
    if (!postCheck.rows[0]) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    const result = await query(
      `
      SELECT
        c.id::text AS id,
        c.body AS text,
        u.full_name AS "user",
        c.user_id AS "userId",
        NULLIF(TRIM(u.avatar_url), '') AS "avatarUrl",
        c.created_at AS "createdAt",
        c.parent_comment_id AS "parentCommentId"
      FROM home_post_comments c
      JOIN learn_users u ON u.id = c.user_id
      WHERE c.post_id = $1
      ORDER BY c.created_at DESC
      `,
      [postId]
    );
    res.json({
      comments: result.rows.map((row) => ({
        id: String(row.id),
        user: row.user,
        text: row.text,
        likes: 0,
        userId: row.userId != null ? Number(row.userId) : undefined,
        avatarUrl: row.avatarUrl || undefined,
        createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : undefined,
        parentCommentId: row.parentCommentId != null ? String(row.parentCommentId) : undefined
      }))
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to load comments", error: error.message });
  }
});

router.post("/v1/home/posts/:postId/comments", authRequired, async (req, res) => {
  try {
    await ensureHomePostCommentsTable();
    await ensureSocialNotificationsTable();
    const postId = Number(req.params.postId);
    const body = String((req.body || {}).text || "").trim();
    if (!Number.isFinite(postId) || !body) {
      res.status(400).json({ message: "Valid postId and text are required" });
      return;
    }
    const actorUserId = Number(req.user.userId);
    const parentRaw = (req.body || {}).parentCommentId;
    const parentCommentPk =
      parentRaw != null && parentRaw !== "" && Number.isFinite(Number(parentRaw)) && Number(parentRaw) > 0
        ? Number(parentRaw)
        : null;

    const postRes = await query(`SELECT id, user_id, user_name FROM home_posts WHERE id = $1 AND deleted_at IS NULL LIMIT 1`, [postId]);
    if (!postRes.rows[0]) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    const post = postRes.rows[0];

    if (parentCommentPk) {
      const parentRow = await query(
        `SELECT id, post_id, user_id FROM home_post_comments WHERE id = $1 LIMIT 1`,
        [parentCommentPk]
      );
      if (!parentRow.rows[0] || Number(parentRow.rows[0].post_id) !== postId) {
        res.status(400).json({ message: "Invalid parent comment for this post" });
        return;
      }
    }

    const excerpt = body.length > 160 ? `${body.slice(0, 157)}...` : body;
    const ins = await query(
      `
      INSERT INTO home_post_comments (post_id, user_id, body, parent_comment_id)
      VALUES ($1, $2, $3, $4)
      RETURNING id, body, created_at AS "createdAt", parent_comment_id AS "parentCommentId"
      `,
      [postId, actorUserId, body, parentCommentPk]
    );
    await query(`UPDATE home_posts SET comments_count = comments_count + 1 WHERE id = $1`, [postId]);

    const authorUserId = await resolveHomePostAuthorUserId(post);
    let parentCommentAuthorId = null;
    if (parentCommentPk) {
      const pu = await query(`SELECT user_id FROM home_post_comments WHERE id = $1 LIMIT 1`, [parentCommentPk]);
      parentCommentAuthorId = pu.rows[0] != null ? Number(pu.rows[0].user_id) : null;
    }

    if (parentCommentAuthorId && parentCommentAuthorId !== actorUserId) {
      await query(
        `INSERT INTO social_notifications (user_id, actor_id, follow_id, type, is_read, post_id, comment_excerpt)
         VALUES ($1, $2, NULL, 'comment_reply', false, $3, $4)`,
        [parentCommentAuthorId, actorUserId, postId, excerpt]
      );
      fireSocialPush({
        userId: parentCommentAuthorId,
        type: "comment_reply",
        actorName: await actorDisplayName(actorUserId),
        postId,
        commentExcerpt: excerpt
      });
    }

    if (authorUserId && authorUserId !== actorUserId) {
      const skipPostOwnerNotif =
        parentCommentPk && parentCommentAuthorId != null && authorUserId === parentCommentAuthorId;
      if (!skipPostOwnerNotif) {
        await query(
          `INSERT INTO social_notifications (user_id, actor_id, follow_id, type, is_read, post_id, comment_excerpt)
           VALUES ($1, $2, NULL, 'post_comment', false, $3, $4)`,
          [authorUserId, actorUserId, postId, excerpt]
        );
        fireSocialPush({
          userId: authorUserId,
          type: "post_comment",
          actorName: await actorDisplayName(actorUserId),
          postId,
          commentExcerpt: excerpt
        });
      }
    }

    const actor = await query(
      `SELECT full_name AS "fullName", NULLIF(TRIM(avatar_url), '') AS "avatarUrl" FROM learn_users WHERE id = $1`,
      [actorUserId]
    );
    const row = ins.rows[0];
    const cc = await query(`SELECT comments_count AS "commentsCount" FROM home_posts WHERE id = $1 AND deleted_at IS NULL`, [postId]);
    res.status(201).json({
      comment: {
        id: String(row.id),
        user: actor.rows[0]?.fullName || "Member",
        text: row.body,
        likes: 0,
        userId: actorUserId,
        createdAt: row.createdAt,
        avatarUrl: actor.rows[0]?.avatarUrl || undefined,
        parentCommentId: row.parentCommentId != null ? String(row.parentCommentId) : undefined
      },
      commentsCount: Number(cc.rows[0]?.commentsCount ?? 0)
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to add comment", error: error.message });
  }
});

router.delete("/v1/home/posts/:postId/comments/:commentId", authRequired, async (req, res) => {
  try {
    await ensureHomePostCommentsTable();
    const postId = Number(req.params.postId);
    const commentId = Number(req.params.commentId);
    const actorUserId = Number(req.user.userId);
    if (!Number.isFinite(postId) || !Number.isFinite(commentId) || commentId <= 0) {
      res.status(400).json({ message: "Valid postId and commentId are required" });
      return;
    }

    const existing = await query(
      `SELECT id, user_id FROM home_post_comments WHERE id = $1 AND post_id = $2 LIMIT 1`,
      [commentId, postId]
    );
    if (!existing.rows[0]) {
      res.status(404).json({ message: "Comment not found" });
      return;
    }
    if (Number(existing.rows[0].user_id) !== actorUserId) {
      res.status(403).json({ message: "You can only delete your own comments" });
      return;
    }

    await query(`DELETE FROM home_post_comments WHERE id = $1 AND post_id = $2`, [commentId, postId]);
    const countRes = await query(`SELECT COUNT(*)::int AS c FROM home_post_comments WHERE post_id = $1`, [postId]);
    const commentsCount = Number(countRes.rows[0]?.c ?? 0);
    await query(`UPDATE home_posts SET comments_count = $1 WHERE id = $2`, [commentsCount, postId]);

    res.json({ ok: true, commentsCount });
  } catch (error) {
    res.status(500).json({ message: "Failed to delete comment", error: error.message });
  }
});

router.get("/v1/media/config", async (_req, res) => {
  if (!isMediaStorageConfigured()) {
    res.status(503).json({
      provider: null,
      ok: false,
      configured: false,
      message:
        "Media storage is not configured. Set AWS S3 (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION, AWS_S3_BUCKET) or Supabase Storage vars."
    });
    return;
  }
  try {
    const health = await checkMediaStorageHealth();
    res.json(health);
  } catch (error) {
    res.json({
      provider: null,
      ok: false,
      configured: true,
      message: error.message || "Media storage check failed"
    });
  }
});

router.post("/v1/media/upload-url", authOptional, async (req, res) => {
  try {
    if (getMediaStorageProvider() !== "s3") {
      res.status(409).json({
        message: "Direct S3 upload is only available when AWS S3 is configured",
        fallback: "proxy"
      });
      return;
    }
    const filename = String(req.body?.filename || req.body?.originalName || "");
    const mimeTypeRaw = String(req.body?.mimeType || req.body?.contentType || "");
    const byteSize = Number(req.body?.byteSize || req.body?.size || 0);
    const meta = resolveUploadMediaMeta(mimeTypeRaw, filename);
    if (!meta.isVideo) {
      res.status(400).json({
        message: "Direct upload is only for videos",
        fallback: "proxy"
      });
      return;
    }
    if (byteSize > MAX_MEDIA_UPLOAD_BYTES) {
      res.status(400).json({
        message: "File is over the 100MB upload limit. Trim the video or export a smaller MP4."
      });
      return;
    }
    if (byteSize > 0 && byteSize < 80 * 1024) {
      res.status(400).json({
        message: "Video file looks incomplete or corrupted. Please try again.",
        error: `Video too small (${byteSize} bytes)`
      });
      return;
    }
    const objectPath = buildMediaObjectPath(meta.folder, meta.ext);
    const signed = await createPresignedPutUrl({
      objectPath,
      mimeType: meta.mimeType
    });
    res.json({
      ...signed,
      provider: "s3",
      mimeType: meta.mimeType
    });
  } catch (error) {
    const msg = String(error?.message || error || "");
    res.status(500).json({
      message: "Could not create upload URL",
      error: msg,
      fallback: "proxy",
      hint: /AWS|S3|bucket/i.test(msg)
        ? "Check AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION, AWS_S3_BUCKET and IAM s3:PutObject permission."
        : undefined
    });
  }
});

router.post("/v1/media/upload-complete", authOptional, async (req, res) => {
  try {
    if (getMediaStorageProvider() !== "s3") {
      res.status(409).json({ message: "Direct S3 upload is only available when AWS S3 is configured" });
      return;
    }
    const objectPath = String(req.body?.path || "").replace(/^\/+/, "");
    if (!isDirectVideoObjectPath(objectPath)) {
      res.status(400).json({ message: "Invalid object path" });
      return;
    }
    let head;
    try {
      head = await headS3Object(objectPath);
    } catch (error) {
      const msg = String(error?.message || error || "");
      res.status(404).json({
        message: "Upload was not found in storage. Try again.",
        error: msg
      });
      return;
    }
    if (head.contentLength < 80 * 1024) {
      res.status(400).json({
        message: "Video file looks incomplete or corrupted. Please try again.",
        error: `Video too small (${head.contentLength} bytes)`
      });
      return;
    }
    if (head.contentLength > MAX_MEDIA_UPLOAD_BYTES) {
      res.status(400).json({
        message: "File is over the 100MB upload limit. Trim the video or export a smaller MP4."
      });
      return;
    }
    const url = buildS3PublicUrl(objectPath);
    const hlsPending = Boolean(isHlsTranscodeConfigured());
    if (hlsPending) {
      void enqueueHlsForUploadedVideo(objectPath, url);
    }
    res.json({
      url,
      path: objectPath,
      provider: "s3",
      hlsPending
    });
  } catch (error) {
    res.status(500).json({
      message: "Could not finalize upload",
      error: String(error?.message || error || "")
    });
  }
});

router.post("/v1/media/upload", authOptional, (req, res) => {
  uploadMediaMemory.single("file")(req, res, async (err) => {
    if (err) {
      const errMsg = String(err.message || "");
      res.status(400).json({
        message: errMsg || "Invalid upload request",
        error: errMsg,
        hint: /file too large|limit/i.test(errMsg)
          ? "File is over the 100MB upload limit. Trim the video or export a smaller MP4."
          : undefined
      });
      return;
    }
    if (!req.file) {
      res.status(400).json({ message: "file is required" });
      return;
    }
    if (!isMediaStorageConfigured()) {
      res.status(503).json({
        message:
          "Media storage is not configured. Set AWS S3 or Supabase Storage env vars on the server."
      });
      return;
    }

    try {
      const originalName = String(req.file.originalname || "");
      const meta = resolveUploadMediaMeta(req.file.mimetype, originalName);
      const { mimeType, isVideo, folder, ext } = meta;
      // Reject incomplete MP4s (compressor sometimes writes only the 28-byte ftyp box).
      if (isVideo && req.file.buffer && req.file.buffer.length < 80 * 1024) {
        res.status(400).json({
          message: "Video file looks incomplete or corrupted. Please try again.",
          error: `Video too small (${req.file.buffer.length} bytes)`,
          hint: "Re-record or re-select the clip. If this keeps happening, restart the app."
        });
        return;
      }
      const objectPath = buildMediaObjectPath(folder, ext);
      const uploaded = await uploadMediaBuffer({
        buffer: req.file.buffer,
        mimeType,
        objectPath
      });
      const payload = { url: uploaded.url, provider: uploaded.provider, path: uploaded.path };
      if (isVideo && uploaded.provider === "s3" && isHlsTranscodeConfigured()) {
        payload.hlsPending = true;
        void enqueueHlsForUploadedVideo(uploaded.path || objectPath, uploaded.url);
      }
      res.status(201).json(payload);
    } catch (error) {
      const msg = String(error.message || "");
      res.status(500).json({
        message: "Media upload failed",
        error: msg,
        hint: /AWS|S3|bucket/i.test(msg)
          ? "Check AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION, AWS_S3_BUCKET and IAM s3:PutObject permission."
          : /bucket/i.test(msg)
            ? 'Create a public Storage bucket named "media" in Supabase.'
            : /jwt|api key|invalid/i.test(msg)
              ? "Use the legacy service_role key (eyJ...), not sb_publishable_."
              : /SUPABASE_URL|project url|pooler|https:\/\//i.test(msg)
                ? "Fix SUPABASE_URL on Render: use Project Settings → API → Project URL (https://xxxx.supabase.co)."
                : /Invalid path specified/i.test(msg)
                  ? "SUPABASE_URL on Render is wrong. Use https://YOUR-REF.supabase.co only — not the database URL or /storage/v1 path."
                  : /maximum allowed size|payload too large|entity too large/i.test(msg)
                    ? "File is over the upload size limit. Trim the video or export a shorter/smaller MP4."
                    : undefined
      });
    }
  });
});

router.post("/v1/uploads/video", (req, res) => {
  uploadVideo.single("video")(req, res, (err) => {
    if (err) {
      res.status(400).json({ message: err.message || "Invalid upload request" });
      return;
    }
    if (!req.file) {
      res.status(400).json({ message: "video file is required" });
      return;
    }
    const baseUrl = `${req.protocol}://${req.get("host")}`;
    const url = `${baseUrl}/uploads/videos/${encodeURIComponent(req.file.filename)}`;
    res.status(201).json({
      url,
      filename: req.file.filename,
      mimeType: req.file.mimetype,
      size: req.file.size
    });
  });
});

router.get("/v1/learn/courses", async (_req, res) => {
  try {
    const cacheKey = "v1:learn:courses";
    const cached = await cacheGetJson(cacheKey);
    if (cached && Array.isArray(cached.courses)) {
      res.json(cached);
      return;
    }
    await seedLearnCoursesIfEmpty();
    const result = await query(
      `
      SELECT
        id,
        title,
        category,
        tags,
        level,
        rating::FLOAT AS rating,
        learners_count AS "learnersCount",
        duration_label AS "durationLabel",
        is_free AS "isFree",
        hero_gradient AS "heroGradient",
        instructor,
        syllabus,
        lessons,
        reviews_preview AS "reviewsPreview",
        updated_at AS "updatedAt"
      FROM learn_courses
      ORDER BY updated_at DESC
      `
    );
    const body = { courses: result.rows, source: "db" };
    res.json(body);
    await cacheSetJson(cacheKey, body, 120);
  } catch (error) {
    res.json({ courses: learnFallbackCourses(), source: "fallback", message: error.message });
  }
});

router.post("/v1/learn/courses", authRequired, requireRole(["instructor", "admin"]), async (req, res) => {
  try {
    await ensureLearnCoursesTable();
    const payload = req.body || {};
    const id = String(payload.id || "").trim();
    const title = String(payload.title || "").trim();
    const category = String(payload.category || "").trim() || "General";
    const tags = Array.isArray(payload.tags) ? payload.tags.map(String) : [];
    const level = String(payload.level || "Beginner");
    const rating = Number(payload.rating || 0);
    const learnersCount = Number(payload.learnersCount || 0);
    const durationLabel = String(payload.durationLabel || "0m");
    const isFree = Boolean(payload.isFree ?? true);
    const heroGradient = Array.isArray(payload.heroGradient) ? payload.heroGradient.map(String) : ["#f7d7c9", "#cfe7d9", "#f6d8b7"];
    const instructor = payload.instructor && typeof payload.instructor === "object" ? payload.instructor : { name: req.user.fullName, title: "Instructor", bio: "" };
    const syllabus = Array.isArray(payload.syllabus) ? payload.syllabus : [];
    const lessons = Array.isArray(payload.lessons) ? payload.lessons : [];
    const reviewsPreview = Array.isArray(payload.reviewsPreview) ? payload.reviewsPreview : [];

    if (!id || !title) {
      res.status(400).json({ message: "id and title are required" });
      return;
    }

    const isProbablyMp4Url = (url) => {
      const u = String(url || "").trim().toLowerCase();
      return (u.startsWith("http://") || u.startsWith("https://")) && /\.mp4(\?|#|$)/.test(u);
    };

    if (lessons.length > 0) {
      for (const l of lessons) {
        const videoUrl = l?.videoUrl;
        if (!isProbablyMp4Url(videoUrl)) {
          res.status(400).json({
            message: "Lesson videoUrl must be a direct .mp4 URL (Google search links will not play)."
          });
          return;
        }
      }
    }

    const result = await query(
      `
      INSERT INTO learn_courses
        (id, title, category, tags, level, rating, learners_count, duration_label, is_free, hero_gradient, instructor, syllabus, lessons, reviews_preview, created_by_user_id, updated_at)
      VALUES
        ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15,NOW())
      RETURNING id
      `,
      [
        id,
        title,
        category,
        JSON.stringify(tags),
        level,
        rating,
        learnersCount,
        durationLabel,
        isFree,
        JSON.stringify(heroGradient),
        JSON.stringify(instructor),
        JSON.stringify(syllabus),
        JSON.stringify(lessons),
        JSON.stringify(reviewsPreview),
        req.user.userId
      ]
    );

    await cacheDel("v1:learn:courses");
    res.status(201).json({ courseId: result.rows[0].id });
  } catch (error) {
    const msg = String(error.message || "");
    if (msg.includes("duplicate key") || msg.includes("already exists") || msg.includes("unique")) {
      res.status(409).json({ message: "Course id already exists" });
      return;
    }
    res.status(500).json({ message: "Failed to create course", error: error.message });
  }
});

router.put("/v1/learn/courses/:id", authRequired, requireRole(["instructor", "admin"]), async (req, res) => {
  try {
    await ensureLearnCoursesTable();
    const id = String(req.params.id || "");
    const payload = req.body || {};

    const patch = {
      title: payload.title,
      category: payload.category,
      tags: payload.tags,
      level: payload.level,
      rating: payload.rating,
      learnersCount: payload.learnersCount,
      durationLabel: payload.durationLabel,
      isFree: payload.isFree,
      heroGradient: payload.heroGradient,
      instructor: payload.instructor,
      syllabus: payload.syllabus,
      lessons: payload.lessons,
      reviewsPreview: payload.reviewsPreview
    };

    const isProbablyMp4Url = (url) => {
      const u = String(url || "").trim().toLowerCase();
      return (u.startsWith("http://") || u.startsWith("https://")) && /\.mp4(\?|#|$)/.test(u);
    };

    if (Array.isArray(patch.lessons)) {
      for (const l of patch.lessons) {
        const videoUrl = l?.videoUrl;
        if (!isProbablyMp4Url(videoUrl)) {
          res.status(400).json({ message: "Lesson videoUrl must be a direct .mp4 URL" });
          return;
        }
      }
    }

    // Fetch current for ownership check if instructor (admin can edit all)
    if (req.user.role !== "admin") {
      const ownerRes = await query(`SELECT created_by_user_id AS "createdByUserId" FROM learn_courses WHERE id = $1 LIMIT 1`, [id]);
      const owner = ownerRes.rows[0];
      if (!owner) {
        res.status(404).json({ message: "Course not found" });
        return;
      }
      if (owner.createdByUserId && Number(owner.createdByUserId) !== Number(req.user.userId)) {
        res.status(403).json({ message: "You can only edit your own courses" });
        return;
      }
    }

    const current = await query(`SELECT * FROM learn_courses WHERE id = $1 LIMIT 1`, [id]);
    if (!current.rows[0]) {
      res.status(404).json({ message: "Course not found" });
      return;
    }

    const merged = {
      id,
      title: String(patch.title ?? current.rows[0].title),
      category: String(patch.category ?? current.rows[0].category),
      tags: Array.isArray(patch.tags) ? patch.tags.map(String) : current.rows[0].tags,
      level: String(patch.level ?? current.rows[0].level),
      rating: Number(patch.rating ?? current.rows[0].rating),
      learnersCount: Number(patch.learnersCount ?? current.rows[0].learners_count ?? current.rows[0].learnersCount ?? 0),
      durationLabel: String(patch.durationLabel ?? current.rows[0].duration_label ?? current.rows[0].durationLabel),
      isFree: Boolean(patch.isFree ?? current.rows[0].is_free ?? current.rows[0].isFree),
      heroGradient: Array.isArray(patch.heroGradient) ? patch.heroGradient.map(String) : current.rows[0].hero_gradient,
      instructor: patch.instructor && typeof patch.instructor === "object" ? patch.instructor : current.rows[0].instructor,
      syllabus: Array.isArray(patch.syllabus) ? patch.syllabus : current.rows[0].syllabus,
      lessons: Array.isArray(patch.lessons) ? patch.lessons : current.rows[0].lessons,
      reviewsPreview: Array.isArray(patch.reviewsPreview) ? patch.reviewsPreview : current.rows[0].reviews_preview
    };

    await query(
      `
      UPDATE learn_courses
      SET
        title = $2,
        category = $3,
        tags = $4::jsonb,
        level = $5,
        rating = $6,
        learners_count = $7,
        duration_label = $8,
        is_free = $9,
        hero_gradient = $10::jsonb,
        instructor = $11::jsonb,
        syllabus = $12::jsonb,
        lessons = $13::jsonb,
        reviews_preview = $14::jsonb,
        updated_at = NOW()
      WHERE id = $1
      `,
      [
        merged.id,
        merged.title,
        merged.category,
        JSON.stringify(merged.tags || []),
        merged.level,
        merged.rating,
        merged.learnersCount,
        merged.durationLabel,
        merged.isFree,
        JSON.stringify(merged.heroGradient || []),
        JSON.stringify(merged.instructor || {}),
        JSON.stringify(merged.syllabus || []),
        JSON.stringify(merged.lessons || []),
        JSON.stringify(merged.reviewsPreview || [])
      ]
    );

    await cacheDel("v1:learn:courses");
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ message: "Failed to update course", error: error.message });
  }
});

router.post("/v1/learn/courses/:id/enroll", authRequired, async (req, res) => {
  try {
    await seedLearnCoursesIfEmpty();
    await ensureLearnEnrollmentsTable();

    const courseId = String(req.params.id || "");
    const courseRes = await query(`SELECT is_free AS "isFree" FROM learn_courses WHERE id = $1 LIMIT 1`, [courseId]);
    if (!courseRes.rows[0]) {
      res.status(404).json({ message: "Course not found" });
      return;
    }

    const { paid } = req.body || {};
    const isFree = Boolean(courseRes.rows[0].isFree);
    const isPaid = Boolean(paid) || isFree;

    const result = await query(
      `
      INSERT INTO learn_enrollments (user_id, course_id, status, is_paid)
      VALUES ($1, $2, 'active', $3)
      ON CONFLICT (user_id, course_id)
      DO UPDATE SET status='active', is_paid = GREATEST(learn_enrollments.is_paid::INT, EXCLUDED.is_paid::INT)::BOOLEAN
      RETURNING id, course_id AS "courseId", status, is_paid AS "isPaid"
      `,
      [req.user.userId, courseId, isPaid]
    );

    res.status(201).json({ enrollment: result.rows[0] });
  } catch (error) {
    res.status(500).json({ message: "Failed to enroll", error: error.message });
  }
});

router.get("/v1/learn/courses/:id/progress", authRequired, async (req, res) => {
  try {
    await ensureLearnProgressTable();
    const courseId = String(req.params.id || "");
    const rows = await query(
      `
      SELECT lesson_id AS "lessonId", completed, last_watched_seconds AS "lastWatchedSeconds", updated_at AS "updatedAt"
      FROM learn_progress
      WHERE user_id=$1 AND course_id=$2
      ORDER BY updated_at DESC
      `,
      [req.user.userId, courseId]
    );
    res.json({ progress: rows.rows });
  } catch (error) {
    res.status(500).json({ message: "Failed to load progress", error: error.message });
  }
});

router.post("/v1/learn/courses/:id/progress", authRequired, async (req, res) => {
  try {
    await ensureLearnProgressTable();
    const courseId = String(req.params.id || "");
    const { lessonId, completed, lastWatchedSeconds } = req.body || {};
    if (!lessonId) {
      res.status(400).json({ message: "lessonId is required" });
      return;
    }
    const result = await query(
      `
      INSERT INTO learn_progress (user_id, course_id, lesson_id, completed, last_watched_seconds, updated_at)
      VALUES ($1,$2,$3,$4,$5,NOW())
      ON CONFLICT (user_id, course_id, lesson_id)
      DO UPDATE SET completed=EXCLUDED.completed, last_watched_seconds=EXCLUDED.last_watched_seconds, updated_at=NOW()
      RETURNING lesson_id AS "lessonId", completed, last_watched_seconds AS "lastWatchedSeconds", updated_at AS "updatedAt"
      `,
      [req.user.userId, courseId, String(lessonId), Boolean(completed), Number(lastWatchedSeconds || 0)]
    );
    res.status(201).json({ progress: result.rows[0] });
  } catch (error) {
    res.status(500).json({ message: "Failed to save progress", error: error.message });
  }
});

router.get("/v1/learn/courses/:id", authOptional, async (req, res) => {
  try {
    await seedLearnCoursesIfEmpty();
    const id = String(req.params.id || "");
    const result = await query(
      `
      SELECT
        id,
        title,
        category,
        tags,
        level,
        rating::FLOAT AS rating,
        learners_count AS "learnersCount",
        duration_label AS "durationLabel",
        is_free AS "isFree",
        hero_gradient AS "heroGradient",
        instructor,
        syllabus,
        lessons,
        reviews_preview AS "reviewsPreview",
        updated_at AS "updatedAt"
      FROM learn_courses
      WHERE id = $1
      LIMIT 1
      `,
      [id]
    );
    if (!result.rows[0]) {
      res.status(404).json({ message: "Course not found" });
      return;
    }

    const course = result.rows[0];
    // Entitlements: locked lessons playable only if enrolled+paid or course is free.
    let canAccessLocked = false;
    if (course.isFree) {
      canAccessLocked = true;
    } else if (req.user?.userId) {
      try {
        await ensureLearnEnrollmentsTable();
        const enr = await query(
          `SELECT is_paid AS "isPaid", status FROM learn_enrollments WHERE user_id=$1 AND course_id=$2 LIMIT 1`,
          [req.user.userId, id]
        );
        canAccessLocked = Boolean(enr.rows[0] && enr.rows[0].status === "active" && enr.rows[0].isPaid);
      } catch (_e) {
        canAccessLocked = false;
      }
    }

    if (Array.isArray(course.lessons)) {
      course.lessons = course.lessons.map((l) => {
        const baseLocked = Boolean(l.locked);
        if (!baseLocked) return l;
        // locked lesson: keep it locked; player screen uses canAccessLocked for enabling playback
        return { ...l, locked: !canAccessLocked };
      });
    }

    res.json({ course, source: "db", canAccessLocked });
  } catch (error) {
    const fallback = learnFallbackCourses().find((c) => c.id === req.params.id);
    if (!fallback) {
      res.status(404).json({ message: "Course not found", source: "fallback", error: error.message });
      return;
    }
    res.json({ course: fallback, source: "fallback", message: error.message });
  }
});

function getRazorpayClient() {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;
  if (!key_id || !key_secret) return null;
  try {
    // eslint-disable-next-line global-require, import/no-extraneous-dependencies
    const Razorpay = require("razorpay");
    return { instance: new Razorpay({ key_id, key_secret }), keyId: key_id };
  } catch (_e) {
    return null;
  }
}

/** Create a Razorpay order (amount in paise). Returns mock data in non-production when keys are missing. */
router.post("/v1/payments/razorpay/create-order", async (req, res) => {
  const amountPaise = Number(req.body?.amountPaise);
  const receipt = String(req.body?.receipt || `agro_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
  if (!Number.isFinite(amountPaise) || amountPaise < 100) {
    res.status(400).json({ message: "amountPaise must be at least 100 (INR 1.00)" });
    return;
  }
  if (amountPaise > 499_99_900) {
    res.status(400).json({ message: "Amount exceeds allowed maximum" });
    return;
  }

  const rz = getRazorpayClient();
  if (!rz) {
    if (process.env.NODE_ENV === "production") {
      res.status(503).json({ message: "Online payments are not configured on this server." });
      return;
    }
    const id = `mock_order_${Date.now()}_${Math.round(Math.random() * 1e6)}`;
    res.json({
      mock: true,
      keyId: "rzp_test_xxxxxxxx",
      order: { id, amount: amountPaise, currency: "INR", receipt },
      message: "Mock order (set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET for live Razorpay)"
    });
    return;
  }

  try {
    const order = await rz.instance.orders.create({
      amount: amountPaise,
      currency: "INR",
      receipt,
      payment_capture: 1
    });
    res.json({ mock: false, keyId: rz.keyId, order });
  } catch (err) {
    const desc = err.error?.description || err.description || err.message || "Razorpay error";
    res.status(502).json({ message: desc });
  }
});

/** Verify Razorpay payment signature after client checkout. */
router.post("/v1/payments/razorpay/verify", (req, res) => {
  const orderId = req.body?.razorpay_order_id;
  const paymentId = req.body?.razorpay_payment_id;
  const signature = req.body?.razorpay_signature;
  const secret = process.env.RAZORPAY_KEY_SECRET;

  if (!orderId || !paymentId || !signature) {
    res.status(400).json({ message: "Missing razorpay_order_id, razorpay_payment_id, or razorpay_signature" });
    return;
  }

  if (String(orderId).startsWith("mock_order_")) {
    if (process.env.NODE_ENV === "production") {
      res.status(400).json({ message: "Invalid order id" });
      return;
    }
    res.json({ ok: true, mock: true });
    return;
  }

  if (!secret) {
    res.status(503).json({ message: "Payment verification unavailable" });
    return;
  }

  const body = `${orderId}|${paymentId}`;
  const expected = crypto.createHmac("sha256", secret).update(body).digest("hex");
  if (expected !== signature) {
    res.status(400).json({ message: "Payment signature mismatch" });
    return;
  }

  res.json({ ok: true, mock: false });
});

let payuCheckoutTableReady = false;

async function ensurePayuCheckoutTable() {
  if (payuCheckoutTableReady) return;
  await query(
    `
    CREATE TABLE IF NOT EXISTS payu_checkouts (
      txnid TEXT PRIMARY KEY,
      user_id INT NOT NULL,
      amount TEXT NOT NULL,
      productinfo TEXT NOT NULL,
      firstname TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      method TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'created',
      mihpayid TEXT NOT NULL DEFAULT '',
      start_token TEXT NOT NULL UNIQUE,
      return_url TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
  await query(`ALTER TABLE payu_checkouts ADD COLUMN IF NOT EXISTS return_url TEXT NOT NULL DEFAULT ''`);
  await query(`ALTER TABLE payu_checkouts ADD COLUMN IF NOT EXISTS booking_id INT`);
  await query(`ALTER TABLE payu_checkouts ADD COLUMN IF NOT EXISTS checkout_group_id TEXT NOT NULL DEFAULT ''`);
  payuCheckoutTableReady = true;
}

function payuReturnUrl(requested) {
  const fallback = String(process.env.WEB_APP_URL || "http://localhost:5173").replace(/\/$/, "");
  const allowed = String(process.env.CORS_ORIGIN || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  try {
    const parsed = new URL(String(requested || ""));
    if (allowed.includes(parsed.origin) || parsed.origin === new URL(fallback).origin) {
      // Preserve /rentals or /rentals/cart; bare origins fall back to /rentals.
      if (parsed.pathname.startsWith("/rentals")) {
        return `${parsed.origin}${parsed.pathname === "/" ? "/rentals" : parsed.pathname}`;
      }
      return `${parsed.origin}/rentals`;
    }
  } catch {
    // Use the configured web app.
  }
  return `${fallback}/rentals`;
}

function publicApiBase(req) {
  const configured = String(process.env.PUBLIC_API_URL || "").trim().replace(/\/$/, "");
  if (configured) return configured;
  const proto = String(req.get("x-forwarded-proto") || req.protocol || "http").split(",")[0].trim();
  return `${proto}://${req.get("host")}`;
}

router.post("/v1/payments/payu/checkout", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    const config = payuConfig();
    const secretErr = assertPayuSecrets(config);
    if (secretErr) {
      res.status(503).json({ message: secretErr });
      return;
    }
    const method = payuMethod(req.body?.method);
    if (!method) {
      res.status(400).json({ message: "Choose UPI, card, net banking, or wallet." });
      return;
    }
    let amountNumber = Number(req.body?.amount);
    let productinfo = cleanText(req.body?.productinfo, 100) || "Cropvibe rental";
    let bookingId = Number(req.body?.bookingId) || 0;
    await ensureLearnUsersTable();
    await ensureRentalBookingsSchema(query, ensureLearnUsersTable);
    if (bookingId > 0) {
      try {
        const booking = await getPayableBooking(query, { bookingId, userId });
        amountNumber = Number(booking.amount);
        productinfo = cleanText(booking.title || productinfo, 100) || "Cropvibe rental";
      } catch (err) {
        res.status(err.status || 400).json({ message: err.message || "Booking is not payable." });
        return;
      }
    }
    if (!Number.isFinite(amountNumber) || amountNumber < 1) {
      res.status(400).json({ message: "The payable amount must be at least ₹1." });
      return;
    }
    const amount = formatPayuAmount(amountNumber);
    const email = cleanText(req.body?.email, 80);
    const firstname = cleanText(req.body?.firstname, 60) || "Customer";
    const phone = String(req.body?.phone || "").replace(/\D/g, "").slice(-10);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ message: "PayU needs an email address. Add one on your profile, then try again." });
      return;
    }
    const txnid = `cv${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`.slice(0, 25);
    const startToken = crypto.randomBytes(24).toString("hex");
    const returnUrl = payuReturnUrl(req.body?.returnUrl);
    await ensurePayuCheckoutTable();
    await query(
      `
      INSERT INTO payu_checkouts (txnid, user_id, amount, productinfo, firstname, email, phone, method, start_token, status, booking_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'created', $10)
      `,
      [
        txnid,
        userId,
        amount,
        productinfo,
        firstname,
        email,
        phone,
        String(req.body.method).toLowerCase(),
        startToken,
        bookingId > 0 ? bookingId : null
      ]
    );
    await query(`UPDATE payu_checkouts SET return_url = $2 WHERE txnid = $1`, [txnid, returnUrl]);
    if (bookingId > 0) {
      await attachPayuTxn(query, bookingId, txnid);
    }
    res.json({
      txnid,
      mode: config.live ? "live" : "test",
      startUrl: `${publicApiBase(req)}/api/v1/payments/payu/start/${startToken}`,
      bookingId: bookingId > 0 ? bookingId : undefined
    });
  } catch (error) {
    res.status(500).json({ message: "Could not start PayU checkout", error: error?.message || String(error) });
  }
});

router.get("/v1/payments/payu/start/:token", async (req, res) => {
  try {
    const config = payuConfig();
    const secretErr = assertPayuSecrets(config);
    if (secretErr) {
      res.status(503).send(secretErr);
      return;
    }
    await ensurePayuCheckoutTable();
    const found = await query(`SELECT * FROM payu_checkouts WHERE start_token = $1 LIMIT 1`, [req.params.token]);
    const row = found.rows[0];
    if (!row) {
      res.status(404).send("This payment link is no longer valid.");
      return;
    }
    // Re-normalize here so hash and form always use the identical amount string.
    const amount = formatPayuAmount(row.amount);
    const productinfo = cleanText(row.productinfo, 100) || "Cropvibe rental";
    const firstname = cleanText(row.firstname, 60) || "Customer";
    const email = cleanText(row.email, 80);
    // Hash and form must use the identical field strings (amount already "600.00" style).
    const udf = {
      udf1: "",
      udf2: "",
      udf3: "",
      udf4: "",
      udf5: ""
    };
    console.log("[PayU Debug]", {
      key: config.key,
      saltLength: config.saltLen,
      saltV2Length: config.saltV2Len,
      hashMode: config.hashMode,
      txnid: row.txnid,
      amount,
      productinfo,
      firstname,
      email,
      udf
    });
    const hash = requestHash({
      key: config.key,
      salt: config.salt,
      saltV2: config.saltV2,
      hashMode: config.hashMode,
      txnid: row.txnid,
      amount,
      productinfo,
      firstname,
      email,
      ...udf
    });
    console.log("PayU hash debug:", {
      hashMode: config.hashMode,
      txnid: row.txnid,
      amount: formatPayuAmount(amount),
      productinfo,
      firstname,
      email,
      udf,
      hashType: typeof hash,
      isJsonHash: typeof hash === "string" && hash.startsWith("{")
    });
    const method = payuMethod(row.method);
    const callback = `${publicApiBase(req)}/api/v1/payments/payu/callback`;
    const fields = {
      key: config.key,
      txnid: row.txnid,
      amount,
      productinfo,
      firstname,
      email,
      phone: row.phone || "",
      ...udf,
      surl: callback,
      furl: callback,
      hash,
      // Hosted checkout restricts methods with enforce_paymethod only; pg is for merchant-hosted checkout.
      enforce_paymethod: method?.enforce || ""
    };
    const escapeAttr = (value) =>
      String(value)
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;");
    // Keep empty UDF slots in the form so they match the hash inputs.
    const required = new Set([
      "key",
      "txnid",
      "amount",
      "productinfo",
      "firstname",
      "email",
      "udf1",
      "udf2",
      "udf3",
      "udf4",
      "udf5",
      "hash",
      "surl",
      "furl"
    ]);
    const inputs = Object.entries(fields)
      .filter(([name, value]) => required.has(name) || Boolean(value))
      .map(([name, value]) => `<input type="hidden" name="${escapeAttr(name)}" value="${escapeAttr(value)}" />`)
      .join("");
    const hashPreview = hash.startsWith("{") ? "dual-json" : hash.slice(0, 12);
    const debug = !config.live
      ? `<p style="margin-top:20px;font-size:12px;color:#888">test · action=${escapeAttr(config.action)} · key=${escapeAttr(config.key)} · saltLen=${config.saltLen} · mode=${escapeAttr(config.hashMode)} · amount=${escapeAttr(amount)} · txnid=${escapeAttr(row.txnid)} · hash=${escapeAttr(hashPreview)}…</p>`
      : "";
    // Helmet CSP blocks inline scripts by default, and Chrome enforces form-action on 302 redirect hops
    // (PayU redirects valid _payment POSTs to other PayU/PayUBiz HTTPS hosts), so allow HTTPS form redirects.
    res.set({
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action https:; base-uri 'none'"
    });
    res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>PayU Checkout</title>
  <style>
    body{font-family:system-ui,sans-serif;background:#fff;color:#111;padding:24px;text-align:center}
    button{margin-top:16px;padding:12px 18px;border:0;border-radius:12px;background:#178a45;color:#fff;font:inherit;font-weight:700;cursor:pointer}
    p{margin:8px 0;color:#444}
  </style>
</head>
<body>
  <p>Opening PayU ${config.live ? "live" : "test"} checkout…</p>
  <p>If nothing happens, tap Continue.</p>
  <form id="payu" method="post" action="${config.action}">
    ${inputs}
    <button type="submit">Continue to PayU</button>
  </form>
  ${debug}
  <script>
    (function () {
      var form = document.getElementById("payu");
      if (form) form.submit();
    })();
  </script>
</body>
</html>`);
  } catch (error) {
    console.error("[PayU] start failed", error?.message || error);
    res.status(500).send("Could not open PayU.");
  }
});

async function processPayuPaymentEvent(body) {
  const config = payuConfig();
  const txnid = cleanText(body.txnid, 40);
  await ensurePayuCheckoutTable();
  const found = await query(`SELECT * FROM payu_checkouts WHERE txnid = $1 LIMIT 1`, [txnid]);
  const row = found.rows[0];
  const returnUrl = String(row?.return_url || payuReturnUrl("")).replace(/\/$/, "");
  const received = String(body.hash || "");
  const paid =
    String(body.status || "").toLowerCase() === "success" &&
    responseHashMatches(received, {
      salt: config.salt,
      saltV2: config.saltV2,
      status: String(body.status || ""),
      key: config.key,
      txnid,
      amount: String(body.amount || row?.amount || ""),
      productinfo: String(body.productinfo || row?.productinfo || ""),
      firstname: String(body.firstname || row?.firstname || ""),
      email: String(body.email || row?.email || ""),
      additionalCharges: body.additionalCharges
    });
  const mihpayid = cleanText(body.mihpayid, 40);
  await ensureProviderListingsTable();
  await ensureRentalBookingsSchema(query, ensureLearnUsersTable);

  const bookingId = Number(row?.booking_id) || 0;
  const checkoutGroupId = String(row?.checkout_group_id || "").trim();
  let confirmedBookings = [];
  let refundRequiredBookings = [];

  if (paid) {
    const result = await confirmCheckoutFromPayment(pool, {
      bookingId,
      checkoutGroupId,
      txnid,
      mihpayid
    });
    confirmedBookings = result.confirmed || [];
    refundRequiredBookings = result.refundRequired || [];

    const checkoutStatus =
      refundRequiredBookings.length > 0 && confirmedBookings.length === 0
        ? "refund_required"
        : "success";
    if (row) {
      await query(`UPDATE payu_checkouts SET status = $2, mihpayid = $3 WHERE txnid = $1`, [
        txnid,
        checkoutStatus,
        mihpayid
      ]);
    }

    for (const confirmedBooking of confirmedBookings) {
      const codeLabel = confirmedBooking.bookingCode ? ` (${confirmedBooking.bookingCode})` : "";
      notifyRentalUser(
        confirmedBooking.userId || row?.user_id,
        "Booking confirmed",
        `${confirmedBooking.title}${codeLabel} is confirmed for ${confirmedBooking.date}${confirmedBooking.time ? ` at ${confirmedBooking.time}` : ""}.`,
        "rental_booking_confirmed",
        { bookingId: confirmedBooking.id }
      );
      if (confirmedBooking.providerUserId) {
        notifyRentalUser(
          confirmedBooking.providerUserId,
          "Booking confirmed",
          `${confirmedBooking.title}${codeLabel} is paid and confirmed for ${confirmedBooking.date}${confirmedBooking.time ? ` at ${confirmedBooking.time}` : ""}.`,
          "rental_booking_confirmed",
          { bookingId: confirmedBooking.id }
        );
      }
    }

    for (const refundBooking of refundRequiredBookings) {
      notifyRentalUser(
        refundBooking.userId || row?.user_id,
        "Refund initiated",
        `Payment for ${refundBooking.title} arrived after the reservation expired and the slot was taken. A refund has been initiated for Txn ${txnid}.`,
        "rental_booking_refund_initiated",
        { bookingId: refundBooking.id }
      );
    }
  } else {
    if (row) {
      await query(`UPDATE payu_checkouts SET status = 'failure', mihpayid = $2 WHERE txnid = $1`, [txnid, mihpayid]);
    }
    // Release temporary reservations immediately after payment attempt resolves as failed.
    await releaseFailedPayment(query, { bookingId, checkoutGroupId, txnid });
  }

  return {
    txnid,
    paid,
    returnUrl,
    confirmedBookings,
    refundRequiredBookings
  };
}

router.post("/v1/payments/payu/callback", async (req, res) => {
  try {
    const result = await processPayuPaymentEvent(req.body || {});
    const target = new URL(
      result.returnUrl.includes("/rentals") ? result.returnUrl : `${result.returnUrl.replace(/\/$/, "")}/rentals`
    );
    const statusParam =
      result.refundRequiredBookings.length > 0 && result.confirmedBookings.length === 0
        ? "refund_initiated"
        : result.paid
          ? "success"
          : "failure";
    target.searchParams.set("payu", statusParam);
    target.searchParams.set("txnid", result.txnid);
    if (result.confirmedBookings[0]?.id) {
      target.searchParams.set("bookingId", String(result.confirmedBookings[0].id));
    }
    res.redirect(302, target.toString());
  } catch {
    res.status(500).send("PayU could not return to Cropvibe.");
  }
});

router.post("/v1/payments/payu/webhook", async (req, res) => {
  try {
    const result = await processPayuPaymentEvent(req.body || {});
    res.json({
      ok: true,
      txnid: result.txnid,
      paid: result.paid,
      confirmedCount: result.confirmedBookings.length,
      refundRequiredCount: result.refundRequiredBookings.length
    });
  } catch (error) {
    res.status(500).json({ ok: false, message: error?.message || "Webhook processing failed" });
  }
});

router.get("/v1/payments/payu/status/:txnid", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    await ensurePayuCheckoutTable();
    const found = await query(
      `SELECT txnid, amount, method, status FROM payu_checkouts WHERE txnid = $1 AND user_id = $2 LIMIT 1`,
      [req.params.txnid, userId]
    );
    if (!found.rows[0]) {
      res.status(404).json({ message: "Payment not found" });
      return;
    }
    res.json({ payment: found.rows[0] });
  } catch (error) {
    res.status(500).json({ message: "Could not read the PayU payment", error: error?.message || String(error) });
  }
});

async function handleSharePostPage(req, res, sharePath = "reel") {
  try {
    await ensureHomePostsTable();
    await ensureLearnUsersTable();
    const postId = Number(req.params.postId);
    if (!Number.isFinite(postId) || postId <= 0) {
      res.status(400).send("Invalid link");
      return;
    }
    const result = await query(
      `
      SELECT
        p.id,
        COALESCE(p.user_id, owner.id) AS "userId",
        COALESCE(NULLIF(TRIM(owner.full_name), ''), p.user_name) AS "userName",
        p.caption,
        p.video_url AS "videoUrl",
        p.hls_url AS "hlsUrl",
      p.playback_url AS "playbackUrl",
        p.image_url AS "imageUrl",
        p.image_urls AS "image_urls",
        p.thumbnail_url AS "thumbnailUrl",
        COALESCE(owner.is_private, false) AS "ownerIsPrivate"
      FROM home_posts p
      LEFT JOIN learn_users owner ON owner.id = p.user_id
      WHERE p.id = $1
        AND p.deleted_at IS NULL
      LIMIT 1
      `,
      [postId]
    );
    if (!result.rows[0]) {
      res.setHeader("Cache-Control", "no-store");
      res.status(404).send("This post is no longer available");
      return;
    }
    let post = sanitizeHomePostRowMedia(normalizeHomePostRow(result.rows[0]));
    // Private accounts: don't leak caption/media on public OG / install landing pages.
    if (Boolean(result.rows[0].ownerIsPrivate)) {
      post = {
        ...post,
        caption: "Shared on Cropvibe",
        videoUrl: null,
        imageUrl: null,
        imageUrls: [],
        thumbnailUrl: null
      };
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    // Short TTL so a deleted post stops being served from caches soon after deletion.
    res.setHeader("Cache-Control", "public, max-age=60");
    res.send(
      buildShareReelHtml(post, {
        postId,
        userAgent: req.headers["user-agent"] || "",
        sharePath
      })
    );
  } catch (error) {
    res.status(500).send("Failed to load post");
  }
}

router.use("/share/assets", express.static(path.join(__dirname, "..", "assets", "share")));

router.get("/share/reel/:postId", (req, res) => void handleSharePostPage(req, res, "reel"));
router.get("/share/watch/:postId", (req, res) => void handleSharePostPage(req, res, "watch"));

async function handleShareProfilePage(req, res) {
  try {
    await ensureLearnUsersTable();
    const raw = String(req.params.userIdOrHandle || "").trim();
    if (!raw) {
      res.status(400).send("Invalid link");
      return;
    }
    const asId = Number(raw);
    let result;
    if (Number.isFinite(asId) && asId > 0) {
      result = await query(
        `
        SELECT
          id,
          full_name AS "fullName",
          NULLIF(TRIM(username), '') AS "username",
          NULLIF(TRIM(avatar_url), '') AS "avatarUrl",
          NULLIF(TRIM(bio), '') AS "bio"
        FROM learn_users
        WHERE id = $1
        LIMIT 1
        `,
        [asId]
      );
    } else {
      result = await query(
        `
        SELECT
          id,
          full_name AS "fullName",
          NULLIF(TRIM(username), '') AS "username",
          NULLIF(TRIM(avatar_url), '') AS "avatarUrl",
          NULLIF(TRIM(bio), '') AS "bio"
        FROM learn_users
        WHERE LOWER(TRIM(username)) = LOWER(TRIM($1))
           OR LOWER(TRIM(full_name)) = LOWER(TRIM($1))
        LIMIT 1
        `,
        [raw]
      );
    }
    if (!result.rows[0]) {
      res.status(404).send("Profile not found");
      return;
    }
    const profile = result.rows[0];
    const userKey = Number.isFinite(asId) && asId > 0 ? asId : profile.id;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=300");
    res.send(
      buildShareProfileHtml(profile, {
        userKey,
        userAgent: req.headers["user-agent"] || ""
      })
    );
  } catch (error) {
    res.status(500).send("Failed to load profile");
  }
}

router.get("/share/profile/:userIdOrHandle", (req, res) => void handleShareProfilePage(req, res));

router.get("/v1/bank/ifsc/:code", async (req, res) => {
  try {
    const code = String(req.params.code || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(code)) {
      res.status(400).json({ message: "Enter a valid 11-character IFSC code." });
      return;
    }
    const response = await fetch(`https://ifsc.razorpay.com/${code}`);
    if (!response.ok) {
      res.status(404).json({ message: "IFSC not found. Check the code and try again." });
      return;
    }
    const data = await response.json();
    res.json({
      ifsc: code,
      bank: String(data.BANK || "").trim(),
      branch: String(data.BRANCH || "").trim(),
      address: String(data.ADDRESS || "").trim(),
      city: String(data.CITY || "").trim(),
      district: String(data.DISTRICT || "").trim(),
      state: String(data.STATE || "").trim()
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to look up IFSC", error: error?.message || String(error) });
  }
});

router.post("/v1/bank/resolve-account", async (req, res) => {
  try {
    const accountNumber = String(req.body?.accountNumber || "").replace(/\D/g, "");
    const ifsc = String(req.body?.ifsc || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
    const suggestedName = String(req.body?.suggestedName || "").trim().slice(0, 160) || null;
    if (accountNumber.length < 6) {
      res.status(400).json({ message: "Enter a valid account number." });
      return;
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      res.status(400).json({ message: "Enter a valid IFSC code." });
      return;
    }

    let bank = null;
    try {
      const ifscRes = await fetch(`https://ifsc.razorpay.com/${ifsc}`);
      if (ifscRes.ok) {
        const data = await ifscRes.json();
        bank = String(data.BANK || "").trim() || null;
      }
    } catch {
      // optional enrichment
    }

    // Live penny-drop providers can be wired via env later.
    // Until then, return suggested profile name for user confirmation.
    res.json({
      verified: false,
      holderName: suggestedName,
      bank,
      message: suggestedName
        ? "Confirm account holder name matches bank records."
        : "Enter account holder name as on the passbook."
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to resolve account", error: error?.message || String(error) });
  }
});

const providerKycIdentity = require("../providerKycIdentity");

router.get("/v1/provider/kyc/digilocker/done", async (req, res) => {
  try {
    await providerKycIdentity.acceptDigilockerRedirect({
      code: req.query.code,
      state: req.query.state,
      clientId: req.query.client_id || req.query.clientId,
      sessionId: req.query.session
    });
  } catch (error) {
    console.warn("[kyc] digilocker return failed:", error?.message || error);
  }
  res.type("html").send(`<!doctype html>
<html>
<body style="font-family:sans-serif;padding:24px">
<h1>Aadhaar received</h1>
<p>Return to the CropVibe tab. It will change to Aadhaar Verified.</p>
<script>
try {
  if (window.opener) window.opener.postMessage({ type: "cropvibe-digilocker-done" }, "*");
} catch (e) {}
</script>
</body>
</html>`);
});

router.get("/v1/provider/phone/widget", authRequired, async (req, res) => {
  const widgetId = msg91WidgetId();
  const tokenAuth = msg91WidgetToken();
  if (!widgetId || !tokenAuth) {
    res.status(503).json({
      message: "Add MSG91_WIDGET_ID and MSG91_WIDGET_TOKEN on the server. Use the OTP widget token, not the account auth key."
    });
    return;
  }
  res.json({ widgetId, tokenAuth });
});

router.post("/v1/provider/phone/send", authRequired, async (req, res) => {
  try {
    if (!isMsg91WidgetConfigured()) {
      res.status(503).json({ message: "MSG91 widget OTP is not configured on this server." });
      return;
    }
    const phone = normalizeIndiaPhone(req.body?.phone);
    if (!phone) {
      res.status(400).json({ message: "Enter a valid phone number" });
      return;
    }
    const sent = await sendSmsOtp(phone, "", { forceWidget: true });
    await ensurePhoneOtpTable();
    await query(
      `
      INSERT INTO phone_otp_codes (phone, otp_hash, expires_at, attempts, used, channel, provider_request_id, provider_status, provider_message)
      VALUES ($1, $2, NOW() + INTERVAL '10 minutes', 0, false, $3, $4, $5, $6)
      `,
      [phone, hashOtp(phone, `msg91:${sent.providerRequestId}`), sent.channel, sent.providerRequestId || null, sent.providerStatus || null, sent.providerMessage || null]
    );
    res.json({ success: true, phone, provider: "msg91", channel: sent.channel });
  } catch (error) {
    res.status(502).json({ message: error?.message || "Could not send the OTP" });
  }
});

router.post("/v1/provider/phone/confirm", authRequired, async (req, res) => {
  try {
    const phone = normalizeIndiaPhone(req.body?.phone);
    const code = String(req.body?.code || "").replace(/\D/g, "");
    const accessToken = String(req.body?.accessToken || "").trim();
    if (!phone || (!accessToken && code.length !== 6)) {
      res.status(400).json({ message: "Phone and 6-digit OTP are required" });
      return;
    }
    let accepted = false;
    let otpRowId = null;
    if (accessToken) {
      const verifiedIdentifier = await verifyMsg91AccessToken(accessToken);
      accepted = phoneDigitsOnly(verifiedIdentifier).slice(-10) === phoneDigitsOnly(phone).slice(-10);
    } else if (isMsg91WidgetConfigured()) {
      await ensurePhoneOtpTable();
      const otpRows = await query(
        `
        SELECT id, provider_request_id AS "providerRequestId"
        FROM phone_otp_codes
        WHERE phone = $1 AND used = false AND expires_at > NOW() AND COALESCE(channel, 'sms') <> 'kyc'
        ORDER BY created_at DESC
        LIMIT 1
        `,
        [phone]
      );
      const row = otpRows.rows[0];
      accepted = Boolean(row?.providerRequestId) && (await verifyMsg91WidgetOtp(row.providerRequestId, code));
      if (accepted) otpRowId = row.id;
    } else if (matchesStaticOtp(code)) {
      accepted = true;
    } else if (otpProvider() === "twilio") {
      accepted = await verifyTwilioOtp(phone, code);
    } else {
      await ensurePhoneOtpTable();
      const otpRows = await query(
        `
        SELECT id, otp_hash AS "otpHash"
        FROM phone_otp_codes
        WHERE phone = $1 AND used = false AND expires_at > NOW() AND COALESCE(channel, 'sms') <> 'kyc'
        ORDER BY created_at DESC
        LIMIT 1
        `,
        [phone]
      );
      const row = otpRows.rows[0];
      accepted = Boolean(row && hashOtp(phone, code) === row.otpHash);
      if (accepted) otpRowId = row.id;
    }
    if (accepted && otpRowId) await query(`UPDATE phone_otp_codes SET used = true WHERE id = $1`, [otpRowId]);
    if (!accepted) {
      res.status(400).json({ message: "That OTP is not correct." });
      return;
    }
    await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS provider_phone TEXT`);
    await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS provider_phone_verified_at TIMESTAMPTZ`);
    await query(
      `UPDATE learn_users SET provider_phone = $2, provider_phone_verified_at = NOW() WHERE id = $1`,
      [req.user.userId, phone]
    );
    res.json({ verified: true });
  } catch (error) {
    const detail = String(error?.message || "");
    const safe = detail.length > 0 && !/sql|syntax|relation|column/i.test(detail);
    res.status(safe ? 400 : 500).json({ message: safe ? detail : "Could not verify the OTP" });
  }
});

router.post("/v1/provider/payouts/razorpay", authRequired, async (req, res) => {
  try {
    const holderName = String(req.body?.holderName || "").trim();
    const accountNumber = String(req.body?.accountNumber || "").replace(/\D/g, "");
    const ifsc = String(req.body?.ifsc || "").trim().toUpperCase();
    const email = String(req.body?.email || req.user?.email || "").trim();
    const phone = String(req.body?.phone || req.user?.phone || "").replace(/\D/g, "").slice(-10);
    const businessName = String(req.body?.businessName || holderName).trim();
    const street = String(req.body?.street || "").trim().slice(0, 120);
    const city = String(req.body?.city || "").trim().slice(0, 60);
    const stateName = String(req.body?.state || "").trim().toUpperCase().slice(0, 40);
    const postalCode = String(req.body?.postalCode || "").replace(/\D/g, "").slice(0, 6);
    if (holderName.length < 2 || accountNumber.length < 6 || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      res.status(400).json({ message: "Account number, IFSC, and account holder name are required." });
      return;
    }
    if (phone.length !== 10 || !email.includes("@")) {
      res.status(400).json({ message: "A mobile number and email are required before linking Razorpay." });
      return;
    }
    if (!street || !city || !stateName || postalCode.length !== 6) {
      res.status(400).json({ message: "Street, city, state, and a 6-digit PIN code are required for the Razorpay account." });
      return;
    }
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
      res.status(503).json({ message: "Razorpay is not configured on this server yet." });
      return;
    }
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
    const headers = { Authorization: `Basic ${auth}`, "Content-Type": "application/json" };
    const razorpayMessage = (payload, fallback) => {
      const description = String(payload?.error?.description || "").trim();
      if (/access denied/i.test(description)) {
        return "Razorpay denied these API keys. Enable Route on the Razorpay account, then use keys that are allowed to create linked accounts.";
      }
      return description || fallback;
    };
    const userId = Number(req.user?.userId);
    const response = await fetch("https://api.razorpay.com/v2/accounts", {
      method: "POST",
      headers,
      body: JSON.stringify({
        email,
        phone,
        type: "route",
        reference_id: Number.isFinite(userId) && userId > 0 ? `provider_${userId}` : undefined,
        legal_business_name: businessName,
        customer_facing_business_name: businessName,
        business_type: "individual",
        contact_name: holderName,
        profile: {
          category: "ecommerce",
          subcategory: "ecommerce_marketplace",
          addresses: {
            registered: { street1: street, city, state: stateName, postal_code: postalCode, country: "IN" }
          }
        }
      })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.id) {
      res.status(502).json({ message: razorpayMessage(payload, "Razorpay could not create the linked account.") });
      return;
    }
    const productResponse = await fetch(`https://api.razorpay.com/v2/accounts/${payload.id}/products`, {
      method: "POST",
      headers,
      body: JSON.stringify({ product_name: "route", tnc_accepted: true })
    });
    const product = await productResponse.json().catch(() => ({}));
    if (!productResponse.ok || !product.id) {
      res.status(502).json({ message: razorpayMessage(product, "Razorpay did not enable Route for this account.") });
      return;
    }
    const settlementResponse = await fetch(`https://api.razorpay.com/v2/accounts/${payload.id}/products/${product.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        settlements: { account_number: accountNumber, ifsc_code: ifsc, beneficiary_name: holderName },
        tnc_accepted: true
      })
    });
    const settlement = await settlementResponse.json().catch(() => ({}));
    if (!settlementResponse.ok) {
      res.status(502).json({ message: razorpayMessage(settlement, "Razorpay did not accept the bank account.") });
      return;
    }
    res.json({ linked: true, accountId: payload.id });
  } catch (error) {
    res.status(500).json({ message: "Could not set up Razorpay", error: error?.message || String(error) });
  }
});

router.post("/v1/provider/kyc/digilocker/start", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    const started = await providerKycIdentity.startDigilockerSession({
      userId,
      fullName: String(req.body?.fullName || req.user.fullName || "").trim(),
      phone: String(req.body?.phone || req.user.phone || "").trim()
    });
    res.json(started);
  } catch (error) {
    const status = Number(error?.status) || 500;
    res.status(status).json({ message: error?.message || "Could not start DigiLocker" });
  }
});

router.post("/v1/provider/kyc/digilocker/result", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    const result = await providerKycIdentity.completeDigilockerSession({
      userId,
      sessionId: String(req.body?.sessionId || "")
    });
    res.json(result);
  } catch (error) {
    const status = Number(error?.status) || 500;
    res.status(status).json({ message: error?.message || "Could not read DigiLocker result" });
  }
});

router.post("/v1/provider/kyc/pan/verify", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    const result = await providerKycIdentity.verifyPanNumber({
      userId,
      panNumber: req.body?.panNumber,
      fullName: req.body?.fullName,
      dob: req.body?.dob
    });
    res.json(result);
  } catch (error) {
    const status = Number(error?.status) || 500;
    res.status(status).json({ message: error?.message || "Could not verify PAN" });
  }
});

async function queueVerifiedProviderApplication(req, userId, identity, bank) {
  await ensureProviderKycTable();
  const applicantName = String(req.body?.applicantName || req.user.fullName || identity.aadhaarName || "Provider")
    .trim()
    .slice(0, 160);
  const role = String(req.body?.role || "rental").trim().toLowerCase().slice(0, 40) || "rental";
  const registrationType = String(req.body?.registrationType || "individual").trim().toLowerCase() === "business"
    ? "business"
    : "individual";
  const businessName = String(req.body?.businessName || "").trim().slice(0, 160) || null;
  const gstInput = String(req.body?.gstNumber || "").trim();
  const gstNumber = gstInput ? normalizeGst(gstInput) : null;
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 160) || null;
  const phone = normalizeIndiaPhone(req.body?.phone) || String(req.body?.phone || "").trim().slice(0, 40) || null;
  const address = String(req.body?.address || "").trim().slice(0, 400) || null;
  const last4 = String(identity.aadhaarLast4 || "").replace(/\D/g, "").slice(-4);
  const documentSummary = `DigiLocker Aadhaar verified${last4 ? ` (ending ${last4})` : ""}, PAN ${identity.panNumber} matched, bank ${bank.holderName} verified (${bank.ifsc})`
    .slice(0, 500);

  await query(
    `
    UPDATE provider_kyc_submissions
    SET status = 'superseded', updated_at = NOW()
    WHERE user_id = $1 AND status = 'pending'
    `,
    [userId]
  );
  const inserted = await query(
    `
    INSERT INTO provider_kyc_submissions (
      user_id, applicant_name, role, registration_type, document_summary, documents, business_name, gst_number, email, phone, address, priority, status
    )
    VALUES ($1, $2, $3, $4, $5, '[]'::jsonb, $6, $7, $8, $9, $10, 'Medium', 'pending')
    RETURNING id
    `,
    [userId, applicantName, role, registrationType, documentSummary, businessName, gstNumber, email, phone, address]
  );
  const submissionId = inserted.rows[0]?.id;
  try {
    await notifyAdminUsersOfKyc(userId, submissionId, applicantName, role, { phone, email });
  } catch (notifyError) {
    console.warn("[kyc] admin notify failed:", notifyError?.message || notifyError);
  }
  return submissionId;
}

router.post("/v1/provider/kyc/bank/verify", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    const result = await providerKycIdentity.verifyBankAccount({
      userId,
      accountNumber: req.body?.accountNumber || req.body?.idNumber,
      ifsc: req.body?.ifsc,
      ifscDetails: req.body?.ifscDetails !== false
    });
    let submissionId = null;
    if (result.matched) {
      const identity = await providerKycIdentity.getCompletedProviderKycIdentity(userId);
      if (identity) {
        submissionId = await queueVerifiedProviderApplication(req, userId, identity, result);
      }
    }
    res.json({ ...result, submitted: Boolean(submissionId), submissionId });
  } catch (error) {
    const status = Number(error?.status) || 500;
    res.status(status).json({ message: error?.message || "Could not verify bank account" });
  }
});

router.post("/v1/provider/kyc/send-otp", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    const aadhaar = normalizeAadhaar(req.body?.aadhaar);
    if (!aadhaar) {
      res.status(400).json({ message: "Enter a valid 12-digit Aadhaar number" });
      return;
    }
    const otpKey = kycAadhaarOtpKey(aadhaar);
    let smsPhone = normalizeIndiaPhone(req.user?.phone) || normalizeIndiaPhone(req.body?.notifyPhone);
    if (!smsPhone && Number.isFinite(userId)) {
      try {
        const userRow = await query(`SELECT phone FROM learn_users WHERE id = $1 LIMIT 1`, [userId]);
        smsPhone = normalizeIndiaPhone(userRow.rows[0]?.phone);
      } catch {
        smsPhone = null;
      }
    }
    if (isStaticOtpEnabled()) {
      res.json({ success: true, aadhaarLast4: aadhaar.slice(-4), provider: "static", channel: "sms" });
      return;
    }
    if (!smsPhone) {
      res.status(400).json({ message: "Save a mobile number in personal details so the Aadhaar OTP can be sent." });
      return;
    }

    let canSend = true;
    try {
      await ensurePhoneOtpTable();
      const recentSendCheck = await query(
        `
        SELECT COUNT(*)::INT AS count
        FROM phone_otp_codes
        WHERE phone = $1
          AND channel = 'kyc'
          AND created_at >= NOW() - INTERVAL '15 minutes'
        `,
        [otpKey]
      );
      canSend = (recentSendCheck.rows[0]?.count || 0) < 3;
    } catch (_e) {
      const memoryRows = kycOtpMemory.get(otpKey) || [];
      const recent = memoryRows.filter((row) => row.createdAt > Date.now() - 15 * 60 * 1000);
      canSend = recent.length < 3;
    }
    if (!canSend) {
      res.status(429).json({ message: "Too many OTP requests. Try again later." });
      return;
    }

    const provider = otpProvider();
    const otp = provider === "twilio" ? "" : randomOtp6();
    const otpHash = hashOtp(otpKey, otp || `twilio:${Date.now()}`);
    const sent = provider === "twilio" ? await sendTwilioVerifyOtp(smsPhone) : await sendSmsOtp(smsPhone, otp);
    try {
      await ensurePhoneOtpTable();
      await query(
        `
        INSERT INTO phone_otp_codes (phone, otp_hash, expires_at, attempts, used, channel, provider_request_id, provider_status, provider_message)
        VALUES ($1, $2, NOW() + INTERVAL '10 minutes', 0, false, 'kyc', $3, $4, $5)
        `,
        [otpKey, otpHash, sent.providerRequestId || null, sent.providerStatus || null, sent.providerMessage || null]
      );
    } catch (_e) {
      const rows = kycOtpMemory.get(otpKey) || [];
      rows.push({
        otpHash,
        smsPhone,
        providerRequestId: sent.providerRequestId || null,
        expiresAt: Date.now() + 10 * 60 * 1000,
        attempts: 0,
        used: false,
        createdAt: Date.now()
      });
      kycOtpMemory.set(otpKey, rows.slice(-5));
    }

    res.json({
      success: true,
      aadhaarLast4: aadhaar.slice(-4),
      provider,
      channel: sent.channel || "sms"
    });
  } catch (error) {
    const errorMessage = String(error?.message || "");
    if (errorMessage.includes("SMS provider is not configured") || errorMessage.includes("Twilio Verify is not configured")) {
      res.status(503).json({ message: "OTP service is not configured on this server" });
      return;
    }
    res.status(500).json({ message: "Failed to send OTP" });
  }
});

router.post("/v1/provider/kyc/verify-otp", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    const aadhaar = normalizeAadhaar(req.body?.aadhaar);
    const code = String(req.body?.code || "").replace(/\D/g, "");
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    if (!aadhaar || code.length !== 6) {
      res.status(400).json({ message: "Aadhaar number and 6-digit OTP are required" });
      return;
    }
    const otpKey = kycAadhaarOtpKey(aadhaar);

    const provider = otpProvider();
    const isStaticOtp = matchesStaticOtp(code);
    let otpRow = null;
    let otpRowFromDb = false;
    if (!isStaticOtp && provider !== "twilio") {
      try {
        await ensurePhoneOtpTable();
        const otpRows = await query(
          `
          SELECT id, otp_hash AS "otpHash", attempts, provider_request_id AS "providerRequestId"
          FROM phone_otp_codes
          WHERE phone = $1
            AND channel = 'kyc'
            AND used = false
            AND expires_at > NOW()
          ORDER BY created_at DESC
          LIMIT 1
          `,
          [otpKey]
        );
        otpRow = otpRows.rows[0] || null;
        otpRowFromDb = Boolean(otpRow);
      } catch (_e) {
        const rows = kycOtpMemory.get(otpKey) || [];
        otpRow = rows.find((row) => !row.used && row.expiresAt > Date.now()) || null;
        otpRowFromDb = false;
      }
      if (!otpRow) {
        res.status(400).json({ message: "OTP expired. Please request a new code." });
        return;
      }
      if (Number(otpRow.attempts || 0) >= 5) {
        res.status(429).json({ message: "Maximum attempts exceeded. Request OTP again." });
        return;
      }
    }

    let isValidOtp = false;
    if (isStaticOtp) {
      isValidOtp = true;
    } else if (provider === "twilio") {
      const smsPhone =
        normalizeIndiaPhone(otpRow?.smsPhone) ||
        normalizeIndiaPhone(req.user?.phone) ||
        normalizeIndiaPhone(req.body?.notifyPhone);
      isValidOtp = smsPhone ? await verifyTwilioOtp(smsPhone, code) : false;
    } else if (msg91Mode() === "widget" && otpRow?.providerRequestId) {
      isValidOtp = await verifyMsg91WidgetOtp(otpRow.providerRequestId, code);
    } else if (otpRow) {
      isValidOtp = hashOtp(otpKey, code) === otpRow.otpHash;
    }

    if (!isValidOtp) {
      if (otpRowFromDb && otpRow?.id) {
        await query(`UPDATE phone_otp_codes SET attempts = attempts + 1 WHERE id = $1`, [otpRow.id]);
      } else if (otpRow) {
        otpRow.attempts = Number(otpRow.attempts || 0) + 1;
      }
      res.status(401).json({ message: "Invalid OTP" });
      return;
    }

    if (!isStaticOtp && provider !== "twilio") {
      if (otpRowFromDb && otpRow?.id) {
        await query(`UPDATE phone_otp_codes SET used = true WHERE id = $1`, [otpRow.id]);
      } else if (otpRow) {
        otpRow.used = true;
      }
    }

    await markProviderKycAadhaarVerified(userId, aadhaar);
    res.json({ success: true, aadhaarLast4: aadhaar.slice(-4) });
  } catch (error) {
    res.status(500).json({ message: "Failed to verify OTP" });
  }
});

router.post("/v1/provider/kyc/submit", authRequired, async (req, res) => {
  try {
    await ensureProviderKycTable();
    const userId = Number(req.user.userId);
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    const applicantName = String(req.body?.applicantName || req.user.fullName || "Provider").trim().slice(0, 160);
    const role = String(req.body?.role || "rental").trim().toLowerCase().slice(0, 40) || "rental";
    const registrationTypeRaw = String(req.body?.registrationType || "individual").trim().toLowerCase();
    const registrationType = registrationTypeRaw === "business" ? "business" : "individual";
    const documents = normalizeKycDocuments(req.body?.documents);
    let documentSummary = String(req.body?.documentSummary || "").trim().slice(0, 500);
    if (!documentSummary && documents.length) {
      documentSummary = documents.map((d) => d.label).join(", ").slice(0, 500);
    }
    const businessName = String(req.body?.businessName || "").trim().slice(0, 160) || null;
    const gstInput = String(req.body?.gstNumber || "").trim();
    const gstNumber = gstInput ? normalizeGst(gstInput) : null;
    if (gstInput && !gstNumber) {
      res.status(400).json({ message: "Enter a valid GST number" });
      return;
    }
    const emailInput = String(req.body?.email || "").trim();
    const email = isDeliverableUserEmail(emailInput) || null;
    if ((registrationType === "business" || emailInput) && !email) {
      res.status(400).json({ message: "Enter a valid email, or leave it blank for individual registration." });
      return;
    }
    const phone = normalizeIndiaPhone(req.body?.phone) || String(req.body?.phone || "").trim().slice(0, 40) || null;
    await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS provider_phone TEXT`);
    await query(`ALTER TABLE learn_users ADD COLUMN IF NOT EXISTS provider_phone_verified_at TIMESTAMPTZ`);
    const phoneProof = await query(
      `SELECT provider_phone AS "providerPhone", provider_phone_verified_at AS "verifiedAt" FROM learn_users WHERE id = $1`,
      [userId]
    );
    const proof = phoneProof.rows[0];
    const verifiedAt = proof?.verifiedAt ? new Date(proof.verifiedAt).getTime() : 0;
    const proofPhone = normalizeIndiaPhone(proof?.providerPhone);
    if (!verifiedAt || Date.now() - verifiedAt > 7 * 24 * 60 * 60 * 1000 || (phone && proofPhone && normalizeIndiaPhone(phone) !== proofPhone)) {
      res.status(400).json({ message: "Verify the mobile number with OTP before submitting." });
      return;
    }
    const address = String(req.body?.address || "").trim().slice(0, 400) || null;
    const priorityRaw = String(req.body?.priority || "Medium").trim();
    const priority = ["High", "Medium", "Low"].includes(priorityRaw) ? priorityRaw : "Medium";

    if (documents.length === 0) {
      const identity = await providerKycIdentity.getRegistrationIdentity(userId);
      if (!identity) {
        res.status(400).json({
          message: "Verify Aadhaar with DigiLocker before submitting."
        });
        return;
      }
      if (registrationType === "business" && !identity.panMatched && !gstNumber) {
        res.status(400).json({
          message: "A business needs a verified PAN or a GST number."
        });
        return;
      }
      const last4 = String(identity.aadhaarLast4 || "").replace(/\D/g, "").slice(-4);
      const parts = [`DigiLocker Aadhaar verified${last4 ? ` (ending ${last4})` : ""}`];
      if (identity.panMatched && identity.panNumber) parts.push(`PAN ${identity.panNumber} matched`);
      if (gstNumber) parts.push(`GST ${gstNumber}`);
      documentSummary = parts.join(", ").slice(0, 500);
    }

    await query(
      `
      UPDATE provider_kyc_submissions
      SET status = 'superseded', updated_at = NOW()
      WHERE user_id = $1 AND status = 'pending'
      `,
      [userId]
    );

    const inserted = await query(
      `
      INSERT INTO provider_kyc_submissions (
        user_id, applicant_name, role, registration_type, document_summary, documents, business_name, gst_number, email, phone, address, priority, status
      )
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, 'pending')
      RETURNING
        id,
        applicant_name AS "applicant",
        role,
        registration_type AS "registrationType",
        document_summary AS "document",
        documents,
        business_name AS "businessName",
        gst_number AS "gstNumber",
        email,
        priority,
        status,
        created_at AS "submittedAt"
      `,
      [
        userId,
        applicantName,
        role,
        registrationType,
        documentSummary,
        JSON.stringify(documents),
        businessName,
        gstNumber,
        email,
        phone,
        address,
        priority
      ]
    );

    const row = inserted.rows[0];
    try {
      await notifyAdminUsersOfKyc(userId, row.id, applicantName, role, { phone, email });
    } catch (notifyError) {
      console.warn("[kyc] admin notify failed:", notifyError?.message || notifyError);
    }

    res.status(201).json({
      submission: {
        id: row.id,
        applicant: row.applicant,
        role: row.role,
        registrationType: row.registrationType,
        document: row.document,
        documents: normalizeKycDocuments(row.documents),
        businessName: row.businessName,
        gstNumber: row.gstNumber,
        email: row.email,
        priority: row.priority,
        status: row.status,
        submitted: row.submittedAt
      }
    });
  } catch (error) {
    console.error("[kyc] submit failed:", error?.message || error);
    res.status(500).json({ message: "Failed to submit KYC", error: error?.message || String(error) });
  }
});

router.get("/v1/admin/kyc", authRequired, requireRole("admin"), async (req, res) => {
  try {
    await ensureProviderKycTable();
    const status = String(req.query.status || "").trim().toLowerCase();
    const result = await query(
      `
      SELECT
        k.id,
        k.applicant_name AS "applicant",
        k.role,
        k.registration_type AS "registrationType",
        k.document_summary AS "document",
        k.documents,
        k.priority,
        k.status,
        k.business_name AS "businessName",
        k.gst_number AS "gstNumber",
        k.email,
        k.phone,
        k.address,
        k.created_at AS "submitted",
        k.reviewed_at AS "reviewedAt",
        u.email AS "applicantEmail"
      FROM provider_kyc_submissions k
      LEFT JOIN learn_users u ON u.id = k.user_id
      WHERE ($1::TEXT = '' OR k.status = $1)
        AND k.status <> 'superseded'
      ORDER BY
        CASE WHEN k.status = 'pending' THEN 0 ELSE 1 END,
        k.created_at DESC
      LIMIT 200
      `,
      [status === "pending" || status === "approved" || status === "rejected" ? status : ""]
    );
    res.json({
      submissions: result.rows.map((row) => ({
        ...row,
        documents: normalizeKycDocuments(row.documents),
        submitted: row.submitted ? new Date(row.submitted).toISOString() : null
      })),
      pendingCount: result.rows.filter((row) => row.status === "pending").length
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to load KYC submissions", error: error?.message || String(error) });
  }
});

async function requireApprovedProvider(userId) {
  await ensureProviderKycTable();
  const result = await query(
    `
    SELECT id
    FROM provider_kyc_submissions
    WHERE user_id = $1 AND status = 'approved'
    ORDER BY reviewed_at DESC NULLS LAST, created_at DESC
    LIMIT 1
    `,
    [userId]
  );
  return Boolean(result.rows[0]);
}

async function ensureProviderEquipmentTable() {
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS provider_equipment (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Equipment',
      daily_rate TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `
  );
}

router.get("/v1/provider/equipment", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    if (!(await requireApprovedProvider(userId))) {
      res.status(403).json({ message: "Admin must approve your provider registration before you can add equipment." });
      return;
    }
    await ensureProviderEquipmentTable();
    const result = await query(
      `
      SELECT id, name, category, daily_rate AS "dailyRate", created_at AS "createdAt"
      FROM provider_equipment
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT 100
      `,
      [userId]
    );
    res.json({ equipment: result.rows });
  } catch (error) {
    res.status(500).json({ message: "Failed to load equipment", error: error?.message || String(error) });
  }
});

router.post("/v1/provider/equipment", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    if (!(await requireApprovedProvider(userId))) {
      res.status(403).json({ message: "Admin must approve your provider registration before you can add equipment." });
      return;
    }
    const name = String(req.body?.name || "").trim().slice(0, 160);
    const category = String(req.body?.category || "Equipment").trim().slice(0, 80) || "Equipment";
    const dailyRate = String(req.body?.dailyRate || "").trim().slice(0, 40) || null;
    if (name.length < 2) {
      res.status(400).json({ message: "Enter the equipment name." });
      return;
    }
    await ensureProviderEquipmentTable();
    const inserted = await query(
      `
      INSERT INTO provider_equipment (user_id, name, category, daily_rate)
      VALUES ($1, $2, $3, $4)
      RETURNING id, name, category, daily_rate AS "dailyRate", created_at AS "createdAt"
      `,
      [userId, name, category, dailyRate]
    );
    res.status(201).json({ equipment: inserted.rows[0] });
  } catch (error) {
    res.status(500).json({ message: "Failed to add equipment", error: error?.message || String(error) });
  }
});

async function ensureProviderListingsTable() {
  await ensureLearnUsersTable();
  await query(
    `
    CREATE TABLE IF NOT EXISTS provider_listings (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES learn_users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Equipment',
      channel TEXT NOT NULL DEFAULT 'Rental',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      reviewed_at TIMESTAMPTZ
    )
    `
  );
  await query(`ALTER TABLE provider_listings ADD COLUMN IF NOT EXISTS rc_number TEXT`);
  await query(`ALTER TABLE provider_listings ADD COLUMN IF NOT EXISTS removal_reason TEXT`);
  await query(`ALTER TABLE provider_listings ADD COLUMN IF NOT EXISTS image_url TEXT`);
  await query(`ALTER TABLE provider_listings ADD COLUMN IF NOT EXISTS daily_rate NUMERIC`);
  await query(`ALTER TABLE provider_listings ADD COLUMN IF NOT EXISTS rate_unit TEXT`);
  await query(`ALTER TABLE provider_listings ADD COLUMN IF NOT EXISTS location_label TEXT`);
  await query(`ALTER TABLE provider_listings ADD COLUMN IF NOT EXISTS location_lat DOUBLE PRECISION`);
  await query(`ALTER TABLE provider_listings ADD COLUMN IF NOT EXISTS location_lng DOUBLE PRECISION`);
  await query(`ALTER TABLE provider_listings ADD COLUMN IF NOT EXISTS radius_km NUMERIC`);
  await query(`ALTER TABLE provider_listings ADD COLUMN IF NOT EXISTS booking_mode TEXT NOT NULL DEFAULT 'instant'`);
}

function listingCoord(value, max) {
  return parseRentalCoord(value, max);
}

function listingRadiusKm(value) {
  return parseMaxRadiusKm(value);
}

function listingMoney(value) {
  const amount = Number(String(value ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function listingImageUrl(value) {
  const url = String(value || "").trim();
  if (!/^https?:\/\//i.test(url)) return null;
  return url.slice(0, 500);
}

function adminListingCategory(channel) {
  const value = String(channel || "").trim().toLowerCase();
  if (value === "services" || value === "service") return "Services";
  if (value === "educators" || value === "education") return "Education";
  return "Products";
}

function adminListingStatus(status) {
  const value = String(status || "").trim().toLowerCase();
  if (value === "approved") return "Approved";
  if (value === "unpublished") return "Unpublished";
  return "Pending";
}

router.post("/v1/provider/listings", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    const title = String(req.body?.title || "").trim().slice(0, 160);
    const category = String(req.body?.category || "Equipment").trim().slice(0, 80) || "Equipment";
    const channelRaw = String(req.body?.channel || "Rental").trim();
    const channel = ["Store", "Rental", "Services", "Educators"].includes(channelRaw) ? channelRaw : "Rental";
    const imageUrl = listingImageUrl(req.body?.imageUrl);
    const dailyRate = listingMoney(req.body?.dailyRate);
    const rateUnit = String(req.body?.rateUnit || "").trim().slice(0, 40) || null;
    const locationLabel = String(req.body?.locationLabel || "").trim().slice(0, 160) || null;
    const locationLat = listingCoord(req.body?.locationLat, 90);
    const locationLng = listingCoord(req.body?.locationLng, 180);
    const radiusKm = listingRadiusKm(req.body?.radiusKm);
    let rcNumber = String(req.body?.rcNumber || req.body?.proofs?.fields?.rc_number || "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 16) || null;
    if (rcNumber && !/^[A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{4}$/.test(rcNumber)) {
      res.status(400).json({ message: "Enter the RC number in the vehicle registration format, such as TS09AB1234." });
      return;
    }
    if (title.length < 2) {
      res.status(400).json({ message: "Enter the listing name." });
      return;
    }
    await ensureProviderKycTable();
    const approvedKyc = await query(
      `
      SELECT id
      FROM provider_kyc_submissions
      WHERE user_id = $1 AND status = 'approved'
      LIMIT 1
      `,
      [userId]
    );
    if (!approvedKyc.rows[0]) {
      res.status(403).json({
        message: "Admin must approve your provider registration before you can add listings."
      });
      return;
    }
    let proofPacket;
    try {
      proofPacket = await listingProofs.prepareProofPacket({
        userId,
        category,
        channel,
        title,
        proofs: req.body?.proofs
      });
      if (proofPacket.rcNumber) rcNumber = proofPacket.rcNumber;
    } catch (error) {
      res.status(error.status || 422).json({ message: error.message || "Listing proofs could not be checked." });
      return;
    }
    await ensureProviderListingsTable();
    const recentDuplicate = await query(
      `
      SELECT id, title, category, channel, status, rc_number AS "rcNumber", image_url AS "imageUrl", daily_rate AS "dailyRate", rate_unit AS "rateUnit", created_at AS "createdAt"
      FROM provider_listings
      WHERE user_id = $1
        AND lower(trim(title)) = lower(trim($2))
        AND lower(trim(category)) = lower(trim($3))
        AND channel = $4
        AND COALESCE(daily_rate, -1) = COALESCE($5::numeric, -1)
        AND created_at > NOW() - INTERVAL '30 seconds'
      ORDER BY id DESC
      LIMIT 1
      `,
      [userId, title, category, channel, dailyRate]
    );
    if (recentDuplicate.rows[0]) {
      res.status(200).json({ listing: recentDuplicate.rows[0], deduplicated: true });
      return;
    }
    const inserted = await query(
      `
      INSERT INTO provider_listings (
        user_id, title, category, channel, status, rc_number, image_url, daily_rate, rate_unit,
        location_label, location_lat, location_lng, radius_km
      )
      VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING id, title, category, channel, status, rc_number AS "rcNumber", image_url AS "imageUrl", daily_rate AS "dailyRate", rate_unit AS "rateUnit", created_at AS "createdAt"
      `,
      [userId, title, category, channel, rcNumber, imageUrl, dailyRate, rateUnit, locationLabel, locationLat, locationLng, radiusKm]
    );
    try {
      await listingProofs.saveProofPacket(inserted.rows[0].id, userId, proofPacket);
    } catch (error) {
      await query(`DELETE FROM provider_listings WHERE id = $1 AND user_id = $2`, [inserted.rows[0].id, userId]);
      throw error;
    }
    res.status(201).json({ listing: inserted.rows[0] });
    notifyRentalUser(userId, "Listing submitted", `${title} was sent for approval.`, "rental_listing_submitted");
  } catch (error) {
    res.status(500).json({ message: "Failed to submit listing", error: error?.message || String(error) });
  }
});

router.get("/v1/rentals/listings", authOptional, (req, res) =>
  handleGetRentalListings(req, res, {
    query,
    ensureProviderListingsTable,
    ensureListingProofTables: listingProofs.ensureListingProofTables,
    pauseExpiredListings: () => listingProofs.pauseExpiredListings(notifyRentalUser)
  })
);

router.patch("/v1/provider/listings/:id", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    const listingId = Number(req.params.id);
    if (!Number.isFinite(userId) || userId <= 0 || !Number.isFinite(listingId) || listingId <= 0) {
      res.status(400).json({ message: "Invalid listing" });
      return;
    }
    const imageUrl = listingImageUrl(req.body?.imageUrl);
    const dailyRate = listingMoney(req.body?.dailyRate);
    const rateUnit = String(req.body?.rateUnit || "").trim().slice(0, 40) || null;
    const title = req.body?.title == null ? null : String(req.body.title).trim().slice(0, 160);
    if (title != null && title.length < 2) {
      res.status(400).json({ message: "Enter the listing name." });
      return;
    }
    if (!imageUrl && !dailyRate && !rateUnit && !title) {
      res.status(400).json({ message: "Nothing to update" });
      return;
    }
    await ensureProviderListingsTable();
    const updated = await query(
      `
      UPDATE provider_listings
      SET
        image_url = COALESCE($3, image_url),
        daily_rate = COALESCE($4, daily_rate),
        rate_unit = COALESCE($5, rate_unit),
        title = COALESCE($6, title)
      WHERE id = $1 AND user_id = $2
      RETURNING id, title, image_url AS "imageUrl", daily_rate AS "dailyRate", rate_unit AS "rateUnit"
      `,
      [listingId, userId, imageUrl, dailyRate, rateUnit, title]
    );
    if (!updated.rows[0]) {
      res.status(404).json({ message: "Listing not found" });
      return;
    }
    res.json({ listing: updated.rows[0] });
  } catch (error) {
    res.status(500).json({ message: "Failed to update listing", error: error?.message || String(error) });
  }
});

router.get("/v1/provider/listings", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    await ensureProviderListingsTable();
    await listingProofs.ensureListingProofTables();
    await listingProofs.pauseExpiredListings(notifyRentalUser);
    const result = await query(
      `
      SELECT l.id, l.title, l.category, l.channel, l.status, l.rc_number AS "rcNumber", l.image_url AS "imageUrl", l.daily_rate AS "dailyRate", l.rate_unit AS "rateUnit", l.created_at AS "createdAt",
             proof.status AS "proofStatus", proof.admin_note AS "proofNote"
      FROM provider_listings l
      LEFT JOIN listing_proof_packets proof ON proof.listing_id = l.id
      WHERE l.user_id = $1
      ORDER BY l.created_at DESC
      LIMIT 100
      `,
      [userId]
    );
    res.json({ listings: result.rows });
  } catch (error) {
    res.status(500).json({ message: "Failed to load listings", error: error?.message || String(error) });
  }
});

router.delete("/v1/provider/listings/:id", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    const listingId = Number(req.params.id);
    if (!Number.isFinite(userId) || userId <= 0 || !Number.isFinite(listingId) || listingId <= 0) {
      res.status(400).json({ message: "Invalid listing" });
      return;
    }
    await ensureProviderListingsTable();
    const removed = await query(
      `DELETE FROM provider_listings WHERE id = $1 AND user_id = $2 RETURNING id`,
      [listingId, userId]
    );
    if (!removed.rows[0]) {
      res.status(404).json({ message: "Listing not found" });
      return;
    }
    await cacheDel(MARKETPLACE_LISTINGS_CACHE_KEY);
    res.json({ deleted: true, id: listingId });
  } catch (error) {
    res.status(500).json({ message: "Failed to delete listing", error: error?.message || String(error) });
  }
});

router.get("/v1/admin/listings", authRequired, requireRole("admin"), async (req, res) => {
  try {
    await ensureProviderListingsTable();
    await listingProofs.ensureListingProofTables();
    const result = await query(
      `
      SELECT
        l.id,
        l.title,
        l.category,
        l.channel,
        l.status,
        l.category AS "categoryName",
        l.rc_number AS "rcNumber",
        proof.status AS "proofStatus",
        l.removal_reason AS "removalReason",
        l.daily_rate AS "dailyRate",
        l.rate_unit AS "rateUnit",
        COALESCE(NULLIF(l.location_label, ''), NULLIF(u.location_label, '')) AS "locationLabel",
        COALESCE(l.radius_km, 10) AS "radiusKm",
        (
          COALESCE(l.location_lat, u.location_lat) IS NOT NULL
          AND COALESCE(l.location_lng, u.location_lng) IS NOT NULL
        ) AS "hasArea",
        l.created_at AS "submitted",
        u.full_name AS "submitterName",
        u.email AS "submitterEmail",
        u.role AS "submitterRole",
        u.avatar_url AS "submitterAvatarUrl"
      FROM provider_listings l
      LEFT JOIN learn_users u ON u.id = l.user_id
      LEFT JOIN listing_proof_packets proof ON proof.listing_id = l.id
      ORDER BY
        CASE WHEN l.status = 'pending' THEN 0 ELSE 1 END,
        l.created_at DESC
      LIMIT 200
      `
    );
    res.json({
      listings: result.rows.map((row) => ({
        id: row.id,
        category: adminListingCategory(row.channel),
        title: row.title,
        subtitle: row.rcNumber ? `${row.category || row.channel} · RC ${row.rcNumber} submitted for review` : row.category || row.channel,
        submitterName: row.submitterName || "Provider",
        submitterEmail: row.submitterEmail || "",
        submitterRole: row.submitterRole || "Provider",
        submitterAvatarUrl: row.submitterAvatarUrl || null,
        date: row.submitted ? new Date(row.submitted).toISOString() : null,
        flags: 0,
        rate: row.dailyRate == null ? null : Number(row.dailyRate),
        rateUnit: row.rateUnit || "",
        locationLabel: row.locationLabel || "",
        radiusKm: row.radiusKm == null ? 10 : Number(row.radiusKm),
        hasArea: Boolean(row.hasArea),
        channel: row.channel || "",
        categoryName: row.categoryName || "",
        rcNumber: row.rcNumber || "",
        proofStatus: row.proofStatus || "",
        removalReason: row.removalReason || "",
        status: adminListingStatus(row.status)
      }))
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to load listings", error: error?.message || String(error) });
  }
});

function notifyRentalUser(userId, title, body, type, metadata = null) {
  const id = Number(userId);
  if (!Number.isFinite(id) || id <= 0) return;
  const readableNote = `${String(title || "Cropvibe")}. ${String(body || "")}`.trim();
  const bookingId = Number(metadata?.bookingId);
  const note = Number.isFinite(bookingId) && bookingId > 0
    ? JSON.stringify({ kind: "rental_booking", bookingId, message: readableNote })
    : readableNote;
  const kind = String(type || "rental_update");
  void (async () => {
    try {
      await ensureSocialNotificationsTable();
      await query(
        `
        INSERT INTO social_notifications (user_id, actor_id, type, is_read, comment_excerpt)
        VALUES ($1, $1, $2, false, $3)
        `,
        [id, kind, note.slice(0, 500)]
      );
      emitNotificationSync(id, { unreadDelta: 1 });
    } catch {
      // Push can still be delivered when the in-app row cannot be saved.
    }
    await sendPushToUser(id, {
      title: String(title || "Cropvibe"),
      body: String(body || ""),
      data: { type: kind, title: String(title || ""), body: String(body || "") }
    }).catch(() => undefined);
  })();
}

async function ensureRentalBookingsTable() {
  await ensureRentalBookingsSchema(query, ensureLearnUsersTable);
}

router.get("/v1/provider/listings/:id/availability", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    const listingId = Number(req.params.id);
    if (!Number.isFinite(userId) || userId <= 0 || !Number.isFinite(listingId) || listingId <= 0) {
      res.status(400).json({ message: "Invalid listing" });
      return;
    }
    await ensureProviderListingsTable();
    await ensureRentalBookingsTable();
    const owner = await query(`SELECT id FROM provider_listings WHERE id = $1 AND user_id = $2 LIMIT 1`, [listingId, userId]);
    if (!owner.rows[0]) {
      res.status(404).json({ message: "Listing not found" });
      return;
    }
    const availability = await getListingAvailability(query, listingId);
    res.json({ availability });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "Could not load availability" });
  }
});

router.put("/v1/provider/listings/:id/availability", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    const listingId = Number(req.params.id);
    if (!Number.isFinite(userId) || userId <= 0 || !Number.isFinite(listingId) || listingId <= 0) {
      res.status(400).json({ message: "Invalid listing" });
      return;
    }
    await ensureProviderListingsTable();
    await ensureRentalBookingsTable();
    const availability = await saveListingAvailability(query, {
      listingId,
      providerUserId: userId,
      bookingMode: req.body?.bookingMode,
      weeklyRules: req.body?.weeklyRules,
      blackouts: req.body?.blackouts
    });
    res.json({ availability });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "Could not save availability" });
  }
});

router.get("/v1/rentals/listings/:listingId/slots", authRequired, async (req, res) => {
  try {
    const listingId = String(req.params.listingId || "").trim();
    const date = String(req.query?.date || "").trim().slice(0, 40);
    if (!listingId || date.length < 4) {
      res.status(400).json({ message: "Choose a listing and date." });
      return;
    }
    await ensureProviderListingsTable();
    await ensureRentalBookingsTable();
    const slots = await getAvailableSlots(query, listingId, date);
    const listingRes = await query(
      `SELECT daily_rate AS "dailyRate", rate_unit AS "rateUnit", COALESCE(booking_mode, 'instant') AS "bookingMode" FROM provider_listings WHERE id::text = $1 LIMIT 1`,
      [listingId]
    );
    const meta = listingRes.rows[0] || {};
    res.json({
      date,
      slots,
      bookingMode: meta.bookingMode || "instant",
      dailyRate: meta.dailyRate ?? null,
      rateUnit: meta.rateUnit ?? null,
      reservationMinutes: getReservationMinutes()
    });
  } catch (error) {
    res.status(500).json({ message: "Could not load time slots", error: error?.message || String(error) });
  }
});

router.post("/v1/rentals/checkout/reserve", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const location = String(req.body?.location || "").trim().slice(0, 80);
    const note = String(req.body?.note || "").trim().slice(0, 500);
    const methodRaw = String(req.body?.method || "").trim().toLowerCase();
    const method = methodRaw ? payuMethod(methodRaw) : null;
    if (methodRaw && !method) {
      res.status(400).json({ message: "Choose UPI, card, net banking, or wallet." });
      return;
    }

    await ensureProviderListingsTable();
    await ensureRentalBookingsTable();

    // Validate PayU configuration & email BEFORE reserving slots if immediate payment is requested.
    let payuEmail = "";
    let payuFirstname = "Customer";
    let payuPhone = "";
    let config = null;
    if (method) {
      config = payuConfig();
      const secretErr = assertPayuSecrets(config);
      if (secretErr) {
        res.status(503).json({ message: secretErr });
        return;
      }
      const profile = await query(`SELECT full_name, email, phone FROM learn_users WHERE id = $1 LIMIT 1`, [userId]);
      payuEmail = cleanText(req.body?.email || profile.rows[0]?.email, 80);
      payuFirstname = cleanText(req.body?.firstname || profile.rows[0]?.full_name, 60) || "Customer";
      payuPhone = String(req.body?.phone || profile.rows[0]?.phone || "").replace(/\D/g, "").slice(-10);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payuEmail)) {
        res.status(400).json({ message: "Enter a valid email for PayU, such as name@gmail.com." });
        return;
      }
    }

    const reserved = await reserveCartCheckout(pool, { userId, items, location, note });

    let payment = null;
    if (method && config) {
      const amount = formatPayuAmount(reserved.totalAmount);
      const productinfo = cleanText(
        reserved.bookings.map((b) => b.title).join(", "),
        100
      ) || "Cropvibe rental";
      const txnid = `cv${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`.slice(0, 25);
      const startToken = crypto.randomBytes(24).toString("hex");
      const returnUrl = payuReturnUrl(
        req.body?.returnUrl || `${String(process.env.WEB_APP_URL || "").replace(/\/$/, "")}/rentals`
      );
      await ensurePayuCheckoutTable();
      await query(
        `
        INSERT INTO payu_checkouts (
          txnid, user_id, amount, productinfo, firstname, email, phone, method, start_token, status, booking_id, checkout_group_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'created', $10, $11)
        `,
        [
          txnid,
          userId,
          amount,
          productinfo,
          payuFirstname,
          payuEmail,
          payuPhone,
          methodRaw,
          startToken,
          reserved.bookings.length === 1 ? reserved.bookings[0].id : null,
          reserved.checkoutGroupId
        ]
      );
      await query(`UPDATE payu_checkouts SET return_url = $2 WHERE txnid = $1`, [txnid, returnUrl]);
      await attachPayuTxnToGroup(query, reserved.checkoutGroupId, txnid);
      payment = {
        txnid,
        mode: config.live ? "live" : "test",
        startUrl: `${publicApiBase(req)}/api/v1/payments/payu/start/${startToken}`,
        amount
      };
    }

    res.status(201).json({
      checkoutGroupId: reserved.checkoutGroupId,
      bookings: reserved.bookings,
      totalAmount: reserved.totalAmount,
      reservationExpiresAt: reserved.reservationExpiresAt,
      reservationMinutes: reserved.reservationMinutes,
      payment
    });
    for (const booked of reserved.bookings || []) {
      const slotLabel = booked.date
        ? `${booked.date}${booked.time ? ` (${booked.time})` : ""}`
        : booked.time || "";
      notifyRentalUser(
        userId,
        "Payment required",
        `${booked.title}${slotLabel ? ` on ${slotLabel}` : ""} is reserved. Complete payment within ${reserved.reservationMinutes} minutes to confirm.`,
        "rental_booking_payment_due",
        { bookingId: booked.id }
      );
    }
  } catch (error) {
    res.status(error.status || 500).json({
      message: error.message || "Could not reserve slots for checkout",
      conflicts: error.conflicts || undefined
    });
  }
});

router.post("/v1/rentals/bookings/:id/cancel", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    const bookingId = Number(req.params.id);
    if (!Number.isFinite(userId) || userId <= 0 || !Number.isFinite(bookingId) || bookingId <= 0) {
      res.status(400).json({ message: "Invalid booking" });
      return;
    }
    await ensureRentalBookingsTable();
    const cancelled = await cancelBooking(query, { bookingId, userId });
    res.json({ booking: cancelled });
    if (cancelled.providerUserId) {
      notifyRentalUser(
        cancelled.providerUserId,
        "Booking cancelled",
        `${cancelled.title} for ${cancelled.date}${cancelled.time ? ` (${cancelled.time})` : ""} was cancelled by the customer.`,
        "rental_booking_cancelled",
        { bookingId: cancelled.id }
      );
    }
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "Could not cancel booking" });
  }
});

router.post("/v1/rentals/bookings", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    const listingId = String(req.body?.listingId || "").trim().slice(0, 80);
    const location = String(req.body?.location || "").trim().slice(0, 80);
    const bookingDate = String(req.body?.date || req.body?.bookingDate || "").trim().slice(0, 40);
    const startTime = String(req.body?.startTime || "").trim().slice(0, 20);
    const endTime = String(req.body?.endTime || "").trim().slice(0, 20);
    const bookingTime = String(req.body?.time || req.body?.bookingTime || startTime || "").trim().slice(0, 20);
    const note = String(req.body?.note || "").trim().slice(0, 500);
    await ensureProviderListingsTable();
    await ensureRentalBookingsTable();

    // Book Now engine: listing + date + time range → held slot + provider notify.
    if (listingId && bookingTime) {
      try {
        const created = await createHeldBooking(query, {
          userId,
          listingId,
          location,
          bookingDate,
          bookingTime,
          startTime,
          endTime,
          note
        });
        const slotSummary = created.booking?.time || bookingTime;
        res.status(201).json({ booking: created.booking });
        notifyRentalUser(
          userId,
          "Booking requested",
          `Your request for ${created.listingTitle} on ${bookingDate} (${slotSummary}) was sent to the provider.`,
          "rental_booking_requested"
        );
        if (created.providerUserId > 0) {
          notifyRentalUser(
            created.providerUserId,
            "New booking request",
            `${created.listingTitle} requested for ${bookingDate} (${slotSummary}). Approve or reject in provider bookings.`,
            "rental_booking_created",
            { bookingId: created.booking?.id }
          );
        }
        return;
      } catch (err) {
        res.status(err.status || 500).json({ message: err.message || "Failed to save booking" });
        return;
      }
    }

    // Legacy cart path (no time): keep creating pending until multi-item checkout moves to the engine.
    const title = String(req.body?.title || "").trim().slice(0, 180);
    const category = String(req.body?.category || "").trim().slice(0, 80);
    if (title.length < 2 || bookingDate.length < 4) {
      res.status(400).json({ message: "A booking needs an item, a date, and a time slot." });
      return;
    }
    let providerUserId = 0;
    if (listingId) {
      const owner = await query(`SELECT user_id FROM provider_listings WHERE id::text = $1 LIMIT 1`, [listingId]);
      providerUserId = Number(owner.rows[0]?.user_id) || 0;
      if (providerUserId === userId) {
        res.status(400).json({ message: "You cannot book your own listing." });
        return;
      }
    }
    const inserted = await query(
      `
      INSERT INTO rental_bookings (user_id, listing_id, title, category, location, booking_date, note, status, provider_user_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8)
      RETURNING ${bookingSelectColumns()}
      `,
      [userId, listingId || null, title, category, location, bookingDate, note, providerUserId || null]
    );
    res.status(201).json({ booking: inserted.rows[0] });
    notifyRentalUser(
      userId,
      "Booking requested",
      `Your booking request for ${title} on ${bookingDate} was submitted.`,
      "rental_booking_requested"
    );
    if (providerUserId > 0) {
      notifyRentalUser(providerUserId, "New booking", `${title} was booked for ${bookingDate}.`, "rental_booking_created", { bookingId: inserted.rows[0]?.id });
    }
  } catch (error) {
    res.status(500).json({ message: "Failed to save booking", error: error?.message || String(error) });
  }
});

router.post("/v1/rentals/bookings/:id/pay", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    const bookingId = Number(req.params.id);
    if (!Number.isFinite(userId) || userId <= 0 || !Number.isFinite(bookingId) || bookingId <= 0) {
      res.status(400).json({ message: "Invalid booking" });
      return;
    }
    const config = payuConfig();
    const secretErr = assertPayuSecrets(config);
    if (secretErr) {
      res.status(503).json({ message: secretErr });
      return;
    }
    const method = payuMethod(req.body?.method);
    if (!method) {
      res.status(400).json({ message: "Choose UPI, card, net banking, or wallet." });
      return;
    }
    await ensureRentalBookingsTable();
    const booking = await getPayableBooking(query, { bookingId, userId });
    const profile = await query(
      `SELECT full_name, email, phone FROM learn_users WHERE id = $1 LIMIT 1`,
      [userId]
    );
    const email = cleanText(req.body?.email || profile.rows[0]?.email, 80);
    const firstname = cleanText(req.body?.firstname || profile.rows[0]?.full_name, 60) || "Customer";
    const phone = String(req.body?.phone || profile.rows[0]?.phone || "").replace(/\D/g, "").slice(-10);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ message: "PayU needs an email address. Add one on your profile, then try again." });
      return;
    }
    const amount = formatPayuAmount(booking.amount);
    const productinfo = cleanText(booking.title, 100) || "Cropvibe rental";
    const txnid = `cv${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`.slice(0, 25);
    const startToken = crypto.randomBytes(24).toString("hex");
    const returnUrl = payuReturnUrl(req.body?.returnUrl || `${String(process.env.WEB_APP_URL || "").replace(/\/$/, "")}/rentals`);
    await ensurePayuCheckoutTable();
    await query(
      `
      INSERT INTO payu_checkouts (txnid, user_id, amount, productinfo, firstname, email, phone, method, start_token, status, booking_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'created', $10)
      `,
      [txnid, userId, amount, productinfo, firstname, email, phone, String(req.body.method).toLowerCase(), startToken, bookingId]
    );
    await query(`UPDATE payu_checkouts SET return_url = $2 WHERE txnid = $1`, [txnid, returnUrl]);
    await attachPayuTxn(query, bookingId, txnid);
    res.json({
      txnid,
      mode: config.live ? "live" : "test",
      startUrl: `${publicApiBase(req)}/api/v1/payments/payu/start/${startToken}`,
      bookingId,
      amount,
      paymentDueAt: booking.paymentDueAt
    });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "Could not start payment" });
  }
});

router.get("/v1/rentals/bookings", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    await ensureRentalBookingsTable();
    await expireStaleBookings(query);
    const result = await query(
      `
      SELECT ${bookingSelectColumns()}
      FROM rental_bookings
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT 100
      `,
      [userId]
    );
    res.json({ bookings: result.rows });
  } catch (error) {
    res.status(500).json({ message: "Failed to load bookings", error: error?.message || String(error) });
  }
});

router.get("/v1/provider/bookings", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    await ensureProviderListingsTable();
    await ensureRentalBookingsTable();
    await expireStaleBookings(query);
    const result = await query(
      `
      SELECT *
      FROM (
        SELECT DISTINCT ON (b.id)
          b.id,
          b.booking_code AS "bookingCode",
          b.listing_id AS "listingId",
          b.title,
          b.category,
          b.location,
          b.booking_date AS "date",
          b.booking_time AS "time",
          b.note,
          b.status,
          b.amount,
          b.hold_expires_at AS "holdExpiresAt",
          b.payment_due_at AS "paymentDueAt",
          b.created_at AS "createdAt",
          u.full_name AS "customerName",
          u.phone AS "customerPhone",
          l.rate_unit AS "rateUnit"
        FROM rental_bookings b
        JOIN provider_listings l
          ON l.user_id = $1
         AND (
           NULLIF(b.listing_id, '') = l.id::text
           OR (
             COALESCE(NULLIF(b.listing_id, ''), '') = ''
             AND lower(b.title) = lower(l.title)
           )
         )
        LEFT JOIN learn_users u ON u.id = b.user_id
        ORDER BY b.id, l.created_at DESC
      ) rows
      ORDER BY "createdAt" DESC
      LIMIT 200
      `,
      [userId]
    );
    res.json({ bookings: result.rows });
  } catch (error) {
    res.status(500).json({ message: "Failed to load bookings", error: error?.message || String(error) });
  }
});

router.patch("/v1/provider/bookings/:id", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    const bookingId = Number(req.params.id);
    const status = String(req.body?.status || "").trim().toLowerCase();
    if (!Number.isFinite(userId) || userId <= 0 || !Number.isFinite(bookingId) || bookingId <= 0) {
      res.status(400).json({ message: "Invalid booking" });
      return;
    }
    if (status !== "approved" && status !== "rejected") {
      res.status(400).json({ message: "Choose approve or reject." });
      return;
    }
    await ensureProviderListingsTable();
    await ensureRentalBookingsTable();
    const decided = await decideHeldBooking(query, {
      bookingId,
      providerUserId: userId,
      status: status === "approved" ? "approved" : "rejected"
    });
    res.json({ booking: decided.booking });
    if (decided.next === "rejected") {
      notifyRentalUser(
        decided.customerId,
        "Booking declined",
        `${decided.title} was declined by the provider.`,
        "rental_booking_rejected",
        { bookingId }
      );
    } else {
      notifyRentalUser(
        decided.customerId,
        "Payment required",
        `${decided.title} was approved. Complete payment within 30 minutes to confirm.`,
        "rental_booking_payment_due",
        { bookingId }
      );
    }
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "Failed to update booking" });
  }
});

router.get("/v1/admin/bookings", authRequired, requireRole("admin"), async (req, res) => {
  try {
    await ensureRentalBookingsTable();
    await expireStaleBookings(query);
    const result = await query(
      `
      SELECT
        b.id,
        b.title,
        b.category,
        b.location,
        b.booking_date AS "date",
        b.booking_time AS "time",
        b.note,
        b.status,
        b.created_at AS "createdAt",
        u.full_name AS "customerName",
        u.email AS "customerEmail",
        u.phone AS "customerPhone"
      FROM rental_bookings b
      LEFT JOIN learn_users u ON u.id = b.user_id
      ORDER BY b.created_at DESC
      LIMIT 200
      `
    );
    const label = (status) => {
      const s = String(status || "pending").toLowerCase();
      if (s === "confirmed" || s === "approved") return "Confirmed";
      if (s === "rejected") return "Rejected";
      if (s === "reserved") return "Temporarily reserved";
      if (s === "payment_pending") return "Payment pending";
      if (s === "payment_failed") return "Payment failed";
      if (s === "cancelled") return "Cancelled";
      if (s === "refund_required") return "Refund initiated";
      if (s === "held") return "Awaiting provider";
      if (s === "expired") return "Expired";
      return "Pending";
    };
    res.json({
      bookings: result.rows.map((row) => ({
        id: row.id,
        title: row.title,
        category: row.category || "Rental",
        location: row.location || "",
        date: row.date || "",
        note: [row.time, row.note].filter(Boolean).join(" · "),
        status: label(row.status),
        createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
        customerName: row.customerName || "Customer",
        customerEmail: row.customerEmail || "",
        customerPhone: row.customerPhone || ""
      }))
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to load bookings", error: error?.message || String(error) });
  }
});

router.post("/v1/admin/listings/:id/respond", authRequired, requireRole("admin"), async (req, res) => {
  try {
    const listingId = Number(req.params.id);
    const action = String(req.body?.action || "").trim().toLowerCase();
    if (!Number.isFinite(listingId) || listingId <= 0) {
      res.status(400).json({ message: "Invalid listing" });
      return;
    }
    if (action !== "approve" && action !== "unpublish") {
      res.status(400).json({ message: "Choose approve or unpublish." });
      return;
    }
    const reason = String(req.body?.reason || "").trim().slice(0, 500);
    if (action === "unpublish" && reason.length < 3) {
      res.status(400).json({ message: "A removal reason is required" });
      return;
    }
    const status = action === "approve" ? "approved" : "unpublished";
    await ensureProviderListingsTable();
    if (action === "approve") {
      const proofStatus = await listingProofs.packetStatus(listingId);
      if (proofStatus === "clearer_photo") {
        res.status(409).json({ message: "Ask the provider to upload a clearer proof before approving this listing." });
        return;
      }
    }
    const updated = await query(
      `
      UPDATE provider_listings
      SET status = $2, reviewed_at = NOW(), removal_reason = $3
      WHERE id = $1
      RETURNING id, status, user_id AS "userId", title
      `,
      [listingId, status, action === "unpublish" ? reason : null]
    );
    if (!updated.rows[0]) {
      res.status(404).json({ message: "Listing not found" });
      return;
    }
    if (action === "approve") {
      await listingProofs.markPacketVerified(listingId);
    }
    await cacheDel(MARKETPLACE_LISTINGS_CACHE_KEY);
    res.json({ listing: { id: listingId, status: adminListingStatus(status) } });
    notifyRentalUser(
      updated.rows[0].userId,
      status === "approved" ? "Listing approved" : "Listing unpublished",
      `${updated.rows[0].title || "Your listing"} is ${status}.`,
      status === "approved" ? "rental_listing_approved" : "rental_listing_unpublished"
    );
  } catch (error) {
    res.status(500).json({ message: "Failed to update listing", error: error?.message || String(error) });
  }
});

router.get("/v1/provider/kyc/status", authRequired, async (req, res) => {
  try {
    await ensureProviderKycTable();
    const userId = Number(req.user.userId);
    if (!Number.isFinite(userId) || userId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    const [result, bank] = await Promise.all([
      query(
        `
        SELECT
          id,
          status,
          created_at AS "submittedAt",
          reviewed_at AS "reviewedAt",
          admin_note AS "adminNote"
        FROM provider_kyc_submissions
        WHERE user_id = $1 AND status <> 'superseded'
        ORDER BY created_at DESC
        LIMIT 1
        `,
        [userId]
      ),
      providerKycIdentity.getProviderBankStatus(userId).catch(() => ({
        bankVerified: false,
        bankLast4: null,
        bankIfsc: null,
        bankHolderName: null
      }))
    ]);
    const row = result.rows[0];
    const bankFields = {
      bankVerified: Boolean(bank?.bankVerified),
      bankLast4: bank?.bankLast4 || null,
      bankIfsc: bank?.bankIfsc || null,
      bankHolderName: bank?.bankHolderName || null
    };
    if (!row) {
      res.json({ status: "not_submitted", submission: null, ...bankFields });
      return;
    }
    res.json({
      status: row.status,
      submission: {
        id: row.id,
        status: row.status,
        submitted: row.submittedAt ? new Date(row.submittedAt).toISOString() : null,
        reviewedAt: row.reviewedAt ? new Date(row.reviewedAt).toISOString() : null,
        adminNote: row.adminNote || null
      },
      ...bankFields
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to load KYC status", error: error?.message || String(error) });
  }
});

router.post("/v1/admin/kyc/:id/respond", authRequired, requireRole("admin"), async (req, res) => {
  try {
    await ensureProviderKycTable();
    await ensureSocialNotificationsTable();
    const submissionId = Number(req.params.id);
    const adminUserId = Number(req.user.userId);
    const action = String(req.body?.action || "").trim().toLowerCase();
    const adminNote = String(req.body?.note || "").trim().slice(0, 400) || null;
    if (!Number.isFinite(submissionId) || submissionId <= 0) {
      res.status(400).json({ message: "Invalid submission id" });
      return;
    }
    if (!Number.isFinite(adminUserId) || adminUserId <= 0) {
      res.status(401).json({ message: "Invalid auth session" });
      return;
    }
    if (action !== "approve" && action !== "reject") {
      res.status(400).json({ message: "action must be approve or reject" });
      return;
    }
    const nextStatus = action === "approve" ? "approved" : "rejected";
    const updated = await query(
      `
      UPDATE provider_kyc_submissions
      SET
        status = $2,
        admin_note = $3,
        reviewed_by = $4,
        reviewed_at = NOW(),
        updated_at = NOW()
      WHERE id = $1 AND status = 'pending'
      RETURNING
        id,
        user_id AS "userId",
        applicant_name AS "applicant",
        role,
        document_summary AS "document",
        priority,
        status
      `,
      [submissionId, nextStatus, adminNote, adminUserId]
    );
    if (!updated.rows[0]) {
      res.status(404).json({ message: "Pending KYC submission not found" });
      return;
    }
    const row = updated.rows[0];
    const message = await notifyApplicantOfKycDecision({
      userId: row.userId,
      submissionId: row.id,
      status: nextStatus,
      adminNote
    });
    await query(
      `
      INSERT INTO social_notifications (user_id, actor_id, type, is_read, comment_excerpt)
      VALUES ($1, $2, $3, false, $4)
      `,
      [
        row.userId,
        adminUserId,
        nextStatus === "approved" ? "provider_kyc_approved" : "provider_kyc_rejected",
        message
      ]
    );
    emitNotificationSync(row.userId, { unreadDelta: 1 });
    res.json({ submission: row });
  } catch (error) {
    res.status(500).json({ message: "Failed to update KYC submission", error: error?.message || String(error) });
  }
});

function sendProofError(res, error, fallback) {
  res.status(error.status || 500).json({ message: error.message || fallback });
}

router.get("/v1/listing-proofs/requirements", authRequired, (req, res) => {
  res.json({
    requirements: listingProofs.requirementsFor(req.query?.category, req.query?.channel, req.query?.title)
  });
});

router.post("/v1/listing-proofs/verify", authRequired, async (req, res) => {
  try {
    const kind = String(req.body?.kind || "").trim().toLowerCase();
    const idNumber = String(req.body?.idNumber || "").trim();
    if (kind === "rc") {
      res.json({ verified: await providerKycIdentity.verifyVehicleRc(idNumber) });
      return;
    }
    if (kind === "dl") {
      res.json({
        verified: await providerKycIdentity.verifyDrivingLicense(idNumber, req.body?.dob, req.body?.vehicleClass)
      });
      return;
    }
    if (kind === "gstin") {
      res.json({ verified: await providerKycIdentity.verifyGstin(idNumber) });
      return;
    }
    if (kind === "udyam") {
      res.json({ verified: await providerKycIdentity.verifyUdyam(idNumber) });
      return;
    }
    if (kind === "fssai") {
      res.json({ verified: await providerKycIdentity.verifyFssai(idNumber) });
      return;
    }
    res.status(400).json({ message: "Choose RC, driving license, GSTIN, Udyam, or FSSAI." });
  } catch (error) {
    sendProofError(res, error, "This number could not be verified.");
  }
});

router.post("/v1/listing-proofs/files", authRequired, (req, res) => {
  uploadProofMemory.single("file")(req, res, async (uploadError) => {
    try {
      if (uploadError) {
        res.status(400).json({ message: uploadError.message || "The proof file could not be uploaded." });
        return;
      }
      const userId = Number(req.user.userId);
      const saved = await listingProofs.saveProofFile(userId, req.file);
      res.status(201).json({ file: { id: saved.id, mimeType: saved.mimeType, filename: saved.filename } });
    } catch (error) {
      sendProofError(res, error, "The proof file could not be uploaded.");
    }
  });
});

router.get("/v1/listing-proofs/files/:id", authRequired, async (req, res) => {
  try {
    const file = await listingProofs.readProofFile(Number(req.params.id));
    const userId = Number(req.user.userId);
    const isAdmin = String(req.user.role || "").toLowerCase() === "admin";
    if (!file || (!isAdmin && Number(file.userId) !== userId)) {
      res.status(404).json({ message: "Proof file not found" });
      return;
    }
    res.set("Content-Type", file.mimeType);
    res.set("Cache-Control", "private, no-store");
    res.set("Content-Disposition", `inline; filename="${String(file.filename || "proof").replace(/"/g, "")}"`);
    res.send(file.content);
  } catch (error) {
    sendProofError(res, error, "Proof file could not be opened.");
  }
});

router.get("/v1/provider/listings/:id/proofs", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    const listingId = Number(req.params.id);
    await ensureProviderListingsTable();
    const owner = await query(`SELECT id FROM provider_listings WHERE id = $1 AND user_id = $2 LIMIT 1`, [listingId, userId]);
    if (!owner.rows[0]) {
      res.status(404).json({ message: "Listing not found" });
      return;
    }
    const packet = await listingProofs.packetForListing(listingId, { includeValues: false });
    res.json({ proofs: packet });
  } catch (error) {
    sendProofError(res, error, "Listing proofs could not be loaded.");
  }
});

router.post("/v1/provider/listings/:id/proofs", authRequired, async (req, res) => {
  try {
    const userId = Number(req.user.userId);
    const listingId = Number(req.params.id);
    await ensureProviderListingsTable();
    const listing = await query(
      `SELECT id, title, category, channel, status FROM provider_listings WHERE id = $1 AND user_id = $2 LIMIT 1`,
      [listingId, userId]
    );
    if (!listing.rows[0]) {
      res.status(404).json({ message: "Listing not found" });
      return;
    }
    const packet = await listingProofs.prepareProofPacket({
      userId,
      category: listing.rows[0].category,
      channel: listing.rows[0].channel,
      title: listing.rows[0].title,
      proofs: req.body?.proofs
    });
    await listingProofs.saveProofPacket(listingId, userId, packet);
    if (String(listing.rows[0].status || "").toLowerCase() === "paused") {
      await query(`UPDATE provider_listings SET status = 'pending', reviewed_at = NULL WHERE id = $1`, [listingId]);
    }
    res.json({ proofs: await listingProofs.packetForListing(listingId) });
    notifyRentalUser(userId, "Proofs resubmitted", `${listing.rows[0].title} is waiting for admin review.`, "listing_proof_resubmitted");
  } catch (error) {
    sendProofError(res, error, "Listing proofs could not be saved.");
  }
});

router.get("/v1/admin/listings/:id/proofs", authRequired, requireRole("admin"), async (req, res) => {
  try {
    const packet = await listingProofs.packetForListing(Number(req.params.id), { includeValues: true });
    if (!packet) {
      res.status(404).json({ message: "No listing proofs were submitted." });
      return;
    }
    res.json({ proofs: packet });
  } catch (error) {
    sendProofError(res, error, "Listing proofs could not be loaded.");
  }
});

router.post("/v1/admin/listings/:id/proofs/clearer", authRequired, requireRole("admin"), async (req, res) => {
  try {
    const listingId = Number(req.params.id);
    const note = String(req.body?.note || "").trim();
    if (note.length < 3) {
      res.status(400).json({ message: "Tell the provider which photo needs to be clearer." });
      return;
    }
    const updated = await listingProofs.requestClearerProof(listingId, note);
    if (!updated) {
      res.status(404).json({ message: "No listing proofs were submitted." });
      return;
    }
    await query(`UPDATE provider_listings SET status = 'pending' WHERE id = $1 AND status <> 'unpublished'`, [listingId]);
    res.json({ ok: true });
    notifyRentalUser(updated.userId, "Clearer proof needed", note, "listing_proof_clearer");
  } catch (error) {
    sendProofError(res, error, "The clearer-photo request could not be saved.");
  }
});

module.exports = router;
