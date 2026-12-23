"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCustomers } from "@/hooks/use-customers";
import {
  useCreateInvoicePackage,
  useInvoicePackages,
} from "@/hooks/use-invoice-packages";
import { useProjects } from "@/hooks/use-projects";
import { useSettings } from "@/hooks/use-settings";
import { useTimeEntries } from "@/hooks/use-time-entries";
import {
  defaultIssueDate,
  draftToInput,
  hoursChangedSince,
  invoicesForMonth,
  monthlyDrafts,
  monthToInvoice,
  shiftMonth,
  type MonthlyDraft,
} from "@/lib/invoice-draft";
import { getSafeSettings } from "@/lib/settings";
import { formatCurrency } from "@/lib/utils";

const hours = (n: number) =>
  `${n.toLocaleString("sv-SE", { maximumFractionDigits: 2 })} h`;

const monthName = (month: string) =>
  new Date(`${month}-15T12:00:00`).toLocaleDateString("sv-SE", {
    month: "long",
    year: "numeric",
  });

const STATUS_TEXT: Record<string, string> = {
  utkast: "utkast",
  skickad: "skickad",
  betald: "betald",
};

/** Månadens fakturor: ett färdigt utkast per uppdrag, skapat med ett klick. */
export function MonthlyInvoices() {
  const router = useRouter();
  const projects = useProjects();
  const timeEntries = useTimeEntries();
  const customers = useCustomers();
  const packages = useInvoicePackages();
  const settingsQuery = useSettings();
  const create = useCreateInvoicePackage();

  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [creating, setCreating] = useState<string | null>(null);
  // Låset gäller direkt, till skillnad från state, så att ett dubbelklick
  // aldrig ger två fakturor.
  const locked = useRef(false);

  const settings = getSafeSettings(settingsQuery.data);
  // sv-SE ger ÅÅÅÅ-MM-DD i lokal tid
  const today = new Date().toLocaleDateString("sv-SE");

  // Utkast räknas först när allt är hämtat, annars kan redan fakturerad tid
  // se ofakturerad ut.
  const ready =
    projects.data &&
    timeEntries.data &&
    customers.data &&
    packages.data &&
    settingsQuery.data !== undefined;

  const { brokerCommissionRate, brokerName } = settings;
  const view = useMemo(() => {
    if (!ready) return null;
    const input = {
      today,
      projects: projects.data!,
      timeEntries: timeEntries.data!,
      customers: customers.data!,
      packages: packages.data!,
      brokerCommissionRate,
      brokerName,
    };
    const month = pickedMonth ?? monthToInvoice(input);
    return {
      month,
      drafts: monthlyDrafts({ ...input, month }),
      done: invoicesForMonth(packages.data!, month).map((invoice) => ({
        invoice,
        changed: hoursChangedSince(invoice, timeEntries.data!),
      })),
    };
  }, [
    ready,
    today,
    projects.data,
    timeEntries.data,
    customers.data,
    packages.data,
    brokerCommissionRate,
    brokerName,
    pickedMonth,
  ]);

  if (!view) return null;

  const { month, drafts, done } = view;
  const issueDate = pickedDate || defaultIssueDate(month, today);
  const creatable = drafts.filter((d) => !d.blocker);
  const total = drafts.reduce((s, d) => s + d.amount, 0);
  // Vänta också in den nya fakturalistan, annars ser tiden ofakturerad ut
  const busy = creating !== null || packages.isFetching || packages.isError;

  function goTo(by: number) {
    setPickedMonth(shiftMonth(month, by));
    setPickedDate(null);
  }

  async function createDrafts(list: MonthlyDraft[], key: string) {
    if (busy || locked.current) return;
    locked.current = true;
    setCreating(key);
    // Stanna på månaden, även när den blir färdigfakturerad
    setPickedMonth(month);
    const created: { id: string; invoiceNumber: number | null }[] = [];
    try {
      // En i taget, så att fakturanumren kommer i ordning
      for (const draft of list) {
        created.push(
          await create.mutateAsync(
            draftToInput(draft, {
              issueDate,
              vatRate: settings.vatRate,
              defaultPaymentTerms: settings.defaultPaymentTerms,
              packages: packages.data ?? [],
            })
          )
        );
      }
      if (created.length === 1) {
        toast.success(`Faktura ${created[0].invoiceNumber} är skapad som utkast`);
        router.push(`/ekonomi/fakturor/${created[0].id}`);
      } else {
        toast.success(`${created.length} fakturor är skapade som utkast`);
      }
    } catch {
      toast.error(
        created.length > 0
          ? `${created.length} av ${list.length} utkast skapades. Försök igen med resten.`
          : "Det gick inte att skapa utkastet"
      );
    } finally {
      locked.current = false;
      setCreating(null);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-row items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">
              Att fakturera för {monthName(month)}
            </CardTitle>
            <CardDescription>
              {drafts.length > 0
                ? `${formatCurrency(total)} exkl. moms`
                : done.length > 0
                  ? "Allt är fakturerat"
                  : "Ingen tid att fakturera"}
            </CardDescription>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Föregående månad"
              disabled={creating !== null}
              onClick={() => goTo(-1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Nästa månad"
              disabled={creating !== null}
              onClick={() => goTo(1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {drafts.map((d) => (
          <div key={d.project.id} className="rounded-md border p-3 space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1 basis-56">
                <p className="font-medium">{d.project.title}</p>
                <p className="text-sm text-muted-foreground">
                  {d.project.customerName}
                  {d.buyer && d.buyer.name !== d.project.customerName
                    ? `, faktureras till ${d.buyer.name}`
                    : ""}
                </p>
              </div>
              <p className="font-semibold tabular-nums">
                {formatCurrency(d.amount)}
              </p>
            </div>
            <ul className="text-sm text-muted-foreground">
              {d.lines.map((l) => (
                <li key={l.id}>
                  {l.unit === "timmar"
                    ? `${hours(l.quantity)} à ${formatCurrency(l.unitPrice)}`
                    : `${l.description}, ${formatCurrency(l.unitPrice)}`}
                </li>
              ))}
            </ul>
            {d.futureHours > 0 && (
              <Notice>
                {hours(d.futureHours)} är inlagda efter dagens datum. Kontrollera
                att de stämmer innan du skickar fakturan.
              </Notice>
            )}
            {d.blocker && (
              <Notice>
                {d.blocker}.{" "}
                <Link
                  href={
                    d.amount <= 0 ? `/uppdrag/${d.project.id}` : "/kunder"
                  }
                  className="underline"
                >
                  Komplettera
                </Link>
              </Notice>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={busy || !!d.blocker}
                onClick={() => createDrafts([d], d.project.id)}
              >
                {creating === d.project.id && (
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                )}
                Skapa utkast
              </Button>
              <Button size="sm" variant="ghost" asChild>
                <Link
                  href={`/ekonomi/fakturor/ny?projectId=${d.project.id}&from=${d.periodStart}&to=${d.periodEnd}`}
                >
                  Ändra först
                </Link>
              </Button>
            </div>
          </div>
        ))}

        {done.length > 0 && (
          <ul className="space-y-1 text-sm">
            {done.map(({ invoice: p, changed }) => (
              <li key={p.id} className="space-y-1">
                <Link
                  href={`/ekonomi/fakturor/${p.id}`}
                  className="flex items-center gap-2 text-muted-foreground hover:text-foreground"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
                  <span>
                    {p.invoiceNumber != null
                      ? `Faktura ${p.invoiceNumber}`
                      : "Faktura"}
                    , {p.customerName}, {STATUS_TEXT[p.status] ?? p.status}
                  </span>
                </Link>
                {changed !== 0 && (
                  <Notice>
                    Tidrapporten har ändrats sedan fakturan skapades:{" "}
                    {hours(Math.abs(changed))} {changed > 0 ? "mer" : "mindre"} än
                    på fakturan.
                  </Notice>
                )}
              </li>
            ))}
          </ul>
        )}

        {drafts.length > 0 && (
          <div className="flex flex-wrap items-end justify-between gap-3 border-t pt-3">
            <div className="space-y-1">
              <Label htmlFor="monthly-issue-date">Fakturadatum</Label>
              <Input
                id="monthly-issue-date"
                type="date"
                className="w-44"
                value={issueDate}
                onChange={(e) => setPickedDate(e.target.value)}
              />
            </div>
            {creatable.length > 1 && (
              <Button
                disabled={busy}
                onClick={() => createDrafts(creatable, "alla")}
              >
                {creating === "alla" && (
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                )}
                Skapa alla {creatable.length} utkast
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
