import { Container } from "@/components/layout/container";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export default function AiAssistantLoading() {
  return (
    <Container as="div" className="py-5 sm:py-8 lg:py-10 space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-6 w-36 rounded-full" />
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <Card>
        <CardContent className="p-6 space-y-4">
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="h-11 w-full rounded-lg" />
        </CardContent>
      </Card>
    </Container>
  );
}
