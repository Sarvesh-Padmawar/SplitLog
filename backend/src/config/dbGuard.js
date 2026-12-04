const invalidMongoUriError = () => new Error("Invalid MongoDB URI.");

export const getDatabaseNameFromUri = (uri) => {
  if (typeof uri !== "string") {
    throw invalidMongoUriError();
  }

  let parsedUri;
  try {
    parsedUri = new URL(uri);
  } catch {
    throw invalidMongoUriError();
  }

  if (!["mongodb:", "mongodb+srv:"].includes(parsedUri.protocol)) {
    throw invalidMongoUriError();
  }

  const encodedName = parsedUri.pathname.slice(1);
  if (!encodedName) {
    return null;
  }

  try {
    return decodeURIComponent(encodedName);
  } catch {
    throw invalidMongoUriError();
  }
};

export const checkDatabaseSafety = ({
  uri,
  nodeEnv,
  allowDefaultDb = false,
  allowProdDbInDev = false,
}) => {
  const databaseName = getDatabaseNameFromUri(uri);

  if (!databaseName && !allowDefaultDb) {
    return {
      allowed: false,
      warning: null,
      message:
        'Refusing MongoDB connection without an explicit database name; MongoDB would silently use "test". Set ALLOW_DEFAULT_DB=true to override.',
    };
  }

  const name = databaseName || "";
  if (
    nodeEnv !== "production"
    && /deploy|prod|live/i.test(name)
    && !allowProdDbInDev
  ) {
    return {
      allowed: false,
      warning: null,
      message: `Refusing non-production connection to database "${name}". Set ALLOW_PROD_DB_IN_DEV=true to override.`,
    };
  }

  if (nodeEnv === "production" && /dev|test|local/i.test(name)) {
    return {
      allowed: true,
      warning: `WARNING: production is connecting to development/test/local database "${name}".`,
      message: null,
    };
  }

  return { allowed: true, warning: null, message: null };
};
