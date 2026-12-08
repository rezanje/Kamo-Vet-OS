"use client";

import type { ReactNode } from "react";
import { PreservedForm } from "@/components/LocalTransactionDraft";
import { jagaEnterForm } from "@/lib/enter-tidak-simpan";

// Enter di isian mana pun (jumlah baru, modal per unit, tanggal, keterangan, kotak cari) TIDAK PERNAH memposting penyesuaian
// (posting = stok, nilai persediaan dan jurnal berubah): Enter dibatalkan dan penyesuaian hanya tersimpan lewat tombol "Simpan".
export function FormPenyesuaian({ action, children }: { action: (data: FormData) => void | Promise<void>; children: ReactNode }) {
  return <PreservedForm action={action} onKeyDownCapture={jagaEnterForm}>{children}</PreservedForm>;
}
