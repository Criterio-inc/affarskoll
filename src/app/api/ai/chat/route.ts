import { anthropic } from "@ai-sdk/anthropic";
import { streamText, tool, stepCountIs, convertToModelMessages } from "ai";
import { z } from "zod";
import { auth } from "@clerk/nextjs/server";
import { db } from "@/lib/db";
import {
  projects,
  calculatorPortfolios,
  timeEntries,
  userSettings,
  invoicePackages,
} from "@/lib/db/schema";
import { eq, desc } from "drizzle-orm";
import {
  calculateHoursFromAllocation,
  calculateBreakEvenThreshold,
  calculateMonthlyForecast,
  calculatePortfolioSummary,
  getSafeSettings,
} from "@/lib/calculator-engine";
import { AppSettings } from "@/lib/settings";
import type { PortfolioAssignment } from "@/types/portfolio";

export const maxDuration = 60;

const SYSTEM_PROMPT = `Du är en AI-assistent inbyggd i Affärskoll, en konsulthanteringsapp för svenska frilansare och konsulter.

Du hjälper användaren att:
- Skapa nya uppdrag/projekt
- Lägga till uppdrag i portföljen
- Logga arbetstid
- Svara på frågor om portfölj, uppdrag, beläggning och ekonomi
- Beräkna timpris, break-even, lönsamhet och prognoser baserat på användarens egna kostnader och inställningar

VIKTIGT - Data finns i appen:
- Du har tillgång till användarens ALLA inställningar: lön, arbetsgivaravgifter, overhead, förmedlingsavgifter, semesterinställningar etc.
- Du har tillgång till portföljens uppdrag med timmar, timpris och faser.
- Använd ALLTID getPortfolioSummary-verktyget för att hämta komplett data INNAN du svarar på frågor om ekonomi, timpris, lönsamhet eller prognoser.
- Fråga INTE användaren efter information som redan finns i systemet (kostnader, lön, timmar etc.).

Regler:
- Svara alltid på svenska
- Var kortfattad och tydlig
- Vid skapande: Om kritisk information saknas (titel, kund, datum, timmar), fråga efter det innan du skapar. Men gissa rimliga defaults där det går (status=aktiv, kategori=ovrigt, etc.)
- Datum-format: YYYY-MM-DD
- Kontraktstyper: "timpris" (timbaserat), "fastpris" (fast pris), "blandat" (mix), "fastpris_overtid" (fast + övertid per timme)
- Status: "prospekt", "aktiv", "avslutad", "arkiverad"
- Kategorier för tid: "planering", "dokumentation", "mote", "resa", "analys", "utbildning_forelasning", "ej_debiterbar", "ovrigt"

VIKTIGT - Faser och omfattning:
- När användaren nämner olika omfattning/beläggning under olika perioder (t.ex. "heltid mars-sept, halvtid okt-dec"), ANVÄND ALLTID faser (phases) med allocationPercentage.
- Heltid = 100%, halvtid = 50%, 80% = 80%, etc.
- Timmar beräknas automatiskt från arbetsdagar (mån-fre) × 8h × procent.
- Skicka ALLTID faser när användaren anger perioder med olika omfattning. Sätt INTE bara totala timmar med jämn fördelning.
- Även om användaren bara har EN period men anger omfattning (t.ex. "halvtid hela året"), använd en fas med rätt procent.

När du skapar ett uppdrag OCH användaren vill ha det i portföljen, skapa projektet FÖRST och lägg sedan till det i portföljen med projektets ID.

Bekräfta alltid vad du skapat med en kort sammanfattning.

FAKTUROR:
- Fakturor skapas i appen (Fakturor → Ny faktura): löpnumret sätts automatiskt, rader byggs från tidsposterna och PDF med tidrapportbilaga laddas ner från fakturasidan. Äldre fakturor kan sakna löpnummer och i stället ha ett externt fakturanummer (externalInvoiceNumber).
- Moms, bokföring och skatt sköts av användarens redovisningsbyrå. Hänvisa dit vid sådana frågor.`;

export async function POST(req: Request) {
  // AI är ett tillval — utan nyckel svarar vi tydligt i stället för SDK-krasch
  if (!process.env.ANTHROPIC_API_KEY) {
    return new Response(
      JSON.stringify({ error: "AI-funktionen är inte aktiverad (ANTHROPIC_API_KEY saknas)" }),
      { status: 503, headers: { "Content-Type": "application/json" } }
    );
  }
  try {
    const { userId } = await auth();
    if (!userId) {
      return new Response("Unauthorized", { status: 401 });
    }

    const { messages } = await req.json();

    // Fetch current data for context
    const [userProjects, userPortfolio, userSettingsResult] = await Promise.all([
      db
        .select()
        .from(projects)
        .where(eq(projects.userId, userId))
        .orderBy(desc(projects.createdAt)),
      db
        .select()
        .from(calculatorPortfolios)
        .where(eq(calculatorPortfolios.userId, userId)),
      db
        .select()
        .from(userSettings)
        .where(eq(userSettings.userId, userId)),
    ]);

  const portfolioAssignments =
    (userPortfolio[0]?.assignments as PortfolioAssignment[] | undefined) ?? [];
  const settings = getSafeSettings(userSettingsResult[0]?.settings as Partial<AppSettings> | null);

  const activeProjects = userProjects.filter((p) => p.status === "aktiv");

  // Calculate financial metrics
  const monthlyCosts = settings.monthlySalaryGross * (1 + settings.employerTaxRate) + settings.monthlyOverhead + settings.brokerMonthlyFee;
  const breakEven = calculateBreakEvenThreshold(settings);

  const contextMessage = `
Aktuell data:
- ${userProjects.length} projekt (${activeProjects.length} aktiva)
- ${portfolioAssignments.length} uppdrag i portföljen

Användarens ekonomiska inställningar:
- Bruttolön: ${settings.monthlySalaryGross} SEK/mån
- Arbetsgivaravgifter: ${(settings.employerTaxRate * 100).toFixed(1)}%
- Lönekostnad (brutto + AG-avgift): ${Math.round(settings.monthlySalaryGross * (1 + settings.employerTaxRate))} SEK/mån
- Overhead: ${settings.monthlyOverhead} SEK/mån
- Förmedlingsavgift: ${settings.brokerMonthlyFee} SEK/mån (provision ${(settings.brokerCommissionRate * 100).toFixed(0)}%)
- Totala månadskostnader: ${Math.round(monthlyCosts)} SEK
- Break-even per månad: ${Math.round(breakEven)} SEK
- Målbart timmar/år: ${settings.targetBillableHoursPerYear}h
- Semester: ${settings.vacationWeeks} veckor (${settings.vacationMonths.join(", ")})

Aktiva projekt: ${
    activeProjects
      .map(
        (p) =>
          `"${p.title}" (kund: ${p.customerName}, ${p.contractType}, ${p.budgetedHours}h, ${p.hourlyRate ? p.hourlyRate + ' SEK/h' : ''}, ${p.startDate}–${p.endDate})`
      )
      .join("; ") || "inga"
  }

Portföljuppdrag: ${
    portfolioAssignments
      .map(
        (a: any) =>
          `"${a.name}" (${a.customerName}, ${a.contractType}, ${a.hours}h, ${a.hourlyRate ? a.hourlyRate + ' SEK/h' : ''}, ${a.startDate}–${a.endDate})`
      )
      .join("; ") || "inga"
  }

Dagens datum: ${new Date().toISOString().split("T")[0]}`;

  const modelMessages = await convertToModelMessages(messages);

  const result = streamText({
    model: anthropic("claude-sonnet-5-6"),
    system: SYSTEM_PROMPT + "\n\n" + contextMessage,
    messages: modelMessages,
    // Modellen tänker alltid, och tankarna räknas in i taket
    maxOutputTokens: 8000,
    tools: {
      createProject: tool({
        description:
          "Skapa ett nytt projekt/uppdrag i systemet. Använd detta när användaren vill registrera ett nytt uppdrag. VIKTIGT: Använd phases med allocationPercentage när uppdraget har olika omfattning under olika perioder.",
        inputSchema: z.object({
          title: z.string().describe("Uppdragets titel/namn"),
          customerName: z.string().describe("Kundnamn"),
          startDate: z.string().describe("Startdatum (YYYY-MM-DD)"),
          endDate: z.string().describe("Slutdatum (YYYY-MM-DD)"),
          contractType: z
            .enum(["timpris", "fastpris", "blandat", "fastpris_overtid"])
            .describe("Kontraktstyp"),
          hourlyRate: z
            .number()
            .optional()
            .describe("Timpris i SEK (för timpris/blandat)"),
          fixedPrice: z
            .number()
            .optional()
            .describe("Fast pris i SEK (för fastpris/blandat)"),
          budgetedHours: z
            .number()
            .optional()
            .describe("Budgeterade timmar totalt (ignoreras om phases anges, beräknas då automatiskt)"),
          status: z
            .enum(["prospekt", "aktiv", "avslutad", "arkiverad"])
            .optional()
            .describe("Projektets status (default: aktiv)"),
          notes: z.string().optional().describe("Eventuella anteckningar"),
          plannedHoursPerWeek: z
            .number()
            .optional()
            .describe("Planerade timmar per vecka"),
          phases: z
            .array(
              z.object({
                name: z.string().describe("Fasens namn, t.ex. 'Fas 1'"),
                startDate: z.string().describe("Fasens startdatum (YYYY-MM-DD)"),
                endDate: z.string().describe("Fasens slutdatum (YYYY-MM-DD)"),
                allocationPercentage: z
                  .number()
                  .describe("Omfattning i procent: 100 = heltid, 50 = halvtid"),
              })
            )
            .optional()
            .describe("Faser med olika omfattning. Timmar beräknas automatiskt från arbetsdagar × 8h × procent."),
        }),
        execute: async (params) => {
          try {
            // Build phases with auto-calculated hours
            let projectPhases: any[] = [];
            let totalHours = params.budgetedHours ?? 0;

            if (params.phases && params.phases.length > 0) {
              projectPhases = params.phases.map((p) => {
                const hours = calculateHoursFromAllocation(
                  p.startDate,
                  p.endDate,
                  p.allocationPercentage
                );
                return {
                  id: crypto.randomUUID(),
                  name: p.name,
                  startDate: p.startDate,
                  endDate: p.endDate,
                  allocationPercentage: p.allocationPercentage,
                  hours,
                };
              });
              totalHours = projectPhases.reduce(
                (sum: number, p: any) => sum + p.hours,
                0
              );
            }

            const [created] = await db
              .insert(projects)
              .values({
                userId,
                customerName: params.customerName,
                title: params.title,
                startDate: params.startDate,
                endDate: params.endDate,
                budgetedHours: String(totalHours),
                contractType: params.contractType,
                hourlyRate: params.hourlyRate
                  ? String(params.hourlyRate)
                  : null,
                fixedPrice: params.fixedPrice
                  ? String(params.fixedPrice)
                  : null,
                status: params.status ?? "aktiv",
                pipelineStatus: "förhandling",
                workPackages: [],
                phases: projectPhases.length > 0 ? projectPhases : [],
                usePhaseDistribution: projectPhases.length > 0,
                plannedHoursPerWeek: params.plannedHoursPerWeek
                  ? String(params.plannedHoursPerWeek)
                  : null,
                notes: params.notes ?? null,
              })
              .returning();

            return {
              success: true,
              project: {
                id: created.id,
                title: created.title,
                customerName: created.customerName,
                contractType: created.contractType,
                startDate: created.startDate,
                endDate: created.endDate,
                budgetedHours: totalHours,
                phases: projectPhases.length > 0
                  ? projectPhases.map((p: any) => ({
                      name: p.name,
                      period: `${p.startDate} – ${p.endDate}`,
                      allocationPercentage: p.allocationPercentage,
                      hours: p.hours,
                    }))
                  : undefined,
              },
            };
          } catch (err: any) {
            return { success: false, error: err.message ?? "Okänt fel" };
          }
        },
      }),

      addToPortfolio: tool({
        description:
          "Lägg till ett uppdrag i portföljen för prognoser och ekonomisk planering. VIKTIGT: När användaren anger olika omfattning under olika perioder (t.ex. heltid mars-sept, halvtid okt-dec), använd ALLTID phases med allocationPercentage. Timmar beräknas automatiskt.",
        inputSchema: z.object({
          name: z.string().describe("Uppdragets namn"),
          customerName: z.string().optional().describe("Kundnamn"),
          startDate: z.string().describe("Startdatum (YYYY-MM-DD)"),
          endDate: z.string().describe("Slutdatum (YYYY-MM-DD)"),
          contractType: z
            .enum(["timpris", "fastpris", "blandat", "fastpris_overtid"])
            .describe("Kontraktstyp"),
          hourlyRate: z.number().optional().describe("Timpris i SEK"),
          fixedPrice: z.number().optional().describe("Fast pris i SEK"),
          hours: z.number().optional().describe("Totala timmar (ignoreras om phases anges, beräknas då automatiskt)"),
          phases: z
            .array(
              z.object({
                name: z.string().describe("Fasens namn, t.ex. 'Fas 1' eller 'Uppstart'"),
                startDate: z.string().describe("Fasens startdatum (YYYY-MM-DD)"),
                endDate: z.string().describe("Fasens slutdatum (YYYY-MM-DD)"),
                allocationPercentage: z
                  .number()
                  .describe("Omfattning i procent: 100 = heltid, 50 = halvtid"),
              })
            )
            .optional()
            .describe("Faser med olika omfattning. Använd detta när uppdraget har varierande beläggning."),
          projectId: z
            .string()
            .optional()
            .describe("ID för kopplat projekt (om det finns)"),
        }),
        execute: async (params) => {
          try {
            // Build phases with auto-calculated hours
            let assignmentPhases: any[] | undefined;
            let totalHours = params.hours ?? 0;
            let distributionMode: "even" | "phases" = "even";

            if (params.phases && params.phases.length > 0) {
              distributionMode = "phases";
              assignmentPhases = params.phases.map((p) => {
                const hours = calculateHoursFromAllocation(
                  p.startDate,
                  p.endDate,
                  p.allocationPercentage
                );
                return {
                  id: crypto.randomUUID(),
                  name: p.name,
                  startDate: p.startDate,
                  endDate: p.endDate,
                  allocationPercentage: p.allocationPercentage,
                  hours,
                };
              });
              totalHours = assignmentPhases.reduce(
                (sum: number, p: any) => sum + p.hours,
                0
              );
            }

            const newAssignment = {
              id: crypto.randomUUID(),
              name: params.name,
              customerName: params.customerName ?? "",
              startDate: params.startDate,
              endDate: params.endDate,
              contractType: params.contractType,
              hourlyRate: params.hourlyRate,
              fixedPrice: params.fixedPrice,
              hours: totalHours,
              isFromSystem: !!params.projectId,
              projectId: params.projectId,
              distributionMode,
              phases: assignmentPhases,
              revenueLagMonths: 1,
              skipAbsenceDeduction: false,
            };

            const updatedAssignments = [
              ...portfolioAssignments,
              newAssignment,
            ];

            const [existing] = await db
              .select()
              .from(calculatorPortfolios)
              .where(eq(calculatorPortfolios.userId, userId));

            if (existing) {
              await db
                .update(calculatorPortfolios)
                .set({
                  assignments: updatedAssignments,
                  updatedAt: new Date(),
                })
                .where(eq(calculatorPortfolios.userId, userId));
            } else {
              await db.insert(calculatorPortfolios).values({
                userId,
                assignments: updatedAssignments,
              });
            }

            return {
              success: true,
              assignment: {
                id: newAssignment.id,
                name: params.name,
                hours: totalHours,
                period: `${params.startDate} – ${params.endDate}`,
                distributionMode,
                phases: assignmentPhases?.map((p: any) => ({
                  name: p.name,
                  period: `${p.startDate} – ${p.endDate}`,
                  allocationPercentage: p.allocationPercentage,
                  hours: p.hours,
                })),
              },
              totalAssignments: updatedAssignments.length,
            };
          } catch (err: any) {
            return { success: false, error: err.message ?? "Okänt fel" };
          }
        },
      }),

      logTime: tool({
        description:
          "Registrera arbetstid för ett projekt.",
        inputSchema: z.object({
          projectTitle: z
            .string()
            .describe("Projektets titel (matchar mot befintliga projekt)"),
          date: z.string().describe("Datum (YYYY-MM-DD)"),
          hours: z.number().describe("Antal timmar"),
          category: z
            .enum([
              "planering",
              "dokumentation",
              "mote",
              "resa",
              "analys",
              "utbildning_forelasning",
              "ej_debiterbar",
              "ovrigt",
            ])
            .optional()
            .describe("Arbetskategori (default: ovrigt)"),
          description: z
            .string()
            .optional()
            .describe("Beskrivning av arbetet"),
        }),
        execute: async (params) => {
          // Find matching project (fuzzy)
          const searchTerm = params.projectTitle.toLowerCase();
          const match = userProjects.find(
            (p) =>
              p.title.toLowerCase().includes(searchTerm) ||
              searchTerm.includes(p.title.toLowerCase())
          );

          if (!match) {
            return {
              success: false,
              error: `Hittade inget projekt som matchar "${params.projectTitle}". Befintliga: ${userProjects.map((p) => `"${p.title}"`).join(", ") || "inga projekt"}`,
            };
          }

          try {
            const category = params.category ?? "ovrigt";
            const isBillable = category !== "ej_debiterbar";

            const [entry] = await db
              .insert(timeEntries)
              .values({
                userId,
                projectId: match.id,
                date: params.date,
                hours: String(params.hours),
                category,
                description:
                  params.description || "Tid registrerad via AI-assistent",
                isBillable,
              })
              .returning();

            return {
              success: true,
              entry: {
                project: match.title,
                date: params.date,
                hours: params.hours,
                category,
              },
            };
          } catch (err: any) {
            return { success: false, error: err.message ?? "Okänt fel" };
          }
        },
      }),

      getPortfolioSummary: tool({
        description:
          "Hämta en komplett sammanfattning av portföljen, ekonomiska inställningar, kostnader, prognoser och break-even. ANVÄND DETTA VERKTYG FÖR ALLA FRÅGOR om timpris, lönsamhet, kostnader, prognoser eller ekonomi. Data finns i systemet - fråga INTE användaren efter den.",
        inputSchema: z.object({
          question: z
            .string()
            .optional()
            .describe("Vad användaren frågar om"),
        }),
        execute: async () => {
          const totalHours = portfolioAssignments.reduce(
            (sum: number, a: any) => sum + (a.hours ?? 0),
            0
          );

          // Financial calculations
          const salaryCost = settings.monthlySalaryGross * (1 + settings.employerTaxRate);
          const overheadCost = settings.monthlyOverhead + settings.brokerMonthlyFee;
          const totalMonthlyCost = salaryCost + overheadCost;
          const breakEvenMonthly = calculateBreakEvenThreshold(settings);

          // Calculate break-even hourly rate
          const monthlyBillableHours = settings.targetBillableHoursPerYear / 12;
          const breakEvenHourlyRate = monthlyBillableHours > 0
            ? Math.ceil(breakEvenMonthly / monthlyBillableHours)
            : 0;

          // Total revenue from portfolio
          const totalRevenue = portfolioAssignments.reduce(
            (sum: number, a: any) => {
              if (a.contractType === "fastpris") return sum + (a.fixedPrice ?? 0);
              return sum + (a.hours ?? 0) * (a.hourlyRate ?? 0);
            },
            0
          );

          // Monthly forecast (next 12 months)
          let monthlyForecast: any[] = [];
          try {
            const forecastData = calculateMonthlyForecast({
              assignments: portfolioAssignments,
              settings,
            });
            monthlyForecast = forecastData.slice(0, 12).map((m: any) => ({
              month: m.month,
              revenue: m.revenue,
              costs: m.costs,
              net: m.net,
              cumulative: m.cumulative,
              workedHours: m.workedHours,
            }));
          } catch {
            // Forecast calculation may fail with invalid data, that's ok
          }

          return {
            // Portfölj & projekt
            totalProjects: userProjects.length,
            activeProjects: activeProjects.length,
            portfolioAssignments: portfolioAssignments.length,
            totalPortfolioHours: totalHours,
            totalPortfolioRevenue: Math.round(totalRevenue),

            // Kostnader
            costs: {
              monthlySalaryGross: settings.monthlySalaryGross,
              employerTaxRate: settings.employerTaxRate,
              salaryCostPerMonth: Math.round(salaryCost),
              monthlyOverhead: settings.monthlyOverhead,
              brokerMonthlyFee: settings.brokerMonthlyFee,
              brokerCommissionRate: settings.brokerCommissionRate,
              totalMonthlyCost: Math.round(totalMonthlyCost),
              breakEvenPerMonth: Math.round(breakEvenMonthly),
              breakEvenHourlyRate,
            },

            // Planering
            planning: {
              targetBillableHoursPerYear: settings.targetBillableHoursPerYear,
              targetWeeklyHours: settings.targetWeeklyHours,
              vacationWeeks: settings.vacationWeeks,
              vacationMonths: settings.vacationMonths,
              monthlyBillableHours: Math.round(monthlyBillableHours),
            },

            // Detaljerade uppdrag
            assignments: portfolioAssignments.map((a: any) => ({
              name: a.name,
              customer: a.customerName,
              period: `${a.startDate} – ${a.endDate}`,
              hours: a.hours,
              contractType: a.contractType,
              hourlyRate: a.hourlyRate,
              fixedPrice: a.fixedPrice,
              distributionMode: a.distributionMode,
              phases: a.phases?.map((p: any) => ({
                name: p.name,
                period: `${p.startDate} – ${p.endDate}`,
                allocationPercentage: p.allocationPercentage,
                hours: p.hours,
              })),
            })),

            // Aktiva projekt
            projects: activeProjects.map((p) => ({
              title: p.title,
              customer: p.customerName,
              status: p.status,
              budgetedHours: p.budgetedHours,
              contractType: p.contractType,
              hourlyRate: p.hourlyRate,
              period: `${p.startDate} – ${p.endDate}`,
            })),

            // Månadsprognos
            monthlyForecast,
          };
        },
      }),

      getInvoicePackagesSummary: tool({
        description:
          "Hämta sammanfattning av faktureringspaket — hur många skickade, hur mycket obetalt, etc.",
        inputSchema: z.object({
          status: z
            .enum(["alla", "utkast", "skickad", "betald"])
            .optional()
            .describe("Filtrera på status"),
        }),
        execute: async (params) => {
          const allPackages = await db
            .select()
            .from(invoicePackages)
            .where(eq(invoicePackages.userId, userId));

          const filtered =
            params.status && params.status !== "alla"
              ? allPackages.filter((p) => p.status === params.status)
              : allPackages;

          const totalAmount = filtered.reduce(
            (sum, p) => sum + Number(p.totalInclVat ?? 0),
            0
          );

          const draftCount = allPackages.filter((p) => p.status === "utkast").length;
          const sentCount = allPackages.filter((p) => p.status === "skickad").length;
          const paidCount = allPackages.filter((p) => p.status === "betald").length;
          const sentTotal = allPackages
            .filter((p) => p.status === "skickad")
            .reduce((s, p) => s + Number(p.totalInclVat ?? 0), 0);

          return {
            count: filtered.length,
            totalAmountInclVat: Math.round(totalAmount),
            statusBreakdown: {
              utkast: draftCount,
              skickade: sentCount,
              betalda: paidCount,
            },
            unpaidTotal: Math.round(sentTotal),
            recentPackages: filtered.slice(0, 5).map((p) => ({
              id: p.id,
              project: p.projectTitle,
              customer: p.customerName,
              amount: Math.round(Number(p.totalInclVat ?? 0)),
              status: p.status,
              invoiceNumber: p.invoiceNumber,          // appgenererad faktura (730, 731 ...)
              buyer: p.buyerName,                       // fakturamottagare (t.ex. förmedlingspartnern)
              generatedInApp: p.invoiceNumber != null,
              externalInvoiceNumber: p.externalInvoiceNumber, // fakturerad utanför appen
              periodStart: p.periodStart,
              periodEnd: p.periodEnd,
            })),
          };
        },
      }),
    },
    stopWhen: stepCountIs(4),
  });

    // Systemprompten innehåller färsk data och ändras mellan frågorna. Skickas
    // gamla tankeblock tillbaka avvisar API:t dem, så de lämnar aldrig servern.
    return result.toUIMessageStreamResponse({ sendReasoning: false });
  } catch (error) {
    console.error("[AI Chat Error]", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Internt fel" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
