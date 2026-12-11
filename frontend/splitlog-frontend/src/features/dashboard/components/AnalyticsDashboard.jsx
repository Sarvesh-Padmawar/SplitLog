import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  RotateCw,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { useSocket } from "../../../services/socket/useSocket";
import { groupApi } from "../../groups/services/groupApi";
import { fetchAnalytics, fetchAnalyticsCsv } from "../services/dashboardService";
import { formatRupees } from "../utils/formatRupees";

const TIME_ZONE = "Asia/Kolkata";
const CATEGORY_LABELS = {
  food: "Food",
  travel: "Travel",
  rent: "Rent",
  shopping: "Shopping",
  other: "Other",
};
const CATEGORY_COLORS = {
  food: "#009E73",
  travel: "#56B4E9",
  rent: "#E69F00",
  shopping: "#CC79A7",
  other: "#0072B2",
};
const PERIOD_OPTIONS = [
  { value: "thisMonth", label: "This month" },
  { value: "lastMonth", label: "Last month" },
  { value: "last3Months", label: "Last 3 months" },
  { value: "thisYear", label: "This year" },
  { value: "custom", label: "Custom range" },
];
const SOCKET_EVENTS = [
  "expense_created",
  "expense_updated",
  "expense_deleted",
  "settlement_request",
  "notification_created",
  "group_updated",
];

const dateKeyInTimeZone = (date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);

const shiftMonth = (dateKey, offset) => {
  const [year, month] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + offset, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
};

const monthStart = (yearMonth) => `${yearMonth}-01`;
const monthEnd = (yearMonth) => {
  const [year, month] = yearMonth.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${yearMonth}-${String(lastDay).padStart(2, "0")}`;
};

const getPresetRange = (period) => {
  const today = dateKeyInTimeZone(new Date());
  const currentMonth = today.slice(0, 7);
  const [year] = today.split("-");
  if (period === "lastMonth") {
    const previousMonth = shiftMonth(currentMonth, -1);
    return { from: monthStart(previousMonth), to: monthEnd(previousMonth) };
  }
  if (period === "last3Months") {
    return {
      from: monthStart(shiftMonth(currentMonth, -2)),
      to: monthEnd(currentMonth),
    };
  }
  if (period === "thisYear") {
    return { from: `${year}-01-01`, to: `${year}-12-31` };
  }
  return { from: monthStart(currentMonth), to: monthEnd(currentMonth) };
};

const initialFilters = (searchParams) => {
  const period = searchParams.get("period") ?? "thisMonth";
  const presetRange = getPresetRange(period);
  return {
    period,
    from: searchParams.get("from") ?? presetRange.from,
    to: searchParams.get("to") ?? presetRange.to,
    groupId: searchParams.get("groupId") ?? "",
    category: searchParams.get("category") ?? "",
  };
};

const ChartTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-xs shadow-xl">
      <p className="mb-1 text-slate-400">{label}</p>
      <p className="font-semibold text-slate-100">{formatRupees(payload[0].value)}</p>
    </div>
  );
};

function SkeletonCard() {
  return (
    <div className="min-h-28 animate-pulse rounded-2xl border border-white/[0.06] bg-white/[0.03] p-5">
      <div className="h-3 w-24 rounded bg-white/10" />
      <div className="mt-5 h-6 w-32 rounded bg-white/10" />
    </div>
  );
}

function ChartTableToggle({ checked, onChange, id }) {
  return (
    <label className="flex items-center gap-2 text-xs text-slate-400">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="accent-emerald-500"
      />
      View as table
    </label>
  );
}

function AnalyticsChart({ title, label, table, onTableChange, children, tableContent }) {
  const toggleId = `analytics-table-${label.replace(/[^a-z0-9]/gi, "-").toLowerCase()}`;
  return (
    <section className="min-w-0 rounded-2xl border border-white/[0.06] bg-slate-900/50 p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold text-slate-100">{title}</h3>
        <ChartTableToggle id={toggleId} checked={table} onChange={onTableChange} />
      </div>
      {table ? (
        tableContent
      ) : (
        <div role="img" aria-label={label} className="h-64 min-w-0 w-full">
          {children}
        </div>
      )}
    </section>
  );
}

function DataTable({ caption, columns, rows }) {
  return (
    <div className="max-h-64 overflow-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-slate-900 text-xs uppercase text-slate-400">
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className="px-3 py-2 font-medium">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.06]">
          {rows.map((row, index) => (
            <tr key={`${row.key ?? row.bucket ?? row.category ?? row.day}-${index}`}>
              {columns.map((column) => (
                <td key={column.key} className="px-3 py-2 text-slate-300">
                  {column.render ? column.render(row) : row[column.key]}
                </td>
              ))}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-3 py-8 text-center text-slate-500">
                No data
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function MetricCard({ title, value, detail, tone = "text-slate-100", icon }) {
  return (
    <article className="min-w-0 rounded-2xl border border-white/[0.06] bg-slate-900/50 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">{title}</h3>
        {icon}
      </div>
      <p className={`mt-4 break-words text-xl font-bold sm:text-2xl ${tone}`}>{value}</p>
      {detail && <p className="mt-2 text-xs text-slate-500">{detail}</p>}
    </article>
  );
}

function FilterSelect({ label, value, onChange, children }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-slate-400">
      {label}
      <select
        value={value}
        onChange={onChange}
        className="h-10 min-w-0 rounded-lg border border-white/10 bg-slate-900 px-3 text-sm text-slate-100 outline-none focus:border-emerald-500"
      >
        {children}
      </select>
    </label>
  );
}

export default function AnalyticsDashboard() {
  const { socket } = useSocket();
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(
    () => initialFilters(searchParams),
    [searchParams],
  );
  const [groups, setGroups] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [tableViews, setTableViews] = useState({});
  const [exporting, setExporting] = useState(false);
  const socketTimer = useRef(null);
  const filterKey = searchParams.toString();

  const setTableView = (key, value) =>
    setTableViews((current) => ({ ...current, [key]: value }));

  const updateFilters = useCallback((updates) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(updates)) {
        if (value === "" || value == null) next.delete(key);
        else next.set(key, value);
      }
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  useEffect(() => {
    if (searchParams.has("period")) return;
    const defaults = getPresetRange("thisMonth");
    const next = new URLSearchParams(searchParams);
    next.set("period", "thisMonth");
    next.set("from", defaults.from);
    next.set("to", defaults.to);
    setSearchParams(next, { replace: true });
  }, [filterKey, searchParams, setSearchParams]);

  useEffect(() => {
    let active = true;
    groupApi.getGroups()
      .then((response) => {
        if (active) setGroups(response?.data ?? []);
      })
      .catch((loadError) => {
        if (active) console.error("Could not load analytics group filters:", loadError);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const params = {
      from: filters.from,
      to: filters.to,
      tz: TIME_ZONE,
      ...(filters.groupId ? { groupId: filters.groupId } : {}),
      ...(filters.category ? { category: filters.category } : {}),
    };
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      setLoading(true);
      setError("");
      fetchAnalytics(params, { signal: controller.signal })
        .then((response) => {
          if (!controller.signal.aborted) setData(response);
        })
        .catch((requestError) => {
          if (!controller.signal.aborted) {
            setError(
              requestError.response?.data?.message
              || "Analytics could not be loaded. Please try again.",
            );
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 250);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [filters.from, filters.to, filters.groupId, filters.category, filterKey, refreshKey]);

  useEffect(() => {
    if (!socket) return undefined;
    const scheduleRefresh = () => {
      window.clearTimeout(socketTimer.current);
      socketTimer.current = window.setTimeout(
        () => setRefreshKey((current) => current + 1),
        300,
      );
    };
    SOCKET_EVENTS.forEach((eventName) => socket.on(eventName, scheduleRefresh));
    return () => {
      SOCKET_EVENTS.forEach((eventName) => socket.off(eventName, scheduleRefresh));
      window.clearTimeout(socketTimer.current);
    };
  }, [socket]);

  const categoryRows = data?.byCategory ?? [];
  const trendRows = data?.series ?? [];
  const weekdayRows = (data?.dayOfWeek ?? []).map((entry) => ({
    ...entry,
    label: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][entry.day],
  }));
  const hasExpenses = (data?.totals?.expenseCount ?? 0) > 0;

  const onPeriodChange = (event) => {
    const period = event.target.value;
    const range = period === "custom" ? filters : getPresetRange(period);
    updateFilters({ period, from: range.from, to: range.to });
  };

  const onDateChange = (field) => (event) => {
    updateFilters({ period: "custom", [field]: event.target.value });
  };

  const onExportCsv = async () => {
    setExporting(true);
    setError("");
    try {
      const params = {
        from: filters.from,
        to: filters.to,
        tz: TIME_ZONE,
        ...(filters.groupId ? { groupId: filters.groupId } : {}),
        ...(filters.category ? { category: filters.category } : {}),
      };
      const blob = await fetchAnalyticsCsv(params);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "splitlog-analytics.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (requestError) {
      setError(
        requestError.response?.data?.message
        || "CSV export could not be downloaded. Please try again.",
      );
    } finally {
      setExporting(false);
    }
  };

  const loadingSkeleton = (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 5 }, (_, index) => <SkeletonCard key={index} />)}
    </div>
  );

  return (
    <section className="space-y-5" aria-labelledby="analytics-heading" aria-busy={loading}>
      <div className="flex flex-col gap-4 rounded-2xl border border-white/[0.06] bg-slate-900/50 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="analytics-heading" className="text-xl font-semibold text-slate-100">
              Spending analytics
            </h2>
            <p className="mt-1 text-xs text-slate-500">All amounts shown in Indian rupees</p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onExportCsv}
              disabled={exporting}
              className="rounded-lg border border-emerald-500/30 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50"
            >
              {exporting ? "Exporting..." : "Export CSV"}
            </button>
            <CalendarDays className="h-5 w-5 text-emerald-400" aria-hidden="true" />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FilterSelect label="Period" value={filters.period} onChange={onPeriodChange}>
            {PERIOD_OPTIONS.map((period) => (
              <option key={period.value} value={period.value}>{period.label}</option>
            ))}
          </FilterSelect>
          {filters.period === "custom" && (
            <>
              <label className="flex flex-col gap-1.5 text-xs font-medium text-slate-400">
                From
                <input
                  type="date"
                  value={filters.from}
                  onChange={onDateChange("from")}
                  className="h-10 rounded-lg border border-white/10 bg-slate-900 px-3 text-sm text-slate-100 outline-none focus:border-emerald-500"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-medium text-slate-400">
                To
                <input
                  type="date"
                  value={filters.to}
                  onChange={onDateChange("to")}
                  className="h-10 rounded-lg border border-white/10 bg-slate-900 px-3 text-sm text-slate-100 outline-none focus:border-emerald-500"
                />
              </label>
            </>
          )}
          <FilterSelect
            label="Group"
            value={filters.groupId}
            onChange={(event) => updateFilters({ groupId: event.target.value })}
          >
            <option value="">All groups</option>
            {groups.map((group) => (
              <option key={group._id} value={group._id}>{group.name}</option>
            ))}
          </FilterSelect>
          <FilterSelect
            label="Category"
            value={filters.category}
            onChange={(event) => updateFilters({ category: event.target.value })}
          >
            <option value="">All categories</option>
            {Object.entries(CATEGORY_LABELS).map(([category, label]) => (
              <option key={category} value={category}>{label}</option>
            ))}
          </FilterSelect>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-sm text-red-200">{error}</p>
          <button
            type="button"
            onClick={() => setRefreshKey((current) => current + 1)}
            className="inline-flex items-center gap-2 self-start rounded-lg bg-red-500/20 px-3 py-2 text-sm text-red-100 hover:bg-red-500/30 sm:self-auto"
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {loading && loadingSkeleton}
      {!loading && !error && data && (
        <>
          {!hasExpenses && (
            <p className="rounded-xl border border-white/[0.06] bg-white/[0.03] px-4 py-5 text-center text-sm text-slate-400">
              No expenses in this period
            </p>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <MetricCard title="Spent" value={formatRupees(data.totals.spent)} />
            <MetricCard
              title="Change vs previous"
              value={data.change.spentPercent === null
                ? "No data last period"
                : `${data.change.spentPercent}%`}
              detail={data.change.spentPercent === null
                ? null
                : "Compared with the same-length previous period"}
              tone={data.change.spentPercent === null
                ? "text-slate-300"
                : data.change.spentPercent > 0
                  ? "text-rose-300"
                  : "text-emerald-300"}
              icon={data.change.spentPercent === null
                ? null
                : data.change.spentPercent > 0
                  ? <ArrowUpRight className="h-4 w-4 text-rose-300" aria-hidden="true" />
                  : <ArrowDownRight className="h-4 w-4 text-emerald-300" aria-hidden="true" />}
            />
            <MetricCard title="Paid out" value={formatRupees(data.totals.paidOut)} />
            <MetricCard title="Average per day" value={formatRupees(data.totals.averagePerDay)} />
            <MetricCard title="Expenses" value={data.totals.expenseCount.toLocaleString("en-IN")} />
            {data.projection && (
              <MetricCard
                title="Projected month-end"
                value={formatRupees(data.projection.projectedSpend)}
                detail="Based on average daily spend so far"
              />
            )}
          </div>

          {data.budget && (
            <section
              className="rounded-2xl border border-white/[0.06] bg-slate-900/50 p-4 sm:p-5"
              aria-label="Monthly budget"
            >
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-semibold text-slate-100">Monthly budget</h3>
                <p className="text-sm text-slate-300">
                  {formatRupees(data.budget.spent)} of {formatRupees(data.budget.amount)}
                </p>
              </div>
              <progress
                className="h-3 w-full accent-emerald-500"
                max="100"
                value={Math.min(data.budget.percentUsed, 100)}
                aria-label={`Budget ${data.budget.percentUsed}% used`}
              />
              <p className="mt-2 text-xs text-slate-400">
                {data.budget.status === "over"
                  ? "Budget exceeded"
                  : data.budget.status === "on-pace-to-exceed"
                    ? "On pace to exceed budget"
                    : data.budget.status === "warning"
                      ? "At least 80% of budget used"
                      : `${formatRupees(data.budget.remaining)} remaining`}
              </p>
            </section>
          )}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <AnalyticsChart
              title="Spending trend"
              label="Spending trend over time chart"
              table={Boolean(tableViews.trend)}
              onTableChange={(value) => setTableView("trend", value)}
              tableContent={(
                <DataTable
                  caption="Spending by time bucket"
                  columns={[
                    { key: "label", label: "Period" },
                    { key: "amount", label: "Spent", render: (row) => formatRupees(row.amount) },
                    { key: "count", label: "Expenses" },
                  ]}
                  rows={trendRows}
                />
              )}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trendRows} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.08)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: "#94a3b8", fontSize: 10 }} />
                  <YAxis
                    tick={{ fill: "#94a3b8", fontSize: 10 }}
                    tickFormatter={formatRupees}
                    width={76}
                  />
                  <Tooltip content={<ChartTooltip />} />
                  <Bar dataKey="amount" fill="#56B4E9" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </AnalyticsChart>

            <AnalyticsChart
              title="Spending by category"
              label="Spending by category donut chart"
              table={Boolean(tableViews.category)}
              onTableChange={(value) => setTableView("category", value)}
              tableContent={(
                <DataTable
                  caption="Spending by category"
                  columns={[
                    { key: "category", label: "Category", render: (row) => CATEGORY_LABELS[row.category] ?? row.category },
                    { key: "amount", label: "Spent", render: (row) => formatRupees(row.amount) },
                    { key: "percent", label: "Share", render: (row) => `${row.percent}%` },
                    { key: "count", label: "Expenses" },
                  ]}
                  rows={categoryRows}
                />
              )}
            >
              <div className="flex h-full flex-col">
                <div role="img" aria-label="Spending by category donut chart" className="h-48 min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={categoryRows}
                        dataKey="amount"
                        nameKey="category"
                        innerRadius="52%"
                        outerRadius="78%"
                        paddingAngle={3}
                        stroke="none"
                      >
                        {categoryRows.map((entry) => (
                          <Cell key={entry.category} fill={CATEGORY_COLORS[entry.category] ?? CATEGORY_COLORS.other} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(value, name) => [
                          formatRupees(value),
                          CATEGORY_LABELS[name] ?? name,
                        ]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2" aria-label="Category legend">
                  {categoryRows.map((entry) => (
                    <div key={entry.category} className="flex items-center gap-2 text-xs text-slate-300">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: CATEGORY_COLORS[entry.category] ?? CATEGORY_COLORS.other }}
                      />
                      <span>{CATEGORY_LABELS[entry.category] ?? entry.category}</span>
                      <span className="text-slate-500">{entry.percent}%</span>
                    </div>
                  ))}
                </div>
              </div>
            </AnalyticsChart>

            <AnalyticsChart
              title="Spending by weekday"
              label="Spending by weekday bar chart, Monday to Sunday"
              table={Boolean(tableViews.weekday)}
              onTableChange={(value) => setTableView("weekday", value)}
              tableContent={(
                <DataTable
                  caption="Spending by weekday"
                  columns={[
                    { key: "label", label: "Weekday" },
                    { key: "amount", label: "Spent", render: (row) => formatRupees(row.amount) },
                    { key: "count", label: "Expenses" },
                  ]}
                  rows={weekdayRows}
                />
              )}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={weekdayRows} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.08)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: "#94a3b8", fontSize: 10 }} />
                  <YAxis tick={{ fill: "#94a3b8", fontSize: 10 }} tickFormatter={formatRupees} width={76} />
                  <Tooltip content={<ChartTooltip />} />
                  <Bar dataKey="amount" fill="#009E73" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </AnalyticsChart>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <section className="rounded-2xl border border-white/[0.06] bg-slate-900/50 p-4 sm:p-5">
              <h3 className="font-semibold text-slate-100">Top expenses</h3>
              <ul className="mt-3 divide-y divide-white/[0.06]">
                {(data.topExpenses ?? []).map((expense) => (
                  <li key={expense.id}>
                    <Link
                      to={`/expense/${expense.id}`}
                      className="flex items-center justify-between gap-3 py-3 hover:text-emerald-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-slate-200">{expense.description}</span>
                        <time className="mt-1 block text-xs text-slate-500" dateTime={expense.date}>
                          {new Date(expense.date).toLocaleDateString("en-IN", {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                            timeZone: TIME_ZONE,
                          })}
                        </time>
                      </span>
                      <span className="shrink-0 text-sm font-semibold text-slate-100">
                        {formatRupees(expense.amount)}
                      </span>
                    </Link>
                  </li>
                ))}
                {(data.topExpenses ?? []).length === 0 && (
                  <li className="py-6 text-center text-sm text-slate-500">No expenses</li>
                )}
              </ul>
            </section>

            <section className="rounded-2xl border border-white/[0.06] bg-slate-900/50 p-4 sm:p-5">
              <h3 className="font-semibold text-slate-100">Spending by group</h3>
              <ul className="mt-3 divide-y divide-white/[0.06]">
                {(data.byGroup ?? []).map((group) => (
                  <li key={group.groupId ?? "personal"} className="flex items-center justify-between gap-3 py-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-slate-200">{group.name}</span>
                      <span className="mt-1 block text-xs text-slate-500">
                        {group.count.toLocaleString("en-IN")} expenses
                      </span>
                    </span>
                    <span className="shrink-0 text-sm font-semibold text-slate-100">
                      {formatRupees(group.amount)}
                    </span>
                  </li>
                ))}
                {(data.byGroup ?? []).length === 0 && (
                  <li className="py-6 text-center text-sm text-slate-500">No group spending</li>
                )}
              </ul>
            </section>

            <section className="rounded-2xl border border-white/[0.06] bg-slate-900/50 p-4 sm:p-5">
              <h3 className="font-semibold text-slate-100">Settlements</h3>
              <dl className="mt-4 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-sm text-slate-400">Paid</dt>
                  <dd className="font-semibold text-slate-100">{formatRupees(data.settlements.paid)}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-sm text-slate-400">Received</dt>
                  <dd className="font-semibold text-slate-100">{formatRupees(data.settlements.received)}</dd>
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
                  <dt className="text-sm text-slate-400">Accepted settlements</dt>
                  <dd className="font-semibold text-slate-100">
                    {data.settlements.count.toLocaleString("en-IN")}
                  </dd>
                </div>
              </dl>
            </section>
          </div>

          {(data.insights ?? []).length > 0 && (
            <section aria-labelledby="analytics-insights-heading">
              <h3 id="analytics-insights-heading" className="mb-3 text-sm font-semibold text-slate-300">
                Insights
              </h3>
              <ul className="flex flex-wrap gap-2">
                {data.insights.map((insight, index) => (
                  <li
                    key={`${insight.type}-${index}`}
                    className="rounded-full border border-emerald-400/20 bg-emerald-400/[0.07] px-3 py-2 text-xs text-emerald-100"
                  >
                    {insight.text}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </section>
  );
}
