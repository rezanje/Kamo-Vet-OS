"use client";

import { NumberInput } from "@/components/NumberInput";
import { TransactionForm } from "@/components/LocalTransactionDraft";

import { tutupShiftKasir } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";

// Kasir buta: hanya input kas fisik, tanpa perbandingan selisih (spec 2026-07-17).
// `diblokir`: database akan menolak (belum ada SO parsial hari ini); tombol dimatikan supaya jelas. `perluAlasan`: hanya Owner/Admin, belum ada SO -> alasan tertulis dicatat sebelum menutup.
export function TutupForm({ shiftId, diblokir = false, perluAlasan = false }: { shiftId: string; diblokir?: boolean; perluAlasan?: boolean }) {
  return (
    <TransactionForm scope={`cashier-shift-close:${shiftId}`} action={tutupShiftKasir}>
      <input type="hidden" name="shiftId" value={shiftId} />
      <label className="flab">Total uang cash di kasir (fisik) *</label>
      <div className="pshop-rp" style={{ marginBottom: 12 }}>
        <span>Rp</span>
        <NumberInput
          className="fi" name="closing_balance" type="number" min={0} step="any"
          placeholder="0" required
        />
      </div>
      {perluAlasan && (
        <div style={{ marginBottom: 12 }}>
          <label className="flab">Alasan menutup tanpa SO parsial hari ini * (10-500 karakter, tercatat)</label>
          <textarea className="fi" name="alasan_so" rows={2} minLength={10} maxLength={500} required style={{ width: "100%" }} />
        </div>
      )}
      <SubmitButton className="kpos-bayar" icon="ti-lock" pendingText="Menutup shift…" disabled={diblokir}>TUTUP SHIFT</SubmitButton>
    </TransactionForm>
  );
}
