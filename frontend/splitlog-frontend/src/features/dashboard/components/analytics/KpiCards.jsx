import {
  Banknote,
  CalendarDays,
  ChartNoAxesCombined,
  ReceiptText,
} from "lucide-react";
import { createElement } from "react";
import { formatRupees } from "../../utils/formatRupees";
import AnalyticsCard from "./AnalyticsCard";

const KPI_ITEMS = [
  {
    key: "paidOut",
    title: "Paid out",
    detail: "Total payments made",
    icon: Banknote,
    tint: "bg-emerald-400/10 text-emerald-300",
  },
  {
    key: "average",
    title: "Average per day",
    detail: "Daily average in this period",
    icon: CalendarDays,
    tint: "bg-sky-400/10 text-sky-300",
  },
  {
    key: "expenses",
    title: "Expenses",
    detail: "Recorded in this period",
    icon: ReceiptText,
    tint: "bg-violet-400/10 text-violet-300",
  },
  {
    key: "projection",
    title: "Projected month-end",
    detail: "Based on average daily spend so far",
    icon: ChartNoAxesCombined,
    tint: "bg-amber-400/10 text-amber-300",
  },
];

export default function KpiCards({ data }) {
  const values = {
    paidOut: formatRupees(data.totals.paidOut),
    average: formatRupees(data.totals.averagePerDay),
    expenses: data.totals.expenseCount.toLocaleString("en-IN"),
    projection: data.projection
      ? formatRupees(data.projection.projectedSpend)
      : "—",
  };

  return KPI_ITEMS.map((item) => {
    const IconComponent = item.icon;
    return (
      <AnalyticsCard
        key={item.key}
        title={item.title}
        subtitle={item.key === "projection" && !data.projection
          ? "Not available for this period"
          : item.detail}
        className="lg:col-span-3"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${item.tint}`}>
            {createElement(IconComponent, { className: "h-5 w-5", "aria-hidden": true })}
          </span>
          <p className="min-w-0 break-words text-xl font-semibold text-slate-100 tabular-nums sm:text-2xl">
            {values[item.key]}
          </p>
        </div>
      </AnalyticsCard>
    );
  });
}
