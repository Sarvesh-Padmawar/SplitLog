import redisClient from "../config/redis.js";

/**
 * Retrieves and parses cached data.
 * Returns null if the key doesn't exist or Redis is unavailable.
 */
export const getCache = async (key) => {
  try {
    if (!redisClient.isReady) {
      return null;
    }

    const data = await redisClient.get(key);

    return data ? JSON.parse(data) : null;
  } catch (error) {
    console.error("[Cache] GET failed:", error.message);
    return null;
  }
};

/**
 * Stores data in Redis with a TTL (in seconds).
 */
export const setCache = async (key, value, ttl = 300) => {
  try {
    if (!redisClient.isReady) {
      return false;
    }

    await redisClient.set(key, JSON.stringify(value), {
      EX: ttl,
    });

    return true;
  } catch (error) {
    console.error("[Cache] SET failed:", error.message);
    return false;
  }
};

/**
 * Deletes a cache key.
 */
export const deleteCache = async (key) => {
  try {
    if (!redisClient.isReady) {
      return false;
    }

    await redisClient.del(key);
    return true;
  } catch (error) {
    console.error("[Cache] DELETE failed:", error.message);
    return false;
  }
};