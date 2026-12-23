// Leads: uppdrag med status "prospekt". Kolumner på leadtavlan, nästa steg
// och hur bokade uppdrag och leads fyller kalendern. Rena funktioner.

import type { PipelineStatus, Project } from "@/types/project";
import type { InvoicePackage } from "@/hooks/use-invoice-packages";
import { invoiceBasis, isFixedContract } from "@/lib/invoice-draft";
import { calculateTotalValue } from "@/lib/utils";

export const LEAD_COLUMNS: { id: PipelineStatus; label: string }[] = [
  { id: "förfrågan", label: "Förfrågan" },
  { id: "förhandling", label: "Förhandling" },
  { id: "vunnen", label: "Vunna" },
  { id: "förlorad", label: "Förlorade" },
];

/** Kolumnen ett uppdrag hör hemma i, eller null om det inte är ett lead. */
export function leadColumn(p: Project): PipelineStatus | null {
  if (p.status === "prospekt") {
    // Markerat som vunnet men inte startat: ligger kvar tills det blir aktivt
    if (p.pipelineStatus === "vunnen") return "förhandling";
    return p.pipelineStatus ?? "förfrågan";
  }
  if (p.status === "aktiv" && p.pipelineStatus === "vunnen") return "vunnen";
  if (p.status === "arkiverad" && p.pipelineStatus === "förlorad") return "förlorad";
  return null;
}

/** Öppet lead = går fortfarande att vinna. */
export function isOpenLead(p: Project): boolean {
  return p.status === "prospekt" && p.pipelineStatus !== "förlorad";
}

export function leadValue(p: Project): number {
  return calculateTotalValue(
    p.contractType,
    Number(p.budgetedHours) || 0,
    Number(p.hourlyRate ?? 0),
    Number(p.fixedPrice ?? 0)
  );
}

export type NextStepState = "saknas" | "utan_datum" | "forsenad" | "idag" | "kommande";

export function nextStepState(p: Project, today: string): NextStepState {
  if (!p.nextStep?.trim()) return "saknas";
  if (!p.nextStepDate) return "utan_datum";
  if (p.nextStepDate < today) return "forsenad";
  return p.nextStepDate === today ? "idag" : "kommande";
}

/** Leads som kräver något av dig överst: försenat, i dag, saknar steg, sedan datum. */
export function sortLeads(leads: Project[], today: string): Project[] {
  const rank: Record<NextStepState, number> = {
    forsenad: 0,
    idag: 1,
    saknas: 2,
    kommande: 3,
    utan_datum: 4,
  };
  return [...leads].sort(
    (a, b) =>
      rank[nextStepState(a, today)] - rank[nextStepState(b, today)] ||
      (a.nextStepDate ?? "").localeCompare(b.nextStepDate ?? "") ||
      a.title.localeCompare(b.title, "sv")
  );
}

// ---------------------------------------------------------------------------
// Beläggning
// ---------------------------------------------------------------------------

const DAY = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

/** Antal vardagar från och med a till och med b (UTC-tidsstämplar). */
function weekdays(a: number, b: number): number {
  let n = 0;
  for (let t = a; t <= b; t += DAY) {
    const d = new Date(t).getUTCDay();
    if (d !== 0 && d !== 6) n++;
  }
  return n;
}

export function weeksBetween(startDate: string, endDate: string): number {
  const days = weekdays(utc(startDate), utc(endDate));
  return Number.isFinite(days) ? days / 5 : 0;
}

/** Planerade timmar i veckan: angivet värde, annars timbudgeten utslagen. */
export function weeklyHours(p: Project): number {
  const planned = Number(p.plannedHoursPerWeek ?? 0);
  if (planned > 0) return planned;
  const weeks = weeksBetween(p.startDate, p.endDate);
  return weeks > 0 ? (Number(p.budgetedHours) || 0) / weeks : 0;
}

interface Load {
  start: number;
  end: number;
  hours: number;
}

function loads(p: Project): Load[] {
  if (p.usePhaseDistribution && p.phases?.length) {
    return p.phases
      .filter((f) => f.startDate && f.endDate)
      .map((f) => {
        const weeks = weeksBetween(f.startDate, f.endDate);
        return {
          start: utc(f.startDate),
          end: utc(f.endDate),
          hours: Number(f.hoursPerWeek) || (weeks > 0 ? Number(f.hours) / weeks : 0),
        };
      });
  }
  return [{ start: utc(p.startDate), end: utc(p.endDate), hours: weeklyHours(p) }];
}

export interface OccupancyMonth {
  /** YYYY-MM */
  month: string;
  bookedPct: number;
  leadPct: number;
}

/** Beläggning per månad i procent av arbetsveckan, från och med startMonth. */
export function occupancyByMonth(
  projects: Project[],
  weeklyTarget: number,
  startMonth: string,
  count: number
): OccupancyMonth[] {
  const target = weeklyTarget > 0 ? weeklyTarget : 40;
  const booked = projects.filter((p) => p.status === "aktiv").flatMap(loads);
  const open = projects.filter(isOpenLead).flatMap(loads);
  const [y, m] = startMonth.split("-").map(Number);

  return Array.from({ length: count }, (_, i) => {
    const first = Date.UTC(y, m - 1 + i, 1);
    const last = Date.UTC(y, m + i, 0);
    const total = weekdays(first, last);
    const pct = (list: Load[]) =>
      list.reduce(
        (sum, l) =>
          sum +
          (weekdays(Math.max(first, l.start), Math.min(last, l.end)) / total) *
            (l.hours / target) *
            100,
        0
      );
    return {
      month: new Date(first).toISOString().slice(0, 7),
      bookedPct: pct(booked),
      leadPct: pct(open),
    };
  });
}

// ---------------------------------------------------------------------------
// Betalda månader framåt
// ---------------------------------------------------------------------------

export interface PaidMonthsInput {
  projects: Project[];
  packages: InvoicePackage[];
  /** Arbetsvecka i timmar = 100 % beläggning */
  weeklyTarget: number;
  /** Debiterbara timmar per månad vid full beläggning, frånvaro borträknad */
  fullTimeHours: number;
  /** Förmedlingsprovision, 0–1 */
  commissionRate: number;
  /** Bolagets kostnad en snittmånad */
  monthlyCost: number;
  /** Pengar som finns vid start, 0 = räkna bara kommande intäkter */
  opening?: number;
  /** Uttag ur bolaget, t.ex. utdelning. month = YYYY-MM */
  withdrawals?: { month: string; amount: number }[];
  startMonth: string;
  count: number;
}

export interface PaidMonth extends OccupancyMonth {
  /** Intäkt efter provision från bokade uppdrag */
  income: number;
  /** Uttag under månaden, t.ex. utdelning */
  withdrawal: number;
  /** Samlat överskott i antal månadskostnader, negativt = pengar saknas */
  paidAhead: number;
  /** Samma, om alla öppna leads blir av */
  paidAheadWithLeads: number;
}

/** Intäkt efter provision per månad för ett uppdrag, med uppdragets egna priser. */
function monthlyNet(p: Project, input: PaidMonthsInput): number[] {
  const target = input.weeklyTarget > 0 ? input.weeklyTarget : 40;
  const [y, m] = input.startMonth.split("-").map(Number);
  const months = Array.from({ length: input.count }, (_, i) => ({
    first: Date.UTC(y, m - 1 + i, 1),
    last: Date.UTC(y, m + i, 0),
  }));
  const from = months[0].first;
  const end = utc(p.endDate);

  // Fastpris och tillägg som redan fakturerats är pengar i kassan, inte
  // kommande intäkt. Bara det som återstår räknas.
  const basis = invoiceBasis({
    project: p,
    timeEntries: [],
    packages: input.packages,
    periodStart: "",
    periodEnd: p.endDate,
    brokerCommissionRate: input.commissionRate,
  });
  const fixed = basis.fixedRemainingGross;
  const fixedStart = Math.max(from, utc(p.startDate));
  const fixedDays = weekdays(fixedStart, end);
  const hourly = !isFixedContract(p);

  return months.map(({ first, last }, i) => {
    let gross = 0;
    if (hourly) {
      const total = weekdays(first, last);
      for (const l of loads(p)) {
        const share =
          (weekdays(Math.max(first, l.start), Math.min(last, l.end)) / total) *
          (l.hours / target);
        gross += share * input.fullTimeHours * basis.hourlyRate;
      }
    }
    if (fixed > 0) {
      if (fixedDays > 0)
        gross +=
          (fixed * weekdays(Math.max(first, fixedStart), Math.min(last, end))) /
          fixedDays;
      else if (i === 0) gross += fixed; // uppdraget är slut men inte fakturerat
    }
    for (const a of basis.openAddOns) {
      const day = Math.max(from, utc(a.date));
      if (day >= first && day <= last) gross += Number(a.price) || 0;
    }
    return gross * (1 - basis.commissionRate);
  });
}

/**
 * Hur många månader som är betalda i förväg. Varje månads intäkt betalar
 * månadens kostnader, och det som blir över samlas till kommande månader.
 */
export function paidMonths(input: PaidMonthsInput): PaidMonth[] {
  const sum = (projects: Project[]) => {
    const all = projects.map((p) => monthlyNet(p, input));
    return (i: number) => all.reduce((s, months) => s + months[i], 0);
  };
  const booked = sum(input.projects.filter((p) => p.status === "aktiv"));
  const leads = sum(input.projects.filter(isOpenLead));

  let balance = input.opening ?? 0;
  let balanceWithLeads = balance;
  return occupancyByMonth(
    input.projects,
    input.weeklyTarget,
    input.startMonth,
    input.count
  ).map((o, i) => {
    const income = booked(i);
    const withdrawal = (input.withdrawals ?? [])
      .filter((w) => w.month === o.month)
      .reduce((s, w) => s + w.amount, 0);
    const out = input.monthlyCost + withdrawal;
    balance += income - out;
    balanceWithLeads += income + leads(i) - out;
    return {
      ...o,
      income,
      withdrawal,
      paidAhead: balance / input.monthlyCost,
      paidAheadWithLeads: balanceWithLeads / input.monthlyCost,
    };
  });
}

// En krona hit eller dit ska inte flytta månaden
const COVERED = -0.0005;

/** Index för första månaden som inte är fullt betald, eller -1. */
export function firstUnpaid(
  months: PaidMonth[],
  key: "paidAhead" | "paidAheadWithLeads" = "paidAhead"
): number {
  return months.findIndex((m) => m[key] < COVERED);
}
