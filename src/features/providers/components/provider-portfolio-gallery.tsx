"use client";

import * as React from "react";
import Image from "next/image";
import { Expand, ExternalLink, Image as ImageIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";

import { CardHoverSurface } from "@/components/shared/card-hover-surface";
import { ComponentErrorBoundary } from "@/components/shared/component-error-boundary";
import type { MediaLightboxItem } from "@/components/shared/media-lightbox";
import {
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";

const LazyMediaLightbox = dynamic(
  () =>
    import("@/components/shared/media-lightbox").then(
      (mod) => mod.MediaLightbox,
    ),
  { ssr: false },
);
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { formatProfileDate } from "@/features/users/utils";
import { cn } from "@/lib/utils";
import { shouldBypassImageOptimization } from "@/lib/utils/image";
import type { Locale } from "@/types";

export interface NormalizedGalleryPortfolioItem {
  id: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  completedAt?: string | null;
  projectUrl?: string | null;
}

export interface ProviderPortfolioGalleryProps {
  items: readonly NormalizedGalleryPortfolioItem[];
  locale: Locale;
  columns?: 2 | 3;
  className?: string;
}

/**
 * Responsive emerald portfolio gallery with subtle image zoom on hover (never
 * altering uploaded image content or distracting with 3D tilt) and an
 * accessible Motion lightbox viewer (T-039).
 */
export function ProviderPortfolioGallery({
  items,
  locale,
  columns = 2,
  className,
}: ProviderPortfolioGalleryProps) {
  const tProvider = useTranslations("ProviderProfile");
  const isRtl = locale === "ar";
  const [activeLightboxIndex, setActiveLightboxIndex] = React.useState<
    number | null
  >(null);

  const lightboxItems = React.useMemo<MediaLightboxItem[]>(() => {
    const result: MediaLightboxItem[] = [];
    for (const item of items) {
      if (!item.imageUrl) continue;
      result.push({
        id: item.id,
        imageUrl: item.imageUrl,
        title: item.title,
        description: item.description,
        metaLabel: item.completedAt
          ? tProvider("publicProfile.completedDate", {
              date: formatProfileDate(item.completedAt, locale),
            })
          : null,
        externalHref: item.projectUrl ?? null,
        externalLabel: item.projectUrl
          ? tProvider("publicProfile.projectLink")
          : null,
      });
    }
    return result;
  }, [items, locale, tProvider]);

  const lightboxIndexById = React.useMemo(() => {
    const map = new Map<string, number>();
    lightboxItems.forEach((item, idx) => {
      map.set(item.id, idx);
    });
    return map;
  }, [lightboxItems]);

  return (
    <>
      <StaggerContainer
        staggerChildren={0.03}
        delayChildren={0.01}
        className={cn(
          "grid gap-5 sm:grid-cols-2",
          columns === 3 && "lg:grid-cols-3",
          className,
        )}
      >
        {items.map((item) => {
          const lightboxIdx = lightboxIndexById.get(item.id);
          const canPreview = lightboxIdx !== undefined;

          return (
            <StaggerItem key={item.id} className="h-full">
              <CardHoverSurface className="h-full">
                <Card className="group h-full flex flex-col justify-between overflow-hidden border-border/90 bg-emerald-card-gradient shadow-xs transition-[border-color,box-shadow] duration-200 hover:border-brand/45 hover:shadow-lg">
                  {/* Image Container (unmodified uploaded image + subtle hover zoom) */}
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-surface border-b border-border/70">
                    {item.imageUrl ? (
                      canPreview ? (
                        <button
                          type="button"
                          onClick={() => setActiveLightboxIndex(lightboxIdx)}
                          aria-label={tProvider(
                            "publicProfile.openGalleryPreview",
                            { title: item.title },
                          )}
                          className="relative block h-full w-full text-start cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                        >
                          <Image
                            src={item.imageUrl}
                            alt={item.title}
                            fill
                            sizes={
                              columns === 3
                                ? "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                                : "(max-width: 640px) 100vw, 50vw"
                            }
                            unoptimized={shouldBypassImageOptimization(
                              item.imageUrl,
                            )}
                            className="object-cover transition-transform duration-300 motion-reduce:transition-none group-hover:scale-[1.04]"
                          />
                          {/* Subtle hover affordance pill without altering image tone */}
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute end-3 bottom-3 inline-flex size-8 items-center justify-center rounded-lg border border-border/70 bg-card/90 text-foreground opacity-90 shadow-xs transition-[border-color,background-color,color,opacity] duration-200 group-hover:border-brand/50 group-hover:bg-brand group-hover:text-brand-foreground"
                          >
                            <Expand className="size-4" />
                          </span>
                        </button>
                      ) : (
                        <Image
                          src={item.imageUrl}
                          alt={item.title}
                          fill
                          sizes={
                            columns === 3
                              ? "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                              : "(max-width: 640px) 100vw, 50vw"
                          }
                          unoptimized={shouldBypassImageOptimization(
                            item.imageUrl,
                          )}
                          className="object-cover transition-transform duration-300 motion-reduce:transition-none group-hover:scale-[1.04]"
                        />
                      )
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-emerald-surface-gradient text-muted-foreground/70">
                        <ImageIcon className="size-8 stroke-[1.5]" aria-hidden="true" />
                      </div>
                    )}
                  </div>

                  {/* Project Text & Metadata */}
                  <CardContent className="p-4 sm:p-5 space-y-2.5 flex-1 flex flex-col justify-between">
                    <div className="space-y-1.5">
                      <Heading
                        variant="subsection"
                        as="h4"
                        className="text-sm sm:text-base font-semibold text-foreground line-clamp-1 group-hover:text-brand-text transition-colors"
                      >
                        {item.title}
                      </Heading>
                      {item.description && (
                        <Text
                          variant="muted"
                          className="text-xs leading-relaxed line-clamp-3"
                        >
                          {item.description}
                        </Text>
                      )}
                    </div>

                    {(item.completedAt || item.projectUrl) && (
                      <div className="pt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 text-xs">
                        {item.completedAt && (
                          <span className="text-muted-foreground">
                            {tProvider("publicProfile.completedDate", {
                              date: formatProfileDate(item.completedAt, locale),
                            })}
                          </span>
                        )}

                        {item.projectUrl && (
                          <Button
                            asChild
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1.5 ms-auto border-border/80 hover:border-brand/45 hover:bg-brand-subtle hover:text-brand-text"
                          >
                            <a
                              href={item.projectUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <span>{tProvider("publicProfile.projectLink")}</span>
                              <ExternalLink className="size-3" aria-hidden="true" />
                            </a>
                          </Button>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </CardHoverSurface>
            </StaggerItem>
          );
        })}
      </StaggerContainer>

      {activeLightboxIndex !== null ? (
        <ComponentErrorBoundary
          componentName="PortfolioMediaLightbox"
          variant="card"
          onRetry={() => setActiveLightboxIndex(null)}
        >
          <LazyMediaLightbox
            items={lightboxItems}
            activeIndex={activeLightboxIndex}
            onActiveIndexChange={setActiveLightboxIndex}
            isRtl={isRtl}
            labels={{
              close: tProvider("publicProfile.closePreview"),
              previous: tProvider("publicProfile.previousImage"),
              next: tProvider("publicProfile.nextImage"),
              counter: (current, total) =>
                tProvider("publicProfile.galleryCounter", { current, total }),
            }}
          />
        </ComponentErrorBoundary>
      ) : null}
    </>
  );
}
