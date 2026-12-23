// Prissättning: bolagets kostnader och det timpris som krävs för att täcka dem.

export interface CompanyCosts {
  salaryCost: number;
  fixedCosts: number;
  brokerFee: number;
  totalMonthlyCost: number;
  totalAnnualCost: number;
}

export interface PricingCalculation {
  minimumHourlyRate: number;
  recommendedHourlyRate: number;
  customerRateViaBroker: number;
  effectiveHourlyRate: number;
}

/**
 * Calculate total company costs per month
 */
export const calculateCompanyCosts = (
  monthlyGrossSalary: number,
  employerTaxRate: number,
  fixedMonthlyCosts: number,
  brokerMonthlyFee: number
): CompanyCosts => {
  const salaryCost = monthlyGrossSalary * (1 + employerTaxRate);
  const totalMonthlyCost = salaryCost + fixedMonthlyCosts + brokerMonthlyFee;

  return {
    salaryCost,
    fixedCosts: fixedMonthlyCosts,
    brokerFee: brokerMonthlyFee,
    totalMonthlyCost,
    totalAnnualCost: totalMonthlyCost * 12,
  };
};

/**
 * Calculate required hourly rate for profitability
 */
export const calculateRequiredHourlyRate = (
  annualCosts: number,
  billableHoursPerYear: number,
  brokerCommissionRate: number,
  safetyMargin: number = 0.15
): PricingCalculation => {
  if (billableHoursPerYear <= 0) {
    return {
      minimumHourlyRate: 0,
      recommendedHourlyRate: 0,
      customerRateViaBroker: 0,
      effectiveHourlyRate: 0,
    };
  }

  // Minimum rate to cover costs (break-even), accounting for commission
  const minimumHourlyRate = annualCosts / billableHoursPerYear / (1 - brokerCommissionRate);

  // Recommended rate with safety margin
  const recommendedHourlyRate = minimumHourlyRate * (1 + safetyMargin);

  // Customer rate when working through a broker (what customer pays)
  const customerRateViaBroker = recommendedHourlyRate;

  // Effective rate after broker commission
  const effectiveHourlyRate = recommendedHourlyRate * (1 - brokerCommissionRate);

  return {
    minimumHourlyRate: Math.round(minimumHourlyRate),
    recommendedHourlyRate: Math.round(recommendedHourlyRate),
    customerRateViaBroker: Math.round(customerRateViaBroker),
    effectiveHourlyRate: Math.round(effectiveHourlyRate),
  };
};
