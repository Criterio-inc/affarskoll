"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCreateProject, useUpdateProject } from "@/hooks/use-projects";
import { useCustomers } from "@/hooks/use-customers";
import { CONTRACT_TYPE_LABELS, type ContractType, type Project } from "@/types/project";
import { weeklyHours, weeksBetween } from "@/lib/leads";
import { normalizeName } from "@/lib/utils";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

/** ny = nytt lead, andra = ändra ett lead, vinn = gör leadet till ett aktivt uppdrag */
export type LeadDialogMode = "ny" | "andra" | "vinn";

const TEXTS: Record<LeadDialogMode, { title: string; description: string; save: string }> = {
  ny: {
    title: "Nytt lead",
    description: "Uppskatta omfattningen, den går att ändra när du vet mer",
    save: "Lägg till",
  },
  andra: { title: "Ändra lead", description: "Uppgifter och nästa steg", save: "Spara" },
  vinn: {
    title: "Grattis till uppdraget!",
    description: "Stäm av det som avtalats. Leadet blir sedan ett aktivt uppdrag.",
    save: "Starta uppdraget",
  },
};

export function LeadDialog({
  mode,
  lead,
  defaultRate,
  today,
  onClose,
}: {
  mode: LeadDialogMode;
  lead: Project | null;
  defaultRate: number;
  today: string;
  onClose: () => void;
}) {
  const { data: customers = [] } = useCustomers();
  const create = useCreateProject();
  const update = useUpdateProject();
  const pending = create.isPending || update.isPending;

  const [initialHours] = useState(() =>
    lead ? String(Math.round(weeklyHours(lead) * 10) / 10) : ""
  );
  const [f, setF] = useState(() => ({
    customerName: lead?.customerName ?? "",
    title: lead?.title ?? "",
    contractType: (lead?.contractType ?? "timpris") as ContractType,
    hourlyRate: lead?.hourlyRate != null ? String(Number(lead.hourlyRate)) : lead ? "" : String(defaultRate || ""),
    fixedPrice: lead?.fixedPrice != null ? String(Number(lead.fixedPrice)) : "",
    hoursPerWeek: initialHours,
    startDate: lead?.startDate ?? "",
    endDate: lead?.endDate ?? "",
    nextStep: lead?.nextStep ?? "",
    nextStepDate: lead?.nextStepDate ?? "",
    notes: lead?.notes ?? "",
  }));
  const set = (key: keyof typeof f) => (value: string) =>
    setF((prev) => ({ ...prev, [key]: value }));

  const hasRate = f.contractType !== "fastpris";
  const hasFixed = f.contractType !== "timpris";

  const save = async () => {
    const hours = Number(f.hoursPerWeek);
    if (!f.customerName.trim() || !f.title.trim())
      return toast.error("Fyll i kund och vad det gäller");
    if (!f.startDate || !f.endDate || f.endDate <= f.startDate)
      return toast.error("Slutdatum måste vara efter startdatum");
    if (!(hours > 0)) return toast.error("Fyll i timmar per vecka");
    if (hasRate && !(Number(f.hourlyRate) > 0)) return toast.error("Fyll i timpris");
    if (hasFixed && !(Number(f.fixedPrice) > 0)) return toast.error("Fyll i fast pris");
    // Annars avslutar nattjobbet uppdraget direkt
    if (mode === "vinn" && f.endDate < today)
      return toast.error("Slutdatum har redan passerat, ändra det först");

    // Rör inte timbudgeten om varken omfattning eller datum ändrats
    const scopeChanged =
      !lead ||
      f.hoursPerWeek !== initialHours ||
      f.startDate !== lead.startDate ||
      f.endDate !== lead.endDate;
    const customer = customers.find(
      (c) => normalizeName(c.name) === normalizeName(f.customerName)
    );
    const data = {
      customerId:
        customer?.id ??
        (lead && normalizeName(lead.customerName) === normalizeName(f.customerName)
          ? lead.customerId ?? null
          : null),
      customerName: customer?.name ?? f.customerName.trim(),
      title: f.title.trim(),
      contractType: f.contractType,
      hourlyRate: Number(f.hourlyRate) > 0 ? Number(f.hourlyRate) : null,
      fixedPrice: hasFixed ? Number(f.fixedPrice) : null,
      startDate: f.startDate,
      endDate: f.endDate,
      ...(scopeChanged
        ? {
            plannedHoursPerWeek: hours,
            budgetedHours: Math.max(
              1,
              Math.round(hours * weeksBetween(f.startDate, f.endDate))
            ),
          }
        : {}),
      nextStep: mode === "vinn" ? null : f.nextStep.trim() || null,
      nextStepDate:
        mode === "vinn" || !f.nextStep.trim() ? null : f.nextStepDate || null,
      notes: f.notes.trim() || null,
      ...(mode === "vinn" ? { status: "aktiv", pipelineStatus: "vunnen" } : {}),
      ...(mode === "ny"
        ? { status: "prospekt", pipelineStatus: "förfrågan", workPackages: [], phases: [] }
        : {}),
    } as unknown as Omit<Project, "id" | "createdAt">;

    try {
      if (lead) await update.mutateAsync({ id: lead.id, ...data });
      else await create.mutateAsync(data);
      toast.success(
        mode === "vinn" ? "Uppdraget är aktivt" : mode === "ny" ? "Lead tillagt" : "Sparat"
      );
      onClose();
    } catch {
      toast.error("Kunde inte spara. Försök igen.");
    }
  };

  const text = TEXTS[mode];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{text.title}</DialogTitle>
          <DialogDescription>{text.description}</DialogDescription>
        </DialogHeader>
        <form
          id="lead-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="lead-kund" label="Kund" value={f.customerName} onChange={set("customerName")} list="lead-kunder" />
            <datalist id="lead-kunder">
              {customers.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>
            <Field id="lead-titel" label="Vad gäller det?" value={f.title} onChange={set("title")} />
            <div className="space-y-2">
              <Label htmlFor="lead-avtal">Avtalstyp</Label>
              <Select value={f.contractType} onValueChange={set("contractType")}>
                <SelectTrigger id="lead-avtal">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(CONTRACT_TYPE_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Field id="lead-timmar" label="Timmar per vecka" type="number" value={f.hoursPerWeek} onChange={set("hoursPerWeek")} />
            {hasRate && (
              <Field id="lead-timpris" label="Timpris (kr)" type="number" value={f.hourlyRate} onChange={set("hourlyRate")} />
            )}
            {hasFixed && (
              <Field id="lead-fast" label="Fast pris (kr)" type="number" value={f.fixedPrice} onChange={set("fixedPrice")} />
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="lead-start" label="Startar" type="date" value={f.startDate} onChange={set("startDate")} />
            <Field id="lead-slut" label="Slutar" type="date" value={f.endDate} onChange={set("endDate")} />
          </div>
          {mode !== "vinn" && (
            <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
              <Field id="lead-steg" label="Nästa steg" value={f.nextStep} onChange={set("nextStep")} placeholder="T.ex. ring om offerten" />
              <Field id="lead-stegdatum" label="Senast" type="date" value={f.nextStepDate} onChange={set("nextStepDate")} />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="lead-anteckning">Anteckningar</Label>
            <Textarea
              id="lead-anteckning"
              rows={3}
              value={f.notes}
              onChange={(e) => set("notes")(e.target.value)}
            />
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Avbryt
          </Button>
          <Button type="submit" form="lead-form" disabled={pending}>
            {pending && <Loader2 className="w-4 h-4 animate-spin mr-1" />}
            {text.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  list,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "number" | "date";
  placeholder?: string;
  list?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={type}
        value={value}
        list={list}
        placeholder={placeholder}
        autoComplete="off"
        {...(type === "number" ? { min: 0, step: "any" } : {})}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
