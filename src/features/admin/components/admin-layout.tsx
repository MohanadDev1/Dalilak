"use client";

import * as React from "react";

import { SkipToContentLink } from "@/components/shared/skip-to-content";
import type { AdminShellTaskCounters, AdminUserContext } from "@/types";
import { AdminCommandPalette } from "./admin-command-palette";
import { AdminHeader } from "./admin-header";
import { AdminSidebar } from "./admin-sidebar";

export interface AdminLayoutProps {
  admin: AdminUserContext;
  taskCounters: AdminShellTaskCounters | null;
  children: React.ReactNode;
}

export function AdminLayout({
  admin,
  taskCounters,
  children,
}: AdminLayoutProps) {
  const [mobileSidebarOpen, setMobileSidebarOpen] = React.useState(false);
  const [quickSearchOpen, setQuickSearchOpen] = React.useState(false);

  return (
    <div className="flex min-h-screen bg-background">
      <SkipToContentLink />
      {/* Desktop & Mobile Admin Sidebar */}
      <AdminSidebar
        admin={admin}
        taskCounters={taskCounters}
        isOpen={mobileSidebarOpen}
        onClose={() => setMobileSidebarOpen(false)}
      />

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col overflow-x-hidden">
        <AdminHeader
          admin={admin}
          taskCounters={taskCounters}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
          onOpenQuickSearch={() => setQuickSearchOpen(true)}
        />

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-8 focus:outline-none"
        >
          <div className="mx-auto max-w-7xl">{children}</div>
        </main>
      </div>

      {/* Global Ctrl+K Command Palette */}
      <AdminCommandPalette
        open={quickSearchOpen}
        onOpenChange={setQuickSearchOpen}
        admin={admin}
      />
    </div>
  );
}
