import { createClient } from "redis";

const redisClient = createClient({
  url: process.env.REDIS_URL,
  socket: {
    reconnectStrategy: (retries) => {
      if (retries > 10) {
        console.error("Redis: Maximum reconnection attempts reached.");
        return new Error("Redis reconnection limit reached");
      }

      return Math.min(retries * 500, 5000);
    },
  },
});

redisClient.on("error", (err) => {
  console.error("Redis Client Error:", err);
});

redisClient.on("connect", () => {
  console.log("Redis connecting...");
});

redisClient.on("ready", () => {
  console.log("Redis connected and ready.");
});

redisClient.on("reconnecting", () => {
  console.log("Redis reconnecting...");
});

export const connectRedis = async () => {
  try {
    if (!process.env.REDIS_URL) {
      console.warn("REDIS_URL is missing. Caching disabled.");
      return false;
    }

    if (!redisClient.isOpen) {
      await redisClient.connect();
    }

    return redisClient.isReady;
  } catch (error) {
    console.error("Redis connection failed:", error.message);
    return false;
  }
};

export const getRedisClient = () => redisClient;

export default redisClient;