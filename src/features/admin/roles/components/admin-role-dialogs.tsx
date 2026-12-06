"use client";

import * as React from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  Power,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import type { AdminRole, Locale } from "@/types";
import {
  assignAdminRoleAction,
  searchPromotableUsersAction,
  setAdminRoleStatusAction,
  updateAdminRoleAction,
} from "../actions/role-admin-actions";
import {
  ADMIN_OPT_IN_SENSITIVE_PERMISSIONS,
  ADMIN_SENSITIVE_PERMISSION_GROUPS,
  MAX_ADMIN_ROLE_NOTES_LENGTH,
  resolvePermissionMessageKey,
  SUPPORT_ADMIN_OPERATIONAL_PERMISSIONS,
  SUPPORT_ADMIN_PERMISSION_GROUPS,
} from "../lib/role-admin-schemas";
import type {
  AdminRoleDirectoryItem,
  PromotableUserCandidate,
} from "../types";

function getInitials(name?: string | null): string {
  if (!name || !name.trim()) return "A";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) {
    return parts[0]?.slice(0, 2).toUpperCase() ?? "A";
  }
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}

interface PermissionMatrixSelectorProps {
  selected: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  mode?: "support_admin" | "admin_sensitive";
}

const ADMIN_SENSITIVE_PERMISSION_SET = new Set<string>(
  ADMIN_OPT_IN_SENSITIVE_PERMISSIONS,
);

function PermissionMatrixSelector({
  selected,
  onChange,
  disabled = false,
  mode = "support_admin",
}: PermissionMatrixSelectorProps) {
  const t = useTranslations("AdminRoles");
  const selectedSet = React.useMemo(() => new Set(selected), [selected]);
  const isSensitiveOnly = mode === "admin_sensitive";
  const groups = isSensitiveOnly
    ? ADMIN_SENSITIVE_PERMISSION_GROUPS
    : SUPPORT_ADMIN_PERMISSION_GROUPS;

  const togglePermission = (perm: string) => {
    const next = new Set(selectedSet);
    if (next.has(perm)) {
      next.delete(perm);
    } else {
      next.add(perm);
    }
    onChange(Array.from(next).sort());
  };

  const selectAllAvailable = () => {
    onChange(
      isSensitiveOnly
        ? [...ADMIN_OPT_IN_SENSITIVE_PERMISSIONS]
        : [...SUPPORT_ADMIN_OPERATIONAL_PERMISSIONS],
    );
  };

  const clearAll = () => {
    onChange([]);
  };

  return (
    <div className="space-y-3 rounded-lg border border-border/80 bg-surface/60 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-foreground">
            {isSensitiveOnly
              ? t("permissionsMatrix.sensitiveOptInTitle")
              : t("permissionsMatrix.title")}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {isSensitiveOnly
              ? t("permissionsMatrix.sensitiveOptInSubtitle")
              : t("permissionsMatrix.subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {!isSensitiveOnly && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={selectAllAvailable}
              disabled={disabled}
              className="h-7 px-2 text-[11px]"
            >
              {t("permissionsMatrix.selectAll")}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={clearAll}
            disabled={disabled || selected.length === 0}
            className="h-7 px-2 text-[11px]"
          >
            {t("permissionsMatrix.clearAll")}
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {groups.map((group) => (
          <div
            key={group.id}
            className="space-y-1.5 rounded-md border border-border/60 bg-background/80 p-2.5"
          >
            <p className="text-[11px] font-semibold text-muted-foreground">
              {t(`permissionsMatrix.groups.${group.id}`)}
            </p>
            <div className="space-y-1">
              {group.permissions.map((perm) => {
                const isChecked = selectedSet.has(perm);
                return (
                  <label
                    key={perm}
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs transition-colors hover:bg-muted/60",
                      disabled && "cursor-not-allowed opacity-60",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      disabled={disabled}
                      onChange={() => togglePermission(perm)}
                      className="size-3.5 rounded border-border accent-primary"
                    />
                    <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                      {(() => {
                        const msgKey = resolvePermissionMessageKey(perm);
                        return msgKey ? t(msgKey) : perm;
                      })()}
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {perm}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <p className="text-[11px] text-muted-foreground">
        {t("permissionsMatrix.rolesManageRestrictedNote")}
      </p>
    </div>
  );
}

export interface PromoteAdminDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locale: Locale;
  onSuccess?: () => void;
}

export function PromoteAdminDialog({
  open,
  onOpenChange,
  locale,
  onSuccess,
}: PromoteAdminDialogProps) {
  const t = useTranslations("AdminRoles");
  const router = useRouter();

  const [searchTerm, setSearchTerm] = React.useState("");
  const [candidates, setCandidates] = React.useState<PromotableUserCandidate[]>(
    [],
  );
  const [isSearching, setIsSearching] = React.useState(false);
  const [selectedUser, setSelectedUser] =
    React.useState<PromotableUserCandidate | null>(null);
  const [role, setRole] = React.useState<AdminRole>("support_admin");
  const [permissions, setPermissions] = React.useState<string[]>([
    "users:read",
    "providers:read",
  ]);
  const [notes, setNotes] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const runSearch = React.useCallback(
    async (query: string) => {
      setIsSearching(true);
      try {
        const result = await searchPromotableUsersAction(
          { search: query, limit: 15 },
          locale,
        );
        if (result.success) {
          setCandidates(result.data);
        } else {
          setErrorMsg(result.error.message);
        }
      } catch {
        setErrorMsg(t("feedback.loadError"));
      } finally {
        setIsSearching(false);
      }
    },
    [locale, t],
  );

  React.useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void runSearch(searchTerm.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [open, searchTerm, runSearch]);

  const handleClose = (nextOpen: boolean) => {
    onOpenChange(nextOpen);
    if (!nextOpen) {
      setSearchTerm("");
      setSelectedUser(null);
      setRole("support_admin");
      setPermissions(["users:read", "providers:read"]);
      setNotes("");
      setErrorMsg(null);
    }
  };

  const canSubmit =
    Boolean(selectedUser) &&
    !selectedUser?.isCurrentlyActiveAdmin &&
    Boolean(selectedUser?.profileIsActive) &&
    (role !== "support_admin" || permissions.length > 0) &&
    !isSubmitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser || !canSubmit) return;

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const result = await assignAdminRoleAction(
        {
          targetUserId: selectedUser.userId,
          role,
          permissions:
            role === "support_admin"
              ? permissions
              : role === "admin"
                ? permissions.filter((p) =>
                    ADMIN_SENSITIVE_PERMISSION_SET.has(p),
                  )
                : [],
          notes: notes.trim() || undefined,
        },
        locale,
      );

      if (!result.success) {
        setErrorMsg(result.error.message);
        return;
      }

      handleClose(false);
      onSuccess?.();
      router.refresh();
    } catch {
      setErrorMsg(t("feedback.serverError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <div className="mb-1 flex items-center gap-2">
              <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <UserPlus className="size-5" />
              </div>
              <DialogTitle>{t("dialogs.promoteTitle")}</DialogTitle>
            </div>
            <DialogDescription>{t("dialogs.promoteDesc")}</DialogDescription>
          </DialogHeader>

          {/* Existing User Search */}
          <div className="space-y-2">
            <Label htmlFor="promote-user-search" className="text-xs font-medium">
              {t("dialogs.searchUserLabel")}
            </Label>
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="promote-user-search"
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={t("dialogs.searchUserPlaceholder")}
                disabled={isSubmitting}
                className="ps-9"
              />
              {isSearching && (
                <Loader2 className="absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {t("dialogs.existingUserOnlyNote")}
            </p>

            {/* Candidate Picker List */}
            <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-border/80 bg-surface/40 p-2">
              {candidates.length === 0 && !isSearching ? (
                <p className="py-5 text-center text-xs text-muted-foreground">
                  {t("dialogs.noCandidatesFound")}
                </p>
              ) : (
                candidates.map((candidate) => {
                  const isSelected =
                    selectedUser?.userId === candidate.userId;
                  const isDisabled =
                    candidate.isCurrentlyActiveAdmin ||
                    !candidate.profileIsActive;

                  return (
                    <button
                      key={candidate.userId}
                      type="button"
                      disabled={isDisabled || isSubmitting}
                      onClick={() => setSelectedUser(candidate)}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-start transition-colors",
                        isSelected
                          ? "border-primary bg-primary/10"
                          : "border-transparent bg-background hover:border-border",
                        isDisabled &&
                          "cursor-not-allowed opacity-55 hover:border-transparent",
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar className="size-8 border border-border">
                          {candidate.avatarUrl ? (
                            <AvatarImage
                              src={candidate.avatarUrl}
                              alt={candidate.fullName}
                            />
                          ) : null}
                          <AvatarFallback className="bg-brand-subtle text-[11px] font-bold text-brand-text">
                            {getInitials(candidate.fullName)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-foreground">
                            {candidate.fullName}
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {candidate.email ?? t("table.noEmail")}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {candidate.isCurrentlyActiveAdmin && (
                          <Badge variant="brand" className="text-[10px]">
                            {t("dialogs.alreadyAdminBadge")}
                          </Badge>
                        )}
                        {!candidate.profileIsActive && (
                          <Badge variant="destructive" className="text-[10px]">
                            {t("dialogs.suspendedBadge")}
                          </Badge>
                        )}
                        {candidate.existingAdminActive === false &&
                          candidate.profileIsActive && (
                            <Badge variant="outline" className="text-[10px]">
                              {t("dialogs.previouslyDisabledBadge")}
                            </Badge>
                          )}
                        {isSelected && (
                          <span className="flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                            <Check className="size-3" />
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Role Selection */}
          <div className="space-y-2">
            <Label htmlFor="promote-role-select" className="text-xs font-medium">
              {t("dialogs.roleLabel")}
            </Label>
            <Select
              value={role}
              onValueChange={(val) => {
                const nextRole = val as AdminRole;
                setRole(nextRole);
                if (nextRole === "admin") {
                  setPermissions((prev) =>
                    prev.filter((p) => ADMIN_SENSITIVE_PERMISSION_SET.has(p)),
                  );
                } else if (nextRole === "support_admin") {
                  setPermissions((prev) =>
                    prev.length > 0 ? prev : ["users:read", "providers:read"],
                  );
                } else {
                  setPermissions([]);
                }
              }}
              disabled={isSubmitting}
            >
              <SelectTrigger id="promote-role-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="support_admin">
                  {t("roleNames.support_admin")}
                </SelectItem>
                <SelectItem value="admin">{t("roleNames.admin")}</SelectItem>
                <SelectItem value="super_admin">
                  {t("roleNames.super_admin")}
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">
              {t(`roleDescriptions.${role}`)}
            </p>
          </div>

          {/* Granular Permissions for support_admin or explicit opt-in sensitive permissions for admin */}
          {(role === "support_admin" || role === "admin") && (
            <PermissionMatrixSelector
              selected={permissions}
              onChange={setPermissions}
              disabled={isSubmitting}
              mode={role === "admin" ? "admin_sensitive" : "support_admin"}
            />
          )}

          {/* Optional Notes */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="promote-notes" className="text-xs font-medium">
                {t("dialogs.notesLabel")}
              </Label>
              <span className="font-numeric text-[11px] text-muted-foreground">
                {notes.length}/{MAX_ADMIN_ROLE_NOTES_LENGTH}
              </span>
            </div>
            <Textarea
              id="promote-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={MAX_ADMIN_ROLE_NOTES_LENGTH}
              rows={2}
              placeholder={t("dialogs.notesPlaceholder")}
              disabled={isSubmitting}
            />
          </div>

          {errorMsg && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{errorMsg}</AlertDescription>
            </Alert>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleClose(false)}
              disabled={isSubmitting}
            >
              {t("dialogs.cancelButton")}
            </Button>
            <Button
              type="submit"
              isLoading={isSubmitting}
              disabled={!canSubmit}
              className="gap-1.5"
            >
              <ShieldCheck className="size-4" />
              <span>{t("dialogs.confirmPromote")}</span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface EditAdminRoleDialogProps {
  item: AdminRoleDirectoryItem | null;
  activeSuperAdminCount: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locale: Locale;
  onSuccess?: () => void;
}

export function EditAdminRoleDialog({
  item,
  activeSuperAdminCount,
  open,
  onOpenChange,
  locale,
  onSuccess,
}: EditAdminRoleDialogProps) {
  const t = useTranslations("AdminRoles");
  const router = useRouter();

  const initialRole: AdminRole = item
    ? item.isLegacyProfileAdmin
      ? "super_admin"
      : item.role
    : "support_admin";

  const [role, setRole] = React.useState<AdminRole>(initialRole);
  const [permissions, setPermissions] = React.useState<string[]>([]);
  const [notes, setNotes] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!item || !open) return;
    const resolvedRole: AdminRole = item.isLegacyProfileAdmin
      ? "super_admin"
      : item.role;
    setRole(resolvedRole);
    setPermissions(
      resolvedRole === "support_admin"
        ? item.permissions.filter((p) => p !== "*" && p !== "all" && p !== "roles:manage")
        : resolvedRole === "admin"
          ? item.permissions.filter((p) => ADMIN_SENSITIVE_PERMISSION_SET.has(p))
          : [],
    );
    setNotes(item.notes ?? "");
    setErrorMsg(null);
  }, [item, open]);

  if (!item) return null;

  const isLastSuperAdmin = item.isSuperAdmin && activeSuperAdminCount <= 1;
  const isDemotionBlocked = isLastSuperAdmin && role !== "super_admin";
  const canSubmit =
    !isSubmitting &&
    !isDemotionBlocked &&
    (role !== "support_admin" || permissions.length > 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const result = await updateAdminRoleAction(
        {
          targetUserId: item.userId,
          role,
          permissions:
            role === "support_admin"
              ? permissions
              : role === "admin"
                ? permissions.filter((p) =>
                    ADMIN_SENSITIVE_PERMISSION_SET.has(p),
                  )
                : [],
          notes: notes.trim() || undefined,
        },
        locale,
      );

      if (!result.success) {
        setErrorMsg(result.error.message);
        return;
      }

      onOpenChange(false);
      onSuccess?.();
      router.refresh();
    } catch {
      setErrorMsg(t("feedback.serverError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <div className="mb-1 flex items-center gap-2">
              <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Shield className="size-5" />
              </div>
              <DialogTitle>{t("dialogs.editTitle")}</DialogTitle>
            </div>
            <DialogDescription>
              {t("dialogs.editDesc", { name: item.fullName })}
            </DialogDescription>
          </DialogHeader>

          {isLastSuperAdmin && (
            <Alert variant="warning">
              <ShieldAlert className="size-4" />
              <AlertDescription className="text-xs">
                {t("dialogs.lastSuperAdminDemoteWarning")}
              </AlertDescription>
            </Alert>
          )}

          <div className="space-y-2">
            <Label htmlFor="edit-role-select" className="text-xs font-medium">
              {t("dialogs.roleLabel")}
            </Label>
            <Select
              value={role}
              onValueChange={(val) => {
                const nextRole = val as AdminRole;
                setRole(nextRole);
                if (nextRole === "admin") {
                  setPermissions((prev) =>
                    prev.filter((p) => ADMIN_SENSITIVE_PERMISSION_SET.has(p)),
                  );
                } else if (nextRole === "support_admin") {
                  setPermissions((prev) =>
                    prev.length > 0 ? prev : ["users:read"],
                  );
                } else {
                  setPermissions([]);
                }
              }}
              disabled={isSubmitting}
            >
              <SelectTrigger id="edit-role-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="support_admin" disabled={isLastSuperAdmin}>
                  {t("roleNames.support_admin")}
                </SelectItem>
                <SelectItem value="admin" disabled={isLastSuperAdmin}>
                  {t("roleNames.admin")}
                </SelectItem>
                <SelectItem value="super_admin">
                  {t("roleNames.super_admin")}
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">
              {t(`roleDescriptions.${role}`)}
            </p>
          </div>

          {(role === "support_admin" || role === "admin") && (
            <PermissionMatrixSelector
              selected={permissions}
              onChange={setPermissions}
              disabled={isSubmitting}
              mode={role === "admin" ? "admin_sensitive" : "support_admin"}
            />
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="edit-notes" className="text-xs font-medium">
                {t("dialogs.notesLabel")}
              </Label>
              <span className="font-numeric text-[11px] text-muted-foreground">
                {notes.length}/{MAX_ADMIN_ROLE_NOTES_LENGTH}
              </span>
            </div>
            <Textarea
              id="edit-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={MAX_ADMIN_ROLE_NOTES_LENGTH}
              rows={2}
              placeholder={t("dialogs.notesPlaceholder")}
              disabled={isSubmitting}
            />
          </div>

          {errorMsg && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{errorMsg}</AlertDescription>
            </Alert>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t("dialogs.cancelButton")}
            </Button>
            <Button
              type="submit"
              isLoading={isSubmitting}
              disabled={!canSubmit}
            >
              {t("dialogs.confirmSave")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface ToggleAdminRoleStatusDialogProps {
  item: AdminRoleDirectoryItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locale: Locale;
  onSuccess?: () => void;
}

export function ToggleAdminRoleStatusDialog({
  item,
  open,
  onOpenChange,
  locale,
  onSuccess,
}: ToggleAdminRoleStatusDialogProps) {
  const t = useTranslations("AdminRoles");
  const router = useRouter();

  const [reason, setReason] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      setReason("");
      setErrorMsg(null);
    }
  }, [open]);

  if (!item) return null;

  const nextIsActive = !item.isActive;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const result = await setAdminRoleStatusAction(
        {
          targetUserId: item.userId,
          isActive: nextIsActive,
          reason: reason.trim() || undefined,
        },
        locale,
      );

      if (!result.success) {
        setErrorMsg(result.error.message);
        return;
      }

      onOpenChange(false);
      onSuccess?.();
      router.refresh();
    } catch {
      setErrorMsg(t("feedback.serverError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <div className="mb-1 flex items-center gap-2">
              {nextIsActive ? (
                <div className="flex size-9 items-center justify-center rounded-lg bg-success-subtle text-success-subtle-foreground">
                  <CheckCircle2 className="size-5" />
                </div>
              ) : (
                <div className="flex size-9 items-center justify-center rounded-lg bg-destructive/15 text-destructive">
                  <AlertTriangle className="size-5" />
                </div>
              )}
              <DialogTitle>
                {nextIsActive
                  ? t("dialogs.reactivateTitle")
                  : t("dialogs.deactivateTitle")}
              </DialogTitle>
            </div>
            <DialogDescription>
              {nextIsActive
                ? t("dialogs.reactivateDesc", { name: item.fullName })
                : t("dialogs.deactivateDesc", { name: item.fullName })}
            </DialogDescription>
          </DialogHeader>

          <Alert variant={nextIsActive ? "info" : "warning"}>
            <Power className="size-4" />
            <AlertDescription className="text-xs">
              {nextIsActive
                ? t("dialogs.reactivateNotice")
                : t("dialogs.deactivateNotice")}
            </AlertDescription>
          </Alert>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="role-status-reason" className="text-xs font-medium">
                {t("dialogs.reasonLabel")}
              </Label>
              <span className="font-numeric text-[11px] text-muted-foreground">
                {reason.length}/{MAX_ADMIN_ROLE_NOTES_LENGTH}
              </span>
            </div>
            <Textarea
              id="role-status-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={MAX_ADMIN_ROLE_NOTES_LENGTH}
              rows={3}
              placeholder={
                nextIsActive
                  ? t("dialogs.reactivateReasonPlaceholder")
                  : t("dialogs.deactivateReasonPlaceholder")
              }
              disabled={isSubmitting}
            />
          </div>

          {errorMsg && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{errorMsg}</AlertDescription>
            </Alert>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t("dialogs.cancelButton")}
            </Button>
            <Button
              type="submit"
              variant={nextIsActive ? "default" : "destructive"}
              isLoading={isSubmitting}
              disabled={isSubmitting}
            >
              {nextIsActive
                ? t("dialogs.confirmReactivate")
                : t("dialogs.confirmDeactivate")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
