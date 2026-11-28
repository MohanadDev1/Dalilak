import { RouteLoadingSkeleton } from "@/components/shared/route-loading-skeleton";

export default function AdminWorkspaceLoading() {
  return <RouteLoadingSkeleton contained={false} cardsCount={3} />;
}
