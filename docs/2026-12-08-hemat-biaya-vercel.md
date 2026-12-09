# Hemat biaya Vercel — 8 Desember 2026

## Latar belakang

Tagihan Vercel Desember 2026 (pemakaian November) **$81,06**, status overdue:
$40 platform + $61,05 usage − $20 kredit Pro.

| Item usage | Pemakaian | Biaya |
| --- | --- | --- |
| Observability Events | 19.482.047 events | $23,38 |
| Build CPU Minutes | 3h 8j 12m | $16,52 |
| Fast Origin Transfer | 34,8 GB | $8,71 |
| Fluid Active CPU | 1h 6j 43m | $5,08 |
| Fluid Provisioned Memory | 312,7 GB-jam | $4,25 |
| Function Invocations | 3.054.808 | $1,83 |
| Lain-lain (storage, CDN, data transfer) | | $1,28 |

Data dari API Vercel (project `kamo-vet-os`, team Kamo Group):

- Deployment production: Oktober 24, November 145 (puncak 18 pada 12 Nov), 1–8 Desember 55.
  Semua dari merge ke `main` lewat akun GitHub `rezanje` (dipakai bersama oleh AI agent).
- `resourceConfig.buildMachineType = elastic`, naik otomatis ke **enhanced (8 core, 16 GB)**
  pada 12 Nov 2026 09:03 UTC dengan alasan `oom-failure`.
- Token API yang tersedia tidak punya izin team (members, billing, audit log), jadi penyebab platform
  $40 (vs $20 sebelumnya) dan siapa yang mengaktifkan Observability Plus belum terverifikasi.
- `PUT /v1/observability/manage/configuration/projects/{id}` menjawab "Observability Configuration not
  found": Observability Plus diatur di level team (Settings → Billing → Observability Plus).

## Perubahan di repo (PR ini)

1. `next.config.ts` — di Vercel (`VERCEL=1`) build melewati lint & typecheck. Aman karena ruleset
   `KAMO main PR and technical checks` mewajibkan PR + status check `Technical checks`
   (lint, test, tsc, build) tanpa bypass. Ukur lokal (4 core): puncak memori node 6,7 GB → 3,5 GB,
   durasi 199 s → 86 s. Muat di mesin standar Vercel.
2. `vercel.json` — `ignoreCommand`: build dibatalkan bila diff sejak `VERCEL_GIT_PREVIOUS_SHA`
   hanya menyentuh `supabase/`, `docs/`, `Dokumen/`, `design-reference/`, `scripts/`, `.agents/`,
   `.claude/`, `.github/`, `*.md`, `skills-lock.json`, `.mcp.json`, `vitest.config.ts`. SHA kosong
   atau tak dikenal → git keluar 128 → tetap build. Simulasi 40 commit terakhir: 11 dari 40 akan dilewati.
3. Antrian klinik: penyegaran otomatis 20 s → 30 s (`ANTRIAN_REFRESH_MS`); tetap segar saat
   tab fokus/online.
4. `ReleaseNotice`: cek versi tiap 2 menit → 5 menit; tetap dicek saat tab kembali terlihat.
5. `AGENTS.md` — aturan rilis & biaya untuk semua agen.

## Perubahan di luar repo

- Mesin build project diturunkan dari elastic/enhanced ke standard lewat API (lihat laporan PR).
- Supabase Auth: Site URL → `https://erp.kamogroup.id`, redirect allow list
  `https://erp.kamogroup.id/**`, `https://kamo-vet-os.vercel.app/**`.

## Belum dikerjakan (perlu Reza di dasbor Vercel)

- Matikan Observability Plus: Team Settings → Billing → Observability Plus → toggle off.
- Spend Management: batas $50/bulan + notifikasi.
- Cek komponen platform $40 (Billing, Members).
- Bayar invoice Desember $81,06.

## Insiden 9 Des 2026 — rilis tertolak

Merge PR #683 (1ac59bc) dan dua merge sesudahnya (2dda84b, ce97f24) ditolak Vercel sebelum build:
"`ignoreCommand` should NOT be longer than 256 characters". Produksi tetap melayani versi sebelumnya.
Perbaikan: logika dipindah ke `scripts/vercel-ignore-build.sh`, `ignoreCommand` = `sh scripts/vercel-ignore-build.sh`
(33 karakter), plus tes `src/lib/__tests__/vercel-config.test.ts` yang menjaga batas itu.
