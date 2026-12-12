import { formatRupees } from "../../utils/formatRupees";

const STATUS_STYLES = {
  over: {
    bar: "bg-rose-400",
    label: "text-rose-300",
    text: "Over budget",
  },
  warning: {
    bar: "bg-amber-400",
    label: "text-amber-300",
    text: "At least 80% of budget used",
  },
  "on-pace-to-exceed": {
    bar: "bg-amber-400",
    label: "text-amber-300",
    text: "On pace to exceed budget",
  },
  ok: {
    bar: "bg-emerald-400",
    label: "text-emerald-300",
    text: "On track",
  },
};

export default function BudgetBar({ budget }) {
  if (!budget) return null;

  const status = STATUS_STYLES[budget.status] ?? STATUS_STYLES.ok;
  const isOver = budget.status === "over";
  const amountLeft = isOver
    ? formatRupees(budget.remaining).replace(/^₹-/, "₹")
    : formatRupees(budget.remaining);

  return (
    <div aria-label="Monthly budget" className="border-t border-white/10 pt-5">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-slate-100">Monthly budget</p>
          <p className="mt-1 text-xs text-slate-400">{status.text}</p>
        </div>
        <p className="text-sm tabular-nums text-slate-300">
          {formatRupees(budget.spent)} <span className="text-slate-500">of</span>{" "}
          {formatRupees(budget.amount)}
        </p>
      </div>
      <div
        role="progressbar"
        aria-label={`Budget ${budget.percentUsed}% used`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(budget.percentUsed, 100)}
        className="h-2.5 overflow-hidden rounded-full bg-white/10"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none ${status.bar}`}
          style={{ width: `${Math.min(budget.percentUsed, 100)}%` }}
        />
      </div>
      <p className={`mt-2 text-xs font-medium tabular-nums ${status.label}`}>
        {isOver ? `${amountLeft} over` : `${amountLeft} left`}
      </p>
    </div>
  );
}
