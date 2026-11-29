import { Container } from "@/components/layout/container";
import { SearchLoadingSkeleton } from "@/features/search/components/search-loading-skeleton";

/**
 * Route-level loading boundary for `/[locale]/search`.
 */
export default function SearchLoading() {
  return (
    <Container as="div" className="py-10">
      <SearchLoadingSkeleton includeHeader cardsCount={6} />
    </Container>
  );
}
