import { Skeleton } from "@/components/ui/skeleton";

export default function ProviderServicesLoading() {
  return (
    <div className="space-y-5" aria-busy="true">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-8 w-48 rounded-lg" />
        <Skeleton className="h-10 w-36 rounded-xl" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {Array.from({ length: 4 }).map((_, idx) => (
          <Skeleton key={idx} className="h-48 w-full rounded-2xl" />
        ))}
      </div>
    </div>
  );
}
