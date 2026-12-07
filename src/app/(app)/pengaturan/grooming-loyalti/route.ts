import type { NextRequest } from "next/server";
import { alihkanPermanen } from "@/lib/rute-pindah-respons";

// Grooming Loyalti pindah ke menu CRM (Andri, 7 Des 2026). URL lama tetap hidup untuk bookmark: 308 ke alamat baru.
// Middleware menilai jalur ini dengan hak lama yang sama dengan jalur barunya (lib/rute-pindah.ts).
export const GET = (request: NextRequest) => alihkanPermanen(request, "/crm/grooming-loyalti");
export const HEAD = GET;
