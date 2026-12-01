#!/usr/bin/env python3
"""Mutan TypeScript modul OKR: tiap mutan mengubah satu ekspresi di src/lib/okr.ts atau aksi/halaman OKR; tes vitest OKR WAJIB gagal (mutan dibunuh).
  python3 -I scripts/mutate-okr-ts.py [--json out.json] [--only M01,M02]
Berkas selalu dikembalikan ke isi asli (try/finally). Bungkus dengan flock /opt/data/kamo-heavy-test.lock bila perlu (skrip memakai kunci itu per proses vitest)."""
import argparse, fcntl, json, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TESTS = ['src/lib/__tests__/okr.test.ts', 'src/lib/__tests__/okr-layar.test.tsx']
L, A, UI = 'src/lib/okr.ts', 'src/app/(app)/okr/actions.ts', 'src/components/okr/OkrUi.tsx'
PG = 'src/app/(app)/okr/page.tsx'
KR = 'src/app/(app)/okr/kr/[id]/page.tsx'
BR = 'src/app/(app)/okr/baru/page.tsx'
M = [
    ('M01 progres kumulatif memakai rumus level', L, 'if (jenis === "kumulatif" && arah === "naik") return target === 0 ? null : (nilai / target) * 100;', 'if (false) return null;'),
    ('M02 progres: awal=target tidak null', L, 'if (start === null || start === target) return null;', 'if (start === null) return null;'),
    ('M03 progres tampil tidak dijepit atas', L, 'Math.min(100, Math.max(0, mentah))', 'Math.max(0, mentah)'),
    ('M04 progres tampil tidak dijepit bawah', L, 'Math.min(100, Math.max(0, mentah))', 'Math.min(100, mentah)'),
    ('M05 bacaAngka: batas besar tidak diperiksa', L, 'Number.isFinite(n) && Math.abs(n) < 1e13 ? n : NaN', 'Number.isFinite(n) ? n : NaN'),
    ('M06 bacaAngka: titik ribuan dianggap desimal', L, 'else if (/^-?\\d{1,3}(\\.\\d{3})+$/.test(s)) s = s.replace(/\\./g, "");', ''),
    ('M07 validasi: target=awal lolos', L, 'if (i.start === i.target) return "Target harus berbeda dari nilai awal.";', ''),
    ('M08 validasi: arah naik tidak diperiksa', L, 'if (i.arah === "naik" && i.target < i.start)', 'if (false && i.arah === "naik" && i.target < i.start)'),
    ('M09 validasi: periode di luar bulan lolos', L, 'if (t && b && akhir && (t < b || t >= akhir))', 'if (false && t && b && akhir && (t < b || t >= akhir))'),
    ('M10 kembaliAman: terima URL luar', L, '/^\\/okr(?:[/?][A-Za-z0-9_\\-./?=&%,:]*)?$/.test(s) && !s.includes("//") ? s : bawaan', 's ? s : bawaan'),
    ('M11 pesanOkr: kode tidak dibuang', L, 'if (m) return m[1].split("\\n")[0];', 'if (m) return message;'),
    ('M12 aksi simpan: validasi dilewati', A, 'if (galat) return { galat };', ''),
    ('M13 aksi: sumber manual tetap mengirim metrik', A, 'const metricKey = teks(f, "sumber") === "otomatis" ? teks(f, "metric_key") : "";', 'const metricKey = teks(f, "metric_key");'),
    ('M14 aksi tugas PIC: mengirim semua kolom', A, 'if (!sempit) {', 'if (true) {'),
    ('M15 aksi: arsip dikirim sebagai pulihkan', A, 'p_arsip: !pulih', 'p_arsip: pulih'),
    ('M16 aksi nilai manual: angka sampah lolos', A, 'if (!hapus && (nilai === null || Number.isNaN(nilai)))', 'if (false)'),
    ('M17 aksi salin: bulan sama lolos', A, 'if (dari === tujuan) pindah(kembali, { error: "Bulan tujuan harus berbeda dari bulan asal." });', ''),
    ('M18 aksi salin: tugas selalu disalin', A, 'tugas: teks(formData, `tugas_${kid}`) === "1"', 'tugas: true'),
    ('M19 aksi: cabang manual tetap dikirim', A, 'const cabang = metricKey ? f.getAll("cabang").map(String).filter(Boolean) : [];', 'const cabang = f.getAll("cabang").map(String).filter(Boolean);'),
    ('M20 halaman: tombol kelola tampil untuk semua', PG, '{akses.kelola && <Link href={`/okr/baru', '{true && <Link href={`/okr/baru'),
    ('M21 halaman: arsip tampil untuk hanya-lihat', PG, 'const arsip = satu(sp.arsip) === "1" && akses.kelola;', 'const arsip = satu(sp.arsip) === "1";'),
    ('M22 halaman: tanpa hak lihat tetap memuat data', PG, 'if (!akses.lihat) return', 'if (false) return'),
    ('M23 halaman KR: form tugas penuh untuk bukan-PIC', UI, 'const bolehUbah = kelola || saya;', 'const bolehUbah = true;'),
    ('M24 halaman KR: tambah tugas tanpa kelola', KR, '{akses.kelola && !k.arsip && (\n          <details style={{ marginTop: 8 }}>', '{!k.arsip && (\n          <details style={{ marginTop: 8 }}>'),
    ('M25 halaman: badge sumber otomatis hilang', UI, 'if (item.sumber === "otomatis") return', 'if (false) return'),
    ('M26 halaman Objective baru: tanpa kelola memuat form', BR, 'if (!akses.kelola) return', 'if (false) return'),
    ('M27 bacaItem: satuan liar lolos', L, 'const satuan = (SATUAN_OKR as readonly string[]).includes(String(r.satuan)) ? (r.satuan as SatuanOkr) : "angka";', 'const satuan = r.satuan as SatuanOkr;'),
]


def jalankan() -> tuple[bool, str]:
    lock = open('/opt/data/kamo-heavy-test.lock', 'w'); fcntl.flock(lock, fcntl.LOCK_EX)
    try:
        r = subprocess.run(['node', 'node_modules/vitest/vitest.mjs', 'run', *TESTS], cwd=ROOT, capture_output=True, text=True, timeout=300, env={**__import__('os').environ, 'NODE_OPTIONS': '--max-old-space-size=3000'})
        out = r.stdout + r.stderr
        return r.returncode == 0, ' '.join(l.strip() for l in out.splitlines() if 'Tests ' in l or l.strip().startswith('×'))[:160]
    finally:
        fcntl.flock(lock, fcntl.LOCK_UN)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--json'); ap.add_argument('--only'); a = ap.parse_args()
    only = set(a.only.split(',')) if a.only else None
    ok, info = jalankan()
    print('KONTROL (tanpa mutasi):', 'LULUS' if ok else 'GAGAL', info, flush=True)
    if not ok: sys.exit(2)
    killed, survived, detail = 0, [], []
    for nama, f, old, new in M:
        if only and nama.split()[0] not in only: continue
        p = ROOT / f; src = p.read_text()
        if src.count(old) != 1:
            print('JANGKAR TIDAK TEPAT', nama, src.count(old), flush=True); survived.append(nama + ' (jangkar)'); continue
        try:
            p.write_text(src.replace(old, new)); lulus, info = jalankan()
        finally:
            p.write_text(src)
        if lulus: survived.append(nama); print('SURVIVED', nama, flush=True)
        else: killed += 1; detail.append((nama, info)); print('KILLED', nama, '|', info[:100], flush=True)
    print('RINGKAS: dibunuh', killed, 'selamat', survived, flush=True)
    if a.json: Path(a.json).write_text(json.dumps(dict(dibunuh=killed, selamat=survived, detail=detail), indent=1, ensure_ascii=False))
    sys.exit(1 if survived else 0)


if __name__ == '__main__':
    main()
