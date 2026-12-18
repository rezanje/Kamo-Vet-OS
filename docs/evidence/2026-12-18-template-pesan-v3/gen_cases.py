#!/usr/bin/env python3
"""Oracle TypeScript -> kasus uji SQL: jalankan sapaan(), isiNaskahV3(), unitPengirim() (kode produksi, lewat node --experimental-strip-types) pada banyak masukan
dan simpan keluarannya di cases.json. Suite SQL membandingkan fu_sapaan/fu_render_v3/fu_unit dengan keluaran itu."""
import json, random, re, shutil, subprocess, tempfile
from pathlib import Path
WT = Path('/opt/data/kamo-wt-template-v3-db')
OUT = Path('/opt/data/kamo-cost-missing-evidence/ship-template-v3/cases.json')
random.seed(20261218)

tmp = Path(tempfile.mkdtemp(prefix='cases.', dir='/opt/data/cache/scratch'))
sap = (WT / 'src/lib/followup-sapaan.ts').read_text()
# normalisasiHp disalin apa adanya (tanpa impor) supaya berkas berdiri sendiri
mf = (WT / 'src/lib/marketing-followup.ts').read_text()
norm = re.search(r'export function normalisasiHp\(.*?\n\}\n', mf, re.S).group(0)
sap = sap.replace('import { normalisasiHp } from "./marketing-followup";', norm)
(tmp / 's.ts').write_text(sap)
shutil.copy(WT / 'src/lib/followup-template-v3.ts', tmp / 't.ts')

NAMA = ["PAK HERI CIAWI", "IBU SARI BTKM", "BUDI SANTOSO", "UMUM", "CIAWI", "ANI", "BU RINA BANTAR KEMANG", "HERI CMS", "Mbak Dewi Cimanggu", "CASH", "SHOPEE", "PT MAJU JAYA", None,
        "BAPAK AGUS PANDURAYA", "DRH. ANDI TKI", "PAK", "Kak Rani", "TOKO SURYA", "IBU WATI 2 CIOMAS"]
NAMA += ["", "  ", "   pak   heri  ", "BPK. JOKO", "Ibuk Tati", "MAS DIMAS", "MBAK", "IBU", "BU CIAWI", "PAK SURYA KENCANA", "Surya Kencana Heri", "CUSTOMER", "Shopee Buyer", "CV BERKAH",
         "UD. MAKMUR", "12345", "---", "A", "TES", "DEWI-ANGGRAINI", "O'BRIEN", "ratna dewi", "PAK  HERI 2", "dr. budi", "UMUM CIAWI", "JOSÉ", "Ñandu", "BU ÁNGELA", "pak müller",
         "{nama} BUDI", "<b>BUDI</b>", "BUDI\nSANTOSO", "Kak", "KA ANI", "MBA SINTA", "Hj. Siti", "PAK MUARA", "MUARA", "MUAR SARI", "pak  grnd", "ibu pdry", "CIAWI CIMANGGU", "SRKN", "Bu  ' ", "'' ''",
         "bapak     BAMBANG    SURKEN   2", "GERLONG PAK ADI", "dr Rina", "PROF. DR. HADI", "NN", "tanpa nama", "pelanggan online", "Guest 12", "Tokopedia", "BU TOKO", "PAK TKI CMS"]
POOL = ["PAK", "BAPAK", "IBU", "BU", "MAS", "MBAK", "KAK", "DRH", "CIAWI", "BTKM", "SURYA", "KENCANA", "BANTAR", "KEMANG", "TKI", "UMUM", "CASH", "PT", "TOKO", "HERI", "SARI", "Dewi", "agus", "rina", "2", "ANI", "wati", "MUARA", "x", "O'NEIL", "budi.", "(dr)", "andi-s", "CMS", "cmgg"]
for _ in range(260):
    NAMA.append(' '.join(random.choice(POOL) for _ in range(random.randint(1, 5))))
NAMA = list(dict.fromkeys(NAMA, ))

CABANG = ["Kamo Pets Clinic Ciawi", "Kamo Petshop Cimanggu", "Kamo Petshop TKI/Kopo", "Hpy Pets Clinic Pejuang", "Office", "", None, "Kamo Pets Clinic", "KAMO PETSHOP Granada", "Kamo  Pets   Clinic  Gerlong", "petshop Muara", "Kamo Klinik Hewan Ciomas", "B2C"]

TPL = json.loads(subprocess.run(['node', '--experimental-strip-types', '-e', 'import("' + str(tmp / 't.ts') + '").then(m=>console.log(JSON.stringify(m.TEMPLATE_V3.concat(m.DITAHAN_V3.filter(d=>d.teks).map(d=>({segmen:d.segmen,teks:d.teks}))))))'], capture_output=True, text=True, check=True).stdout)
FULL = dict(sapaan="Pak Heri", unit="Kamo Klinik Hewan Ciawi", cabang="Kamo Pets Clinic Ciawi", hewan="Mochi", alamat="Jl. Raya Ciawi No. 1", telepon="0251-000111", tanggal="2027-01-12", bulanTahun="12/2025", jenisVaksin="rabies", sisa=2, nHari=25)
VAR = [FULL, {**FULL, "hewan": None, "jenisVaksin": None}, {**FULL, "telepon": "  "}, {**FULL, "alamat": None}, {**FULL, "tanggal": None}, {**FULL, "tanggal": "2026-02-30"}, {**FULL, "bulanTahun": "02/2024"},
       {**FULL, "bulanTahun": "13/2025"}, {**FULL, "bulanTahun": "2025-12-05"}, {**FULL, "sisa": None}, {**FULL, "sisa": 0}, {**FULL, "nHari": 3}, {**FULL, "nHari": 59}, {**FULL, "nHari": 60}, {**FULL, "nHari": 89}, {**FULL, "nHari": None},
       {**FULL, "jenisVaksin": "Vaksin tahunan"}, {**FULL, "jenisVaksin": "VAKSIN"}, {**FULL, "jenisVaksin": "x" * 41}, {**FULL, "jenisVaksin": "{alamat}"}, {**FULL, "jenisVaksin": "f4+rabies (ke-3)"}, {**FULL, "hewan": "{alamat}"},
       {**FULL, "sapaan": None, "unit": None, "cabang": None}, {**FULL, "hewan": "  Mochi   Kecil "}]
TEXTS = [t['teks'] for t in TPL] + ["Halo {sapaan} {jenis_vaksin}. Ya {jenis_vaksin}, ok? {xyz} {nama_cs} {tanggal} {tanggal}", "Telepon {telepon} {cabang} {sisa}x {n_hari_teks}", "{{sapaan}} { } {}", ""]

js = r'''
import { sapaan } from "./s.ts"; import { isiNaskahV3, unitPengirim } from "./t.ts";
import { readFileSync } from "node:fs"; const inp = JSON.parse(readFileSync("./in.json", "utf8"));
const out = { sap: inp.nama.map(n => sapaan(n)), unt: inp.unt.map(([c, j]) => unitPengirim(c, j)), rnd: inp.rnd.map(([t, d]) => isiNaskahV3(t, d)) };
console.log(JSON.stringify(out));
'''
(tmp / 'd.mts').write_text(js)
unt = [[c, j] for c in CABANG for j in ('klinik', 'petshop')]
rnd = [[t, d] for t in TEXTS for d in VAR]
BULAN12 = [{**FULL, 'tanggal': '2027-%02d-15' % m, 'bulanTahun': '%02d/2025' % m} for m in range(1, 13)] + [{**FULL, 'bulanTahun': '2025-%02d-05' % m} for m in range(1, 13)]
rnd += [['{tanggal} | {bulan_tahun}', d] for d in BULAN12]
(tmp / 'in.json').write_text(json.dumps({'nama': NAMA, 'unt': unt, 'rnd': rnd}))
res = json.loads(subprocess.run(['node', '--experimental-strip-types', str(tmp / 'd.mts')], capture_output=True, text=True, check=True, cwd=tmp).stdout)
shutil.rmtree(tmp)

def ctx(d):  # nama kunci TS -> kunci jsonb SQL
    m = {'bulanTahun': 'bulan_tahun', 'jenisVaksin': 'jenis_vaksin', 'nHari': 'n_hari'}
    return {m.get(k, k): v for k, v in d.items() if v is not None}
cases = {
    'sapaan': [{'nama': n, 'harapan': h} for n, h in zip(NAMA, res['sap'])],
    'unit': [{'cabang': c, 'jenis': j, 'harapan': h} for (c, j), h in zip(unt, res['unt'])],
    'render': [{'teks': t, 'ctx': ctx(d), 'harapan': h} for (t, d), h in zip(rnd, res['rnd'])],
    'draf': [{'segmen': t['segmen'], 'teks': t['teks']} for t in TPL if 'kodeDraf' in t],
}
OUT.write_text(json.dumps(cases, ensure_ascii=False))
print({k: len(v) for k, v in cases.items()})
