import { formatRupees } from "../../utils/formatRupees";
import AnalyticsCard from "./AnalyticsCard";
import { getCategoryConfig } from "./analyticsUtils";

export default function GroupBreakdown({ groups }) {
  return (
    <AnalyticsCard
      title="Spending by group"
      subtitle="Compare group and personal spending"
      className="md:col-span-1 lg:col-span-4"
    >
      <ul className="divide-y divide-white/[0.07]">
        {groups.map((group) => {
          const category = getCategoryConfig(group.category);
          const Icon = category.icon;
          return (
            <li
              key={group.groupId ?? "personal"}
              className="flex min-w-0 items-center gap-3 py-3"
            >
              <span
                className="grid h-9 w-9 shrink-0 place-items-center rounded-xl"
                style={{
                  backgroundColor: `${category.color}22`,
                  color: category.color,
                }}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-slate-100">
                  {group.name}
                </span>
                <span className="mt-1 block text-xs text-slate-400">
                  {group.count.toLocaleString("en-IN")} expenses
                </span>
              </span>
              <span className="shrink-0 text-sm font-semibold text-slate-100 tabular-nums">
                {formatRupees(group.amount)}
              </span>
            </li>
          );
        })}
        {groups.length === 0 && (
          <li className="py-8 text-center text-sm text-slate-400">No group spending</li>
        )}
      </ul>
    </AnalyticsCard>
  );
}
