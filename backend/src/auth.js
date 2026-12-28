const jwt = require("jsonwebtoken");
const { isSessionActive, touchSession } = require("./authSessions");

const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-me";
const JWT_ISSUER = "agrovibes";

function signJwt(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "30d", issuer: JWT_ISSUER });
}

function readBearerToken(req) {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) return null;
  return token;
}

function authOptional(req, _res, next) {
  const token = readBearerToken(req);
  if (!token) {
    req.user = null;
    next();
    return;
  }
  try {
    req.user = jwt.verify(token, JWT_SECRET, { issuer: JWT_ISSUER });
  } catch (_e) {
    req.user = null;
  }
  next();
}

async function authRequired(req, res, next) {
  const token = readBearerToken(req);
  if (!token) {
    res.status(401).json({ message: "Missing auth token" });
    return;
  }
  try {
    req.user = jwt.verify(token, JWT_SECRET, { issuer: JWT_ISSUER });
  } catch (e) {
    res.status(401).json({ message: "Invalid auth token", code: "INVALID_AUTH_TOKEN", error: e.message });
    return;
  }
  try {
    const sessionId = req.user?.sessionId;
    const userId = req.user?.userId;
    if (sessionId && userId) {
      const active = await isSessionActive(sessionId, userId);
      if (!active) {
        res.status(401).json({ message: "Session expired", code: "SESSION_REVOKED" });
        return;
      }
      void touchSession(sessionId).catch(() => undefined);
    }
  } catch (e) {
    res.status(503).json({ message: "Could not verify your session. Please try again.", error: e.message });
    return;
  }
  next();
}

function requireRole(roles) {
  const allowed = Array.isArray(roles) ? roles : [roles];
  return (req, res, next) => {
    if (!req.user) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }
    if (!allowed.includes(req.user.role)) {
      res.status(403).json({ message: "Forbidden" });
      return;
    }
    next();
  };
}

function verifyJwt(token) {
  return jwt.verify(token, JWT_SECRET, { issuer: JWT_ISSUER });
}

module.exports = {
  signJwt,
  verifyJwt,
  authOptional,
  authRequired,
  requireRole
};

