import { Skeleton } from "@/components/ui/skeleton";

export default function CustomerRequestDetailLoading() {
  return (
    <div className="space-y-5" aria-busy="true">
      <Skeleton className="h-28 w-full rounded-2xl" />
      <Skeleton className="h-56 w-full rounded-2xl" />
      <Skeleton className="h-48 w-full rounded-2xl" />
    </div>
  );
}
