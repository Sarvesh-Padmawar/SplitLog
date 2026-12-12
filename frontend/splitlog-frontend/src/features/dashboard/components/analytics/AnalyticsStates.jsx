import { Plus, RotateCw, WalletCards } from "lucide-react";
import AnalyticsCard from "./AnalyticsCard";

export function AnalyticsError({ message, onRetry }) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-4 rounded-2xl border border-rose-400/25 bg-rose-400/[0.07] p-5 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="text-sm text-rose-100">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex min-h-10 items-center justify-center gap-2 self-start rounded-xl bg-rose-400/15 px-4 py-2 text-sm font-semibold text-rose-100 transition-colors duration-150 hover:bg-rose-400/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-300 sm:self-auto motion-reduce:transition-none"
      >
        <RotateCw className="h-4 w-4" aria-hidden="true" />
        Retry
      </button>
    </div>
  );
}

export function AnalyticsEmptyState({ onAddExpense }) {
  return (
    <AnalyticsCard
      title="A fresh start"
      subtitle="Once you add an expense, your spending story will appear here."
      className="lg:col-span-12"
    >
      <div className="flex flex-col items-center py-10 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-2xl bg-emerald-400/10 text-emerald-300">
          <WalletCards className="h-7 w-7" aria-hidden="true" />
        </span>
        <p className="mt-4 max-w-md text-sm leading-6 text-slate-300">
          No expenses in this period. Add your first expense to start tracking your habits.
        </p>
        <button
          type="button"
          onClick={onAddExpense}
          className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors duration-150 hover:bg-emerald-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 motion-reduce:transition-none"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add your first expense
        </button>
      </div>
    </AnalyticsCard>
  );
}
