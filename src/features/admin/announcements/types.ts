export const ANNOUNCEMENT_AUDIENCES = [
  "all",
  "providers",
  "specific_user",
] as const;

export type AnnouncementAudience = (typeof ANNOUNCEMENT_AUDIENCES)[number];

export interface SendSystemAnnouncementInput {
  titleAr: string;
  bodyAr: string;
  titleEn: string;
  bodyEn: string;
  audience: AnnouncementAudience;
  targetUserId?: string | null;
  idempotencyKey?: string;
}

export interface SendSystemAnnouncementResult {
  id: string;
  audience: AnnouncementAudience;
  targetUserId: string | null;
  recipientCount: number;
  createdAt: string;
}

export interface SystemAnnouncementHistoryItem {
  id: string;
  titleAr: string;
  bodyAr: string;
  titleEn: string;
  bodyEn: string;
  audience: AnnouncementAudience;
  targetUserId: string | null;
  targetUserName: string | null;
  recipientCount: number;
  deliveredCount: number;
  readCount: number;
  readRatePct: number | null;
  createdBy: string;
  createdByName: string | null;
  createdAt: string;
}

export interface SystemAnnouncementHistoryResult {
  items: SystemAnnouncementHistoryItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  canSend: boolean;
  migrationPending: boolean;
}

export interface AnnouncementTargetUserOption {
  id: string;
  fullName: string;
  email: string | null;
}
