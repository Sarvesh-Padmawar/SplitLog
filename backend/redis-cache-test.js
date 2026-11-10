import "dotenv/config";
import redisClient from "./src/config/redis.js";
import { getCache, setCache, deleteCache } from "./src/utils/cache.js";

const testKey = "splitlog:test:dashboard";

try {
  await redisClient.connect();

  console.log("Redis connected!");

  // Test SET
  const sampleData = {
    totalExpense: 5000,
    remainingMoney: 2500,
    totalBorrowed: 1000,
  };

  await setCache(testKey, sampleData, 60);
  console.log("SET:", "Success");

  // Test GET
  const cachedData = await getCache(testKey);
  console.log("GET:", cachedData);

  // Verify JSON data
  console.log(
    "JSON verification:",
    JSON.stringify(sampleData) === JSON.stringify(cachedData)
  );

  // Test DELETE
  await deleteCache(testKey);
  console.log("DELETE:", "Success");

  // Verify deletion
  const deletedData = await getCache(testKey);
  console.log("After DELETE:", deletedData);

} catch (error) {
  console.error("Cache test failed:", error.message);
  process.exitCode = 1;
} finally {
  if (redisClient.isOpen) {
    await redisClient.quit();
  }
}