import express from "express";
import { protect } from "../modules/auth/auth.middleware.js";
import {
  sanitizeRouteParams,
  validateObjectIdParam,
} from "../middleware/requestSecurity.middleware.js";
import {
  getLedger,
  getLedgerWithFriend,
} from "../controllers/ledger.controller.js";

const router = express.Router();

router.param("friendId", sanitizeRouteParams);
router.param("friendId", validateObjectIdParam("friendId"));

router.get("/:friendId", protect, getLedgerWithFriend);
router.get("/", protect, getLedger);

export default router;
