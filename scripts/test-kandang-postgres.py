#!/usr/bin/env python3
"""Uji migrasi 20261231990000 (nomor kandang ranap & pet hotel, keterisian, catat cepat) di PostgreSQL sungguhan, data fiktif.

Memakai pelari & fixture Pet Hotel (scripts/test-pet-hotel-postgres.py): semua migrasi repo KECUALI migrasi ini diputar dari nol,
lalu tiap kasus berjalan di klon database sendiri. Tidak pernah terhubung ke Production.
  (default)    GREEN - semua kasus harus lulus
  --baseline   RED   - tanpa migrasi, semua kasus harus gagal
  --mutants    tiap mutan harus gagal di >= 1 kasus
  --attach DIR pakai klaster yang sudah punya database tpl_base
"""
import argparse
import importlib.util
import os
import sys
import threading
import uuid
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("ph", ROOT / "scripts/test-pet-hotel-postgres.py")
ph = importlib.util.module_from_spec(_spec)
sys.modules["ph"] = ph
_spec.loader.exec_module(ph)
mk, q, V, CAB_A, CAB_B = ph.mk, ph.q, ph.V, ph.CAB_A, ph.CAB_B
MIGRASI = ph.MIGRASI = ph.MIGRATIONS / "20261231990000_kandang_ranap_pet_hotel.sql"

FN = ["clinic_cage_add(uuid,text[],text)", "clinic_cage_update(uuid,text,text,text,boolean)", "clinic_cage_assign(uuid,uuid,boolean)", "clinic_cage_board(uuid)",
      "clinic_cage_occupancy(date,date,uuid)", "clinic_inpatient_quick_log(uuid,text[],text,text,uuid,text)", "clinic_inpatient_feeding_note(uuid,text)"]


def arr(xs):
    return "array[" + ",".join(q(x) for x in xs) + "]::text[]"


def kunci():
    return str(uuid.uuid4())


def kasus(c, R):
    k = R.kasus

    def tambah(codes, who="owner", branch=CAB_A, untuk="semua"):
        return c.val(who, "public.clinic_cage_add", p_branch_id=q(branch), p_codes=arr(codes), p_peruntukan=q(untuk))

    def kid(code, branch=CAB_A):
        return c.scalar(f"select id from public.clinic_cages where code={q(code)} and branch_id={q(branch)};")

    def pilih(stay, cage, who="staff_a", berbagi="false"):
        return c.jalan(who, f"select public.clinic_cage_assign({q(stay)},{q(cage)},{berbagi});")

    def tolak(who, kode, sql):
        c.tolak_sql(who, kode, sql)

    def ubah(cage, code, aktif="true", who="owner", untuk="semua"):
        return f"select public.clinic_cage_update({q(cage)},{q(code)},{q(untuk)},null,{aktif});"

    def papan(who="staff_a", branch=None):
        return c.call(who, "public.clinic_cage_board", p_branch_id=q(branch))

    def pulang(stay):
        c.sql(f"update public.inpatient_records set discharged_at=now() where id={q(stay)};")

    def catat(stay, taps, who="staff_a", catatan=None, foto=None, para=None, key=None):
        return c.val(who, "public.clinic_inpatient_quick_log", p_stay_id=q(stay), p_taps=arr(taps), p_catatan=q(catatan), p_foto_url=q(foto), p_paramedic_id=q(para), p_request_key=q(key or kunci()))

    @k("K1 daftar kandang: Owner/Admin menambah banyak sekaligus, spasi dirapikan; nomor kembar ditolak tanpa beda huruf; cabang lain boleh nomor sama")
    def _():
        R.ok(tambah(["R1", " VIP   1 "]) == "2")
        R.ok(kid("VIP 1") != "")
        R.ok(tambah(["R2"], who="admin") == "1")
        for codes in (["r1"], ["X1", "x1"], [""], ["A" * 21], []):
            c.err("owner", "KANDANG_", "public.clinic_cage_add", p_branch_id=q(CAB_A), p_codes=arr(codes), p_peruntukan=q("semua"))
        c.err("owner", "KANDANG_INVALID", "public.clinic_cage_add", p_branch_id=q(CAB_A), p_codes=arr(["Z"]), p_peruntukan=q("apa"))
        R.ok(tambah(["R1"], branch=CAB_B) == "1")
        R.ok(c.hitung("clinic_cages") == 4)

    @k("K2 mengatur kandang: dokter, staf, finance, nonaktif, Admin Online, anon ditolak")
    def _():
        tambah(["R1"])
        for who in ("doctor", "staff_a", "finance", "off", "ao"):
            for sql in (f"select public.clinic_cage_add({q(CAB_A)},array['N1'],'semua');", ubah(kid("R1"), "R9")):
                tolak(who, ("KANDANG_IZIN", "ACCESS_DENIED", "ADMIN_ONLINE"), sql)
        tolak("anon", "permission denied", f"select public.clinic_cage_add({q(CAB_A)},array['N1'],'semua');")
        R.ok(c.hitung("clinic_cages") == 1 and kid("R1") != "")

    @k("K3 tabel tidak bisa disentuh langsung; tujuh fungsi hanya untuk pengguna masuk")
    def _():
        for t in ("clinic_cages", "clinic_cage_stays"):
            tolak("owner", "permission denied", f"select * from public.{t};")
        for f in FN:
            R.ok(c.scalar(f"select has_function_privilege('anon','public.{f}','execute')::text||has_function_privilege('authenticated','public.{f}','execute')::text;") == "falsetrue", f)

    @k("K4 pilih kandang: tersimpan, ketuk dua kali tidak menggandakan, pindah menutup yang lama, kosongkan")
    def _():
        tambah(["R1", "R2"])
        s = c.stay("A", tipe="sakit")
        pilih(s, kid("R1")); pilih(s, kid("R1"))
        R.ok(c.hitung("clinic_cage_stays") == 1)
        pilih(s, kid("R2"), who="doctor")
        R.ok(c.scalar("select string_agg(k.code||(x.keluar_at is null)::text, ',' order by k.code) from public.clinic_cage_stays x join public.clinic_cages k on k.id=x.cage_id;") == "R1false,R2true")
        pilih(s, None)
        R.ok(c.hitung("clinic_cage_stays", "keluar_at is null") == 0)

    @k("K5 satu kandang tidak dobel tanpa sengaja: ditolak dengan nama penghuninya, boleh bila dikonfirmasi berbagi")
    def _():
        tambah(["R1"])
        a, b = c.stay("Mochi", tipe="sakit"), c.stay("Kopi", tipe="pet_hotel")
        pilih(a, kid("R1"))
        tolak("staff_a", "sedang ditempati Hewan Mochi", f"select public.clinic_cage_assign({q(b)},{q(kid('R1'))},false);")
        tolak("staff_a", "KANDANG_TERISI", f"select public.clinic_cage_assign({q(b)},{q(kid('R1'))},null);")
        R.ok(c.hitung("clinic_cage_stays") == 1)
        pilih(b, kid("R1"), berbagi="true")
        R.ok(c.scalar(f"select berbagi::text from public.clinic_cage_stays where stay_id={q(b)};") == "true")
        kd = papan()["kandang"]
        R.ok(len(kd) == 1 and [p["pet_name"] for p in kd[0]["penghuni"]] == ["Hewan Mochi", "Hewan Kopi"], kd)

    @k("K6 dua petugas memilih kandang yang sama bersamaan: hanya satu yang berhasil")
    def _():
        tambah(["R1"])
        stays, hasil = [c.stay("P1", tipe="sakit"), c.stay("P2", tipe="sakit")], []

        def kerja(s):
            try:
                c.jalan("staff_a", f"select public.clinic_cage_assign({q(s)},{q(kid('R1'))},false); select pg_sleep(0.6);")
                hasil.append("ok")
            except RuntimeError as e:
                hasil.append("KANDANG_TERISI" if "KANDANG_TERISI" in str(e) else str(e)[:200])
        ts = [threading.Thread(target=kerja, args=(s,)) for s in stays]
        [t.start() for t in ts]; [t.join() for t in ts]
        R.ok(sorted(hasil) == ["KANDANG_TERISI", "ok"], hasil)

    @k("K7 penolakan: cabang lain, pasien sudah pulang, kandang nonaktif, tanpa modul klinik")
    def _():
        tambah(["R1", "R2"]); tambah(["B1"], branch=CAB_B)
        c.jalan("owner", ubah(kid("R2"), "R2", "false"))
        a, b, z = c.stay("A", tipe="sakit"), c.stay("B", branch=CAB_B, tipe="sakit"), c.stay("Z", tipe="sakit", pulang=(1, "08:00"))
        for who, kode, s, kd in (("staff_a", "ACCESS_DENIED", b, kid("B1", CAB_B)), ("staff_a", "KANDANG_INVALID", a, kid("B1", CAB_B)), ("staff_a", "KANDANG_PULANG", z, kid("R1")),
                                 ("staff_a", "KANDANG_NONAKTIF", a, kid("R2")), ("finance", "ACCESS_DENIED", a, kid("R1")), ("ao", "ADMIN_ONLINE", a, kid("R1")), ("off", "ACCESS_DENIED", a, kid("R1"))):
            tolak(who, kode, f"select public.clinic_cage_assign({q(s)},{q(kd)},false);")
        R.ok(c.hitung("clinic_cage_stays") == 0)

    @k("K8 pasien pulang: kandang otomatis kosong, riwayat tetap, bisa dipakai pasien berikutnya; pasien tanpa kandang tetap bisa pulang")
    def _():
        tambah(["R1"])
        a, b, t = c.stay("A", tipe="sakit"), c.stay("B", tipe="sakit"), c.stay("T", tipe="sakit")
        pilih(a, kid("R1"))
        c.sql("alter table public.inpatient_records disable trigger protect_inpatient_care_staff;")
        pulang(a); pulang(t)
        R.ok(c.hitung("clinic_cage_stays", "keluar_at is not null") == 1)
        pilih(b, kid("R1"))
        R.ok(c.hitung("clinic_cage_stays") == 2 and c.scalar("select bool_or(berbagi)::text from public.clinic_cage_stays;") == "false")

    @k("K9 papan: hanya cabang yang boleh diakses; pasien tanpa kandang (termasuk yang sudah menginap sebelum fitur ini) tetap terlihat; tanpa nomor HP")
    def _():
        tambah(["R1", "R2"]); tambah(["B1"], branch=CAB_B)
        a, b = c.stay("A", tipe="sakit"), c.stay("B", tipe="pet_hotel")
        c.stay("L", branch=CAB_B, tipe="sakit")
        pilih(a, kid("R1"))
        p = papan()
        R.ok([x["code"] for x in p["kandang"]] == ["R1", "R2"] and [x["stay_id"] for x in p["tanpa_kandang"]] == [b], p)
        R.ok(ph.PONSEL_PEMILIK not in str(p))
        R.ok(len(papan("owner")["kandang"]) == 3)
        c.err("staff_a", "ACCESS_DENIED", "public.clinic_cage_board", p_branch_id=q(CAB_B))
        c.err("ao", "ADMIN_ONLINE", "public.clinic_cage_board", p_branch_id="null")

    @k("K10 ubah & nonaktifkan: kandang terisi tidak bisa dinonaktifkan; nomor kembar ditolak; aktif lagi")
    def _():
        tambah(["R1", "R2"])
        s = c.stay("A", tipe="sakit"); pilih(s, kid("R1"))
        tolak("owner", "KANDANG_TERISI", ubah(kid("R1"), "R1", "false"))
        tolak("owner", "KANDANG_KEMBAR", ubah(kid("R1"), "r2"))
        c.jalan("owner", ubah(kid("R1"), "ICU 1"))
        R.ok(kid("ICU 1") != "")
        r2 = kid("R2")
        c.jalan("owner", ubah(r2, "R2", "false")); c.jalan("owner", ubah(r2, "R2", "true"))
        R.ok(c.scalar(f"select is_active::text||isempty(tidak_dipakai)::text from public.clinic_cages where id={q(r2)};") == "truetrue")

    @k("K11 keterisian: per hari-kandang, hewan berbagi dihitung satu kandang, kandang nonaktif keluar dari penyebut, hari depan tidak dihitung")
    def _():
        tambah(["R1", "R2", "R3", "R4"]); tambah(["B1"], branch=CAB_B)
        H = ph.tgl
        c.sql(f"update public.clinic_cages set aktif_sejak='{H(-3)}'; update public.clinic_cages set tidak_dipakai=datemultirange(daterange('{H(-1)}',null)), is_active=false where code='R4';")
        a, b, d = c.stay("A", tipe="sakit"), c.stay("B", tipe="sakit"), c.stay("D", tipe="sakit")
        pilih(a, kid("R1")); pilih(b, kid("R1"), berbagi="true"); pilih(d, kid("R2"))
        c.sql(f"update public.clinic_cage_stays set masuk_at={ph.ts(2)}; update public.clinic_cage_stays set keluar_at={ph.ts(1, '09:00')} where stay_id={q(d)};")
        o = c.call("staff_a", "public.clinic_cage_occupancy", p_dari=q(H(-4)), p_sampai=q(H(3)), p_branch_id="null")
        R.ok([(x["tanggal"], x["tersedia"], x["terisi"]) for x in o["per_hari"]] == [(H(-3), 4, 0), (H(-2), 4, 2), (H(-1), 3, 2), (H(0), 3, 1)], o)
        R.ok([(x["tersedia"], x["terisi"]) for x in o["per_cabang"]] == [(14, 5)], o)
        R.ok(len(c.call("owner", "public.clinic_cage_occupancy", p_dari=q(H(-4)), p_sampai=q(H(0)), p_branch_id="null")["per_cabang"]) == 2)
        for d1, d2 in ((H(0), H(-1)), (H(-100), H(0))):
            c.err("owner", "KANDANG_RENTANG", "public.clinic_cage_occupancy", p_dari=q(d1), p_sampai=q(d2), p_branch_id="null")
        c.err("staff_a", "ACCESS_DENIED", "public.clinic_cage_occupancy", p_dari=q(H(-1)), p_sampai=q(H(0)), p_branch_id=q(CAB_B))

    @k("L1 catat cepat: satu simpan = satu baris pemantauan dengan nilai yang dibaca papan tren; bukan visit dokter; tagihan & resep tidak berubah")
    def _():
        s = c.stay("A", tipe="sakit")
        catat(s, ["obat", "makan_sisa", "bab_cair", "pipis", "minum", "muntah"], catatan=" sedikit lemas ", para=ph.EMP_PARA)
        R.ok(c.scalar("select concat_ws('|',log_kind,condition_note,tindakan,keterangan,makan,minum,bab,pipis,paramedic_name,created_by,array_to_string(catat_cepat,',')) from public.inpatient_daily_logs;")
             == f"monitoring|Makan sisa · Minum · Obat diberikan · BAB cair · Pipis · Muntah|Obat diberikan|sedikit lemas|sebagian|normal|cair|normal|Paramedis Uji A|{V['staff_a']}|makan_sisa,minum,obat,bab_cair,pipis,muntah")
        R.ok(c.scalar(f"select (log_date='{ph.HARI}')::text||(visit_doctor_id is null)::text from public.inpatient_daily_logs;") == "truetrue")
        R.ok(c.hitung("prescription_items") == 0 and c.hitung("invoices") == 0)

    @k("L2 catat cepat ditolak: kosong, tombol tak dikenal, dua pilihan bertentangan, pet hotel, sudah pulang, cabang lain, petugas bukan paramedis")
    def _():
        s, h, z, b = c.stay("A", tipe="sakit"), c.stay("H", tipe="pet_hotel"), c.stay("Z", tipe="sakit", pulang=(1, "08:00")), c.stay("B", branch=CAB_B, tipe="sakit")
        for kode, st, taps, para in (("CATAT_CEPAT_KOSONG", s, [], None), ("CATAT_CEPAT_INVALID", s, ["pipis", "ngawur"], None), ("CATAT_CEPAT_INVALID", s, ["makan_habis", "makan_tidak"], None),
                                     ("CATAT_CEPAT_INVALID", s, ["aktif", "lemas"], None), ("CATAT_CEPAT_TIPE", h, ["pipis"], None), ("KANDANG_PULANG", z, ["pipis"], None), ("ACCESS_DENIED", b, ["pipis"], None),
                                     ("CARE_INVALID", s, ["pipis"], ph.EMP_DOC)):
            c.err("staff_a", kode, "public.clinic_inpatient_quick_log", p_stay_id=q(st), p_taps=arr(taps), p_catatan="null", p_foto_url="null", p_paramedic_id=q(para), p_request_key=q(kunci()))
        c.err("finance", "ACCESS_DENIED", "public.clinic_inpatient_quick_log", p_stay_id=q(s), p_taps=arr(["pipis"]), p_catatan="null", p_foto_url="null", p_paramedic_id="null", p_request_key=q(kunci()))
        R.ok(c.hitung("inpatient_daily_logs") == 0)

    @k("L3 simpan terkirim dua kali tidak menggandakan; kunci sama isi beda ditolak; hanya catatan atau hanya foto boleh")
    def _():
        s, key = c.stay("A", tipe="sakit"), kunci()
        R.ok(catat(s, ["pipis"], key=key) == catat(s, ["pipis"], key=key))
        c.err("staff_a", "IDEMPOTENCY_CONFLICT", "public.clinic_inpatient_quick_log", p_stay_id=q(s), p_taps=arr(["muntah"]), p_catatan="null", p_foto_url="null", p_paramedic_id="null", p_request_key=q(key))
        catat(s, [], catatan="tidur saja"); catat(s, [], foto="https://x/y.jpg")
        R.ok(c.scalar("select string_agg(condition_note, ',' order by condition_note) from public.inpatient_daily_logs;") == "Catatan pemantauan,Foto pemantauan,Pipis")
        R.ok(c.hitung("inpatient_daily_logs", "catat_cepat is null") == 0)

    @k("L4 catatan makan: tersimpan, dikosongkan, batas panjang, cabang lain dan pasien pulang ditolak")
    def _():
        s, b, z = c.stay("A", tipe="sakit"), c.stay("B", branch=CAB_B, tipe="sakit"), c.stay("Z", tipe="sakit", pulang=(1, "08:00"))
        c.jalan("staff_a", f"select public.clinic_inpatient_feeding_note({q(s)}, ' Wet food 3x sehari ');")
        R.ok(c.scalar(f"select catatan_makan from public.inpatient_records where id={q(s)};") == "Wet food 3x sehari")
        c.jalan("staff_a", f"select public.clinic_inpatient_feeding_note({q(s)}, '  ');")
        R.ok(c.scalar(f"select (catatan_makan is null)::text from public.inpatient_records where id={q(s)};") == "true")
        for kode, st, t in (("CATAT_CEPAT_INVALID", s, "x" * 501), ("ACCESS_DENIED", b, "x"), ("KANDANG_PULANG", z, "x")):
            tolak("staff_a", kode, f"select public.clinic_inpatient_feeding_note({q(st)}, {q(t)});")


MUTAN = {
    "berbagi_diabaikan": ("if v_isi is not null and p_berbagi is not true then", "if false then"),
    "kandang_tanpa_kunci": ("select * into k from public.clinic_cages where id = p_cage_id for update;\n    if not found or k.branch_id", "select * into k from public.clinic_cages where id = p_cage_id;\n    if not found or k.branch_id"),
    "cabang_kandang": ("if not found or k.branch_id is distinct from r.branch_id then", "if not found then"),
    "nonaktif_boleh": ("if not k.is_active then", "if false then"),
    "pulang_tidak_lepas": ("where stay_id = new.id and keluar_at is null;", "where false;"),
    "siapa_saja_atur": ("role in ('OWNER', 'ADMIN', 'ADMIN_UMUM')", "true"),
    "papan_semua_cabang": ("(p_branch_id is null or b.id = p_branch_id) and public.user_can_access_branch(b.id)", "(p_branch_id is null or b.id = p_branch_id)"),
    "penyebut_nonaktif": ("and not (k.tidak_dipakai @> h.tgl)", ""),
    "hari_depan": ("least(p_sampai, clinic_private.pet_hotel_wib(now()))", "p_sampai"),
    "tombol_bertentangan": ("and count(grup) = count(distinct grup)", ""),
    "pet_hotel_dobel": ("if r.stay_type = 'pet_hotel' then", "if false then"),
    "nonaktif_saat_terisi": ("if k.is_active and not p_active then\n    v_isi", "if false then\n    v_isi"),
}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pg-bin", default=os.environ.get("KAMO_PG_BIN", "/usr/lib/postgresql/16/bin"))
    ap.add_argument("--baseline", action="store_true")
    ap.add_argument("--mutants", action="store_true")
    ap.add_argument("--attach", default="")
    a = ap.parse_args()
    asli = MIGRASI.read_text()
    with (mk.Attached(a.pg_bin, a.attach) if a.attach else mk.DB(a.pg_bin)) as pg:
        if not a.attach:
            ph.build_chain(pg)
            pg.sql("create database tpl_base template postgres;")
        ph.HARI = pg.sql_db("tpl_base", "select (now() at time zone 'Asia/Jakarta')::date::text;")

        def jalan(teks, nama):
            ph.nuevo(pg, f"{nama}_tpl", teks)
            c, R = ph.Ctx(pg, nama), ph.Rek()
            c.tpl, R.ctx = f"{nama}_tpl", c
            kasus(c, R)
            pg.sql(f"drop database if exists {nama} with (force);")
            pg.sql(f"drop database if exists {nama}_tpl with (force);")
            return R

        if a.mutants:
            for nama, (lama, baru) in MUTAN.items():
                assert asli.count(lama) == 1, f"jangkar mutan {nama} muncul {asli.count(lama)}x"
                gagal = [h[0][:4].strip() for h in jalan(asli.replace(lama, baru), "km").hasil if not h[1]]
                print("MATI " if gagal else "HIDUP!", nama, gagal, flush=True)
                assert gagal, nama
            return
        R = jalan(None if a.baseline else asli, "kg")
        for n, ok, rinci in R.hasil:
            print(("PASS " if ok else "FAIL ") + n + ("" if ok or a.baseline else f" [{rinci}]"), flush=True)
        gagal = [h for h in R.hasil if not h[1]]
        assert len(gagal) == (len(R.hasil) if a.baseline else 0), f"{len(gagal)} gagal"
        print(f"{'RED' if a.baseline else 'GREEN'}: {len(R.hasil)} kasus, {R.asersi} asersi", flush=True)


if __name__ == "__main__":
    main()
