"use client";

import { useCallback } from "react";
import { useSettings } from "@/hooks/use-settings";
import { usePortfolio, useUpdatePortfolio } from "@/hooks/use-portfolio";
import { DealCalculator } from "@/components/calculator/deal-calculator";
import { PricingCalculator } from "@/components/calculator/pricing-calculator";
import { PortfolioAssignment } from "@/types/portfolio";
import { getSafeSettings } from "@/lib/settings";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

export default function KalkylatorPage() {
  const { data: settings, isLoading: settingsLoading } = useSettings();
  const { data: savedAssignments = [] } = usePortfolio();
  const updatePortfolio = useUpdatePortfolio();

  const safeSettings = getSafeSettings(settings);

  // Kalkylen kan lägga ett scenario i portföljen (syns i översiktens prognos).
  const handleAddToPortfolio = useCallback(
    (assignment: PortfolioAssignment) => {
      const updated = [...savedAssignments, assignment];
      updatePortfolio.mutate(updated, {
        onSuccess: () => toast.success("Uppdrag tillagt i portföljen"),
        onError: () => toast.error("Kunde inte lägga till uppdrag"),
      });
    },
    [savedAssignments, updatePortfolio]
  );

  if (settingsLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <DealCalculator
        settings={safeSettings}
        onAddToPortfolio={handleAddToPortfolio}
      />
      <PricingCalculator settings={safeSettings} />
    </div>
  );
}
