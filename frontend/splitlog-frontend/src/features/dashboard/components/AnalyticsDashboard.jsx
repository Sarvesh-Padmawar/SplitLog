import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useSocket } from "../../../services/socket/useSocket";
import AddExpenseModal from "../../expenses/components/AddExpenseModal";
import { groupApi } from "../../groups/services/groupApi";
import { fetchAnalytics, fetchAnalyticsCsv } from "../services/dashboardService";
import AnalyticsSkeletons from "./analytics/AnalyticsSkeletons";
import CategoryDonut from "./analytics/CategoryDonut";
import FilterBar from "./analytics/FilterBar";
import GroupBreakdown from "./analytics/GroupBreakdown";
import HeroSummary from "./analytics/HeroSummary";
import InsightsStrip from "./analytics/InsightsStrip";
import KpiCards from "./analytics/KpiCards";
import SettlementsCard from "./analytics/SettlementsCard";
import TopExpenses from "./analytics/TopExpenses";
import TrendChart from "./analytics/TrendChart";
import WeekdayBars from "./analytics/WeekdayBars";
import {
  AnalyticsEmptyState,
  AnalyticsError,
} from "./analytics/AnalyticsStates";

const TIME_ZONE = "Asia/Kolkata";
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

export default function AnalyticsDashboard() {
  const { socket } = useSocket();
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => initialFilters(searchParams), [searchParams]);
  const [groups, setGroups] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [tableViews, setTableViews] = useState({});
  const [exporting, setExporting] = useState(false);
  const [showAddExpense, setShowAddExpense] = useState(false);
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

  const trendRows = data?.series ?? [];
  const categoryRows = data?.byCategory ?? [];
  const weekdayRows = (data?.dayOfWeek ?? []).map((entry) => ({
    ...entry,
    label: [
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ][entry.day],
  }));
  const hasExpenses = (data?.totals?.expenseCount ?? 0) > 0;

  const onPeriodChange = (period) => {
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

  return (
    <section
      className="mx-auto w-full max-w-[1200px] space-y-6"
      aria-labelledby="analytics-heading"
      aria-busy={loading}
    >
      <FilterBar
        filters={filters}
        groups={groups}
        onPeriodChange={onPeriodChange}
        onDateChange={onDateChange}
        onGroupChange={(event) => updateFilters({ groupId: event.target.value })}
        onCategoryChange={(event) => updateFilters({ category: event.target.value })}
        onExportCsv={onExportCsv}
        exporting={exporting}
      />

      {error && (
        <AnalyticsError
          message={error}
          onRetry={() => setRefreshKey((current) => current + 1)}
        />
      )}

      {loading && <AnalyticsSkeletons />}
      {!loading && !error && data && (
        hasExpenses ? (
          <div className="grid min-w-0 grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-12">
            <HeroSummary data={data} trendRows={trendRows} />
            <KpiCards data={data} />
            <TrendChart
              rows={trendRows}
              budget={data.budget}
              table={Boolean(tableViews.trend)}
              onTableChange={(value) => setTableView("trend", value)}
            />
            <CategoryDonut
              rows={categoryRows}
              total={data.totals.spent}
              table={Boolean(tableViews.category)}
              onTableChange={(value) => setTableView("category", value)}
            />
            <WeekdayBars
              rows={weekdayRows}
              table={Boolean(tableViews.weekday)}
              onTableChange={(value) => setTableView("weekday", value)}
            />
            <TopExpenses expenses={data.topExpenses ?? []} />
            <GroupBreakdown groups={data.byGroup ?? []} />
            <SettlementsCard settlements={data.settlements} />
            <InsightsStrip insights={data.insights ?? []} />
          </div>
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-12">
            <AnalyticsEmptyState onAddExpense={() => setShowAddExpense(true)} />
          </div>
        )
      )}
      <AddExpenseModal
        open={showAddExpense}
        onClose={() => setShowAddExpense(false)}
      />
    </section>
  );
}
