// PPh 21 bulanan: Tarif Efektif Rata-rata (TER) PP 58/2023, lampiran tabel A/B/C disalin utuh (44/40/41 lapisan).
// Masa pajak terakhir (Desember / bulan berhenti) WAJIB dihitung ulang tahunan (Pasal 17), jadi tidak diisi otomatis di sini.
// PPh 26: 20% bruto untuk subjek pajak luar negeri (tarif perjanjian pajak tidak dihitung).

/** [batas atas bruto sebulan, persen]; Infinity = lapisan terakhir. */
type Tabel = readonly (readonly [number, number])[];
const TER_A: Tabel = [
  [5_400_000, 0], [5_650_000, 0.25], [5_950_000, 0.5], [6_300_000, 0.75], [6_750_000, 1], [7_500_000, 1.25],
  [8_550_000, 1.5], [9_650_000, 1.75], [10_050_000, 2], [10_350_000, 2.25], [10_700_000, 2.5], [11_050_000, 3],
  [11_600_000, 3.5], [12_500_000, 4], [13_750_000, 5], [15_100_000, 6], [16_950_000, 7], [19_750_000, 8],
  [24_150_000, 9], [26_450_000, 10], [28_000_000, 11], [30_050_000, 12], [32_400_000, 13], [35_400_000, 14],
  [39_100_000, 15], [43_850_000, 16], [47_800_000, 17], [51_400_000, 18], [56_300_000, 19], [62_200_000, 20],
  [68_600_000, 21], [77_500_000, 22], [89_000_000, 23], [103_000_000, 24], [125_000_000, 25], [157_000_000, 26],
  [206_000_000, 27], [337_000_000, 28], [454_000_000, 29], [550_000_000, 30], [695_000_000, 31], [910_000_000, 32],
  [1_400_000_000, 33], [Infinity, 34],
];
const TER_B: Tabel = [
  [6_200_000, 0], [6_500_000, 0.25], [6_850_000, 0.5], [7_300_000, 0.75], [9_200_000, 1], [10_750_000, 1.5],
  [11_250_000, 2], [11_600_000, 2.5], [12_600_000, 3], [13_600_000, 4], [14_950_000, 5], [16_400_000, 6],
  [18_450_000, 7], [21_850_000, 8], [26_000_000, 9], [27_700_000, 10], [29_350_000, 11], [31_450_000, 12],
  [33_950_000, 13], [37_100_000, 14], [41_100_000, 15], [45_800_000, 16], [49_500_000, 17], [53_800_000, 18],
  [58_500_000, 19], [64_000_000, 20], [71_000_000, 21], [80_000_000, 22], [93_000_000, 23], [109_000_000, 24],
  [129_000_000, 25], [163_000_000, 26], [211_000_000, 27], [374_000_000, 28], [459_000_000, 29], [555_000_000, 30],
  [704_000_000, 31], [957_000_000, 32], [1_405_000_000, 33], [Infinity, 34],
];
const TER_C: Tabel = [
  [6_600_000, 0], [6_950_000, 0.25], [7_350_000, 0.5], [7_800_000, 0.75], [8_850_000, 1], [9_800_000, 1.25],
  [10_950_000, 1.5], [11_200_000, 1.75], [12_050_000, 2], [12_950_000, 3], [14_150_000, 4], [15_550_000, 5],
  [17_050_000, 6], [19_500_000, 7], [22_700_000, 8], [26_600_000, 9], [28_100_000, 10], [30_100_000, 11],
  [32_600_000, 12], [35_400_000, 13], [38_900_000, 14], [43_000_000, 15], [47_400_000, 16], [51_200_000, 17],
  [55_800_000, 18], [60_400_000, 19], [66_700_000, 20], [74_500_000, 21], [83_200_000, 22], [95_600_000, 23],
  [110_000_000, 24], [134_000_000, 25], [169_000_000, 26], [221_000_000, 27], [390_000_000, 28], [463_000_000, 29],
  [561_000_000, 30], [709_000_000, 31], [965_000_000, 32], [1_419_000_000, 33], [Infinity, 34],
];
export const TABEL_TER = { A: TER_A, B: TER_B, C: TER_C } as const;
export const STATUS_PTKP = ["TK/0", "TK/1", "TK/2", "TK/3", "K/0", "K/1", "K/2", "K/3"] as const;
export type StatusPtkp = (typeof STATUS_PTKP)[number];
export const kategoriTer = (s: StatusPtkp): "A" | "B" | "C" =>
  s === "K/3" ? "C" : ["TK/2", "TK/3", "K/1", "K/2"].includes(s) ? "B" : "A";
export const persenTer = (kategori: "A" | "B" | "C", bruto: number): number => TABEL_TER[kategori].find(([batas]) => bruto <= batas)![1];

export type HasilPph = { nilai: number; bruto: number; keterangan: string; perluManual: boolean };
export function hitungPph(i: { bruto: number; ptkp: StatusPtkp | null; luarNegeri: boolean; masaTerakhir: boolean }): HasilPph {
  const bruto = Math.max(0, Math.round(i.bruto));
  if (i.luarNegeri) return { nilai: Math.floor(bruto * 0.2), bruto, keterangan: "PPh 26: 20% × bruto", perluManual: false };
  if (i.masaTerakhir) return { nilai: 0, bruto, keterangan: "Masa pajak terakhir: PPh 21 harus dihitung ulang setahun, isi nominalnya manual", perluManual: true };
  if (!i.ptkp) return { nilai: 0, bruto, keterangan: "Status PTKP karyawan belum diisi", perluManual: true };
  const k = kategoriTer(i.ptkp), persen = persenTer(k, bruto);
  // Persen dikali 100 dulu supaya tidak ada galat pecahan (mis. 1,75%).
  return { nilai: Math.floor((bruto * Math.round(persen * 100)) / 10_000), bruto, keterangan: `TER ${k} (${i.ptkp}) ${persen.toLocaleString("id-ID")}% × bruto`, perluManual: false };
}
