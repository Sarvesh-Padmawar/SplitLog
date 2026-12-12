import { signedPaiseToRupees } from "../../utils/balanceUtils.js";
import { paiseToRupees } from "../expenses/expenseMoney.js";

export const calculateAnalyticsBudget = ({
  monthlyBudgetPaise,
  spentPaise,
  projectedSpendPaise,
}) => {
  if (monthlyBudgetPaise == null) return null;

  const percentUsed = Number(((spentPaise / monthlyBudgetPaise) * 100).toFixed(2));
  let status = "ok";
  if (spentPaise >= monthlyBudgetPaise) status = "over";
  else if (projectedSpendPaise > monthlyBudgetPaise) status = "on-pace-to-exceed";
  else if (spentPaise / monthlyBudgetPaise >= 0.8) status = "warning";

  return {
    amount: paiseToRupees(monthlyBudgetPaise),
    spent: paiseToRupees(spentPaise),
    remaining: signedPaiseToRupees(monthlyBudgetPaise - spentPaise),
    percentUsed,
    status,
  };
};
