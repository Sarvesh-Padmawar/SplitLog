import { CalendarDays, Download } from "lucide-react";
import { PERIOD_OPTIONS } from "./analyticsUtils";

function CompactSelect({ label, value, onChange, children }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-slate-400">
      {label}
      <select
        value={value}
        onChange={onChange}
        className="h-10 min-w-0 rounded-xl border border-white/10 bg-slate-950/70 px-3 text-sm text-slate-100 outline-none transition-colors duration-150 focus-visible:border-emerald-400 focus-visible:ring-2 focus-visible:ring-emerald-400/30 motion-reduce:transition-none"
      >
        {children}
      </select>
    </label>
  );
}

export default function FilterBar({
  filters,
  groups,
  onPeriodChange,
  onDateChange,
  onGroupChange,
  onCategoryChange,
  onExportCsv,
  exporting,
}) {
  return (
    <div className="sticky top-2 z-20 rounded-2xl border border-white/10 bg-slate-950/95 p-4 shadow-lg shadow-black/20 backdrop-blur sm:p-5">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <h2 id="analytics-heading" className="text-xl font-semibold tracking-tight text-slate-100">
                Spending analytics
              </h2>
            </div>
            <p className="mt-1 text-sm text-slate-400">
              A clearer view of where your money goes
            </p>
          </div>
          <button
            type="button"
            onClick={onExportCsv}
            disabled={exporting}
            className="inline-flex min-h-10 items-center justify-center gap-2 self-start rounded-xl border border-white/15 px-3.5 py-2 text-sm font-semibold text-slate-200 transition-colors duration-150 hover:border-emerald-400/50 hover:bg-emerald-400/10 hover:text-emerald-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-wait disabled:opacity-50 motion-reduce:transition-none lg:self-auto"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {exporting ? "Exporting..." : "Export CSV"}
          </button>
        </div>

        <div className="flex flex-col gap-3 xl:flex-row xl:items-end">
          <div className="min-w-0 flex-1">
            <span className="mb-1.5 block text-xs font-medium text-slate-400">Period</span>
            <div
              role="group"
              aria-label="Analytics period"
              className="no-scrollbar flex max-w-full gap-1 overflow-x-auto rounded-xl border border-white/10 bg-slate-900/70 p-1"
            >
              {PERIOD_OPTIONS.map((period) => (
                <button
                  key={period.value}
                  type="button"
                  aria-pressed={filters.period === period.value}
                  onClick={() => onPeriodChange(period.value)}
                  className={`min-h-9 shrink-0 rounded-lg px-3 text-xs font-semibold transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-400 motion-reduce:transition-none ${
                    filters.period === period.value
                      ? "bg-emerald-500 text-slate-950 shadow-sm"
                      : "text-slate-300 hover:bg-white/[0.07] hover:text-white"
                  }`}
                >
                  {period.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-3 xl:w-[27rem]">
            <CompactSelect
              label="Group"
              value={filters.groupId}
              onChange={onGroupChange}
            >
              <option value="">All groups</option>
              {groups.map((group) => (
                <option key={group._id} value={group._id}>{group.name}</option>
              ))}
            </CompactSelect>
            <CompactSelect
              label="Category"
              value={filters.category}
              onChange={onCategoryChange}
            >
              <option value="">All categories</option>
              {Object.entries({
                food: "Food",
                travel: "Travel",
                rent: "Rent",
                shopping: "Shopping",
                other: "Other",
              }).map(([category, label]) => (
                <option key={category} value={category}>{label}</option>
              ))}
            </CompactSelect>
          </div>
        </div>
        {filters.period === "custom" && (
          <div className="grid grid-cols-2 gap-3 sm:max-w-md">
            <label className="flex flex-col gap-1.5 text-xs font-medium text-slate-400">
              From
              <input
                type="date"
                value={filters.from}
                onChange={onDateChange("from")}
                className="h-10 min-w-0 rounded-xl border border-white/10 bg-slate-950/70 px-3 text-sm text-slate-100 outline-none focus-visible:border-emerald-400 focus-visible:ring-2 focus-visible:ring-emerald-400/30"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-slate-400">
              To
              <input
                type="date"
                value={filters.to}
                onChange={onDateChange("to")}
                className="h-10 min-w-0 rounded-xl border border-white/10 bg-slate-950/70 px-3 text-sm text-slate-100 outline-none focus-visible:border-emerald-400 focus-visible:ring-2 focus-visible:ring-emerald-400/30"
              />
            </label>
          </div>
        )}
      </div>
    </div>
  );
}
