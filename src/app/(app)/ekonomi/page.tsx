"use client";

import { useMemo } from "react";
import Link from "next/link";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  FileText,
  TrendingUp,
  AlertTriangle,
  Pencil,
  Plus,
} from "lucide-react";
import { useInvoicePackages } from "@/hooks/use-invoice-packages";
import { formatCurrency } from "@/lib/utils";

const STATUS_LABELS: Record<string, string> = {
  utkast: "Utkast",
  skickad: "Skickad",
  betald: "Betald",
  krediterad: "Krediterad",
};

export default function EkonomiOversiktPage() {
  const currentYear = new Date().getFullYear();
  const { data: invoices = [] } = useInvoicePackages();
  const unpaidInvoices = useMemo(
    () => invoices.filter((i) => i.status === "skickad"),
    [invoices]
  );
  const unpaidTotal = unpaidInvoices.reduce(
    (sum, i) => sum + Number(i.totalInclVat ?? 0),
    0
  );

  const draftInvoices = invoices.filter((i) => i.status === "utkast");
  const draftTotal = draftInvoices.reduce(
    (sum, i) => sum + Number(i.totalInclVat ?? 0),
    0
  );
  const today = new Date().toLocaleDateString("sv-SE");
  const overdueInvoices = unpaidInvoices.filter(
    (i) => i.dueDate && i.dueDate < today
  );
  const overdueTotal = overdueInvoices.reduce(
    (sum, i) => sum + Number(i.totalInclVat ?? 0),
    0
  );
  // Fakturerat i år, exklusive moms. Utkast och krediterade räknas inte.
  const invoicedThisYear = invoices.filter(
    (i) =>
      (i.status === "skickad" || i.status === "betald") &&
      (i.issueDate ?? i.periodEnd ?? "").startsWith(String(currentYear))
  );
  const invoicedTotal = invoicedThisYear.reduce(
    (sum, i) => sum + Number(i.actualAmount ?? 0),
    0
  );
  const recentInvoices = invoices.slice(0, 5);

  const kpis = [
    {
      label: `Fakturerat ${currentYear}`,
      amount: invoicedTotal,
      count: invoicedThisYear.length,
      note: "exkl. moms",
      icon: TrendingUp,
    },
    {
      label: "Obetalda fakturor",
      amount: unpaidTotal,
      count: unpaidInvoices.length,
      note: "inkl. moms",
      icon: FileText,
    },
    {
      label: "Varav förfallna",
      amount: overdueTotal,
      count: overdueInvoices.length,
      note: "inkl. moms",
      icon: AlertTriangle,
      warn: overdueInvoices.length > 0,
    },
    {
      label: "Utkast",
      amount: draftTotal,
      count: draftInvoices.length,
      note: "inkl. moms",
      icon: Pencil,
    },
  ];

  return (
    <div className="space-y-6">
      {/* KPI-rad */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((k) => (
          <Card
            key={k.label}
            className={k.warn ? "border-amber-500/40 bg-amber-500/5" : ""}
          >
            <CardContent className="p-4">
              <div className="flex items-center gap-2 text-muted-foreground mb-1">
                <k.icon className="w-4 h-4" />
                <span className="text-xs font-medium">{k.label}</span>
              </div>
              <p className="text-xl font-bold">{formatCurrency(k.amount)}</p>
              <p className="text-xs text-muted-foreground">
                {k.count} st, {k.note}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Senaste fakturor */}
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">Senaste fakturor</CardTitle>
            <CardDescription>De fem senaste</CardDescription>
          </div>
          <Button asChild size="sm">
            <Link href="/ekonomi/fakturor/ny">
              <Plus className="w-4 h-4 mr-1" />
              Ny faktura
            </Link>
          </Button>
        </CardHeader>
        <CardContent>
          {recentInvoices.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-6">
              Inga fakturor ännu. Skapa det första från ett uppdrag.
            </p>
          ) : (
            <div className="space-y-2">
              {recentInvoices.map((inv) => (
                <Link
                  key={inv.id}
                  href={`/ekonomi/fakturor/${inv.id}`}
                  className="flex items-center justify-between p-2 rounded-md border hover:bg-muted/40 transition-colors"
                >
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm truncate">
                      {inv.projectTitle ?? inv.customerName}
                    </p>
                    <p className="text-xs text-muted-foreground truncate">
                      {inv.customerName}
                      {inv.externalInvoiceNumber ? ` · ${inv.externalInvoiceNumber}` : ""}
                    </p>
                  </div>
                  <div className="text-right ml-2">
                    <p className="font-semibold text-sm">
                      {formatCurrency(Number(inv.totalInclVat))}
                    </p>
                    <Badge
                      variant={
                        inv.status === "betald"
                          ? "success"
                          : inv.status === "skickad"
                          ? "warning"
                          : "outline"
                      }
                      className="text-[10px]"
                    >
                      {STATUS_LABELS[inv.status] ?? inv.status}
                    </Badge>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
