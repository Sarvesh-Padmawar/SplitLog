import express from "express";
import { protect } from "../auth/auth.middleware.js";
import {
  sanitizeRouteParams,
  validateObjectIdParam,
} from "../../middleware/requestSecurity.middleware.js";
import {
  addExpense,
  respondToSplit,
  editExpense,
  deleteExpense,
  getExpenseById,
  previewSplit,
  getExpenseRevisions,
} from "./expense.controller.js";

const router = express.Router();

router.param("expenseId", sanitizeRouteParams);
router.param("expenseId", validateObjectIdParam("expenseId"));

router.post("/split-preview", protect, previewSplit);
router.post("/", protect, addExpense);
router.get("/:expenseId/revisions", protect, getExpenseRevisions);
router.get("/:expenseId", protect, getExpenseById);
router.patch("/:expenseId/respond", protect, respondToSplit);
router.patch("/:expenseId/editExpense", protect, editExpense);
router.delete("/:expenseId", protect, deleteExpense);

export default router;
