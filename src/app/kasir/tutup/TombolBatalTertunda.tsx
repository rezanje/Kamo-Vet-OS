"use client";

import { batalkanTransaksiTertundaKasir } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";

// Tombol "Batalkan transaksi tertunda": minta konfirmasi dulu, karena struk yang dibatalkan harus di-input ulang bila pembeli sudah membayar.
export function TombolBatalTertunda({ saleId, shiftId, noStruk }: { saleId: string; shiftId: string; noStruk: string }) {
  return (
    <form
      action={batalkanTransaksiTertundaKasir}
      onSubmit={(e) => {
        if (!window.confirm(`Batalkan transaksi tertunda ${noStruk}? Pastikan pelanggan belum membayar atau sudah diinput ulang.`)) e.preventDefault();
      }}
    >
      <input type="hidden" name="saleId" value={saleId} />
      <input type="hidden" name="shiftId" value={shiftId} />
      <SubmitButton className="kpos-bayar" icon="ti-trash" pendingText="Membatalkan…">Batalkan transaksi tertunda</SubmitButton>
    </form>
  );
}
