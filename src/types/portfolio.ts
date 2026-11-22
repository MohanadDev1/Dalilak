/**
 * Provider Portfolio Types (Task T-016).
 *
 * Represents work samples, case studies, and completed projects
 * showcased on service provider profiles.
 */

export interface PortfolioItem {
  id: string;
  provider_id: string;
  title: string;
  description: string | null;
  image_url: string;
  is_published: boolean;
  created_at: string;
  updated_at: string;
}

export type PortfolioItemRow = PortfolioItem;

export interface CreatePortfolioItemInput {
  title: string;
  description?: string | null;
  image_url: string;
  is_published?: boolean;
}

export interface UpdatePortfolioItemInput {
  title?: string;
  description?: string | null;
  image_url?: string;
  is_published?: boolean;
}

export interface PortfolioFormData {
  title: string;
  description?: string;
  image?: File | null;
  image_url?: string;
  is_published?: boolean;
}

export interface PortfolioValidationMessages {
  required: string;
  portfolioTitleRequired: string;
  portfolioTitleMinLength: string;
  portfolioTitleMaxLength: string;
  portfolioDescMaxLength: string;
  portfolioImageRequired: string;
  portfolioImageInvalidType: string;
  portfolioImageTooLarge: string;
}
