import type { ServiceItemViewModel } from "@/features/services/types";
import type { PublicProviderTrustMetrics } from "@/types/trust";

export type CategoryIconName =
  | "GraduationCap"
  | "Code"
  | "BookOpen"
  | "Palette"
  | "Briefcase"
  | "Smartphone"
  | "Globe"
  | "Layout"
  | "BarChart3"
  | "Cpu"
  | "Compass"
  | "Lightbulb"
  | "ClipboardCheck"
  | "Film"
  | "Camera"
  | "PenTool"
  | "Languages"
  | "Calculator"
  | "FileSpreadsheet"
  | "UserCheck"
  | "Presentation"
  | "LifeBuoy"
  | "Layers";

export interface SubcategoryItem {
  id: string;
  categoryId: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  iconName: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface CategoryItem {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  iconName: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface CategoryWithSubcategories extends CategoryItem {
  subcategories: readonly SubcategoryItem[];
}

export interface CategoryProviderPreviewItem {
  id: string;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  headlineAr: string | null;
  headlineEn: string | null;
  primarySpecialization: string | null;
  skills: readonly string[];
  city: string | null;
  area: string | null;
  yearsOfExperience: number;
  isAvailable: boolean;
  isVerified: boolean;
  rating: number | null;
  reviewCount: number;
  trustMetrics: PublicProviderTrustMetrics | null;
}

export interface CategoryDetailViewModel {
  category: CategoryWithSubcategories;
  allCategories: readonly CategoryItem[];
  providers: readonly CategoryProviderPreviewItem[];
  services: readonly ServiceItemViewModel[];
  page?: number;
  servicesPage?: number;
  providersPage?: number;
  pageSize?: number;
  totalProviders?: number;
  totalServices?: number;
  totalPages?: number;
  servicesTotalPages?: number;
  providersTotalPages?: number;
}

export type CategoryAdminActionResult<T = undefined> =
  | { success: true; data: T }
  | { success: false; error: string };
