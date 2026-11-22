import { Container } from "@/components/layout/container";
import { SearchLoadingSkeleton } from "@/features/search";

/**
 * Route-level loading boundary for `/[locale]/search`.
 */
export default function SearchLoading() {
  return (
    <Container as="main" className="py-10">
      <SearchLoadingSkeleton includeHeader cardsCount={6} />
    </Container>
  );
}
