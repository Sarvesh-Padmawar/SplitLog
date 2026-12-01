import express from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { parseSanitizedQuery, sanitizeRequestInputs, corsMiddleware, requireTrustedOriginForCookieWrites } from "./middleware/requestSecurity.middleware.js";
import authRoutes from "./modules/auth/auth.routes.js";
import friendRoutes from "./modules/friends/friend.routes.js";
import expenseRoutes from "./modules/expenses/expense.routes.js";
import ledgerRoutes from "./routes/ledger.routes.js";
import historyRoutes from "./modules/history/history.routes.js";
import myexpense from "./routes/myexpense.routes.js";
import settlementRoutes from "./modules/settlements/settlement.routes.js";
import notificationRoutes from "./modules/notifications/notification.routes.js";
import dashboardRoutes from "./modules/dashboard/dashboard.routes.js";
import groupRoutes from "./modules/group/group.routes.js";
import userRoutes from "./modules/users/user.routes.js";
import { errorHandler } from "./middleware/error.middleware.js";
import { notFoundHandler } from "./middleware/notFound.middleware.js";
import { validateRuntimeConfig } from "./config/runtimeConfig.js";



const app = express();
const { trustProxyHops } = validateRuntimeConfig();
app.set("trust proxy", trustProxyHops);
app.set("query parser", parseSanitizedQuery);

app.use((req, res, next) => {
  const startedAt = process.hrtime.bigint();
  res.once("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    console.log(
      JSON.stringify({
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Number(durationMs.toFixed(2)),
      }),
    );
  });
  next();
});

// Security headers
app.use(helmet());

app.use(corsMiddleware);

app.get("/api/health", (req, res) => {
  res.status(200).json({ status: "ok" });
});

// Global Rate Limiter for all /api routes
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === "production" ? 1000 : 100000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests from this IP. Please try again later." },
});

app.use("/api", globalLimiter);

app.use(express.json());
app.use(cookieParser());
app.use(sanitizeRequestInputs);
app.use("/api", requireTrustedOriginForCookieWrites);

app.use("/api/auth", authRoutes);
app.use("/api/friends", friendRoutes);
app.use("/api/expenses", expenseRoutes);
app.use("/api/ledger", ledgerRoutes);
app.use("/api/history", historyRoutes);
app.use("/api/myExpense",myexpense);
app.use("/api/settlements", settlementRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/groups", groupRoutes);
app.use("/api/users", userRoutes);

// ── ERROR HANDLING MIDDLEWARE ──────────────────────────────────────────────
// 1. Catch 404 and forward to error handler
app.use(notFoundHandler);

// 2. Global Error Handler (must be the last middleware)
app.use(errorHandler);

export default app;
