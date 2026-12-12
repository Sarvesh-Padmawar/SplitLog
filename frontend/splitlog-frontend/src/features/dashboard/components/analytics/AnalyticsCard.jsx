export default function AnalyticsCard({
  title,
  subtitle,
  action,
  className = "",
  children,
}) {
  return (
    <section
      className={`min-w-0 rounded-2xl border border-white/10 bg-slate-900/80 p-5 shadow-sm shadow-black/10 transition-colors duration-200 motion-reduce:transition-none ${className}`}
    >
      <header className="mb-5 flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold text-slate-100">{title}</h3>
          <p className="mt-1 truncate text-sm text-slate-400">{subtitle}</p>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </header>
      {children}
    </section>
  );
}
