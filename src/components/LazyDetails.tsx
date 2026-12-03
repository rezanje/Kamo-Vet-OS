"use client";

import { useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { transactionDraftName } from "./TransactionDraft";

const tanpaLangganan = () => () => {};

/** Nama penyimpanan kunci koreksi — sama dengan CorrectionTransactionForm. */
const kunciKoreksi = (userId: string, scope: string) => `vetos:correction-key:v1:${userId}:${scope}`;

/** Ada isian/kunci kirim tersimpan untuk salah satu scope ini di tab browser ini? */
export function adaSimpananForm(userId: string, scopes: string[]): boolean {
  if (!userId) return false;
  try {
    return scopes.some((scope) =>
      !!sessionStorage.getItem(kunciKoreksi(userId, scope)) ||
      !!sessionStorage.getItem(transactionDraftName(userId, "transaction", scope)));
  } catch {
    return false;
  }
}

/**
 * `<details>` yang baru memasang isinya saat pertama dibuka. Daftar panjang (Kas Keluar,
 * Hutang) dulu memasang ratusan form tersembunyi sekaligus — itu yang bikin layar berat
 * (laporan 3 Des 2026). Form yang punya isian/kunci kirim tersimpan (draf, simpan yang
 * belum pasti) tetap langsung dipasang supaya pemulihannya tidak hilang.
 */
export function LazyDetails({ summary, summaryClassName, summaryStyle, style, defaultOpen = false, userId = "", scopes = [], children }: {
  summary: ReactNode;
  summaryClassName?: string;
  summaryStyle?: CSSProperties;
  style?: CSSProperties;
  defaultOpen?: boolean;
  /** Untuk memeriksa draf tersimpan; kosong = tidak diperiksa. */
  userId?: string;
  scopes?: string[];
  children: ReactNode;
}) {
  const [dibuka, setDibuka] = useState(defaultOpen);
  const kunciScope = scopes.join("|");
  // Dibaca dari sessionStorage setelah hidrasi (server = false), tanpa setState di effect.
  const adaSimpanan = useSyncExternalStore(
    tanpaLangganan,
    () => adaSimpananForm(userId, kunciScope ? kunciScope.split("|") : []),
    () => false,
  );
  const pasang = dibuka || adaSimpanan;
  return (
    <details open={defaultOpen || undefined} style={style} onToggle={(e) => { if (e.currentTarget.open) setDibuka(true); }}>
      <summary className={summaryClassName} style={summaryStyle}>{summary}</summary>
      {pasang && children}
    </details>
  );
}
