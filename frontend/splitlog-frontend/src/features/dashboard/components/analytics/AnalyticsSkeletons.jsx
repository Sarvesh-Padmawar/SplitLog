function SkeletonBlock({ className }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-lg bg-white/[0.07] ${className}`} />;
}

export default function AnalyticsSkeletons() {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-12" aria-label="Loading analytics">
      <section className="min-h-52 rounded-2xl border border-white/10 bg-slate-900/80 p-5 sm:p-6 lg:col-span-12">
        <SkeletonBlock className="h-4 w-36" />
        <SkeletonBlock className="mt-3 h-3 w-56" />
        <SkeletonBlock className="mt-8 h-11 w-52" />
        <SkeletonBlock className="mt-5 h-2.5 w-full" />
      </section>
      {Array.from({ length: 4 }, (_, index) => (
        <section key={index} className="min-h-32 rounded-2xl border border-white/10 bg-slate-900/80 p-5 lg:col-span-3">
          <SkeletonBlock className="h-4 w-28" />
          <SkeletonBlock className="mt-6 h-7 w-36" />
        </section>
      ))}
      <section className="min-h-80 rounded-2xl border border-white/10 bg-slate-900/80 p-5 md:col-span-2 lg:col-span-7">
        <SkeletonBlock className="h-4 w-36" />
        <SkeletonBlock className="mt-8 h-56 w-full" />
      </section>
      <section className="min-h-80 rounded-2xl border border-white/10 bg-slate-900/80 p-5 md:col-span-2 lg:col-span-5">
        <SkeletonBlock className="h-4 w-36" />
        <SkeletonBlock className="mx-auto mt-8 h-48 w-48 rounded-full" />
      </section>
    </div>
  );
}
