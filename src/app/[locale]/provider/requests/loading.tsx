import { Skeleton } from "@/components/ui/skeleton";

export default function ProviderRequestsLoading() {
  return (
    <div className="space-y-5" aria-busy="true">
      <div className="space-y-2">
        <Skeleton className="h-7 w-52 rounded-lg" />
        <Skeleton className="h-4 w-72 max-w-full rounded-md" />
      </div>
      <Skeleton className="h-11 w-full rounded-xl" />
      <div className="space-y-4">
        {Array.from({ length: 3 }).map((_, idx) => (
          <Skeleton key={idx} className="h-36 w-full rounded-2xl" />
        ))}
      </div>
    </div>
  );
}
