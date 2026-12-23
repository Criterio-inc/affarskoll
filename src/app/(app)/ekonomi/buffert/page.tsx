"use client";

import { useSettings } from "@/hooks/use-settings";
import { BufferPlanner } from "@/components/ekonomi/buffer-planner";
import { Loader2 } from "lucide-react";

export default function BuffertPage() {
  const { data: settings, isLoading, isError } = useSettings();

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }
  // Utan laddade inställningar går det inte att spara utan att skriva över dem.
  if (isError || !settings) {
    return (
      <p className="text-sm text-muted-foreground">
        Kunde inte ladda dina inställningar. Ladda om sidan och försök igen.
      </p>
    );
  }
  return <BufferPlanner settings={settings} />;
}
