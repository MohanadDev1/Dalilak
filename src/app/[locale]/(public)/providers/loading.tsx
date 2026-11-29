import { Container } from "@/components/layout/container";
import { ProviderDirectorySkeleton } from "@/features/providers/components/provider-directory-skeleton";

/**
 * Route-level loading boundary for `/[locale]/providers`.
 */
export default function ProvidersLoading() {
  return (
    <Container as="div" className="py-10">
      <ProviderDirectorySkeleton cardsCount={6} />
    </Container>
  );
}
