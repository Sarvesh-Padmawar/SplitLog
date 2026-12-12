import {
  AlertTriangle,
  CalendarDays,
  Lightbulb,
  Tag,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import AnalyticsCard from "./AnalyticsCard";

function InsightIcon({ type }) {
  const normalizedType = String(type ?? "").toLowerCase();
  const Icon = normalizedType.includes("category")
    ? Tag
    : normalizedType.includes("calendar") || normalizedType.includes("weekday")
      ? CalendarDays
      : normalizedType.includes("alert") || normalizedType.includes("budget")
        ? AlertTriangle
        : normalizedType.includes("down") || normalizedType.includes("decrease")
          ? TrendingDown
          : normalizedType.includes("up") || normalizedType.includes("increase")
            ? TrendingUp
            : Lightbulb;

  return <Icon className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />;
}

export default function InsightsStrip({ insights }) {
  if (insights.length === 0) return null;

  return (
    <AnalyticsCard
      title="Insights"
      subtitle="A few patterns we noticed"
      className="lg:col-span-12"
    >
      <ul className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1">
        {insights.slice(0, 5).map((insight, index) => (
          <li
            key={`${insight.type}-${index}`}
            className="flex min-h-20 min-w-[15rem] max-w-[19rem] snap-start items-start gap-3 rounded-xl border border-white/[0.08] bg-slate-950/50 p-4 text-sm leading-5 text-slate-200"
          >
            <InsightIcon type={insight.type} />
            <span>{insight.text}</span>
          </li>
        ))}
      </ul>
    </AnalyticsCard>
  );
}
