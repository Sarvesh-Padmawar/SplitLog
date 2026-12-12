import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatRupees } from "../../utils/formatRupees";
import { formatCompactRupees } from "./formatCompactRupees";
import ChartPanel from "./ChartPanel";
import DataTable from "./DataTable";

function WeekdayTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-white/10 bg-slate-950 px-3.5 py-3 text-xs shadow-xl">
      <p className="mb-2 text-slate-300">{label}</p>
      <p className="font-semibold text-white tabular-nums">{formatRupees(payload[0].value)}</p>
      <p className="mt-1 text-slate-400">{payload[0].payload.count} expenses</p>
    </div>
  );
}

export default function WeekdayBars({ rows, table, onTableChange }) {
  const busiestDay = rows.reduce(
    (busiest, row) => (busiest === null || row.amount > busiest.amount ? row : busiest),
    null,
  );

  return (
    <ChartPanel
      title="Spending by weekday"
      subtitle="See which days are usually busiest"
      label="Spending by weekday bar chart, Monday to Sunday"
      table={table}
      onTableChange={onTableChange}
      className="md:col-span-2 lg:col-span-6"
    >
      {{
        table: (
          <DataTable
            caption="Spending by weekday"
            columns={[
              { key: "label", label: "Weekday" },
              { key: "amount", label: "Spent", render: (row) => formatRupees(row.amount) },
              { key: "count", label: "Expenses" },
            ]}
            rows={rows}
          />
        ),
        chart: (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="rgba(226,232,240,0.12)" vertical={false} />
              <XAxis
                dataKey="label"
                axisLine={false}
                tickLine={false}
                tick={{ fill: "#94a3b8", fontSize: 10 }}
                tickFormatter={(value) => value.slice(0, 3)}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={{ fill: "#94a3b8", fontSize: 11 }}
                tickFormatter={formatCompactRupees}
                width={58}
              />
              <Tooltip content={<WeekdayTooltip />} />
              <Bar dataKey="amount" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                {rows.map((row) => (
                  <Cell
                    key={row.day}
                    fill={row === busiestDay ? "#34d399" : "rgba(148,163,184,0.42)"}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        ),
      }}
    </ChartPanel>
  );
}
