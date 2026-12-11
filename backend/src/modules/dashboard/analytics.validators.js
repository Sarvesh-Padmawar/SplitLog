import mongoose from "mongoose";
import { ApiError } from "../../utils/ApiError.js";

const CATEGORIES = new Set(["food", "travel", "rent", "shopping", "other"]);
const GRANULARITIES = new Set(["auto", "day", "week", "month"]);
const SUPPORTED_TIME_ZONES = new Set(Intl.supportedValuesOf("timeZone"));
const DATE_FORMATTERS = new Map();
SUPPORTED_TIME_ZONES.add("UTC");

const badQuery = (message) => {
  throw new ApiError(400, message);
};

const isSupportedTimeZone = (timeZone) => {
  if (typeof timeZone !== "string") return false;
  try {
    const canonicalTimeZone = new Intl.DateTimeFormat("en", {
      timeZone,
    }).resolvedOptions().timeZone;
    return SUPPORTED_TIME_ZONES.has(canonicalTimeZone) || canonicalTimeZone === "UTC";
  } catch {
    return false;
  }
};

const dateKeyAt = (date, timeZone) => {
  let formatter = DATE_FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    DATE_FORMATTERS.set(timeZone, formatter);
  }
  return formatter.format(date);
};

const shiftDateKey = (key, days) => {
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
};

const dateOrdinal = (key) => Date.parse(`${key}T00:00:00.000Z`);
const isValidDateKey = (key) => {
  if (typeof key !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const date = new Date(`${key}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === key;
};

const validateObjectId = (value, name) => {
  if (
    typeof value !== "string"
    || !/^[a-f\d]{24}$/i.test(value)
    || !mongoose.Types.ObjectId.isValid(value)
  ) {
    badQuery(`${name} must be a valid ObjectId.`);
  }
};

export const parseAnalyticsQuery = (query = {}, now = new Date()) => {
  const tz = query.tz ?? "Asia/Kolkata";
  if (!isSupportedTimeZone(tz)) {
    badQuery("tz must be a supported IANA time zone.");
  }

  const currentDate = dateKeyAt(now, tz);
  const [currentYear, currentMonth] = currentDate.split("-").map(Number);
  const defaultFrom = `${currentYear}-${String(currentMonth).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(currentYear, currentMonth, 0)).getUTCDate();
  const defaultTo = `${currentYear}-${String(currentMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  const from = query.from ?? defaultFrom;
  const to = query.to ?? defaultTo;
  if (!isValidDateKey(from) || !isValidDateKey(to)) {
    badQuery("from and to must be valid ISO dates in YYYY-MM-DD format.");
  }
  if (dateOrdinal(from) > dateOrdinal(to)) {
    badQuery("from must be on or before to.");
  }
  const [year, month, day] = from.split("-").map(Number);
  const maxEnd = new Date(Date.UTC(year, month - 1 + 24, day));
  maxEnd.setUTCDate(maxEnd.getUTCDate() - 1);
  if (dateOrdinal(to) > Date.UTC(
    maxEnd.getUTCFullYear(),
    maxEnd.getUTCMonth(),
    maxEnd.getUTCDate(),
  )) {
    badQuery("The requested date range cannot exceed 24 months.");
  }

  const granularity = query.granularity ?? "auto";
  if (typeof granularity !== "string" || !GRANULARITIES.has(granularity)) {
    badQuery("granularity must be day, week, month, or auto.");
  }
  if (query.category !== undefined && !CATEGORIES.has(query.category)) {
    badQuery("category must be one of food, travel, rent, shopping, or other.");
  }
  for (const [name, value] of [["groupId", query.groupId], ["friendId", query.friendId]]) {
    if (value !== undefined) validateObjectId(value, name);
  }

  return {
    from,
    to,
    tz,
    granularity,
    ...(query.groupId ? { groupId: query.groupId } : {}),
    ...(query.friendId ? { friendId: query.friendId } : {}),
    ...(query.category ? { category: query.category } : {}),
  };
};

export const validateAnalyticsQuery = (req, res, next) => {
  req.analyticsQuery = parseAnalyticsQuery(req.query);
  next();
};

export const analyticsTimeZoneDateKey = dateKeyAt;
export const shiftAnalyticsDateKey = shiftDateKey;
