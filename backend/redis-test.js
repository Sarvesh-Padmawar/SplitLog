
import "dotenv/config";
import { createClient } from "redis";

const client = createClient({
  url: process.env.REDIS_URL,
});

client.on("error", (err) => {
  console.error("Redis Client Error:", err.message);
});

try {
  await client.connect();

  const result = await client.ping();

  console.log("Redis connected successfully!");
  console.log("PING response:", result);

  await client.quit();
} catch (error) {
  console.error("Redis connection failed:", error.message);

  if (client.isOpen) {
    await client.quit();
  }

  process.exitCode = 1;
}
