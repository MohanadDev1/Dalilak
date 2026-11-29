import * as React from "react";
import {
  BarChart3,
  BookOpen,
  Briefcase,
  Calculator,
  Camera,
  ClipboardCheck,
  Code,
  Compass,
  Cpu,
  FileSpreadsheet,
  Film,
  Globe,
  GraduationCap,
  Languages,
  Layers,
  Layout,
  LifeBuoy,
  Lightbulb,
  type LucideIcon,
  Palette,
  PenTool,
  Presentation,
  Smartphone,
  UserCheck,
} from "lucide-react";

import { cn } from "@/lib/utils";

const CATEGORY_ICON_MAP: Readonly<Record<string, LucideIcon>> = {
  GraduationCap,
  Code,
  BookOpen,
  Palette,
  Briefcase,
  Smartphone,
  Globe,
  Layout,
  BarChart3,
  Cpu,
  Compass,
  Lightbulb,
  ClipboardCheck,
  Film,
  Camera,
  PenTool,
  Languages,
  Calculator,
  FileSpreadsheet,
  UserCheck,
  Presentation,
  LifeBuoy,
  Layers,
};

export interface CategoryIconProps {
  iconName: string | null | undefined;
  className?: string;
}

/**
 * Shared Category Icon Resolver (`src/components/shared/category-icon.tsx`).
 * Resolves a database `icon_name` identifier to a Lucide icon component and
 * falls back cleanly to `Layers` when null or unrecognized.
 */
export function CategoryIcon({ iconName, className }: CategoryIconProps) {
  const IconComponent = (iconName && CATEGORY_ICON_MAP[iconName]) || Layers;
  return (
    <IconComponent className={cn("size-5", className)} aria-hidden="true" />
  );
}
