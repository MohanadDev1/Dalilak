import { Container } from "@/components/layout/container";
import { ProviderProfileSkeleton } from "@/features/providers/components/provider-profile-skeleton";

/**
 * Route-level loading boundary for `/[locale]/providers/[slug]`.
 */
export default function ProviderProfileLoading() {
  return (
    <Container as="div" className="py-10">
      <ProviderProfileSkeleton />
    </Container>
  );
}

