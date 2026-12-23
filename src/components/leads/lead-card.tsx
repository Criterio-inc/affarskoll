"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { PipelineStatus, Project } from "@/types/project";
import { LEAD_COLUMNS, leadColumn, leadValue, nextStepState, weeklyHours } from "@/lib/leads";
import { cn, formatCurrency } from "@/lib/utils";
import { CalendarClock, Pencil } from "lucide-react";

const shortDate = (iso: string) =>
  new Date(`${iso}T12:00:00`)
    .toLocaleDateString("sv-SE", { day: "numeric", month: "short" })
    .replace(".", "");
const monthYear = (iso: string) =>
  new Date(`${iso}T12:00:00`)
    .toLocaleDateString("sv-SE", { month: "short", year: "numeric" })
    .replace(".", "");

export function LeadCard({
  lead,
  today,
  onMove,
  onEdit,
  onDragStart,
}: {
  lead: Project;
  today: string;
  onMove: (to: PipelineStatus) => void;
  onEdit: () => void;
  onDragStart: () => void;
}) {
  const column = leadColumn(lead);
  // Ett vunnet lead är ett uppdrag och sköts därifrån
  const isAssignment = lead.status === "aktiv";
  const open = column === "förfrågan" || column === "förhandling";
  const state = nextStepState(lead, today);

  return (
    <article
      draggable={!isAssignment}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", lead.id);
        onDragStart();
      }}
      className={cn(
        "rounded-lg border bg-card p-3 space-y-2",
        !isAssignment && "cursor-grab active:cursor-grabbing"
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link
            href={`/uppdrag/${lead.id}`}
            draggable={false}
            className="block text-sm font-medium leading-snug hover:underline break-words"
          >
            {lead.title}
          </Link>
          <p className="text-xs text-muted-foreground">{lead.customerName}</p>
        </div>
        {open && (
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0"
            onClick={onEdit}
            aria-label={`Ändra ${lead.title}`}
          >
            <Pencil className="w-3.5 h-3.5" />
          </Button>
        )}
      </div>

      <p className="text-xs text-muted-foreground tabular-nums">
        <span className="font-medium text-foreground">{formatCurrency(leadValue(lead))}</span>
        {" · "}
        {Math.round(weeklyHours(lead))} h/v
        {" · "}
        {monthYear(lead.startDate)} – {monthYear(lead.endDate)}
      </p>

      {open && (
        <button
          type="button"
          onClick={onEdit}
          className={cn(
            "flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs",
            state === "forsenad"
              ? "bg-destructive/10 text-destructive"
              : state === "idag" || state === "saknas"
                ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                : "bg-muted text-muted-foreground"
          )}
        >
          <CalendarClock className="w-3.5 h-3.5 shrink-0" />
          <span className="min-w-0 break-words">
            {state === "saknas"
              ? "Lägg till nästa steg"
              : `${lead.nextStep}${
                  state === "idag"
                    ? ", i dag"
                    : state === "forsenad"
                      ? `, skulle ha gjorts ${shortDate(lead.nextStepDate!)}`
                      : state === "kommande"
                        ? `, ${shortDate(lead.nextStepDate!)}`
                        : ""
                }`}
          </span>
        </button>
      )}

      {!isAssignment && column && (
        <Select value={column} onValueChange={(v) => onMove(v as PipelineStatus)}>
          <SelectTrigger className="h-8 text-xs" aria-label={`Flytta ${lead.title}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LEAD_COLUMNS.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </article>
  );
}
