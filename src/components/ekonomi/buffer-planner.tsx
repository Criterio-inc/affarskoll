"use client";

import { useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { useUpdateSettings } from "@/hooks/use-settings";
import {
  AppSettings,
  getEffectiveBillableHoursPerYear,
  getSafeSettings,
} from "@/lib/settings";
import {
  averageMonthlyCost,
  breakEvenOccupancy,
  breakEvenRate,
  BufferCost,
  BufferInput,
  BufferPlan,
  monthlyIncome,
  monthsCovered,
  projectMonths,
  requiredBuffer,
} from "@/lib/buffer-plan";
import { cn, formatCurrency } from "@/lib/utils";
import { CalendarClock, Gauge, Loader2, PiggyBank, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";

const OCCUPANCY_LEVELS = [0, 25, 50, 75, 100];

/** Startvärden ur inställningarna tills en egen plan har sparats. */
function defaultPlan(s: AppSettings): BufferPlan {
  const cost = (id: string, name: string, amount: number): BufferCost => ({
    id,
    name,
    amount: Math.round(amount),
    interval: "manad",
    pausable: false,
  });
  return {
    costs: [
      cost("lon", "Lön och arbetsgivaravgifter", s.monthlySalaryGross * (1 + s.employerTaxRate)),
      cost("formedling", s.brokerName || "Förmedlingsavgift", s.brokerMonthlyFee),
      cost("fast", "Övriga fasta kostnader", s.monthlyOverhead),
    ].filter((c) => c.amount > 0),
    vatDebt: 0,
    plannedWithdrawal: 0,
    hourlyRate: 1000,
    months: 3,
    occupancyPct: 0,
  };
}

const num = (v: string) => Math.max(0, Number(v) || 0);

function NumberField({
  id,
  label,
  value,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (v: number) => void;
  hint?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        min={0}
        value={value || ""}
        placeholder="0"
        onChange={(e) => onChange(num(e.target.value))}
      />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function BufferPlanner({ settings }: { settings: AppSettings }) {
  const updateSettings = useUpdateSettings();
  const safe = useMemo(() => getSafeSettings(settings), [settings]);

  const [plan, setPlan] = useState<BufferPlan>(() => safe.bufferPlan ?? defaultPlan(safe));
  const [cash, setCash] = useState(safe.cashBuffer);
  const [dirty, setDirty] = useState(false);

  const patch = (p: Partial<BufferPlan>) => {
    setPlan((prev) => ({ ...prev, ...p }));
    setDirty(true);
  };
  const patchCost = (id: string, p: Partial<BufferCost>) =>
    patch({ costs: plan.costs.map((c) => (c.id === id ? { ...c, ...p } : c)) });

  const input: BufferInput = {
    plan,
    cash,
    commissionRate: safe.brokerCommissionRate,
    fullTimeHours: getEffectiveBillableHoursPerYear(safe) / 12,
  };

  const opening = cash - plan.plannedWithdrawal;
  const required = requiredBuffer(input);
  const gap = opening - required;
  const covered = monthsCovered(input, opening);
  const months = projectMonths(input, opening);
  const avgCost = averageMonthlyCost(plan.costs);
  const breakEven = breakEvenOccupancy(input);

  const pausable = plan.costs.filter((c) => c.pausable);
  const requiredPaused = requiredBuffer({
    ...input,
    plan: { ...plan, costs: plan.costs.filter((c) => !c.pausable) },
  });

  const handleSave = () =>
    updateSettings.mutate(
      { ...settings, cashBuffer: cash, bufferPlan: plan },
      {
        onSuccess: () => {
          toast.success("Buffertkalkylen sparad");
          setDirty(false);
        },
        onError: () => toast.error("Kunde inte spara buffertkalkylen"),
      }
    );

  const scenario =
    plan.occupancyPct === 0 ? "utan inbetalningar" : `med ${plan.occupancyPct} % beläggning`;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className={gap < 0 ? "border-amber-500/40 bg-amber-500/5" : ""}>
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground mb-1">
              <PiggyBank className="w-4 h-4" />
              <span className="text-xs font-medium">
                Buffert för {plan.months} mån {scenario}
              </span>
            </div>
            <p className="text-2xl font-bold">{formatCurrency(required)}</p>
            <p
              className={cn(
                "text-sm",
                gap < 0 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"
              )}
            >
              {gap < 0
                ? `Det fattas ${formatCurrency(-gap)}`
                : `Marginal ${formatCurrency(gap)}`}
            </p>
            {pausable.length > 0 && (
              <p className="text-xs text-muted-foreground mt-1">
                {formatCurrency(requiredPaused)} om det pausbara stängs av
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground mb-1">
              <CalendarClock className="w-4 h-4" />
              <span className="text-xs font-medium">Så länge räcker kassan</span>
            </div>
            <p className="text-2xl font-bold">
              {covered === null ? "Över 3 år" : `${covered} mån`}
            </p>
            <p className="text-sm text-muted-foreground">
              {formatCurrency(opening)} vid start, {scenario}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground mb-1">
              <Gauge className="w-4 h-4" />
              <span className="text-xs font-medium">Lägsta beläggning för att gå runt</span>
            </div>
            <p className="text-2xl font-bold">
              {breakEven === null ? "Ange timpris" : `${Math.ceil(breakEven)} %`}
            </p>
            <p className="text-sm text-muted-foreground">
              {breakEven === null
                ? "Behövs för uträkningen"
                : `${Math.ceil((input.fullTimeHours * breakEven) / 100)} debiterade timmar i månaden`}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Vad händer om</CardTitle>
            <CardDescription>Ändra och se resultatet direkt</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <Label htmlFor="belaggning">Betald beläggning under perioden</Label>
                <span className="font-medium">{plan.occupancyPct} %</span>
              </div>
              <input
                id="belaggning"
                type="range"
                min={0}
                max={100}
                step={5}
                value={plan.occupancyPct}
                onChange={(e) => patch({ occupancyPct: Number(e.target.value) })}
                className="w-full accent-primary"
              />
              <p className="text-xs text-muted-foreground">
                0 % är värsta fallet. 100 % är {Math.round(input.fullTimeHours)} debiterbara
                timmar i månaden, ett årssnitt med semester och frånvaro borträknat.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="period">Period</Label>
                <Select
                  value={String(plan.months)}
                  onValueChange={(v) => patch({ months: Number(v) })}
                >
                  <SelectTrigger id="period">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[3, 6, 9, 12].map((m) => (
                      <SelectItem key={m} value={String(m)}>
                        {m} månader
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <NumberField
                id="timpris"
                label="Timpris (kr)"
                value={plan.hourlyRate}
                onChange={(v) => patch({ hourlyRate: v })}
              />
              <NumberField
                id="kassa"
                label="Kassa i dag (kr)"
                value={cash}
                onChange={(v) => {
                  setCash(v);
                  setDirty(true);
                }}
                hint="Samma kassa som på översikten"
              />
              <NumberField
                id="uttag"
                label="Planerat uttag (kr)"
                value={plan.plannedWithdrawal}
                onChange={(v) => patch({ plannedWithdrawal: v })}
                hint="T.ex. utdelning, dras från kassan"
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Klarar jag mig på mindre?</CardTitle>
            <CardDescription>
              En snittmånad kostar {formatCurrency(avgCost)}
              {safe.brokerCommissionRate > 0 &&
                `. Intäkten är efter ${Math.round(safe.brokerCommissionRate * 1000) / 10} % provision`}
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-xs text-muted-foreground">
                  <th className="py-2 pr-3 text-left font-medium">Beläggning</th>
                  <th className="py-2 px-3 text-right font-medium">Intäkt/mån</th>
                  <th className="py-2 px-3 text-right font-medium">Resultat/mån</th>
                  <th className="py-2 pl-3 text-right font-medium">Timpris som krävs</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {OCCUPANCY_LEVELS.map((level) => {
                  const income = monthlyIncome(input, level);
                  const result = income - avgCost;
                  const rate = breakEvenRate(input, level);
                  return (
                    <tr key={level} className="border-b last:border-0">
                      <td className="py-2 pr-3">{level} %</td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        {formatCurrency(income)}
                      </td>
                      <td
                        className={cn(
                          "py-2 px-3 text-right whitespace-nowrap font-medium",
                          result < 0 ? "text-destructive" : "text-green-700 dark:text-green-400"
                        )}
                      >
                        {formatCurrency(result)}
                      </td>
                      <td className="py-2 pl-3 text-right whitespace-nowrap">
                        {rate === null ? "–" : formatCurrency(Math.ceil(rate))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Månad för månad</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th className="py-2 pr-3 text-left font-medium">Månad</th>
                <th className="py-2 px-3 text-right font-medium">Kassa vid start</th>
                <th className="py-2 px-3 text-right font-medium">In</th>
                <th className="py-2 px-3 text-right font-medium">Kostnader</th>
                <th className="py-2 px-3 text-right font-medium">Moms</th>
                <th className="py-2 pl-3 text-right font-medium">Kassa vid slut</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {months.map((m) => (
                <tr key={m.month} className="border-b last:border-0 whitespace-nowrap">
                  <td className="py-2 pr-3">{m.month}</td>
                  <td className="py-2 px-3 text-right">{formatCurrency(m.opening)}</td>
                  <td className="py-2 px-3 text-right">{formatCurrency(m.income)}</td>
                  <td className="py-2 px-3 text-right">{formatCurrency(0 - m.costs)}</td>
                  <td className="py-2 px-3 text-right">{formatCurrency(0 - m.vat)}</td>
                  <td
                    className={cn(
                      "py-2 pl-3 text-right font-medium",
                      m.closing < 0 && "text-destructive"
                    )}
                  >
                    {formatCurrency(m.closing)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Bolagets utbetalningar</CardTitle>
          <CardDescription>
            Kvartalsposter och momsskulden betalas i kvartalets andra månad
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {plan.costs.map((c) => (
            <div
              key={c.id}
              className="flex flex-wrap items-center gap-2 border-b pb-3 sm:gap-3"
            >
              <Input
                aria-label="Namn på utbetalning"
                className="flex-1 min-w-[150px]"
                value={c.name}
                onChange={(e) => patchCost(c.id, { name: e.target.value })}
              />
              <Input
                aria-label={`Belopp för ${c.name}`}
                className="w-28 text-right"
                type="number"
                min={0}
                value={c.amount || ""}
                placeholder="0"
                onChange={(e) => patchCost(c.id, { amount: num(e.target.value) })}
              />
              <Select
                value={c.interval}
                onValueChange={(v) => patchCost(c.id, { interval: v as BufferCost["interval"] })}
              >
                <SelectTrigger className="w-[7.5rem]" aria-label={`Hur ofta ${c.name} betalas`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="manad">månad</SelectItem>
                  <SelectItem value="kvartal">kvartal</SelectItem>
                </SelectContent>
              </Select>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <Switch
                  checked={c.pausable}
                  onCheckedChange={(v) => patchCost(c.id, { pausable: v })}
                />
                Kan pausas
              </label>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Ta bort ${c.name}`}
                onClick={() => patch({ costs: plan.costs.filter((x) => x.id !== c.id) })}
              >
                <Trash2 className="w-4 h-4" />
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                patch({
                  costs: [
                    ...plan.costs,
                    {
                      id: crypto.randomUUID(),
                      name: "",
                      amount: 0,
                      interval: "manad",
                      pausable: false,
                    },
                  ],
                })
              }
            >
              <Plus className="w-4 h-4 mr-1" />
              Lägg till
            </Button>
            <div className="w-full sm:w-72">
              <NumberField
                id="momsskuld"
                label="Moms från tidigare fakturering (kr)"
                value={plan.vatDebt}
                onChange={(v) => patch({ vatDebt: v })}
                hint="Betalas en gång, i periodens andra månad"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {dirty && (
        <div className="sticky bottom-20 md:bottom-4 flex justify-end">
          <Button onClick={handleSave} disabled={updateSettings.isPending} className="shadow-lg">
            {updateSettings.isPending ? (
              <Loader2 className="w-4 h-4 animate-spin mr-1" />
            ) : (
              <Save className="w-4 h-4 mr-1" />
            )}
            Spara kalkylen
          </Button>
        </div>
      )}
    </div>
  );
}
