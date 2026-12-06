"use client";

import * as React from "react";
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Eye,
  History,
  Loader2,
  Lock,
  Megaphone,
  Search,
  Send,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { PaginationNav } from "@/components/shared/pagination-nav";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import {
  searchAnnouncementTargetUsersAction,
  sendSystemAnnouncementAction,
} from "../actions/announcement-actions";
import {
  MAX_ANNOUNCEMENT_BODY_LENGTH,
  MAX_ANNOUNCEMENT_TITLE_LENGTH,
} from "../lib/announcement-schemas";
import type {
  AnnouncementAudience,
  AnnouncementTargetUserOption,
  SystemAnnouncementHistoryResult,
} from "../types";

export interface AnnouncementsManagerProps {
  initialHistory: SystemAnnouncementHistoryResult;
  locale: Locale;
}

function formatDateTime(value: string, locale: Locale): string {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function createDraftIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `ann-${crypto.randomUUID()}`;
  }
  return `ann-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function AnnouncementsManager({
  initialHistory,
  locale,
}: AnnouncementsManagerProps) {
  const t = useTranslations("AdminAnnouncements");
  const router = useRouter();

  const [titleAr, setTitleAr] = React.useState("");
  const [bodyAr, setBodyAr] = React.useState("");
  const [titleEn, setTitleEn] = React.useState("");
  const [bodyEn, setBodyEn] = React.useState("");
  const [audience, setAudience] = React.useState<AnnouncementAudience>("all");

  // Specific user picker
  const [userQuery, setUserQuery] = React.useState("");
  const [userOptions, setUserOptions] = React.useState<
    AnnouncementTargetUserOption[]
  >([]);
  const [selectedUser, setSelectedUser] =
    React.useState<AnnouncementTargetUserOption | null>(null);
  const [isSearchingUsers, setIsSearchingUsers] = React.useState(false);

  // Preview, confirmation, idempotency & feedback
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [draftIdemKey, setDraftIdemKey] = React.useState<string>(() =>
    createDraftIdempotencyKey(),
  );
  const [isSending, setIsSending] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  React.useEffect(() => {
    if (audience !== "specific_user" || !initialHistory.canSend) return;
    const timer = window.setTimeout(async () => {
      setIsSearchingUsers(true);
      try {
        const res = await searchAnnouncementTargetUsersAction(userQuery, locale);
        if (res.success) {
          setUserOptions(res.data);
        }
      } finally {
        setIsSearchingUsers(false);
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [audience, initialHistory.canSend, locale, userQuery]);

  const isDraftValid =
    titleAr.trim().length > 0 &&
    bodyAr.trim().length > 0 &&
    titleEn.trim().length > 0 &&
    bodyEn.trim().length > 0 &&
    (audience !== "specific_user" || Boolean(selectedUser));

  const handleOpenConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isDraftValid || !initialHistory.canSend) return;
    setFeedback(null);
    setConfirmOpen(true);
  };

  const handleConfirmSend = async () => {
    if (isSending || !isDraftValid) return;
    setIsSending(true);
    setFeedback(null);

    try {
      const res = await sendSystemAnnouncementAction(
        {
          titleAr: titleAr.trim(),
          bodyAr: bodyAr.trim(),
          titleEn: titleEn.trim(),
          bodyEn: bodyEn.trim(),
          audience,
          targetUserId:
            audience === "specific_user" ? (selectedUser?.id ?? null) : null,
          idempotencyKey: draftIdemKey,
        },
        locale,
      );

      if (!res.success) {
        setFeedback({ tone: "error", message: res.error.message });
        setConfirmOpen(false);
        return;
      }

      setConfirmOpen(false);
      setTitleAr("");
      setBodyAr("");
      setTitleEn("");
      setBodyEn("");
      setSelectedUser(null);
      setAudience("all");
      setDraftIdemKey(createDraftIdempotencyKey());
      setFeedback({
        tone: "success",
        message: t("feedback.sendSuccess", { count: res.data.recipientCount }),
      });
      router.refresh();
    } catch {
      setFeedback({ tone: "error", message: t("feedback.serverError") });
      setConfirmOpen(false);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="space-y-1">
        <h2 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          {t("pageTitle")}
        </h2>
        <p className="text-xs text-muted-foreground sm:text-sm">
          {t("pageSubtitle")}
        </p>
      </div>

      {initialHistory.migrationPending && (
        <Alert variant="warning">
          <AlertTriangle className="size-4" />
          <AlertTitle className="text-sm font-semibold">
            {t("migrationPending.title")}
          </AlertTitle>
          <AlertDescription className="text-xs">
            {t("migrationPending.description")}
          </AlertDescription>
        </Alert>
      )}

      {!initialHistory.canSend && (
        <Alert className="border-border bg-muted/50">
          <Lock className="size-4 text-muted-foreground" />
          <AlertTitle className="text-sm font-semibold">
            {t("readOnly.title")}
          </AlertTitle>
          <AlertDescription className="text-xs">
            {t("readOnly.description")}
          </AlertDescription>
        </Alert>
      )}

      {feedback && (
        <Alert
          variant={feedback.tone === "error" ? "destructive" : "default"}
          className={cn(
            feedback.tone === "success" &&
              "border-success/40 bg-success-subtle/40 text-success-subtle-foreground",
          )}
        >
          {feedback.tone === "success" ? (
            <CheckCircle2 className="size-4" />
          ) : (
            <AlertTriangle className="size-4" />
          )}
          <AlertDescription className="text-xs font-medium">
            {feedback.message}
          </AlertDescription>
        </Alert>
      )}

      {/* Composer + Live Preview Grid */}
      {initialHistory.canSend && (
        <div className="grid gap-6 lg:grid-cols-12">
          <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs lg:col-span-7">
            <CardHeader>
              <div className="flex items-center gap-2">
                <Megaphone className="size-4 text-primary" />
                <CardTitle className="text-base">{t("composer.title")}</CardTitle>
              </div>
              <CardDescription className="text-xs">
                {t("composer.description")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleOpenConfirm} className="space-y-4">
                {/* Audience */}
                <div className="space-y-1.5">
                  <Label htmlFor="ann-audience" className="text-xs font-medium">
                    {t("composer.audienceLabel")}
                  </Label>
                  <Select
                    value={audience}
                    onValueChange={(val) => {
                      setAudience(val as AnnouncementAudience);
                      setSelectedUser(null);
                    }}
                    disabled={isSending || initialHistory.migrationPending}
                  >
                    <SelectTrigger id="ann-audience">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{t("audiences.all")}</SelectItem>
                      <SelectItem value="providers">
                        {t("audiences.providers")}
                      </SelectItem>
                      <SelectItem value="specific_user">
                        {t("audiences.specific_user")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* Specific User Picker */}
                {audience === "specific_user" && (
                  <div className="space-y-2 rounded-lg border border-border/80 bg-surface/60 p-3">
                    <Label
                      htmlFor="ann-user-search"
                      className="text-xs font-medium"
                    >
                      {t("composer.selectUserLabel")}
                    </Label>
                    <div className="relative">
                      <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="ann-user-search"
                        type="search"
                        value={userQuery}
                        onChange={(e) => setUserQuery(e.target.value)}
                        placeholder={t("composer.selectUserPlaceholder")}
                        className="ps-9"
                      />
                      {isSearchingUsers && (
                        <Loader2 className="absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
                      )}
                    </div>
                    <div className="max-h-40 space-y-1 overflow-y-auto">
                      {userOptions.map((u) => {
                        const isPicked = selectedUser?.id === u.id;
                        return (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => setSelectedUser(u)}
                            className={cn(
                              "flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-start text-xs transition-colors",
                              isPicked
                                ? "border-primary bg-primary/10 font-semibold"
                                : "border-transparent bg-background hover:border-border",
                            )}
                          >
                            <span className="truncate">
                              {u.fullName}
                              {u.email ? ` · ${u.email}` : ""}
                            </span>
                            {isPicked && <Check className="size-3.5 text-primary" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Arabic Content */}
                <div className="space-y-3 rounded-lg border border-border/70 bg-surface/40 p-3.5">
                  <p className="text-xs font-semibold text-foreground">
                    {t("composer.arabicSection")}
                  </p>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="ann-title-ar" className="text-xs">
                        {t("composer.titleArLabel")}
                      </Label>
                      <span className="font-numeric text-[11px] text-muted-foreground">
                        {titleAr.length}/{MAX_ANNOUNCEMENT_TITLE_LENGTH}
                      </span>
                    </div>
                    <Input
                      id="ann-title-ar"
                      dir="rtl"
                      required
                      maxLength={MAX_ANNOUNCEMENT_TITLE_LENGTH}
                      value={titleAr}
                      onChange={(e) => setTitleAr(e.target.value)}
                      placeholder={t("composer.titleArPlaceholder")}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="ann-body-ar" className="text-xs">
                        {t("composer.bodyArLabel")}
                      </Label>
                      <span className="font-numeric text-[11px] text-muted-foreground">
                        {bodyAr.length}/{MAX_ANNOUNCEMENT_BODY_LENGTH}
                      </span>
                    </div>
                    <Textarea
                      id="ann-body-ar"
                      dir="rtl"
                      required
                      rows={3}
                      maxLength={MAX_ANNOUNCEMENT_BODY_LENGTH}
                      value={bodyAr}
                      onChange={(e) => setBodyAr(e.target.value)}
                      placeholder={t("composer.bodyArPlaceholder")}
                    />
                  </div>
                </div>

                {/* English Content */}
                <div className="space-y-3 rounded-lg border border-border/70 bg-surface/40 p-3.5">
                  <p className="text-xs font-semibold text-foreground">
                    {t("composer.englishSection")}
                  </p>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="ann-title-en" className="text-xs">
                        {t("composer.titleEnLabel")}
                      </Label>
                      <span className="font-numeric text-[11px] text-muted-foreground">
                        {titleEn.length}/{MAX_ANNOUNCEMENT_TITLE_LENGTH}
                      </span>
                    </div>
                    <Input
                      id="ann-title-en"
                      dir="ltr"
                      required
                      maxLength={MAX_ANNOUNCEMENT_TITLE_LENGTH}
                      value={titleEn}
                      onChange={(e) => setTitleEn(e.target.value)}
                      placeholder={t("composer.titleEnPlaceholder")}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="ann-body-en" className="text-xs">
                        {t("composer.bodyEnLabel")}
                      </Label>
                      <span className="font-numeric text-[11px] text-muted-foreground">
                        {bodyEn.length}/{MAX_ANNOUNCEMENT_BODY_LENGTH}
                      </span>
                    </div>
                    <Textarea
                      id="ann-body-en"
                      dir="ltr"
                      required
                      rows={3}
                      maxLength={MAX_ANNOUNCEMENT_BODY_LENGTH}
                      value={bodyEn}
                      onChange={(e) => setBodyEn(e.target.value)}
                      placeholder={t("composer.bodyEnPlaceholder")}
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={
                    !isDraftValid || isSending || initialHistory.migrationPending
                  }
                  className="w-full gap-2 sm:w-auto"
                >
                  <Send className="size-4" />
                  <span>{t("composer.reviewAndSendButton")}</span>
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Live Bilingual Preview Card */}
          <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs lg:col-span-5">
            <CardHeader>
              <div className="flex items-center gap-2">
                <Eye className="size-4 text-primary" />
                <CardTitle className="text-base">{t("preview.title")}</CardTitle>
              </div>
              <CardDescription className="text-xs">
                {t("preview.description")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="brand" className="gap-1 text-xs">
                  <Users className="size-3" />
                  <span>{t(`audiences.${audience}`)}</span>
                </Badge>
                {audience === "specific_user" && selectedUser && (
                  <Badge variant="outline" className="text-xs">
                    {selectedUser.fullName}
                  </Badge>
                )}
              </div>

              {/* Arabic Notification Preview */}
              <div
                dir="rtl"
                className="space-y-1.5 rounded-xl border border-border/80 bg-background p-3.5 shadow-2xs"
              >
                <div className="flex items-center gap-2">
                  <div className="flex size-7 items-center justify-center rounded-full bg-primary/15 text-primary">
                    <Bell className="size-3.5" />
                  </div>
                  <p className="text-xs font-bold text-foreground">
                    {titleAr.trim() || t("preview.emptyTitleAr")}
                  </p>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {bodyAr.trim() || t("preview.emptyBodyAr")}
                </p>
              </div>

              {/* English Notification Preview */}
              <div
                dir="ltr"
                className="space-y-1.5 rounded-xl border border-border/80 bg-background p-3.5 shadow-2xs"
              >
                <div className="flex items-center gap-2">
                  <div className="flex size-7 items-center justify-center rounded-full bg-primary/15 text-primary">
                    <Bell className="size-3.5" />
                  </div>
                  <p className="text-xs font-bold text-foreground">
                    {titleEn.trim() || t("preview.emptyTitleEn")}
                  </p>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {bodyEn.trim() || t("preview.emptyBodyEn")}
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Sent Announcements History */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardHeader>
          <div className="flex items-center gap-2">
            <History className="size-4 text-primary" />
            <CardTitle className="text-base">{t("history.title")}</CardTitle>
          </div>
          <CardDescription className="text-xs">
            {t("history.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {initialHistory.items.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-10 text-center text-xs text-muted-foreground">
              {t("history.empty")}
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-start text-xs">
                  <thead>
                    <tr className="border-b border-border/80 bg-surface/80 font-semibold text-muted-foreground">
                      <th className="px-3.5 py-2.5 text-start">
                        {t("history.colContent")}
                      </th>
                      <th className="px-3.5 py-2.5 text-start">
                        {t("history.colAudience")}
                      </th>
                      <th className="px-3.5 py-2.5 text-start">
                        {t("history.colRecipients")}
                      </th>
                      <th className="px-3.5 py-2.5 text-start">
                        {t("history.colReadRate")}
                      </th>
                      <th className="px-3.5 py-2.5 text-start">
                        {t("history.colSentAt")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {initialHistory.items.map((item) => (
                      <tr key={item.id} className="hover:bg-surface/60">
                        <td className="max-w-sm px-3.5 py-3">
                          <p className="font-semibold text-foreground">
                            {locale === "ar" ? item.titleAr : item.titleEn}
                          </p>
                          <p className="line-clamp-2 text-[11px] text-muted-foreground">
                            {locale === "ar" ? item.bodyAr : item.bodyEn}
                          </p>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <Badge variant="outline" className="text-[10px]">
                              {t(`audiences.${item.audience}`)}
                            </Badge>
                            {item.targetUserName && (
                              <span className="text-[11px] text-muted-foreground">
                                {item.targetUserName}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="font-numeric px-3.5 py-3 font-semibold text-foreground">
                          {item.recipientCount}
                        </td>
                        <td className="font-numeric px-3.5 py-3">
                          {item.readRatePct !== null ? (
                            <div className="space-y-0.5">
                              <Badge variant="success" className="text-[10px]">
                                {item.readRatePct}%
                              </Badge>
                              <p className="text-[10px] text-muted-foreground">
                                {item.readCount} / {item.deliveredCount}
                              </p>
                            </div>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="font-numeric whitespace-nowrap px-3.5 py-3 text-muted-foreground">
                          <p>{formatDateTime(item.createdAt, locale)}</p>
                          {item.createdByName && (
                            <p className="text-[10px]">{item.createdByName}</p>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="space-y-3 md:hidden">
                {initialHistory.items.map((item) => (
                  <div
                    key={item.id}
                    className="space-y-2.5 rounded-xl border border-border/80 bg-surface/60 p-3.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-semibold text-foreground">
                          {locale === "ar" ? item.titleAr : item.titleEn}
                        </p>
                        <p className="line-clamp-2 text-[11px] text-muted-foreground">
                          {locale === "ar" ? item.bodyAr : item.bodyEn}
                        </p>
                      </div>
                      <Badge variant="outline" className="shrink-0 text-[10px]">
                        {t(`audiences.${item.audience}`)}
                      </Badge>
                    </div>

                    {item.targetUserName && (
                      <p className="text-[11px] text-muted-foreground">
                        {item.targetUserName}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                      <div className="flex flex-wrap items-center gap-2 font-numeric">
                        <span>
                          {t("history.colRecipients")}:{" "}
                          <strong className="text-foreground">
                            {item.recipientCount}
                          </strong>
                        </span>
                        {item.readRatePct !== null && (
                          <Badge variant="success" className="text-[10px]">
                            {item.readRatePct}% ({item.readCount}/
                            {item.deliveredCount})
                          </Badge>
                        )}
                      </div>
                      <span className="font-numeric">
                        {formatDateTime(item.createdAt, locale)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {initialHistory.totalPages > 1 && (
                <PaginationNav
                  page={initialHistory.page}
                  totalPages={initialHistory.totalPages}
                  totalCount={initialHistory.totalCount}
                  hrefForPage={(p) =>
                    p <= 1
                      ? "/admin/announcements"
                      : `/admin/announcements?page=${p}`
                  }
                />
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Final Confirmation Modal */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("confirmModal.title")}</DialogTitle>
            <DialogDescription>
              {t("confirmModal.description", {
                audience:
                  audience === "specific_user" && selectedUser
                    ? selectedUser.fullName
                    : t(`audiences.${audience}`),
              })}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 rounded-lg border border-border/70 bg-muted/30 p-3 text-xs">
            <p className="font-semibold text-foreground" dir="rtl">
              {titleAr.trim()}
            </p>
            <p className="text-muted-foreground" dir="rtl">
              {bodyAr.trim()}
            </p>
            <hr className="border-border/60" />
            <p className="font-semibold text-foreground" dir="ltr">
              {titleEn.trim()}
            </p>
            <p className="text-muted-foreground" dir="ltr">
              {bodyEn.trim()}
            </p>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmOpen(false)}
              disabled={isSending}
            >
              {t("confirmModal.cancel")}
            </Button>
            <Button
              type="button"
              onClick={handleConfirmSend}
              isLoading={isSending}
              className="gap-1.5"
            >
              <Send className="size-4" />
              <span>{t("confirmModal.confirm")}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
