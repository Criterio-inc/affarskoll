"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { InvoicePackage } from "@/hooks/use-invoice-packages";
import type { Project } from "@/types/project";
import { averageMonthlyCost } from "@/lib/buffer-plan";
import { firstUnpaid, isOpenLead, paidMonths } from "@/lib/leads";
import { AppSettings, getEffectiveBillableHoursPerYear } from "@/lib/settings";
import { cn, formatCurrency } from "@/lib/utils";

const MIN_SHOWN = 12;
const MAX_SHOWN = 24;
const SEARCHED_MONTHS = 36;

const longMonth = (ym: string) =>
  new Date(`${ym}-15T12:00:00`).toLocaleDateString("sv-SE", {
    month: "long",
    year: "numeric",
  });

const shortMonth = (ym: string) =>
  new Date(`${ym}-15T12:00:00`)
    .toLocaleDateString("sv-SE", { month: "short" })
    .replace(".", "");

const decimal = (n: number) => {
  // Man kan inte ha färre än noll betalda månader
  const r = Math.max(0, Math.round(n * 10) / 10);
  return r.toLocaleString("sv-SE", { minimumFractionDigits: 1 });
};

/** Hur många månader bolaget har betalda i förväg, månad för månad. */
export function PaidMonthsOutlook({
  projects,
  packages,
  settings,
  today,
}: {
  projects: Project[];
  packages: InvoicePackage[];
  settings: AppSettings;
  today: string;
}) {
  const monthlyCost = averageMonthlyCost(settings.bufferPlan?.costs ?? []);
  const all = useMemo(
    () =>
      monthlyCost > 0
        ? paidMonths({
            projects,
            packages,
            weeklyTarget: settings.targetWeeklyHours,
            fullTimeHours: getEffectiveBillableHoursPerYear(settings) / 12,
            commissionRate: settings.brokerCommissionRate,
            monthlyCost,
            startMonth: today.slice(0, 7),
            count: SEARCHED_MONTHS,
          })
        : [],
    [projects, packages, settings, monthlyCost, today]
  );

  if (all.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Betalda månader framåt</CardTitle>
          <CardDescription>
            Fyll i bolagets kostnader i{" "}
            <Link href="/ekonomi/buffert" className="underline">
              Buffert
            </Link>{" "}
            för att se hur länge dina uppdrag räcker
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const hasLeads = projects.some(isOpenLead);
  const end = firstUnpaid(all);
  const endWithLeads = firstUnpaid(all, "paidAheadWithLeads");
  const lastNeeded = Math.max(end, hasLeads ? endWithLeads : 0);
  const months = all.slice(
    0,
    Math.min(MAX_SHOWN, Math.max(MIN_SHOWN, lastNeeded + 2))
  );
  const covered = end === -1 ? all : all.slice(0, end);
  const peak = covered.reduce<(typeof all)[number] | null>(
    (best, m) => (!best || m.paidAhead > best.paidAhead ? m : best),
    null
  );
  const top = (m: (typeof all)[number]) =>
    hasLeads ? Math.max(m.paidAhead, m.paidAheadWithLeads) : m.paidAhead;
  const max = Math.max(1, ...months.map(top));

  const title =
    end === -1
      ? "Du är betald i minst tre år framåt"
      : end === 0
        ? `Uppdragen täcker inte kostnaderna i ${longMonth(all[0].month)}`
        : `Du är betald till och med ${longMonth(all[end - 1].month)}`;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">{title}</CardTitle>
        <CardDescription>
          {peak && peak.paidAhead >= 0.05
            ? `Som mest har du ${decimal(peak.paidAhead)} månader betalda i förväg, i ${longMonth(peak.month)}. `
            : ""}
          {hasLeads &&
            endWithLeads !== end &&
            (endWithLeads === -1
              ? "Blir alla öppna leads av räcker det i minst tre år. "
              : endWithLeads > 0
                ? `Blir alla öppna leads av räcker det till och med ${longMonth(all[endWithLeads - 1].month)}. `
                : "")}
          En månad kostar {formatCurrency(Math.round(monthlyCost))}.
        </CardDescription>
      </CardHeader>
      <CardContent className={cn(!months.some((m) => top(m) > 0) && "hidden")}>
        <div className="overflow-x-auto">
          <div style={{ minWidth: months.length * 46 }}>
            <div className="flex h-36 items-end gap-2 border-b">
              {months.map((m) => {
                const paid = Math.max(0, m.paidAhead);
                const extra = hasLeads
                  ? Math.max(0, m.paidAheadWithLeads) - paid
                  : 0;
                const spending = m.income < monthlyCost;
                return (
                  <div
                    key={m.month}
                    className="flex h-full flex-1 flex-col justify-end"
                    title={`${longMonth(m.month)}: intäkt ${formatCurrency(Math.round(m.income))} efter provision, kostnad ${formatCurrency(Math.round(monthlyCost))}`}
                  >
                    {extra > 0 && (
                      <div
                        className="rounded-t border border-dashed border-primary bg-primary/20"
                        style={{ height: `${(extra / max) * 100}%` }}
                      />
                    )}
                    <div
                      className={cn(
                        spending ? "bg-amber-500" : "bg-primary",
                        extra <= 0 && "rounded-t"
                      )}
                      style={{ height: `${(paid / max) * 100}%` }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="flex gap-2 pt-1.5 text-center text-xs">
              {months.map((m, i) => (
                <div key={m.month} className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "font-medium tabular-nums",
                      m.paidAhead < -0.0005 && "text-destructive"
                    )}
                  >
                    {decimal(m.paidAhead)}
                  </p>
                  {hasLeads && (
                    <p className="tabular-nums text-primary">
                      {decimal(m.paidAheadWithLeads) === decimal(m.paidAhead)
                        ? "\u00a0"
                        : decimal(m.paidAheadWithLeads)}
                    </p>
                  )}
                  <p className="text-muted-foreground">{shortMonth(m.month)}</p>
                  <p className="text-muted-foreground">
                    {i === 0 || m.month.endsWith("-01")
                      ? m.month.slice(0, 4)
                      : "\u00a0"}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <Legend className="bg-primary">Överskottet växer</Legend>
          <Legend className="bg-amber-500">Överskottet används</Legend>
          {hasLeads && (
            <Legend className="border border-dashed border-primary bg-primary/20">
              Om alla öppna leads blir av
            </Legend>
          )}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Siffran är antalet extra månader som är betalda när månaden är slut.
          Den bygger på kommande intäkter efter provision. Pengarna du redan har
          på kontot är inte medräknade.
        </p>
      </CardContent>
    </Card>
  );
}

function Legend({
  className,
  children,
}: {
  className: string;
  children: React.ReactNode;
}) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn("h-2.5 w-2.5 rounded-sm", className)} /> {children}
    </span>
  );
}
