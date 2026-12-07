import type { NextRequest } from "next/server";
import { alihkanPermanen } from "@/lib/rute-pindah-respons";

// Laporan Grooming Loyalti pindah ke menu CRM (Andri, 7 Des 2026). URL lama tetap hidup untuk bookmark: 308 ke alamat baru.
export const GET = (request: NextRequest) => alihkanPermanen(request, "/crm/grooming-loyalti/laporan");
export const HEAD = GET;
