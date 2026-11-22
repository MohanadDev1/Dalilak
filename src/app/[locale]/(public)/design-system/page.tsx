import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

/**
 * The public Design System showcase page ("نظام التصميم") is disabled for
 * public visitors per T-030 requirements and returns a standard 404 Not Found
 * response while keeping internal design tokens and reusable components intact.
 */
export default function DesignSystemPage() {
  notFound();
}
