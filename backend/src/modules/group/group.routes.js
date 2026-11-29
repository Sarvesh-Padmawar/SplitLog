import express from "express";
import { protect } from "../auth/auth.middleware.js";
import {
  sanitizeRouteParams,
  validateObjectIdParam,
} from "../../middleware/requestSecurity.middleware.js";


import {
  createGroup,
  getMyGroups,
  getGroupDetails,
  addMember,
  removeMember,
  updateGroup,
  deleteGroup,
  createGroupExpense,
  getGroupExpenses,
  getGroupBalances,
  leaveGroup,
  settleUpGroup,
} from "./group.controller.js";

const router = express.Router();
router.use(protect);

router.param("groupId", sanitizeRouteParams);
router.param("groupId", validateObjectIdParam("groupId"));
router.param("userId", sanitizeRouteParams);
router.param("userId", validateObjectIdParam("userId"));

router.post("/",createGroup);
router.get("/",getMyGroups);
router.get("/:groupId",getGroupDetails);
router.put("/:groupId",updateGroup);
router.delete("/:groupId",deleteGroup);
router.post("/:groupId/members", addMember);
router.delete("/:groupId/members/:userId", removeMember);
router.post("/:groupId/expenses", createGroupExpense);
router.get("/:groupId/expenses", getGroupExpenses);
router.get("/:groupId/balances", getGroupBalances);
router.post("/:groupId/leave", leaveGroup);
router.post("/:groupId/settle", settleUpGroup);

export default router;