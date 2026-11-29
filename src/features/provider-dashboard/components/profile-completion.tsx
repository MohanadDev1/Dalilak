"use client";

import * as React from "react";
import { motion, useReducedMotion } from "motion/react";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Text } from "@/components/ui/typography";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import {
  MOTION_DURATION,
  MOTION_EASING,
  REDUCED_MOTION_TRANSITION,
} from "@/lib/motion";
import { cn } from "@/lib/utils";
import type {
  ProviderCompletionMilestoneKey,
  ProviderProfileCompletion,
} from "../lib/dashboard-data";

export interface ProfileCompletionProps {
  completion: ProviderProfileCompletion;
}

export function ProfileCompletion({ completion }: ProfileCompletionProps) {
  const tDash = useTranslations("ProviderDashboard");
  const prefersReducedMotion = Boolean(useReducedMotion());

  const milestoneConfig: Record<
    ProviderCompletionMilestoneKey,
    { label: string; href: string }
  > = {
    display_name: {
      label: tDash("profileCompletion.fieldDisplayName"),
      href: ROUTES.provider.profile,
    },
    headline: {
      label: tDash("profileCompletion.fieldHeadline"),
      href: ROUTES.provider.profile,
    },
    bio: {
      label: tDash("profileCompletion.fieldBio"),
      href: ROUTES.provider.profile,
    },
    city: {
      label: tDash("profileCompletion.fieldCity"),
      href: ROUTES.provider.profile,
    },
    skills: {
      label: tDash("profileCompletion.fieldSkills"),
      href: ROUTES.provider.profile,
    },
    services: {
      label: tDash("profileCompletion.fieldServices"),
      href: ROUTES.provider.serviceNew,
    },
    portfolio: {
      label: tDash("profileCompletion.fieldPortfolio"),
      href: "/provider/portfolio",
    },
  };

  return (
    <Card className="h-full border border-border/90 bg-emerald-card-gradient shadow-xs">
      <CardContent className="space-y-4 p-6">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-brand-text">
            <ShieldCheck className="size-4 shrink-0" />
            <span className="text-sm font-semibold text-foreground">
              {tDash("profileCompletion.title")}
            </span>
          </div>

          <Badge
            variant="outline"
            className={cn(
              "font-numeric text-xs font-semibold",
              completion.isComplete
                ? "border-success/40 bg-success-subtle text-success-subtle-foreground"
                : "border-brand/35 bg-brand-subtle text-brand-text",
            )}
          >
            {completion.isComplete ? (
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="size-3" />
                <span>{tDash("profileCompletion.completeBadge")}</span>
              </span>
            ) : (
              tDash("profileCompletion.incompleteBadge", {
                percentage: completion.percentage,
              })
            )}
          </Badge>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1.5">
          <div
            role="progressbar"
            aria-valuenow={completion.percentage}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 w-full overflow-hidden rounded-full bg-surface-subtle/90 ring-1 ring-inset ring-border/70"
          >
            <motion.div
              initial={false}
              animate={{ width: `${completion.percentage}%` }}
              transition={
                prefersReducedMotion
                  ? REDUCED_MOTION_TRANSITION
                  : {
                      duration: MOTION_DURATION.normal,
                      ease: MOTION_EASING.standard,
                    }
              }
              className={cn(
                "h-full rounded-full",
                completion.isComplete ? "bg-success" : "bg-brand",
              )}
            />
          </div>

          <p className="font-numeric text-[11px] text-muted-foreground">
            {tDash("profileCompletion.progressText", {
              completed: completion.completedCount,
              total: completion.totalCount,
            })}
          </p>
        </div>

        {!completion.isComplete ? (
          <div className="space-y-2 pt-1">
            <span className="block text-[11px] font-medium text-muted-foreground">
              {tDash("profileCompletion.missingLabel")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {completion.missingMilestones.map((key) => {
                const cfg = milestoneConfig[key];
                return (
                  <Link
                    key={key}
                    href={cfg.href}
                    className="inline-flex items-center rounded-md border border-border/80 bg-surface/75 px-2 py-0.5 text-[11px] text-muted-foreground transition-colors duration-150 hover:border-brand/35 hover:bg-brand-subtle/50 hover:text-foreground"
                  >
                    + {cfg.label}
                  </Link>
                );
              })}
            </div>
          </div>
        ) : (
          <Text variant="muted" className="text-xs leading-relaxed">
            {tDash("profileCompletion.description")}
          </Text>
        )}
      </CardContent>
    </Card>
  );
}
