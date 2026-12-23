// Buffertkalkyl: hur mycket kassa behövs för en period med lite eller inget
// uppdrag, och hur låg beläggning räcker för att täcka bolagets utbetalningar?
// Rena funktioner utan sidoeffekter.

export interface BufferCost {
  id: string;
  name: string;
  /** Utbetalning i kronor per gång */
  amount: number;
  interval: "manad" | "kvartal";
  /** Kan pausas eller sägas upp med kort varsel */
  pausable: boolean;
}

export interface BufferPlan {
  costs: BufferCost[];
  /**
   * Moms på tidigare fakturering som förfaller i periodens andra månad.
   * En engångspost: ny fakturering ger sin egen moms, som bara passerar bolaget.
   */
  vatDebt: number;
  /** Planerat uttag ur kassan före perioden, t.ex. utdelning */
  plannedWithdrawal: number;
  hourlyRate: number;
  months: number;
  /** Betald beläggning under perioden, 0–100 procent av heltid */
  occupancyPct: number;
}

export interface BufferInput {
  plan: BufferPlan;
  cash: number;
  /** Förmedlingsprovision, 0–1 */
  commissionRate: number;
  /** Debiterbara timmar per månad vid full beläggning, årssnitt */
  fullTimeHours: number;
}

export interface BufferMonth {
  month: number;
  opening: number;
  income: number;
  costs: number;
  vat: number;
  closing: number;
}

/** Kvartalsposter och moms betalas i kvartalets andra månad. */
const isQuarterPayment = (month: number) => month % 3 === 2;

export function monthlyIncome(input: BufferInput, occupancyPct: number): number {
  return (
    input.fullTimeHours *
    (occupancyPct / 100) *
    input.plan.hourlyRate *
    (1 - input.commissionRate)
  );
}

export function averageMonthlyCost(costs: BufferCost[]): number {
  return costs.reduce(
    (sum, c) => sum + (c.interval === "kvartal" ? c.amount / 3 : c.amount),
    0
  );
}

export function projectMonths(
  input: BufferInput,
  opening: number,
  months = input.plan.months
): BufferMonth[] {
  const income = monthlyIncome(input, input.plan.occupancyPct);
  const rows: BufferMonth[] = [];
  let balance = opening;
  for (let month = 1; month <= months; month++) {
    const costs = input.plan.costs.reduce(
      (sum, c) =>
        c.interval === "manad" || isQuarterPayment(month) ? sum + c.amount : sum,
      0
    );
    const vat = month === 2 ? input.plan.vatDebt : 0;
    const closing = balance + income - costs - vat;
    rows.push({ month, opening: balance, income, costs, vat, closing });
    balance = closing;
  }
  return rows;
}

/** Kassan som krävs vid start för att aldrig hamna under noll. */
export function requiredBuffer(input: BufferInput): number {
  const lowest = Math.min(0, ...projectMonths(input, 0).map((m) => m.closing));
  return lowest === 0 ? 0 : -lowest;
}

const MAX_MONTHS = 36;

/** Antal hela månader kassan räcker. null = längre än tre år. */
export function monthsCovered(input: BufferInput, opening: number): number | null {
  if (opening < 0) return 0;
  const i = projectMonths(input, opening, MAX_MONTHS).findIndex(
    (m) => m.closing < 0
  );
  return i === -1 ? null : i;
}

/** Beläggning i procent där nettointäkten precis täcker en snittmånad. */
export function breakEvenOccupancy(input: BufferInput): number | null {
  const full = monthlyIncome(input, 100);
  return full > 0 ? (averageMonthlyCost(input.plan.costs) / full) * 100 : null;
}

/** Timpriset som krävs för att gå jämnt ut vid en viss beläggning. */
export function breakEvenRate(
  input: BufferInput,
  occupancyPct: number
): number | null {
  const net =
    input.fullTimeHours * (occupancyPct / 100) * (1 - input.commissionRate);
  return net > 0 ? averageMonthlyCost(input.plan.costs) / net : null;
}
