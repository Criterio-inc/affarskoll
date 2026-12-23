// Tidsrapport (PDF) — samma typografi som fakturan och dess bilaga
// (se invoice-pdf.ts). createTimeReportDoc är ren och synkron (testbar i Node).

import type { jsPDF } from "jspdf";
import type { autoTable as AutoTable, CellHookData } from "jspdf-autotable";

export interface TimeReportRow {
  date: string; // ISO
  customer: string;
  project: string;
  hours: number;
  category: string; // etikett, inte nyckel
  description: string;
  billable: boolean;
}

export interface TimeReportPdfInput {
  heading: string; // bolagsnamn
  footer: string;
  startDate: string;
  endDate: string;
  rows: TimeReportRow[];
  totalHours: number;
  billableHours: number;
}

const LEFT = 21;
const RIGHT = 196;
const COL2_X = 111;
const BOTTOM_MARGIN = 24; // sidfotens zon, tabell och summering stannar ovanför

const fmtHours = (n: number): string =>
  n
    .toLocaleString("sv-SE", { maximumFractionDigits: 2 })
    .replace(/[\u00a0\u202f]/g, " ");

export function createTimeReportDoc(
  doc: jsPDF,
  autoTable: typeof AutoTable,
  input: TimeReportPdfInput
): jsPDF {
  const rows = [...input.rows].sort((a, b) => a.date.localeCompare(b.date));
  const customers = new Set(rows.map((r) => r.customer));
  const projects = new Set(rows.map((r) => `${r.customer}|${r.project}`));

  doc.setTextColor(0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text("TIDSRAPPORT", LEFT, 20);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(doc.splitTextToSize(input.heading, 82) as string[], LEFT, 26);

  // Det som är gemensamt för alla rader står här i stället för i varje rad
  const meta: Array<[string, string]> = [];
  if (customers.size === 1 && rows[0].customer)
    meta.push(["Kund", rows[0].customer]);
  if (projects.size === 1) meta.push(["Uppdrag", rows[0].project]);
  meta.push(["Period", `${input.startDate} – ${input.endDate}`]);
  let metaY = 16;
  for (const [label, value] of meta) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text(label, COL2_X, metaY);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    const lines = doc.splitTextToSize(value, RIGHT - COL2_X) as string[];
    doc.text(lines, COL2_X, metaY + 4.5);
    metaY += 7 + lines.length * 4;
  }

  // Kolumner som inte tillför något (samma värde överallt) utgår. Kund/uppdrag
  // och kategori/beskrivning delar kolumn så att texten får plats på bredden.
  const stacked = (...parts: string[]) =>
    parts.filter((p) => p.trim()).join("\n");
  const columns: Array<{
    title: string;
    width?: number; // utelämnad = tar resten av bredden
    value: (r: TimeReportRow) => string;
  }> = [{ title: "Datum", width: 23, value: (r) => r.date }];
  if (customers.size > 1)
    columns.push({
      title: "Kund och uppdrag",
      width: 60,
      value: (r) => stacked(r.customer, r.project),
    });
  else if (projects.size > 1)
    columns.push({ title: "Uppdrag", width: 60, value: (r) => r.project });
  columns.push({
    title: rows.some((r) => r.description.trim()) ? "Arbete" : "Kategori",
    value: (r) => stacked(r.category, r.description),
  });
  if (rows.some((r) => !r.billable))
    columns.push({
      title: "Debiterbar",
      width: 20,
      value: (r) => (r.billable ? "Ja" : "Nej"),
    });
  columns.push({ title: "Timmar", width: 16, value: (r) => fmtHours(r.hours) });

  const hoursCol = columns.length - 1;
  autoTable(doc, {
    startY: Math.max(metaY + 2, 38),
    margin: { left: LEFT, right: 210 - RIGHT, top: 20, bottom: BOTTOM_MARGIN },
    head: [columns.map((c) => c.title)],
    body: rows.map((r) => columns.map((c) => c.value(r))),
    theme: "plain",
    rowPageBreak: "avoid",
    styles: {
      font: "helvetica",
      fontSize: 9,
      textColor: 0,
      cellPadding: { top: 1.8, bottom: 1.8, left: 1, right: 2 },
      lineColor: 200,
      lineWidth: { bottom: 0.15 },
    },
    headStyles: {
      fontStyle: "bold",
      lineColor: 60,
      lineWidth: { top: 0.4, bottom: 0.2 },
    },
    columnStyles: Object.fromEntries(
      columns.map((c, i) => [i, { cellWidth: c.width ?? ("auto" as const) }])
    ),
    didParseCell: (data: CellHookData) => {
      if (data.column.index === hoursCol) {
        data.cell.styles.halign = "right";
        data.cell.styles.cellPadding = { top: 1.8, bottom: 1.8, left: 1, right: 1 };
      }
    },
  });

  // Summeringen får egen sida hellre än att krocka med sidfoten
  const pageHeight = doc.internal.pageSize.getHeight();
  let y =
    (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable
      .finalY + 8;
  if (y + 6 > pageHeight - BOTTOM_MARGIN) {
    doc.addPage();
    y = 26;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  const sumRow = (label: string, hours: number, rowY: number) => {
    doc.text(label, LEFT + 1, rowY);
    doc.text(`${fmtHours(hours)} timmar`, RIGHT - 1, rowY, { align: "right" });
  };
  sumRow("Summa", input.totalHours, y);
  sumRow("Varav debiterbar tid", input.billableHours, y + 6);

  // Sidfot och sidnummer på varje sida
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setDrawColor(60);
    doc.setLineWidth(0.4);
    doc.line(LEFT, pageHeight - 17, RIGHT, pageHeight - 17);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    if (input.footer) doc.text(input.footer, LEFT, pageHeight - 12);
    doc.text(`Sida ${p}/${pageCount}`, RIGHT, pageHeight - 12, {
      align: "right",
    });
  }

  return doc;
}
