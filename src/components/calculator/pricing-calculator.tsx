"use client";

import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { AppSettings } from "@/lib/settings";
import { getSafeSettings } from "@/lib/calculator-engine";
import {
  calculateRequiredHourlyRate,
  calculateCompanyCosts,
} from "@/lib/pricing";
import { formatCurrency } from "@/lib/utils";
import { Calculator } from "lucide-react";

interface PricingCalculatorProps {
  settings: AppSettings;
}

export function PricingCalculator({ settings }: PricingCalculatorProps) {
  const safeSettings = getSafeSettings(settings);

  const pricing = useMemo(() => {
    const companyCosts = calculateCompanyCosts(
      safeSettings.monthlySalaryGross,
      safeSettings.employerTaxRate,
      safeSettings.fixedMonthlyCosts,
      safeSettings.brokerMonthlyFee
    );

    const annualCosts = companyCosts.totalAnnualCost;
    const billableHours = safeSettings.targetBillableHoursPerYear;

    const rates = calculateRequiredHourlyRate(
      annualCosts,
      billableHours,
      safeSettings.brokerCommissionRate,
      safeSettings.safetyMargin
    );

    return { rates, annualCosts, billableHours };
  }, [safeSettings]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Calculator className="w-5 h-5" />
          Rekommenderat timpris
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-3">
          <div className="flex justify-between">
            <span className="text-sm text-muted-foreground">Årlig kostnad</span>
            <span className="font-medium">
              {formatCurrency(pricing.annualCosts)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-sm text-muted-foreground">
              Debiterbara timmar/år
            </span>
            <span className="font-medium">{pricing.billableHours}h</span>
          </div>
          <div className="flex justify-between">
            <span className="text-sm text-muted-foreground">
              Säkerhetsmarginal
            </span>
            <span className="font-medium">
              {Math.round(safeSettings.safetyMargin * 100)}%
            </span>
          </div>

          <Separator />

          <div className="flex justify-between">
            <span className="text-sm text-muted-foreground">
              Minimum timpris (break-even)
            </span>
            <span className="font-medium text-red-600">
              {formatCurrency(pricing.rates.minimumHourlyRate)}/h
            </span>
          </div>
          <div className="flex justify-between text-lg">
            <span className="font-medium">Rekommenderat timpris</span>
            <span className="font-bold text-green-600">
              {formatCurrency(pricing.rates.recommendedHourlyRate)}/h
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-sm text-muted-foreground">
              Effektivt (efter provision)
            </span>
            <span className="font-medium">
              {formatCurrency(pricing.rates.effectiveHourlyRate)}/h
            </span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
