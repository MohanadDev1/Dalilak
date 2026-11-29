import { Container } from "@/components/layout/container";
import { PublicServiceDetailSkeleton } from "@/features/services/components/public-service-detail-skeleton";

/**
 * Route-level loading boundary for `/[locale]/services/[id]`.
 */
export default function PublicServiceDetailLoading() {
  return (
    <Container as="div" className="py-10">
      <PublicServiceDetailSkeleton />
    </Container>
  );
}
