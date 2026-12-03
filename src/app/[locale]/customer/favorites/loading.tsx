import { Container } from "@/components/layout/container";
import { FavoritesLoadingSkeleton } from "@/features/favorites/components/favorites-loading-skeleton";

export default function CustomerFavoritesLoading() {
  return (
    <Container as="div" className="py-8 sm:py-10">
      <FavoritesLoadingSkeleton count={6} />
    </Container>
  );
}
