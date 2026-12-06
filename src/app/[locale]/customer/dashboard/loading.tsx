import { Skeleton } from "@/components/ui/skeleton";

export default function CustomerDashboardLoading() {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className="grid gap-6 lg:grid-cols-12">
        <Skeleton className="h-36 w-full rounded-2xl lg:col-span-7" />
        <Skeleton className="h-36 w-full rounded-2xl lg:col-span-5" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, idx) => (
          <Skeleton key={idx} className="h-24 w-full rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-64 w-full rounded-2xl" />
    </div>
  );
}
