"use client";

import * as React from "react";

import type { AdminUserContext } from "@/types";
import { AdminHeader } from "./admin-header";
import { AdminSidebar } from "./admin-sidebar";

export interface AdminLayoutProps {
  admin: AdminUserContext;
  children: React.ReactNode;
}

export function AdminLayout({ admin, children }: AdminLayoutProps) {
  const [mobileSidebarOpen, setMobileSidebarOpen] = React.useState(false);

  return (
    <div className="flex min-h-screen bg-background">
      {/* Desktop & Mobile Admin Sidebar */}
      <AdminSidebar
        admin={admin}
        isOpen={mobileSidebarOpen}
        onClose={() => setMobileSidebarOpen(false)}
      />

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col overflow-x-hidden">
        <AdminHeader
          admin={admin}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
        />

        <main className="flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
          <div className="mx-auto max-w-7xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
