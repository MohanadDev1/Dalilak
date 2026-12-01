import type { LocationLevel } from "@/types";

export type LocationStatusFilter = "all" | "active" | "inactive";
export type LocationLevelFilter = "all" | LocationLevel;

export interface AdminLocationRecord {
  id: string;
  parentId: string | null;
  parentNameAr: string | null;
  parentNameEn: string | null;
  level: LocationLevel;
  slug: string;
  nameAr: string;
  nameEn: string;
  countryCode: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  childrenCount: number;
  profilesCount: number;
  providersCount: number;
  servicesCount: number;
}

export interface AdminLocationCityOption {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
  sortOrder: number;
}

export interface AdminLocationsSummary {
  totalCount: number;
  activeCount: number;
  inactiveCount: number;
  citiesCount: number;
  districtsCount: number;
}

export interface AdminLocationsListFilters {
  search?: string;
  status?: LocationStatusFilter;
  level?: LocationLevelFilter;
  page?: number;
  pageSize?: number;
}

export interface AdminLocationsListResult {
  items: AdminLocationRecord[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  cities: AdminLocationCityOption[];
  summary: AdminLocationsSummary;
}

export interface CreateLocationInput {
  level: LocationLevel;
  parentId?: string | null;
  slug: string;
  nameAr: string;
  nameEn: string;
  sortOrder?: number;
  isActive?: boolean;
}

export interface UpdateLocationInput extends CreateLocationInput {
  id: string;
}

export interface ToggleLocationStatusInput {
  locationId: string;
  isActive: boolean;
}

export interface SwapLocationOrderInput {
  firstLocationId: string;
  secondLocationId: string;
}

export interface DeleteLocationInput {
  locationId: string;
  reassignToLocationId?: string | null;
}

export interface DeleteLocationResult {
  deletedLocationId: string;
  reassignedChildrenCount: number;
  reassignedProfilesCount: number;
  reassignedProvidersCount: number;
  reassignedServicesCount: number;
}
