import { ArrowDownLeft, ArrowUpRight, HandCoins } from "lucide-react";
import { formatRupees } from "../../utils/formatRupees";
import AnalyticsCard from "./AnalyticsCard";

export default function SettlementsCard({ settlements }) {
  return (
    <AnalyticsCard
      title="Settlements"
      subtitle="Completed payments in this period"
      className="md:col-span-1 lg:col-span-3"
    >
      <dl className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <dt className="flex items-center gap-2 text-sm text-slate-300">
            <ArrowUpRight className="h-4 w-4 text-emerald-300" aria-hidden="true" />
            Paid
          </dt>
          <dd className="font-semibold text-slate-100 tabular-nums">
            {formatRupees(settlements.paid)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="flex items-center gap-2 text-sm text-slate-300">
            <ArrowDownLeft className="h-4 w-4 text-sky-300" aria-hidden="true" />
            Received
          </dt>
          <dd className="font-semibold text-slate-100 tabular-nums">
            {formatRupees(settlements.received)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
          <dt className="flex items-center gap-2 text-sm text-slate-300">
            <HandCoins className="h-4 w-4 text-slate-400" aria-hidden="true" />
            Accepted settlements
          </dt>
          <dd className="font-semibold text-slate-100 tabular-nums">
            {settlements.count.toLocaleString("en-IN")}
          </dd>
        </div>
      </dl>
    </AnalyticsCard>
  );
}
