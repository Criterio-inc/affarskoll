"use client";

import { useMemo, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { LeadCard } from "@/components/leads/lead-card";
import { LeadDialog, type LeadDialogMode } from "@/components/leads/lead-dialog";
import { PaidMonthsOutlook } from "@/components/leads/paid-months-outlook";
import { useInvoicePackages } from "@/hooks/use-invoice-packages";
import { useProjects, useUpdateProject } from "@/hooks/use-projects";
import { useSettings } from "@/hooks/use-settings";
import { getSafeSettings } from "@/lib/settings";
import { isOpenLead, LEAD_COLUMNS, leadColumn, leadValue, sortLeads } from "@/lib/leads";
import type { PipelineStatus, Project } from "@/types/project";
import { cn, formatCurrency } from "@/lib/utils";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";

const EMPTY_TEXT: Record<PipelineStatus, string> = {
  förfrågan: "Inga öppna förfrågningar",
  förhandling: "Dra hit när ni pratar villkor",
  vunnen: "Dra hit när du fått uppdraget",
  förlorad: "Dra hit om det inte blev av",
};

export default function LeadsPage() {
  const { data: projects = [], isLoading, isError } = useProjects();
  const { data: settingsData } = useSettings();
  const { data: packages } = useInvoicePackages();
  const settings = useMemo(() => getSafeSettings(settingsData), [settingsData]);
  const update = useUpdateProject();

  const [dialog, setDialog] = useState<{ mode: LeadDialogMode; lead: Project | null } | null>(null);
  const [dragging, setDragging] = useState<Project | null>(null);
  const [over, setOver] = useState<PipelineStatus | null>(null);

  const today = new Date().toLocaleDateString("sv-SE");

  const columns = useMemo(
    () =>
      LEAD_COLUMNS.map((c) => ({
        ...c,
        leads: sortLeads(projects.filter((p) => leadColumn(p) === c.id), today),
      })),
    [projects, today]
  );
  const openLeads = projects.filter(isOpenLead);

  const setPlace = (lead: Project, status: Project["status"], pipelineStatus: PipelineStatus) =>
    update.mutateAsync({ id: lead.id, status, pipelineStatus });

  const move = async (lead: Project, to: PipelineStatus) => {
    const from = leadColumn(lead);
    if (from === to || lead.status === "aktiv") return;
    if (to === "vunnen") return setDialog({ mode: "vinn", lead });
    try {
      await setPlace(lead, to === "förlorad" ? "arkiverad" : "prospekt", to);
      const label = LEAD_COLUMNS.find((c) => c.id === to)!.label;
      toast.success(`${lead.title} flyttat till ${label}`, {
        action: {
          label: "Ångra",
          onClick: () =>
            void setPlace(lead, lead.status, lead.pipelineStatus).catch(() =>
              toast.error("Kunde inte ångra")
            ),
        },
      });
    } catch {
      toast.error("Kunde inte flytta leadet");
    }
  };

  const endDrag = () => {
    setDragging(null);
    setOver(null);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (isError) {
    return (
      <p className="text-sm text-muted-foreground">
        Kunde inte ladda dina leads. Ladda om sidan och försök igen.
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leads"
        description={
          openLeads.length > 0
            ? `${openLeads.length} öppna, värda ${formatCurrency(
                openLeads.reduce((sum, p) => sum + leadValue(p), 0)
              )}`
            : "Från förfrågan till uppdrag"
        }
        actions={
          <Button onClick={() => setDialog({ mode: "ny", lead: null })}>
            <Plus className="w-4 h-4 mr-1" />
            Nytt lead
          </Button>
        }
      />

      {settingsData && packages && (
        <PaidMonthsOutlook
          projects={projects}
          packages={packages}
          settings={settings}
          today={today}
        />
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" onDragEnd={endDrag}>
        {columns.map((c) => (
          <section
            key={c.id}
            aria-label={c.label}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              setOver(c.id);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragging) void move(dragging, c.id);
              endDrag();
            }}
            className={cn(
              "min-w-0 rounded-xl border bg-muted/30 p-3 transition-colors",
              over === c.id && "border-primary bg-primary/5"
            )}
          >
            <div className="mb-3 flex items-baseline justify-between px-1">
              <h2 className="text-sm font-semibold">{c.label}</h2>
              <span className="text-xs text-muted-foreground tabular-nums">{c.leads.length}</span>
            </div>
            <div className="space-y-2 xl:min-h-32">
              {c.leads.map((lead) => (
                <LeadCard
                  key={lead.id}
                  lead={lead}
                  today={today}
                  onMove={(to) => void move(lead, to)}
                  onEdit={() => setDialog({ mode: "andra", lead })}
                  onDragStart={() => setDragging(lead)}
                />
              ))}
              {c.leads.length === 0 && (
                <p className="px-1 py-4 text-xs text-muted-foreground">{EMPTY_TEXT[c.id]}</p>
              )}
            </div>
          </section>
        ))}
      </div>

      {dialog && (
        <LeadDialog
          mode={dialog.mode}
          lead={dialog.lead}
          defaultRate={settings.bufferPlan?.hourlyRate ?? 0}
          today={today}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
