import { Container } from "@/components/layout/container";
import { ProviderProfileSkeleton } from "@/features/providers";

/**
 * Route-level loading boundary for `/[locale]/providers/[slug]`.
 */
export default function ProviderProfileLoading() {
  return (
    <Container as="main" className="py-10">
      <ProviderProfileSkeleton />
    </Container>
  );
}

