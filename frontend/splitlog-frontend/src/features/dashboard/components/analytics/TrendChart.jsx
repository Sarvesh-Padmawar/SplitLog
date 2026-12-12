import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatRupees } from "../../utils/formatRupees";
import { formatCompactRupees } from "./formatCompactRupees";
import ChartPanel from "./ChartPanel";
import DataTable from "./DataTable";

function TrendTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;

  const row = payload[0].payload;
  return (
    <div className="rounded-xl border border-white/10 bg-slate-950 px-3.5 py-3 text-xs shadow-xl">
      <p className="mb-2 text-slate-300">{label}</p>
      <p className="font-semibold text-white tabular-nums">{formatRupees(payload[0].value)}</p>
      <p className="mt-1 text-slate-400">{row.count?.toLocaleString("en-IN") ?? "0"} expenses</p>
    </div>
  );
}

export default function TrendChart({ rows, budget, table, onTableChange }) {
  return (
    <ChartPanel
      title="Spending trend"
      subtitle="How your spending moved over time"
      label="Spending trend over time chart"
      table={table}
      onTableChange={onTableChange}
      className="md:col-span-2 lg:col-span-7"
    >
      {{
        table: (
          <DataTable
            caption="Spending by time bucket"
            columns={[
              { key: "label", label: "Period" },
              { key: "amount", label: "Spent", render: (row) => formatRupees(row.amount) },
              { key: "count", label: "Expenses" },
            ]}
            rows={rows}
          />
        ),
        chart: (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="spending-trend-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="rgba(226,232,240,0.12)" vertical={false} />
              <XAxis
                dataKey="label"
                axisLine={false}
                tickLine={false}
                tick={{ fill: "#94a3b8", fontSize: 11 }}
                minTickGap={20}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={{ fill: "#94a3b8", fontSize: 11 }}
                tickFormatter={formatCompactRupees}
                width={58}
              />
              <Tooltip content={<TrendTooltip />} />
              {budget && (
                <ReferenceLine
                  y={budget.amount}
                  stroke="#fbbf24"
                  strokeDasharray="5 5"
                  label={{ value: "Budget", fill: "#fcd34d", fontSize: 10, position: "insideTopRight" }}
                />
              )}
              <Area
                type="monotone"
                dataKey="amount"
                stroke="#34d399"
                strokeWidth={2.5}
                fill="url(#spending-trend-fill)"
                activeDot={{ r: 4, fill: "#34d399", stroke: "#0f172a", strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        ),
      }}
    </ChartPanel>
  );
}
