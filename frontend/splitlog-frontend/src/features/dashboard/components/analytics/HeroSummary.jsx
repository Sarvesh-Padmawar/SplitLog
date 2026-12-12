import {
  ArrowDownRight,
  ArrowUpRight,
  Minus,
} from "lucide-react";
import {
  Area,
  AreaChart,
  ResponsiveContainer,
} from "recharts";
import { formatRupees } from "../../utils/formatRupees";
import AnalyticsCard from "./AnalyticsCard";
import BudgetBar from "./BudgetBar";

function ChangeBadge({ percent }) {
  if (percent === null) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1.5 text-xs font-medium text-slate-300">
        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
        No data last period
      </span>
    );
  }

  const increased = percent > 0;
  const Icon = increased ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold ${
        increased
          ? "bg-rose-400/10 text-rose-300"
          : "bg-emerald-400/10 text-emerald-300"
      }`}
      aria-label={`${increased ? "Increased" : "Decreased"} ${Math.abs(percent)} percent compared with the previous period`}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      {Math.abs(percent)}%
      <span className="sr-only">{increased ? "increase" : "decrease"}</span>
    </span>
  );
}

export default function HeroSummary({ data, trendRows }) {
  return (
    <AnalyticsCard
      title="Spent this period"
      subtitle="Your total spending across the selected dates"
      className="lg:col-span-12"
    >
      <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,1fr)_12rem] md:items-center">
        <div className="min-w-0">
          <p className="break-words text-4xl font-semibold tracking-tight text-white tabular-nums sm:text-5xl">
            {formatRupees(data.totals.spent)}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <ChangeBadge percent={data.change.spentPercent} />
            {data.change.spentPercent !== null && (
              <span className="text-xs text-slate-400">vs previous period</span>
            )}
          </div>
        </div>
        <div
          role="img"
          aria-label="Spending trend sparkline"
          className="h-20 min-w-0"
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={trendRows} margin={{ top: 8, right: 2, left: 2, bottom: 0 }}>
              <defs>
                <linearGradient id="hero-trend-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity={0.4} />
                  <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                </linearGradient>
              </defs>
              <Area
                type="monotone"
                dataKey="amount"
                stroke="#34d399"
                strokeWidth={2}
                fill="url(#hero-trend-fill)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
      {data.budget && <div className="mt-6"><BudgetBar budget={data.budget} /></div>}
    </AnalyticsCard>
  );
}
