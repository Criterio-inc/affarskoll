// Markera en faktura som betald med det datum betalningen kom in.

import { auth } from "@clerk/nextjs/server";
import { db } from "@/lib/db";
import { invoicePackages } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await auth();
    if (!userId)
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await params;
    const body = await req.json();
    const paidDate: string =
      body.paidDate ?? new Date().toISOString().slice(0, 10);

    // 1) Hämta fakturapaketet
    const [pkg] = await db
      .select()
      .from(invoicePackages)
      .where(
        and(eq(invoicePackages.id, id), eq(invoicePackages.userId, userId))
      );

    if (!pkg)
      return NextResponse.json(
        { error: "Faktureringspaket hittades inte" },
        { status: 404 }
      );

    if (pkg.status === "betald") {
      return NextResponse.json(
        { error: "Fakturan är redan markerad som betald" },
        { status: 400 }
      );
    }

    // 2) Uppdatera status och betalningsdatum
    const [updated] = await db
      .update(invoicePackages)
      .set({
        status: "betald",
        paidDate,
        updatedAt: new Date(),
      })
      .where(
        and(eq(invoicePackages.id, id), eq(invoicePackages.userId, userId))
      )
      .returning();

    return NextResponse.json({
      ok: true,
      invoicePackage: updated,
    });
  } catch (error) {
    console.error("Error marking invoice as paid:", error);
    return NextResponse.json(
      { error: "Kunde inte markera som betald" },
      { status: 500 }
    );
  }
}
