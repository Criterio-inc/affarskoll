// Fakturaunderlag ur uppdrag och tidsposter. Rena funktioner som delas av
// "Ny faktura" och månadsutkasten, så att båda alltid räknar likadant.

import type {
  InvoicePackage,
  NewInvoicePackageInput,
} from "@/hooks/use-invoice-packages";
import {
  addOnLineText,
  addOnsTotal,
  invoicedAddOnMap,
  projectAddOns,
} from "@/lib/add-ons";
import {
  isBillableCategory,
  WORK_CATEGORY_LABELS,
  type Customer,
  type Project,
  type ProjectAddOn,
  type TimeEntry,
  type WorkCategory,
} from "@/types/project";
import {
  compactDate,
  newLineId,
  round2,
  sumLines,
  type InvoiceLine,
} from "@/types/invoice";

export const isFixedContract = (project: Project): boolean =>
  project.contractType === "fastpris" ||
  project.contractType === "fastpris_overtid";

export interface BasisInput {
  project: Project;
  timeEntries: TimeEntry[];
  packages: InvoicePackage[];
  periodStart: string;
  periodEnd: string;
  brokerCommissionRate: number;
  // Utelämnat = de tillägg som hålls senast periodens slut
  selectedAddOnIds?: string[];
}

export interface InvoiceBasis {
  entries: TimeEntry[]; // debiterbara poster som inte redan fakturerats
  totalHours: number;
  excludedHours: number; // redan på en annan faktura
  hourlyRate: number;
  commissionRate: number;
  fixedTotal: number;
  fixedAlreadyInvoicedGross: number;
  fixedRemainingGross: number;
  includesFixed: boolean;
  openAddOns: ProjectAddOn[];
  selectedAddOns: ProjectAddOn[];
  grossAmount: number;
  commissionAmount: number;
  theoreticalAmount: number;
}

export function invoiceBasis(input: BasisInput): InvoiceBasis {
  const { project, timeEntries, packages, periodStart, periodEnd } = input;
  const own = packages.filter(
    (p) => p.projectId === project.id && p.status !== "krediterad"
  );

  // Skydd mot dubbelfakturering: poster på en annan, icke-krediterad faktura
  const invoicedIds = new Set(own.flatMap((p) => p.linkedTimeEntryIds ?? []));
  const billable =
    periodStart && periodEnd
      ? timeEntries.filter(
          (e) =>
            e.projectId === project.id &&
            e.date >= periodStart &&
            e.date <= periodEnd &&
            e.isBillable !== false &&
            isBillableCategory(e.category)
        )
      : [];
  const entries = billable.filter((e) => !invoicedIds.has(e.id));
  const totalHours = entries.reduce((s, e) => s + Number(e.hours), 0);
  const excludedHours = billable
    .filter((e) => invoicedIds.has(e.id))
    .reduce((s, e) => s + Number(e.hours), 0);

  const hourlyRate = Number(project.hourlyRate ?? 0);
  const commissionRate =
    project.brokerCommissionExempt === true ? 0 : input.brokerCommissionRate;

  // Fastpriset faktureras i klump, inte periodiserat. Det som redan
  // fakturerats dras av så att det aldrig föreslås två gånger. Rader för
  // tilläggstillfällen (addOnId) hör inte till fastpriset.
  const fixedNet = own.reduce((sum, p) => {
    const lines = p.invoiceLines ?? [];
    if (lines.length > 0) {
      return (
        sum +
        lines
          .filter((l) => l.unit === "st" && !l.addOnId)
          .reduce((s, l) => s + Number(l.quantity) * Number(l.unitPrice), 0)
      );
    }
    // Äldre fakturor utan rader: hela beloppet är fastpris på rena fastprisuppdrag
    return project.contractType === "blandat"
      ? sum
      : sum + Number(p.theoreticalAmount ?? 0);
  }, 0);
  const fixedAlreadyInvoicedGross =
    commissionRate < 1 ? fixedNet / (1 - commissionRate) : fixedNet;
  const fixedTotal = Number(project.fixedPrice ?? 0);
  const fixedRemainingGross = Math.max(
    0,
    Math.round(fixedTotal - fixedAlreadyInvoicedGross)
  );
  // Blandat: fasta delen kommer med först när perioden når uppdragets slut.
  // Rena fastprisuppdrag: på första fakturan (även i förväg), därefter aldrig.
  const includesFixed =
    fixedRemainingGross > 0 &&
    (project.contractType !== "blandat" ||
      (!!periodEnd && !!project.endDate && periodEnd >= project.endDate));
  const fixedGross = includesFixed ? fixedRemainingGross : 0;

  const invoicedAddOns = invoicedAddOnMap(packages, project.id);
  const openAddOns = projectAddOns(project)
    .filter((a) => !invoicedAddOns.has(a.id))
    .sort((a, b) => a.date.localeCompare(b.date));
  const selectedAddOns = openAddOns.filter((a) =>
    input.selectedAddOnIds
      ? input.selectedAddOnIds.includes(a.id)
      : !!periodEnd && a.date <= periodEnd
  );

  const addOnsGross = Math.round(addOnsTotal(selectedAddOns));
  const workGross = isFixedContract(project)
    ? fixedGross
    : project.contractType === "blandat"
      ? Math.round(fixedGross + totalHours * hourlyRate)
      : Math.round(totalHours * hourlyRate);
  const grossAmount = workGross + addOnsGross;
  const commissionAmount = Math.round(grossAmount * commissionRate);

  return {
    entries,
    totalHours,
    excludedHours,
    hourlyRate,
    commissionRate,
    fixedTotal,
    fixedAlreadyInvoicedGross,
    fixedRemainingGross,
    includesFixed,
    openAddOns,
    selectedAddOns,
    grossAmount,
    commissionAmount,
    theoreticalAmount: grossAmount - commissionAmount,
  };
}

/** Föreslagna fakturarader. À-pris = pris efter förmedlingsprovision. */
export function invoiceLinesFor(
  project: Project,
  basis: InvoiceBasis
): InvoiceLine[] {
  const share = 1 - basis.commissionRate;
  const lines: InvoiceLine[] = [];
  const fixedNet = basis.includesFixed
    ? round2(basis.fixedRemainingGross * share)
    : 0;
  if (fixedNet > 0)
    lines.push({
      id: newLineId(),
      description:
        project.contractType === "blandat"
          ? "Konsultuppdrag (fast del)"
          : "Konsultuppdrag (fastpris)",
      quantity: 1,
      unit: "st",
      unitPrice: fixedNet,
    });
  // Timrad: alltid på timpris/blandat, utom när fakturan bara gäller tillägg
  if (
    !isFixedContract(project) &&
    (basis.totalHours > 0 || basis.selectedAddOns.length === 0)
  )
    lines.push({
      id: newLineId(),
      description: "Konsultuppdrag",
      quantity: round2(basis.totalHours),
      unit: "timmar",
      unitPrice: round2(basis.hourlyRate * share),
    });
  for (const a of basis.selectedAddOns)
    lines.push({
      id: newLineId(),
      description: addOnLineText(a),
      quantity: 1,
      unit: "st",
      unitPrice: round2(a.price * share),
      addOnId: a.id,
    });
  return lines;
}

const isBroker = (customer: Customer, brokerNameSetting: string): boolean => {
  const name = brokerNameSetting.trim().toLowerCase();
  return name !== "" && customer.name.toLowerCase().includes(name);
};

/** Fakturamottagare: förmedlingspartnern vid provision, annars slutkunden. */
export function defaultBuyer(
  project: Project,
  customers: Customer[],
  brokerNameSetting: string
): Customer | undefined {
  const broker = customers.find((c) => isBroker(c, brokerNameSetting));
  const own = customers.find(
    (c) =>
      c.id === project.customerId ||
      c.name.trim().toLowerCase() === project.customerName.trim().toLowerCase()
  );
  return project.brokerCommissionExempt ? own ?? broker : broker ?? own;
}

/** Förra fakturans text för uppdraget med ny period, annars en enkel mall. */
export function invoiceTextFor(
  project: Project,
  packages: InvoicePackage[],
  periodStart: string,
  periodEnd: string
): string {
  const periodText = `${compactDate(periodStart)} - ${compactDate(periodEnd)}`;
  const prev = packages
    .filter((p) => p.projectId === project.id && p.invoiceText)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
  return prev?.invoiceText && /\d{6}\s*-\s*\d{6}/.test(prev.invoiceText)
    ? prev.invoiceText.replace(/\d{6}\s*-\s*\d{6}/, periodText)
    : `${project.customerName}, under perioden ${periodText}`;
}

/** Datum + dagar, räknat i UTC så att sommartid aldrig flyttar datumet. */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function buyerSnapshot(
  buyer: Customer | undefined,
  reference: string
): Pick<NewInvoicePackageInput, "buyerName" | "buyerDetails"> {
  return {
    buyerName: buyer?.name ?? null,
    buyerDetails: {
      orgNumber: buyer?.orgNumber ?? null,
      street: buyer?.invoiceStreet ?? null,
      postalCode: buyer?.invoicePostalCode ?? null,
      city: buyer?.invoiceCity ?? null,
      country: buyer?.invoiceCountry ?? "Sverige",
      reference: reference.trim() || null,
      deliveryAddress: buyer?.deliveryAddress ?? null,
    },
  };
}

/** Fryst tidrapportbilaga, så att PDF:en alltid kan återskapas identiskt. */
export function timeReportSnapshot(entries: TimeEntry[]) {
  return [...entries]
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .map((e) => ({
      date: e.date,
      hours: Number(e.hours),
      text:
        e.description?.trim() ||
        WORK_CATEGORY_LABELS[e.category as WorkCategory] ||
        e.category,
    }));
}

// ---------------------------------------------------------------------------
// Månadsutkast
// ---------------------------------------------------------------------------

const lastDayOfMonth = (month: string): string => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

export const shiftMonth = (month: string, by: number): string => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};

/** Fakturadatum: månadens sista dag, eller i dag om månaden är passerad. */
export const defaultIssueDate = (month: string, today: string): string => {
  const last = lastDayOfMonth(month);
  return today > last ? today : last;
};

export interface MonthlyDraft {
  project: Project;
  periodStart: string;
  periodEnd: string;
  basis: InvoiceBasis;
  lines: InvoiceLine[];
  amount: number;
  buyer: Customer | undefined;
  futureHours: number; // inlagd tid efter dagens datum
  blocker: string | null; // hindrar att utkastet skapas
}

export interface MonthlyDraftInput {
  month: string; // "2026-12"
  today: string;
  projects: Project[];
  timeEntries: TimeEntry[];
  packages: InvoicePackage[];
  customers: Customer[];
  brokerCommissionRate: number;
  brokerName: string;
}

/** Allt som återstår att fakturera för månaden, ett utkast per uppdrag. */
export function monthlyDrafts(input: MonthlyDraftInput): MonthlyDraft[] {
  const { month, today, projects, timeEntries, packages, customers } = input;
  const first = `${month}-01`;
  const last = lastDayOfMonth(month);

  return projects
    .filter((p) => p.status === "aktiv" || p.status === "avslutad")
    .flatMap((project): MonthlyDraft[] => {
      // Perioden följer uppdragets datum men tappar aldrig tid som lagts in
      // utanför dem.
      const dates = timeEntries
        .filter((e) => e.projectId === project.id && e.date.startsWith(month))
        .map((e) => e.date)
        .sort();
      const start = project.startDate > first ? project.startDate : first;
      const end =
        project.endDate && project.endDate < last ? project.endDate : last;
      const periodStart = dates[0] && dates[0] < start ? dates[0] : start;
      const lastDate = dates[dates.length - 1];
      const periodEnd = lastDate && lastDate > end ? lastDate : end;
      if (periodStart > last || periodEnd < first) return [];

      const basis = invoiceBasis({
        project,
        timeEntries,
        packages,
        periodStart,
        periodEnd,
        brokerCommissionRate: input.brokerCommissionRate,
      });
      const lines = invoiceLinesFor(project, basis);
      const amount = sumLines(lines);
      const hasWork = basis.totalHours > 0 && !isFixedContract(project);
      if (amount <= 0 && !hasWork) return [];

      const buyer = defaultBuyer(project, customers, input.brokerName);
      return [
        {
          project,
          periodStart,
          periodEnd,
          basis,
          lines,
          amount,
          buyer,
          futureHours: basis.entries
            .filter((e) => e.date > today)
            .reduce((s, e) => s + Number(e.hours), 0),
          blocker:
            amount <= 0
              ? "Timpris saknas på uppdraget"
              : !buyer
                ? "Kunden saknas i kundregistret"
                : basis.commissionRate > 0 &&
                    !isBroker(buyer, input.brokerName)
                  ? "Förmedlaren saknas i kundregistret"
                  : !buyer.invoiceStreet
                    ? `Fakturaadress saknas för ${buyer.name}`
                    : null,
        },
      ];
    })
    .sort((a, b) => b.amount - a.amount);
}

/** Äldsta månaden med ofakturerad tid, annars innevarande månad. */
export function monthToInvoice(
  input: Omit<MonthlyDraftInput, "month">
): string {
  const current = input.today.slice(0, 7);
  const months = [
    ...new Set(input.timeEntries.map((e) => e.date.slice(0, 7))),
  ]
    .filter((m) => m < current)
    .sort();
  return (
    months.find((month) =>
      monthlyDrafts({ ...input, month }).some((d) => d.basis.totalHours > 0)
    ) ?? current
  );
}

/** Fakturor som redan täcker månaden. */
export function invoicesForMonth(
  packages: InvoicePackage[],
  month: string
): InvoicePackage[] {
  return packages.filter(
    (p) =>
      p.status !== "krediterad" &&
      !!p.periodStart &&
      !!p.periodEnd &&
      p.periodStart.slice(0, 7) <= month &&
      p.periodEnd.slice(0, 7) >= month
  );
}

/**
 * Timmar som ändrats i tidrapporten efter att fakturan skapades. Positivt =
 * mer tid än fakturerat. 0 när fakturan saknar fryst tidrapport.
 */
export function hoursChangedSince(
  invoice: InvoicePackage,
  timeEntries: TimeEntry[]
): number {
  const snapshot = invoice.timeReportSnapshot ?? [];
  if (snapshot.length === 0) return 0;
  const ids = new Set(invoice.linkedTimeEntryIds ?? []);
  const now = timeEntries
    .filter((e) => ids.has(e.id))
    .reduce((s, e) => s + Number(e.hours), 0);
  return round2(now - snapshot.reduce((s, e) => s + Number(e.hours), 0));
}

export function draftToInput(
  draft: MonthlyDraft,
  options: {
    issueDate: string;
    vatRate: number;
    defaultPaymentTerms: number;
    packages: InvoicePackage[];
  }
): NewInvoicePackageInput {
  const { project, basis, lines, amount, buyer, periodStart, periodEnd } = draft;
  const terms = buyer?.paymentTermsDays ?? options.defaultPaymentTerms;
  const vatAmount = round2(amount * options.vatRate);
  return {
    customerName: project.customerName,
    customerId: project.customerId ?? null,
    projectId: project.id,
    projectTitle: project.title,
    periodStart,
    periodEnd,
    theoreticalAmount: basis.theoreticalAmount,
    actualAmount: amount,
    adjustmentReason: null,
    vatRate: options.vatRate,
    vatAmount,
    totalInclVat: round2(amount + vatAmount),
    issueDate: options.issueDate,
    dueDate: addDays(options.issueDate, terms),
    externalInvoiceNumber: null,
    linkedTimeEntryIds: basis.entries.map((e) => e.id),
    notes: null,
    status: "utkast",
    assignInvoiceNumber: true,
    invoiceLines: lines,
    ...buyerSnapshot(buyer, buyer?.invoiceReference ?? ""),
    invoiceText: invoiceTextFor(project, options.packages, periodStart, periodEnd),
    paymentTermsDays: terms,
    timeReportSnapshot: timeReportSnapshot(basis.entries),
  };
}
