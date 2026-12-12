import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { formatRupees } from "../../utils/formatRupees";
import { getCategoryConfig } from "./analyticsUtils";
import ChartPanel from "./ChartPanel";
import DataTable from "./DataTable";

function CategoryTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const entry = payload[0];
  const category = getCategoryConfig(entry.name);

  return (
    <div className="rounded-xl border border-white/10 bg-slate-950 px-3.5 py-3 text-xs shadow-xl">
      <p className="mb-1 text-slate-300">{category.label}</p>
      <p className="font-semibold text-white tabular-nums">{formatRupees(entry.value)}</p>
      <p className="mt-1 text-slate-400">{entry.payload.percent}% of spending</p>
    </div>
  );
}

export default function CategoryDonut({
  rows,
  total,
  table,
  onTableChange,
}) {
  return (
    <ChartPanel
      title="Spending by category"
      subtitle="Your spending, by type"
      label="Spending by category donut chart"
      table={table}
      onTableChange={onTableChange}
      className="md:col-span-2 lg:col-span-5"
    >
      {{
        table: (
          <DataTable
            caption="Spending by category"
            columns={[
              {
                key: "category",
                label: "Category",
                render: (row) => getCategoryConfig(row.category).label,
              },
              { key: "amount", label: "Spent", render: (row) => formatRupees(row.amount) },
              { key: "percent", label: "Share", render: (row) => `${row.percent}%` },
              { key: "count", label: "Expenses" },
            ]}
            rows={rows}
          />
        ),
        chart: (
          <div className="flex h-full flex-col">
            <div className="relative h-48 min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={rows}
                    dataKey="amount"
                    nameKey="category"
                    innerRadius="68%"
                    outerRadius="84%"
                    paddingAngle={3}
                    stroke="none"
                    isAnimationActive={false}
                  >
                    {rows.map((entry) => (
                      <Cell
                        key={entry.category}
                        fill={getCategoryConfig(entry.category).color}
                      />
                    ))}
                  </Pie>
                  <Tooltip content={<CategoryTooltip />} />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[11px] text-slate-400">Total spent</span>
                <span className="mt-1 max-w-[85%] truncate text-sm font-semibold text-slate-100 tabular-nums">
                  {formatRupees(total)}
                </span>
              </div>
            </div>
            <ul aria-label="Category legend" className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {rows.map((entry) => {
                const category = getCategoryConfig(entry.category);
                const Icon = category.icon;
                return (
                  <li
                    key={entry.category}
                    className="flex min-w-0 items-center gap-2 rounded-lg bg-white/[0.03] px-2.5 py-2"
                  >
                    <span
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-lg"
                      style={{
                        backgroundColor: `${category.color}22`,
                        color: category.color,
                      }}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs text-slate-300">
                      {category.label}
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-xs font-medium text-slate-100 tabular-nums">
                        {formatRupees(entry.amount)}
                      </span>
                      <span className="block text-[10px] text-slate-400">{entry.percent}%</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ),
      }}
    </ChartPanel>
  );
}
