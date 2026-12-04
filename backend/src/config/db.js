import mongoose from "mongoose";
import { checkDatabaseSafety } from "./dbGuard.js";

const connectDB = async () => {
  try {
    const safety = checkDatabaseSafety({
      uri: process.env.MONGO_URI,
      nodeEnv: process.env.NODE_ENV,
      allowDefaultDb: process.env.ALLOW_DEFAULT_DB === "true",
      allowProdDbInDev: process.env.ALLOW_PROD_DB_IN_DEV === "true",
    });

    if (safety.warning) {
      console.warn(safety.warning);
    }
    if (!safety.allowed) {
      throw new Error(safety.message);
    }

    await mongoose.connect(process.env.MONGO_URI);
    console.log(
      `MongoDB connected to database "${mongoose.connection.name}" (NODE_ENV=${process.env.NODE_ENV || "undefined"})`,
    );
  } catch (error) {
    console.error("MongoDB connection failed:", error.message);
    process.exit(1);
  }
};

export default connectDB;
