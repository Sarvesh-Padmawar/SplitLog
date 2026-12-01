export const getTrustProxyHops = (environment = process.env) => {
  const rawValue = environment.TRUST_PROXY;
  const hops = rawValue === undefined || rawValue === "" ? 1 : Number(rawValue);

  if (!Number.isSafeInteger(hops) || hops < 0) {
    throw new Error("TRUST_PROXY must be a non-negative integer hop count.");
  }

  return hops;
};

export const validateRuntimeConfig = (environment = process.env) => {
  const trustProxyHops = getTrustProxyHops(environment);

  if (environment.NODE_ENV === "production") {
    if (!environment.JWT_SECRET?.trim()) {
      throw new Error("JWT_SECRET must be set in production.");
    }

    const sameSite = (environment.COOKIE_SAME_SITE || "lax").toLowerCase();
    if (sameSite !== "lax") {
      throw new Error(
        "COOKIE_SAME_SITE must be lax in production; SameSite=None is not supported.",
      );
    }
  }

  return { trustProxyHops };
};
