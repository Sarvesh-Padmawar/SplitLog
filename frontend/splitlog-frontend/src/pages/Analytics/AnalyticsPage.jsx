import AnalyticsDashboard from "../../features/dashboard/components/AnalyticsDashboard";
import ErrorBoundary from "../../components/ErrorBoundary";

export default function AnalyticsPage() {
  return (
    <div className="w-full animate-fadeIn px-4 py-5 sm:px-6 lg:px-10">
      <div className="mx-auto max-w-7xl">
        <ErrorBoundary title="Spending Analytics">
          <AnalyticsDashboard />
        </ErrorBoundary>
      </div>
    </div>
  );
}
