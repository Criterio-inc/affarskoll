// Leads: uppdrag med status "prospekt". Kolumner på leadtavlan, nästa steg
// och hur bokade uppdrag och leads fyller kalendern. Rena funktioner.

import type { PipelineStatus, Project } from "@/types/project";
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

/** Första månaden där det bokade inte räcker till golvet. */
export function firstGap(months: OccupancyMonth[], floorPct: number): OccupancyMonth | null {
  return months.find((m) => m.bookedPct < floorPct) ?? null;
}
