import AnalyticsCard from "./AnalyticsCard";
import ChartTableToggle from "./ChartTableToggle";

export default function ChartPanel({
  title,
  subtitle,
  label,
  table,
  onTableChange,
  className,
  children,
}) {
  const toggleId = `analytics-table-${label.replace(/[^a-z0-9]/gi, "-").toLowerCase()}`;
  const action = (
    <ChartTableToggle
      id={toggleId}
      checked={table}
      onChange={onTableChange}
      label={title}
    />
  );

  return (
    <AnalyticsCard
      title={title}
      subtitle={subtitle}
      action={action}
      className={className}
    >
      {table ? (
        children.table
      ) : (
        <div role="img" aria-label={label} className="h-64 min-w-0 w-full">
          {children.chart}
        </div>
      )}
    </AnalyticsCard>
  );
}
