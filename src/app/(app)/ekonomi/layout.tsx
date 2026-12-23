"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/ui/page-header";
import {
  LayoutDashboard,
  FileText,
  Calculator,
  PiggyBank,
} from "lucide-react";

const tabs = [
  { href: "/ekonomi", label: "Översikt", icon: LayoutDashboard, exact: true },
  { href: "/ekonomi/fakturor", label: "Alla fakturor", icon: FileText },
  { href: "/ekonomi/kalkyl", label: "Kalkyl", icon: Calculator },
  { href: "/ekonomi/buffert", label: "Buffert", icon: PiggyBank },
];

export default function EkonomiLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fakturor"
        description="Fakturera arbetad tid och räkna på nya affärer"
      />

      {/* Tabs */}
      <nav
        aria-label="Fakturaflikar"
        className="flex flex-wrap gap-2 border-b"
      >
        {tabs.map((tab) => {
          const isActive = tab.exact
            ? pathname === tab.href
            : pathname.startsWith(tab.href);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={cn(
                "flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px",
                isActive
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground hover:border-muted"
              )}
            >
              <tab.icon className="w-4 h-4" />
              {tab.label}
            </Link>
          );
        })}
      </nav>

      <div>{children}</div>
    </div>
  );
}
