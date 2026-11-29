import express from "express";
import { protect } from "../auth/auth.middleware.js";
import {
  sanitizeRouteParams,
  validateObjectIdParam,
} from "../../middleware/requestSecurity.middleware.js";
import { getExpenseHistoryWithFriend } from "./history.controller.js";

const router = express.Router();

router.param("friendId", sanitizeRouteParams);
router.param("friendId", validateObjectIdParam("friendId"));

router.get("/:friendId", protect, getExpenseHistoryWithFriend);

export default router;
