"use client";

import { useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Project } from "@/types/project";
import { AppSettings, getEffectiveBillableHoursPerYear } from "@/lib/settings";
import { breakEvenOccupancy } from "@/lib/buffer-plan";
import { firstGap, occupancyByMonth } from "@/lib/leads";
import { cn } from "@/lib/utils";

const MIN_SHOWN = 12;
const MAX_SHOWN = 18;
const SEARCHED_MONTHS = 36;

const monthName = (ym: string, style: "short" | "long") =>
  new Date(`${ym}-15T12:00:00`).toLocaleDateString("sv-SE", {
    month: style,
    ...(style === "long" ? { year: "numeric" } : {}),
  });

/** Bokat och möjligt per månad, jämfört med vad som krävs för att gå runt. */
export function OccupancyOutlook({
  projects,
  settings,
  today,
}: {
  projects: Project[];
  settings: AppSettings;
  today: string;
}) {
  const floor = useMemo(() => {
    if (!settings.bufferPlan) return null;
    const pct = breakEvenOccupancy({
      plan: settings.bufferPlan,
      cash: settings.cashBuffer,
      commissionRate: settings.brokerCommissionRate,
      fullTimeHours: getEffectiveBillableHoursPerYear(settings) / 12,
    });
    return pct === null ? null : Math.ceil(pct);
  }, [settings]);

  const all = useMemo(
    () =>
      occupancyByMonth(
        projects,
        settings.targetWeeklyHours,
        today.slice(0, 7),
        SEARCHED_MONTHS
      ),
    [projects, settings.targetWeeklyHours, today]
  );
  const gap = floor === null ? null : firstGap(all, floor);
  // Visa några månader förbi glappet så att det syns i sitt sammanhang
  const shown = gap ? all.indexOf(gap) + 4 : MIN_SHOWN;
  const months = all.slice(0, Math.min(MAX_SHOWN, Math.max(MIN_SHOWN, shown)));
  const max = Math.max(100, ...months.map((m) => m.bookedPct + m.leadPct));

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">
          {floor === null
            ? "Beläggning framåt"
            : gap
              ? `Du behöver nytt uppdrag från ${monthName(gap.month, "long")}`
              : "Bokat så att det räcker i tre år framåt"}
        </CardTitle>
        <CardDescription>
          {floor === null
            ? "Fyll i Buffert under Fakturor för att se vilken beläggning du behöver"
            : gap
              ? `Då är ${Math.round(gap.bookedPct)} % bokat och du behöver ${floor} % för att gå runt`
              : `Du behöver ${floor} % för att gå runt`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <div className="min-w-[640px]">
            <div className="relative flex h-36 items-end gap-2 border-b">
              {months.map((m) => {
                const booked = Math.round(m.bookedPct);
                const lead = Math.round(m.leadPct);
                return (
                  <div
                    key={m.month}
                    className="flex h-full flex-1 flex-col justify-end"
                    title={`${monthName(m.month, "long")}: ${booked} % bokat, ${lead} % i leads`}
                  >
                    {lead > 0 && (
                      <div
                        className="mb-0.5 rounded-t border border-dashed border-primary bg-primary/20"
                        style={{ height: `${(m.leadPct / max) * 100}%` }}
                      />
                    )}
                    <div
                      className={cn("bg-primary", lead === 0 && "rounded-t")}
                      style={{ height: `${(m.bookedPct / max) * 100}%` }}
                    />
                  </div>
                );
              })}
              {floor !== null && (
                <div
                  className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-amber-500"
                  style={{ bottom: `${(floor / max) * 100}%` }}
                />
              )}
            </div>
            <div className="flex gap-2 pt-1.5 text-center text-xs">
              {months.map((m) => (
                <div key={m.month} className="flex-1">
                  <p className="font-medium tabular-nums">
                    {Math.round(m.bookedPct + m.leadPct)} %
                  </p>
                  <p className="text-muted-foreground">
                    {monthName(m.month, "short").replace(".", "")}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-primary" /> Bokat
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-primary bg-primary/20" />
            Om alla öppna leads blir av
          </span>
          {floor !== null && (
            <span className="flex items-center gap-1.5">
              <span className="w-4 border-t-2 border-dashed border-amber-500" />
              Går runt vid {floor} %
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
