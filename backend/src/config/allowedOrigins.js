const LOCAL_DEVELOPMENT_ORIGINS = ["http://localhost:5173"];

const normalizeOrigin = (value) => {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid origin in ALLOWED_ORIGINS: ${value}`);
  }

  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(`Invalid origin in ALLOWED_ORIGINS: ${value}`);
  }

  return url.origin;
};

export const getAllowedOrigins = ({
  ALLOWED_ORIGINS,
  NODE_ENV,
} = process.env) => {
  const configuredOrigins = (ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (configuredOrigins.length === 0) {
    if (NODE_ENV === "production") {
      throw new Error(
        "ALLOWED_ORIGINS must be set in production as a comma-separated list.",
      );
    }

    return [...LOCAL_DEVELOPMENT_ORIGINS];
  }

  return [...new Set(configuredOrigins.map(normalizeOrigin))];
};

export const allowedOrigins = Object.freeze(getAllowedOrigins());
