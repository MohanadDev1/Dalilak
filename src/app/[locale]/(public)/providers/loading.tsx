import { Container } from "@/components/layout/container";
import { ProviderDirectorySkeleton } from "@/features/providers";

/**
 * Route-level loading boundary for `/[locale]/providers`.
 */
export default function ProvidersLoading() {
  return (
    <Container as="main" className="py-10">
      <ProviderDirectorySkeleton cardsCount={6} />
    </Container>
  );
}
