"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Coins, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSettings, useUpdateSettings } from "@/hooks/use-settings";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { InvoicePackage } from "@/hooks/use-invoice-packages";
import type { Project } from "@/types/project";
import { averageMonthlyCost } from "@/lib/buffer-plan";
import { firstUnpaid, isOpenLead, paidMonths } from "@/lib/leads";
import {
  AppSettings,
  getEffectiveBillableHoursPerYear,
  type PlannedDividend,
} from "@/lib/settings";
import { cn, formatCurrency } from "@/lib/utils";

const MIN_SHOWN = 12;
const MAX_SHOWN = 24;
const SEARCHED_MONTHS = 36;

interface Draft {
  dividends: PlannedDividend[];
  includeCash: boolean;
}

const dividendMonth = (d: PlannedDividend) =>
  `${d.year}-${String(d.month).padStart(2, "0")}`;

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
  const updateSettings = useUpdateSettings();
  const { data: stored } = useSettings();

  // Ändringar syns direkt i diagrammet och sparas först med knappen
  const [draft, setDraft] = useState<Draft | null>(null);
  const { dividends, includeCash } = draft ?? {
    dividends: settings.plannedDividends,
    includeCash: settings.outlookIncludesCash,
  };
  const patch = (p: Partial<Draft>) =>
    setDraft({ dividends, includeCash, ...p });

  const cash = settings.cashBuffer;
  const vatDebt = settings.bufferPlan?.vatDebt ?? 0;

  const { all, withoutDividend } = useMemo(() => {
    if (monthlyCost <= 0) return { all: [], withoutDividend: [] };
    const input = {
      projects,
      packages,
      weeklyTarget: settings.targetWeeklyHours,
      fullTimeHours: getEffectiveBillableHoursPerYear(settings) / 12,
      commissionRate: settings.brokerCommissionRate,
      monthlyCost,
      opening: includeCash ? cash - vatDebt : 0,
      startMonth: today.slice(0, 7),
      count: SEARCHED_MONTHS,
    };
    return {
      all: paidMonths({
        ...input,
        withdrawals: dividends.map((d) => ({
          month: dividendMonth(d),
          amount: d.amount,
        })),
      }),
      withoutDividend: paidMonths(input),
    };
  }, [
    projects,
    packages,
    settings,
    monthlyCost,
    today,
    dividends,
    includeCash,
    cash,
    vatDebt,
  ]);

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
    Math.min(MAX_SHOWN, Math.max(MIN_SHOWN, lastNeeded + 2)),
  );
  const covered = end === -1 ? all : all.slice(0, end);
  const peak = covered.reduce<(typeof all)[number] | null>(
    (best, m) => (!best || m.paidAhead > best.paidAhead ? m : best),
    null,
  );
  const top = (m: (typeof all)[number]) =>
    hasLeads ? Math.max(m.paidAhead, m.paidAheadWithLeads) : m.paidAhead;
  const max = Math.max(1, ...months.map(top));

  // Årsstämmor som ligger framför oss: de två närmaste Q1
  const [year, month] = today.split("-").map(Number);
  const firstYear = month <= 3 ? year : year + 1;
  const meetings = [firstYear, firstYear + 1].map(
    (y): PlannedDividend =>
      dividends.find((d) => d.year === y) ?? { year: y, month: 3, amount: 0 },
  );
  const setDividend = (next: PlannedDividend) =>
    patch({
      dividends: [...dividends.filter((d) => d.year !== next.year), next].sort(
        (a, b) => a.year - b.year,
      ),
    });

  const hasDividend = months.some((m) => m.withdrawal > 0);
  const endWithout = firstUnpaid(withoutDividend);
  // Utdelning som är större än det som finns när den betalas
  const tooLarge = all.find(
    (m, i) =>
      m.withdrawal > 0 &&
      m.paidAhead < -0.0005 &&
      withoutDividend[i].paidAhead >= 0,
  );

  const save = () =>
    updateSettings.mutate(
      {
        ...(stored ?? settings),
        plannedDividends: dividends.filter((d) => d.amount > 0),
        outlookIncludesCash: includeCash,
      },
      {
        onSuccess: () => {
          toast.success("Sparat");
          setDraft(null);
        },
        onError: () => toast.error("Kunde inte spara"),
      },
    );

  const title =
    tooLarge && all[end] === tooLarge
      ? `Utdelningen i ${longMonth(tooLarge.month)} är större än det som finns då`
      : end === -1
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
      <CardContent>
        <div className={cn(!months.some((m) => top(m) > 0) && "hidden")}>
          <div className="overflow-x-auto">
            <div style={{ minWidth: months.length * 46 }}>
              <div className="flex h-36 items-end gap-2 border-b">
                {months.map((m) => {
                  const paid = Math.max(0, m.paidAhead);
                  const extra = hasLeads
                    ? Math.max(0, m.paidAheadWithLeads) - paid
                    : 0;
                  const spending = m.income - m.withdrawal < monthlyCost;
                  return (
                    <div
                      key={m.month}
                      className="flex h-full flex-1 flex-col justify-end"
                      title={`${longMonth(m.month)}: intäkt ${formatCurrency(Math.round(m.income))} efter provision, kostnad ${formatCurrency(Math.round(monthlyCost))}${m.withdrawal > 0 ? `, utdelning ${formatCurrency(m.withdrawal)}` : ""}`}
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
                          extra <= 0 && "rounded-t",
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
                        m.paidAhead < -0.0005 && "text-destructive",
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
                    <p className="text-muted-foreground">
                      {shortMonth(m.month)}
                    </p>
                    <p className="text-muted-foreground">
                      {i === 0 || m.month.endsWith("-01")
                        ? m.month.slice(0, 4)
                        : "\u00a0"}
                    </p>
                    {hasDividend && (
                      <p className="flex h-4 justify-center">
                        {m.withdrawal > 0 && (
                          <Coins
                            className="h-4 w-4 text-amber-500"
                            aria-label="Utdelning"
                          />
                        )}
                      </p>
                    )}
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
            {hasDividend && (
              <span className="flex items-center gap-1.5">
                <Coins className="h-3.5 w-3.5 text-amber-500" /> Utdelning
              </span>
            )}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Siffran är antalet extra månader som är betalda när månaden är slut.
            Den bygger på kommande intäkter efter provision.{" "}
            {includeCash
              ? "Pengarna på kontot är medräknade."
              : "Pengarna du redan har på kontot är inte medräknade."}
          </p>
        </div>

        <div className="mt-4 space-y-4 border-t pt-4">
          <div>
            <p className="text-sm font-medium">Utdelning efter årsstämman</p>
            <p className="text-xs text-muted-foreground">
              Skriv ett belopp för att se hur många månader det kostar
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {meetings.map((d) => (
              <div key={d.year} className="space-y-1.5">
                <Label htmlFor={`utdelning-${d.year}`}>{d.year}</Label>
                <div className="flex gap-2">
                  <Input
                    id={`utdelning-${d.year}`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={10000}
                    placeholder="0 kr"
                    value={d.amount || ""}
                    onChange={(e) =>
                      setDividend({
                        ...d,
                        amount: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                  />
                  <Select
                    value={String(d.month)}
                    onValueChange={(v) =>
                      setDividend({
                        ...d,
                        month: Number(v) as PlannedDividend["month"],
                      })
                    }
                  >
                    <SelectTrigger
                      className="w-32 shrink-0"
                      aria-label={`Månad för utdelning ${d.year}`}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1">januari</SelectItem>
                      <SelectItem value="2">februari</SelectItem>
                      <SelectItem value="3">mars</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {d.amount > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Motsvarar {decimal(d.amount / monthlyCost)} månader
                  </p>
                )}
              </div>
            ))}
          </div>

          {cash > 0 && (
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="rakna-kontot">
                  Räkna med pengarna på kontot
                </Label>
                <p className="text-xs text-muted-foreground">
                  {formatCurrency(cash)}
                  {vatDebt > 0 && ` minus ${formatCurrency(vatDebt)} i moms`},
                  enligt Buffert
                </p>
              </div>
              <Switch
                id="rakna-kontot"
                checked={includeCash}
                onCheckedChange={(v) => patch({ includeCash: v })}
              />
            </div>
          )}

          {tooLarge ? (
            <p className="text-sm text-amber-700 dark:text-amber-400">
              {formatCurrency(Math.round(-tooLarge.paidAhead * monthlyCost))}{" "}
              saknas för utdelningen i {longMonth(tooLarge.month)}.
              {!includeCash &&
                cash > 0 &&
                " Slå på pengarna på kontot för att se om de räcker."}
            </p>
          ) : (
            hasDividend &&
            end !== endWithout &&
            endWithout > 0 && (
              <p className="text-sm text-muted-foreground">
                Utan utdelning är du betald till och med{" "}
                {longMonth(withoutDividend[endWithout - 1].month)}.
              </p>
            )
          )}

          {draft && (
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={save}
                disabled={updateSettings.isPending}
              >
                {updateSettings.isPending && (
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                )}
                Spara
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                Ångra
              </Button>
            </div>
          )}
        </div>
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
