import { Link } from "react-router-dom";
import AnalyticsCard from "./AnalyticsCard";
import { getCategoryConfig } from "./analyticsUtils";
import { formatRupees } from "../../utils/formatRupees";

function formatExpenseDate(date) {
  return new Date(date).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

export default function TopExpenses({ expenses }) {
  return (
    <AnalyticsCard
      title="Top expenses"
      subtitle="Your largest expenses in this period"
      className="md:col-span-2 lg:col-span-5"
    >
      <ul className="divide-y divide-white/[0.07]">
        {expenses.map((expense) => {
          const category = getCategoryConfig(expense.category);
          const Icon = category.icon;
          const groupName = expense.groupName ?? expense.group?.name ?? expense.group ?? "Personal";
          return (
            <li key={expense.id}>
              <Link
                to={`/expense/${expense.id}`}
                className="group -mx-2 flex min-w-0 items-center gap-3 rounded-xl px-2 py-3 transition-colors duration-150 hover:bg-white/[0.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 motion-reduce:transition-none"
              >
                <span
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-xl"
                  style={{
                    backgroundColor: `${category.color}22`,
                    color: category.color,
                  }}
                  aria-label={category.label}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-100 group-hover:text-white">
                    {expense.description}
                  </span>
                  <span className="mt-1 block truncate text-xs text-slate-400">
                    {groupName} · {formatExpenseDate(expense.date)}
                  </span>
                </span>
                <span className="shrink-0 text-right text-sm font-semibold text-slate-100 tabular-nums">
                  {formatRupees(expense.amount)}
                </span>
              </Link>
            </li>
          );
        })}
        {expenses.length === 0 && (
          <li className="py-8 text-center text-sm text-slate-400">No expenses in this period</li>
        )}
      </ul>
    </AnalyticsCard>
  );
}
