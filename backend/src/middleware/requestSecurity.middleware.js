import { parse as parseQueryString } from "node:querystring";
import { allowedOrigins } from "../config/allowedOrigins.js";

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export const sanitizeMongoKeys = (value) => {
  if (Array.isArray(value)) {
    value.forEach(sanitizeMongoKeys);
    return value;
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  for (const key of Object.keys(value)) {
    if (key.includes("$") || key.includes(".")) {
      delete value[key];
    } else {
      sanitizeMongoKeys(value[key]);
    }
  }

  return value;
};

export const parseSanitizedQuery = (queryString) =>
  sanitizeMongoKeys(parseQueryString(queryString));

export const sanitizeRequestInputs = (req, res, next) => {
  sanitizeMongoKeys(req.body);
  sanitizeMongoKeys(req.params);
  sanitizeMongoKeys(req.query);
  next();
};

export const sanitizeRouteParams = (req, res, next) => {
  sanitizeMongoKeys(req.params);
  next();
};

export const validateObjectIdParam = (paramName) => (req, res, next, value) => {
  sanitizeMongoKeys(req.params);
  if (typeof value !== "string" || !/^[0-9a-fA-F]{24}$/.test(value)) {
    return res.status(400).json({ message: `Invalid ${paramName}` });
  }
  next();
};

export const corsMiddleware = (req, res, next) => {
  const origin = req.get("Origin");
  if (origin) {
    res.vary("Origin");
  }

  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
    );
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  }

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  next();
};

const getRefererOrigin = (referer) => {
  if (!referer) return null;

  try {
    const url = new URL(referer);
    return ["http:", "https:"].includes(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
};

export const requireTrustedOriginForCookieWrites = (req, res, next) => {
  if (!UNSAFE_METHODS.has(req.method) || !req.cookies?.jwt) {
    return next();
  }

  const origin = req.get("Origin");
  const requestOrigin =
    origin === undefined ? getRefererOrigin(req.get("Referer")) : origin;

  if (!requestOrigin || !allowedOrigins.includes(requestOrigin)) {
    return res.status(403).json({ message: "Untrusted request origin" });
  }

  next();
};
