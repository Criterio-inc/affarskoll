// Server-side notification generator.
// Scans a user's projects/time entries and creates notifications for:
// - Budget warnings (80% / 90%)
// - Contract expiry (<14 days)
// - Billing reminders (based on billingDate)
// - Lead follow-up (next step due)
// - Weekly summary (at end of week)

import { db } from "@/lib/db";
import {
  projects as projectsTable,
  timeEntries as timeEntriesTable,
  notifications as notificationsTable,
  invoicePackages as invoicePackagesTable,
} from "@/lib/db/schema";
import { and, eq, gte, isNull, lte } from "drizzle-orm";
import { differenceInCalendarDays, parseISO } from "date-fns";

export interface GenerationResult {
  created: number;
  skipped: number;
  types: Record<string, number>;
}

/**
 * True om samma notis (typ, uppdrag och rubrik) redan skapats inom perioden.
 * Även lästa räknas, annars kommer notisen tillbaka så fort den har lästs.
 */
async function hasRecentSimilar(
  userId: string,
  type: string,
  title: string,
  projectId: string | null,
  windowDays: number
): Promise<boolean> {
  const since = new Date();
  since.setDate(since.getDate() - windowDays);

  const existing = await db
    .select()
    .from(notificationsTable)
    .where(
      and(
        eq(notificationsTable.userId, userId),
        eq(notificationsTable.type, type),
        eq(notificationsTable.title, title),
        gte(notificationsTable.createdAt, since)
      )
    );

  return existing.some((n) => (n.projectId ?? null) === (projectId ?? null));
}

async function createNotification(
  userId: string,
  type: string,
  title: string,
  message: string,
  projectId: string | null,
  windowDays = 7
): Promise<boolean> {
  if (await hasRecentSimilar(userId, type, title, projectId, windowDays))
    return false;
  await db.insert(notificationsTable).values({
    userId,
    type,
    title,
    message,
    projectId,
    read: false,
  });
  return true;
}

/**
 * Generate notifications for one user. Called from /api/notifications/generate
 * and from the daily cron route.
 */
export async function generateUserNotifications(
  userId: string
): Promise<GenerationResult> {
  const result: GenerationResult = {
    created: 0,
    skipped: 0,
    types: {},
  };

  const bump = (type: string, created: boolean) => {
    if (created) {
      result.created++;
      result.types[type] = (result.types[type] ?? 0) + 1;
    } else {
      result.skipped++;
    }
  };

  // Load projects + time entries (borttagna uppdrag ska inte ge notiser)
  const userProjects = await db
    .select()
    .from(projectsTable)
    .where(
      and(eq(projectsTable.userId, userId), isNull(projectsTable.deletedAt))
    );

  const userEntries = await db
    .select()
    .from(timeEntriesTable)
    .where(eq(timeEntriesTable.userId, userId));

  const today = new Date();

  // 1. BUDGET WARNINGS (only aktiv projects)
  for (const project of userProjects) {
    if (project.status !== "aktiv") continue;
    const budgeted = Number(project.budgetedHours ?? 0);
    if (budgeted <= 0) continue;

    const used = userEntries
      .filter((e) => e.projectId === project.id)
      .reduce((sum, e) => sum + Number(e.hours), 0);

    const pct = (used / budgeted) * 100;

    if (pct >= 90) {
      // Egen typ så en oläst 80%-varning inte kväver den kritiska 90%-varningen.
      const created = await createNotification(
        userId,
        "budget_critical",
        `Budget 90%: ${project.title}`,
        `${used.toFixed(1)} av ${budgeted} timmar använda (${Math.round(pct)}%).`,
        project.id,
        30
      );
      bump("budget_critical", created);
    } else if (pct >= 80) {
      const created = await createNotification(
        userId,
        "budget_warning",
        `Budget 80%: ${project.title}`,
        `${used.toFixed(1)} av ${budgeted} timmar använda (${Math.round(pct)}%).`,
        project.id,
        30
      );
      bump("budget_warning", created);
    }
  }

  // 2. CONTRACT EXPIRY (aktiv, end date within 14 days)
  for (const project of userProjects) {
    if (project.status !== "aktiv") continue;
    try {
      const endDate = parseISO(project.endDate);
      const daysLeft = differenceInCalendarDays(endDate, today);
      if (daysLeft >= 0 && daysLeft <= 14) {
        const created = await createNotification(
          userId,
          "contract_expiry",
          `Uppdrag avslutas snart: ${project.title}`,
          `Slutdatum om ${daysLeft} dagar (${project.endDate}). Dags för förlängning eller avslut?`,
          project.id,
          14
        );
        bump("contract_expiry", created);
      }
    } catch {
      // skip invalid dates
    }
  }

  // 3. BILLING REMINDERS (within 3 days of billing date for this month)
  for (const project of userProjects) {
    if (project.status !== "aktiv") continue;
    if (!project.billingDate) continue;

    const thisMonthBilling = new Date(
      today.getFullYear(),
      today.getMonth(),
      project.billingDate
    );
    const daysUntilBilling = differenceInCalendarDays(thisMonthBilling, today);

    if (daysUntilBilling >= 0 && daysUntilBilling <= 3) {
      const created = await createNotification(
        userId,
        "billing_reminder",
        `Dags att fakturera: ${project.title}`,
        `Faktureringsdag ${project.billingDate}:e denna månad (om ${daysUntilBilling} dagar).`,
        project.id
      );
      bump("billing_reminder", created);
    }
  }

  // 4. OBETALDA FAKTUROR (skickade men ej betalda > 30 dagar förfallna)
  const allInvoices = await db
    .select()
    .from(invoicePackagesTable)
    .where(eq(invoicePackagesTable.userId, userId));

  for (const inv of allInvoices) {
    if (inv.status !== "skickad") continue;
    if (!inv.dueDate) continue;
    try {
      const dueDate = parseISO(inv.dueDate);
      const daysOverdue = differenceInCalendarDays(today, dueDate);
      if (daysOverdue > 30) {
        const created = await createNotification(
          userId,
          "billing_reminder",
          `Faktura förfallen: ${inv.invoiceNumber != null ? `#${inv.invoiceNumber}` : inv.externalInvoiceNumber ?? inv.projectTitle}`,
          `Skickad faktura till ${inv.customerName} har varit förfallen i ${daysOverdue} dagar utan betalning. Belopp: ${Math.round(Number(inv.totalInclVat))} kr inkl moms.`,
          inv.projectId
        );
        bump("billing_reminder", created);
      }
    } catch {
      // skip invalid dates
    }
  }

  // 5. LEADS ATT FÖLJA UPP (nästa steg har nått sitt datum)
  const todaySE = today.toLocaleDateString("sv-SE", {
    timeZone: "Europe/Stockholm",
  });
  for (const lead of userProjects) {
    if (lead.status !== "prospekt" || lead.pipelineStatus === "förlorad") continue;
    if (!lead.nextStep || !lead.nextStepDate || lead.nextStepDate > todaySE) continue;
    const created = await createNotification(
      userId,
      "lead_followup",
      `Följ upp ${lead.customerName}: ${lead.nextStep}`,
      `Leadet ${lead.title}, planerat ${lead.nextStepDate}.`,
      lead.id,
      3
    );
    bump("lead_followup", created);
  }

  return result;
}

/**
 * Weekly summary for one user. Sums the past 7 days of work + billable hours.
 * Creates a "weekly_summary" notification. Meant to be run once per week by cron.
 */
export async function generateWeeklySummary(
  userId: string
): Promise<GenerationResult> {
  const result: GenerationResult = {
    created: 0,
    skipped: 0,
    types: {},
  };

  const now = new Date();
  const weekAgo = new Date(now);
  weekAgo.setDate(weekAgo.getDate() - 7);

  const entries = await db
    .select()
    .from(timeEntriesTable)
    .where(
      and(
        eq(timeEntriesTable.userId, userId),
        gte(timeEntriesTable.date, weekAgo.toISOString().slice(0, 10)),
        lte(timeEntriesTable.date, now.toISOString().slice(0, 10))
      )
    );

  const userProjects = await db
    .select()
    .from(projectsTable)
    .where(eq(projectsTable.userId, userId));

  const totalHours = entries.reduce((s, e) => s + Number(e.hours), 0);
  const billableHours = entries
    .filter((e) => e.isBillable !== false && e.category !== "ej_debiterbar")
    .reduce((s, e) => s + Number(e.hours), 0);

  let grossRevenue = 0;
  for (const e of entries) {
    if (e.isBillable === false || e.category === "ej_debiterbar") continue;
    const p = userProjects.find((pr) => pr.id === e.projectId);
    if (!p) continue;
    if (p.contractType === "timpris" || p.contractType === "blandat") {
      grossRevenue += Number(e.hours) * Number(p.hourlyRate ?? 0);
    }
  }

  const created = await createNotification(
    userId,
    "weekly_summary",
    `Veckosammanfattning`,
    `${totalHours.toFixed(1)}h totalt, ${billableHours.toFixed(1)}h debiterbart, ca ${Math.round(grossRevenue).toLocaleString("sv-SE")} kr bruttointäkt.`,
    null,
    3 // veckojobbet: spärra bara dubbelkörning, inte nästa vecka
  );

  if (created) {
    result.created = 1;
    result.types.weekly_summary = 1;
  } else {
    result.skipped = 1;
  }

  return result;
}

/**
 * Auto-close projects where end_date has passed and status = aktiv.
 */
export async function autoCloseExpiredProjects(
  userId?: string
): Promise<{ closed: number; ids: string[] }> {
  const todayISO = new Date().toISOString().slice(0, 10);

  const query = userId
    ? db
        .select()
        .from(projectsTable)
        .where(
          and(
            eq(projectsTable.userId, userId),
            eq(projectsTable.status, "aktiv")
          )
        )
    : db.select().from(projectsTable).where(eq(projectsTable.status, "aktiv"));

  const active = await query;
  const expired = active.filter((p) => p.endDate < todayISO);

  for (const p of expired) {
    await db
      .update(projectsTable)
      .set({ status: "avslutad" })
      .where(eq(projectsTable.id, p.id));

    // Notify the owner
    await createNotification(
      p.userId,
      "contract_expiry",
      `Uppdrag automatiskt avslutat: ${p.title}`,
      `Slutdatum ${p.endDate} har passerat. Uppdraget är nu markerat som avslutat.`,
      p.id
    );
  }

  return { closed: expired.length, ids: expired.map((p) => p.id) };
}
