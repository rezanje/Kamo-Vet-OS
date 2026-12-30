// Evaluasi per segmen (brief v3 langkah 6): terkirim, dibalas, booking, datang, STOP; hentikan segmen bila STOP lebih dari batas (awal 2 persen, minimal 30 pesan).
// Bagian MURNI. Hitungan mentah per segmen berasal dari followup_kontak + followup_kasus (tabel yang sudah ada); fungsi database pembacanya diusulkan di PR DB terpisah.

export const BATAS_STOP_PERSEN = 2;
export const MIN_PESAN_DINILAI = 30;

export type HitungSegmen = { segmen: string; terkirim: number; dibalas: number; booking: number; datang: number; stop: number };
export type Penilaian = "Data kurang" | "EVALUASI" | "Aman";
export type BarisEvaluasi = HitungSegmen & { tingkatBalas: number; tingkatBooking: number; tingkatDatang: number; tingkatStop: number; penilaian: Penilaian };

const bagi = (a: number, b: number) => (b > 0 ? a / b : 0);
/** Aturan lembar Ringkasan v3: terkirim di bawah minimal = "Data kurang"; tingkat STOP (persen dari terkirim) LEBIH dari batas = "EVALUASI"; selain itu "Aman". Tepat di batas = Aman. */
export function nilaiSegmen(h: HitungSegmen, batasStopPersen = BATAS_STOP_PERSEN, minPesan = MIN_PESAN_DINILAI): BarisEvaluasi {
  const tingkatStop = bagi(h.stop, h.terkirim);
  const penilaian: Penilaian = h.terkirim < minPesan ? "Data kurang" : tingkatStop * 100 > batasStopPersen ? "EVALUASI" : "Aman";
  return { ...h, tingkatBalas: bagi(h.dibalas, h.terkirim), tingkatBooking: bagi(h.booking, h.terkirim), tingkatDatang: bagi(h.datang, h.terkirim), tingkatStop, penilaian };
}
export function nilaiSemua(baris: readonly HitungSegmen[], batasStopPersen = BATAS_STOP_PERSEN, minPesan = MIN_PESAN_DINILAI) {
  const per = baris.map((b) => nilaiSegmen(b, batasStopPersen, minPesan));
  const total: HitungSegmen = baris.reduce((a, b) => ({ segmen: "Total", terkirim: a.terkirim + b.terkirim, dibalas: a.dibalas + b.dibalas, booking: a.booking + b.booking, datang: a.datang + b.datang, stop: a.stop + b.stop }), { segmen: "Total", terkirim: 0, dibalas: 0, booking: 0, datang: 0, stop: 0 });
  return { per, total: nilaiSegmen(total, batasStopPersen, minPesan), segmenDihentikan: per.filter((p) => p.penilaian === "EVALUASI").map((p) => p.segmen) };
}
