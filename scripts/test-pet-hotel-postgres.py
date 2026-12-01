#!/usr/bin/env python3
"""Uji migrasi 20261223200000 (Pet Hotel: jadwal feeding, catat visit, foto/video, eskalasi, laporan) di PostgreSQL 17 sungguhan, data fiktif.

Dasar: skema penuh repo (semua migrasi KECUALI migrasi ini) diputar dari nol; tiap bagian uji memakai klon database sendiri.
Mode:
  (default)    GREEN  - semua kasus harus lulus
  --baseline   RED    - tanpa migrasi; kasus yang bergantung padanya harus GAGAL
  --mutants    kloning database per mutan (>= 25); tiap mutan harus gagal di >= 1 kasus, kontrol 0 gagal
  --only a,b   (dengan --mutants) hanya mutan itu
  --sections x,y  hanya bagian itu
  --attach DIR pakai klaster dev yang sudah punya database tpl_base
  --json FILE  tulis hasil
Jalankan: flock /opt/data/kamo-heavy-test.lock python3 -I scripts/test-pet-hotel-postgres.py --pg-bin /opt/data/kamo-pg-harness/bin
Tidak pernah terhubung ke Production: klaster lokal sekali pakai, socket unix, dibuang di akhir.
"""
import argparse
import importlib.util
import json
import os
import sys
import uuid
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

_spec = importlib.util.spec_from_file_location("mk", ROOT / "scripts/test-marketing-follow-up-postgres.py")
mk = importlib.util.module_from_spec(_spec)
sys.modules["mk"] = mk
_spec.loader.exec_module(mk)
hris = mk.hris

MIGRATIONS = ROOT / "supabase/migrations"
MIGRASI = MIGRATIONS / "20261223200000_pet_hotel.sql"
CAB_A, CAB_B = mk.CAB_A, mk.CAB_B
q = mk.q
V = {}
for n, k in enumerate(["owner", "admin", "doctor", "staff_a", "staff_b", "finance", "ao", "off", "staff_nomod"], 31):
    V[k] = f"10000000-0000-4000-8000-0000000000{n:02d}"
EMP_PARA, EMP_PARA_B, EMP_DOC, EMP_OFF = ("e2000000-0000-4000-8000-00000000000%d" % i for i in (1, 2, 3, 4))
HARI = None
PONSEL_PEMILIK = "081299990001"
JAM3 = ["08:00", "13:00", "18:00"]


def tgl(n):
    from datetime import date, timedelta
    return (date.fromisoformat(HARI) + timedelta(days=n)).isoformat()


def ts(n, jam="07:00"):
    """n hari SEBELUM HARI pada jam WIB (SQL)."""
    return f"(((date '{HARI}' - {n})::timestamp + time '{jam}') at time zone 'Asia/Jakarta')"


def J(obj):
    return q(json.dumps(obj)) + "::jsonb"


# 20261123084004 butuh 18 akun beban yang hanya ada di hosted; migrasi perbaikan data gagal-tertutup di basis kosong (sama dengan pelari lain).
SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008',"
        "'740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;")
DATA_FIX_KEYS = ("koreksi_saldo_awal_fb", "ralat_saldo_awal", "sambung_jurnal_pengeluaran", "saldo_awal_kas_toko_ke_cabang")


def build_chain(pg):
    pg.sql(hris.PLATFORM)
    pg.sql(hris.PERAN)
    lain = [f for f in sorted(MIGRATIONS.glob("*.sql")) if f.name != MIGRASI.name]
    for berkas in lain:
        if berkas.name in hris.SEBELUM:
            pg.sql(hris.SEBELUM[berkas.name])
        if "kategori_pengeluaran_rinci" in berkas.name:
            pg.sql(SEED)
        try:
            pg.sql("begin;\n" + berkas.read_text() + "\ncommit;")
        except RuntimeError as error:
            if any(k in berkas.name for k in DATA_FIX_KEYS):
                continue
            raise AssertionError(f"Migrasi {berkas.name} gagal di klaster bersih:\n{str(error)[:2000]}") from None
    print(f"PASS A: {len(lain)} migrasi repo (tanpa migrasi ini) berjalan dari nol", flush=True)


def fixture_dasar():
    return f"""
insert into auth.users(id) values {",".join(f"('{u}')" for u in V.values())} on conflict do nothing;
insert into public.profiles(id, role, is_active, full_name) values
  ('{V['owner']}','OWNER',true,'Uji Owner'), ('{V['admin']}','ADMIN',true,'Uji Admin'), ('{V['doctor']}','DOCTOR',true,'Uji Dokter'),
  ('{V['staff_a']}','STAFF',true,'Uji Staf A'), ('{V['staff_b']}','STAFF',true,'Uji Staf B'), ('{V['finance']}','FINANCE',true,'Uji Finance'),
  ('{V['ao']}','ADMIN_ONLINE',true,'Uji Admin Online'), ('{V['off']}','STAFF',false,'Uji Nonaktif'), ('{V['staff_nomod']}','STAFF',true,'Uji Staf Tanpa Modul')
  on conflict (id) do update set role=excluded.role, is_active=excluded.is_active, full_name=excluded.full_name;
insert into public.branches(id, code, name, type, is_active) values
  ('{CAB_A}','PH-A','Cabang Uji A','KLINIK',true), ('{CAB_B}','PH-B','Cabang Uji B','KLINIK',true) on conflict do nothing;
insert into public.user_branches(user_id, branch_id) values ('{V['doctor']}','{CAB_A}'), ('{V['staff_a']}','{CAB_A}'), ('{V['staff_b']}','{CAB_B}'),
  ('{V['ao']}','{CAB_A}'), ('{V['off']}','{CAB_A}'), ('{V['staff_nomod']}','{CAB_A}') on conflict do nothing;
insert into public.employees(id,nama,jabatan,status,branch_id) values
  ('{EMP_PARA}','Paramedis Uji A','Paramedis','Aktif','{CAB_A}'), ('{EMP_PARA_B}','Paramedis Uji B','Paramedis','Aktif','{CAB_B}'),
  ('{EMP_DOC}','drh. Uji','Dokter Hewan','Aktif','{CAB_A}'), ('{EMP_OFF}','Paramedis Nonaktif','Paramedis','Nonaktif','{CAB_A}') on conflict do nothing;
"""


# ───────────── perekam kasus ─────────────
class Rek:
    def __init__(self):
        self.hasil = []
        self.asersi = 0
        self.ctx = None

    def kasus(self, nama):
        def dekor(fn):
            try:
                if self.ctx is not None:
                    self.ctx.fresh()      # tiap kasus memakai klon bersih (migrasi + fixture), tanpa sisa dari kasus lain
                fn()
                self.hasil.append((nama, True, ""))
            except Exception as e:  # noqa: BLE001
                import traceback
                self.hasil.append((nama, False, (str(e)[:300] + " @ " + " | ".join(traceback.format_exc().splitlines()[-4:-1]))[:700]))
            return fn
        return dekor

    def ok(self, cond, pesan=""):
        self.asersi += 1
        assert cond, pesan


class Ctx:
    """Satu klon database + data fiktif."""

    def __init__(self, pg, db):
        self.pg, self.db = pg, db
        self.n = {"c": 0, "v": 0}

    def sql(self, s):
        return self.pg.sql_db(self.db, s)

    def fresh(self):
        self.pg.sql(f"drop database if exists {self.db} with (force);")
        self.pg.sql(f"create database {self.db} template {self.tpl};")

    def sesi(self, who):
        return "set local role anon; " if who == "anon" else mk.sesi(V[who])

    def jalan(self, who, perintah):
        return self.sql(f"begin; {self.sesi(who)} {perintah} commit;")

    def val(self, who, fn, **kw):
        args = ", ".join(f"{k} => {v}" for k, v in kw.items())
        return self.sql(f"begin; {self.sesi(who)} select {fn}({args})::text; commit;").splitlines()[-1]

    def call(self, who, fn, **kw):
        return json.loads(self.val(who, fn, **kw))

    def err(self, who, kode, fn, **kw):
        args = ", ".join(f"{k} => {v}" for k, v in kw.items())
        try:
            self.sql(f"begin; {self.sesi(who)} select {fn}({args})::text; commit;")
        except RuntimeError as e:
            assert kode in str(e), (kode, str(e)[:500])
            return
        raise AssertionError(f"seharusnya ditolak ({kode}): {fn}")

    def admin(self, sql):
        """Superuser tanpa pemicu (menyiapkan data yang di produksi dibuat aplikasi lain, mis. catatan harian ranap, pulang)."""
        return self.sql(f"begin; set local session_replication_role = replica; {sql} commit;")

    def tolak_sql(self, who, kode, sql):
        kodes = (kode,) if isinstance(kode, str) else tuple(kode)
        try:
            self.sql(f"begin; {self.sesi(who) if who else ''} {sql} commit;")
        except RuntimeError as e:
            assert any(k in str(e) for k in kodes), (kodes, str(e)[:500])
            return
        raise AssertionError(f"seharusnya ditolak ({kode}): {sql[:100]}")

    def scalar(self, s):
        out = self.sql(s)
        return out.splitlines()[-1] if out else ""

    # --- data
    def stay(self, key, branch=CAB_A, tipe="pet_hotel", masuk_hari=2, jam="07:00", pulang=None, kondisi="stabil", telepon=None):
        """Rawat inap fiktif (disisipkan sebagai superuser, pemicu dimatikan). pulang = (hari_lalu, jam) atau None."""
        self.n["c"] += 1
        i = self.n["c"]
        cid, pid, vid, sid = (f"{p}1000000-0000-4000-8000-{i:012d}" for p in ("c", "d", "e", "f"))
        pul = f"{ts(pulang[0], pulang[1])}" if pulang else "null"
        self.sql(f"""begin; set local session_replication_role = replica;
          insert into public.customers(id,name,phone,total_spending) values ('{cid}','Pemilik {key}',{q(telepon or PONSEL_PEMILIK)},0);
          insert into public.pets(id,customer_id,name,species,status) values ('{pid}','{cid}','Hewan {key}','Kucing','Aktif');
          insert into public.visits(id,branch_id,customer_id,pet_id,status,created_at,poli) values ('{vid}',{q(branch)},'{cid}','{pid}','Pembayaran',{ts(masuk_hari, jam)},'Poli Umum');
          insert into public.inpatient_records(id,branch_id,visit_id,condition_status,admitted_at,discharged_at,stay_type,doctor_name)
            values ('{sid}',{q(branch)},'{vid}',{q(kondisi)},{ts(masuk_hari, jam)},{pul},{q(tipe)},'drh. Uji'); commit;""")
        return sid

    def rencana(self, **over):
        p = {"makanan_dari": "klinik", "merek": "Royal Canin", "porsi": "1 cup", "feeding_jam": JAM3, "obat_rutin": None,
             "barang_titipan": [{"nama": "Bantal", "jumlah": "1", "catatan": "kotak biru"}], "kontak_darurat_nama": "Budi", "kontak_darurat_hp": "081300000001",
             "perilaku": "pemalu", "alergi": None, "rencana_keluar": tgl(3)}
        p.update(over)
        return p

    def checkin(self, who, stay, plan=None, k=None, alasan=None):
        return self.val(who, "public.pet_hotel_checkin_save", p_stay_id=q(stay), p_plan=J(plan if plan is not None else self.rencana()), p_alasan=q(alasan), p_request_key=q(k or str(uuid.uuid4())))

    def siap(self, key="S", who="staff_a", **kw):
        s = self.stay(key, **kw)
        self.checkin(who, s)
        return s

    def sesi_kw(self, stay, hari=None, slot=None, sesi=None, media=None, k=None):
        d = {"kondisi": "baik", "makan_habis": "habis", "minum": "normal", "bab": "normal", "bak": "normal", "porsi": "1 cup", "paramedic_id": EMP_PARA, "catatan": "makan lahap"}
        d.update(sesi or {})
        return dict(p_stay_id=q(stay), p_tanggal=q(hari or HARI), p_slot=q(slot) + "::smallint" if slot is not None else "null::smallint", p_session=J(d),
                    p_media=J(media if media is not None else []), p_request_key=q(k or str(uuid.uuid4())))

    def catat(self, who, stay, **kw):
        return self.val(who, "public.pet_hotel_session_save", **self.sesi_kw(stay, **kw))

    def catat_err(self, who, kode, stay, **kw):
        return self.err(who, kode, "public.pet_hotel_session_save", **self.sesi_kw(stay, **kw))

    def path(self, stay, ext="jpg", cabang=CAB_A):
        return f"{cabang}/{stay}/{uuid.uuid4()}.{ext}"

    def objek(self, path, owner="staff_a"):
        self.sql(f"insert into storage.objects(bucket_id,name,owner,owner_id) values ('pet-hotel-media',{q(path)},'{V[owner]}','{V[owner]}');")

    def media(self, stay, n=1, ext="jpg", tipe="foto", mime="image/jpeg", size=200000, owner="staff_a", cabang=CAB_A):
        out = []
        for _ in range(n):
            p = self.path(stay, ext, cabang)
            self.objek(p, owner)
            out.append({"path": p, "type": tipe, "mime": mime, "size": size})
        return out

    def board(self, who="staff_a", asof=None, tanggal=None, branch=None):
        return self.call(who, "public.pet_hotel_board", p_branch=q(branch), p_tanggal=q(tanggal or HARI), p_asof=q(asof) + "::timestamptz" if asof else "now()")

    def detail(self, who, stay, asof=None):
        return self.call(who, "public.pet_hotel_stay_detail", p_stay_id=q(stay), p_asof=q(asof) + "::timestamptz" if asof else "now()")

    def hitung(self, tabel, where="true"):
        return int(self.scalar(f"select count(*) from public.{tabel} where {where};"))


FUNGSI = {
    "checkin_save": "public.pet_hotel_checkin_save(uuid,jsonb,text,text)", "session_save": "public.pet_hotel_session_save(uuid,date,smallint,jsonb,jsonb,text)",
    "session_edit": "public.pet_hotel_session_edit(uuid,jsonb,text,text)", "media_add": "public.pet_hotel_media_add(uuid,jsonb)",
    "media_hide": "public.pet_hotel_media_hide(uuid,text)", "share_record": "public.pet_hotel_share_record(uuid,uuid[],integer,text)",
    "escalate": "public.pet_hotel_escalate(uuid,text,text)", "board": "public.pet_hotel_board(uuid,date,timestamptz)",
    "stay_detail": "public.pet_hotel_stay_detail(uuid,timestamptz)", "report": "public.pet_hotel_report(date,date,uuid,timestamptz)",
    "berkas_baca": "public.pet_hotel_berkas_boleh_baca(text,text)", "berkas_tulis": "public.pet_hotel_berkas_boleh_tulis(text)", "berkas_hapus": "public.pet_hotel_berkas_boleh_hapus(text,text)",
}
TABEL = ["pet_hotel_plan", "pet_hotel_session", "pet_hotel_media", "pet_hotel_edits", "pet_hotel_share", "pet_hotel_escalation"]


# ───────────── bagian 1: skema & ACL ─────────────
def sec_skema(c, R):
    k = R.kasus

    @k("S1 enam tabel: RLS aktif, klien (authenticated/anon/service_role) tanpa hak apa pun")
    def _():
        for t in TABEL:
            R.ok(c.scalar(f"select relrowsecurity::text from pg_class where oid='public.{t}'::regclass;") == "true", t)
            for peran in ("authenticated", "anon", "service_role"):
                for h in ("select", "insert", "update", "delete"):
                    R.ok(c.scalar(f"select has_table_privilege('{peran}','public.{t}','{h}')::text;") == "false", (t, peran, h))

    @k("S2 tiga belas fungsi publik: SECURITY DEFINER + search_path kosong + hanya authenticated bisa menjalankan")
    def _():
        for nama, sig in FUNGSI.items():
            R.ok(c.scalar(f"select has_function_privilege('anon','{sig}','execute')::text||'|'||has_function_privilege('service_role','{sig}','execute')::text||'|'||has_function_privilege('authenticated','{sig}','execute')::text;") == "false|false|true", nama)
            R.ok(c.scalar(f"select (p.prosecdef and p.proconfig @> array['search_path=\"\"'])::text from pg_proc p where p.oid='{sig}'::regprocedure;") == "true", nama)
        R.ok(c.scalar("select count(*) from pg_proc where pronamespace='public'::regnamespace and proname like 'pet\\_hotel\\_%';") == "13")

    @k("S3 pembantu clinic_private tidak bisa dijalankan klien")
    def _():
        for fn in ("clinic_private.pet_hotel_actor(boolean)", "clinic_private.pet_hotel_stay(uuid,text)", "clinic_private.pet_hotel_slots(uuid,date,date)",
                   "clinic_private.pet_hotel_objek_ada(text)", "clinic_private.pet_hotel_cfg()"):
            R.ok(c.scalar(f"select has_function_privilege('authenticated','{fn}','execute')::text;") == "false", fn)

    @k("S4 bucket privat + batas ukuran/jenis + kebijakan storage + registri log aktivitas")
    def _():
        R.ok(c.scalar("select public::text from storage.buckets where id='pet-hotel-media';") == "false")
        R.ok(c.scalar("select count(*) from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'pet_hotel_media_%';") == "3")
        R.ok(c.scalar("select count(*) from public.activity_log_sources where entity like 'pet\\_hotel\\_%' and metadata_only;") == "3")
        for t in ("pet_hotel_plan", "pet_hotel_session", "pet_hotel_media"):
            R.ok(c.scalar(f"select count(*) from pg_trigger where tgrelid='public.{t}'::regclass and tgname like 'a01_activity_%';") == "2", t)

    @k("S5 anon tidak boleh menjalankan fungsi baca/tulis apa pun")
    def _():
        s = c.stay("anon")
        for fn in ("public.pet_hotel_board()", f"public.pet_hotel_stay_detail('{s}')"):
            try:
                c.jalan("anon", f"select {fn};")
            except RuntimeError as e:
                R.ok("permission denied" in str(e), str(e)[:200])
            else:
                raise AssertionError("anon boleh " + fn)


# ───────────── bagian 2: check-in ─────────────
def sec_checkin(c, R):
    k = R.kasus

    @k("C1 check-in pertama: rencana tersimpan, jam urut, barang titipan dirapikan")
    def _():
        s = c.stay("C1")
        kk = str(uuid.uuid4())
        pid = c.checkin("staff_a", s, c.rencana(feeding_jam=["18:00", "08:00", "13:00"], barang_titipan=[{"nama": " Mainan ", "jumlah": "", "catatan": "bola"}]), k=kk)
        R.ok(len(pid) == 36)
        row = json.loads(c.scalar(f"select to_jsonb(p)::text from public.pet_hotel_plan p where stay_id='{s}';"))
        R.ok(row["feeding_jam"] == JAM3, row["feeding_jam"])
        R.ok(row["makanan_dari"] == "klinik" and row["merek"] == "Royal Canin" and row["revision"] == 1)
        R.ok(row["barang_titipan"] == [{"nama": "Mainan", "jumlah": None, "catatan": "bola"}], row["barang_titipan"])
        R.ok(row["branch_id"] == CAB_A and row["created_by"] == V["staff_a"])
        R.ok(row["rencana_keluar"] == tgl(3))

    @k("C2 validasi isian: makanan, tanggal, jam, hp, barang, rencana keluar")
    def _():
        s = c.stay("C2")
        for ubah, kode in [({"makanan_dari": "tetangga"}, "makanan"), ({"makanan_dari": None}, "makanan"), ({"tgl_masuk": "bukan"}, "tanggal masuk"),
                           ({"tgl_masuk": tgl(30)}, "tanggal masuk"), ({"rencana_keluar": "x"}, "rencana keluar"), ({"rencana_keluar": tgl(-5)}, "rencana keluar"),
                           ({"feeding_jam": ["8:00"]}, "jam feeding"), ({"feeding_jam": ["25:00"]}, "jam feeding"), ({"feeding_jam": ["08:00", "08:00"]}, "kembar"),
                           ({"feeding_jam": ["01:00", "02:00", "03:00", "04:00", "05:00", "06:00", "07:00"]}, "jam feeding"),
                           ({"kontak_darurat_hp": "abc"}, "kontak darurat"), ({"barang_titipan": "x"}, "barang titipan"), ({"barang_titipan": [{"jumlah": "1"}]}, "barang titipan"),
                           ({"barang_titipan": [{"nama": "a"}] * 31}, "barang titipan")]:
            c.err("staff_a", "PET_HOTEL_INVALID", "public.pet_hotel_checkin_save", p_stay_id=q(s), p_plan=J(c.rencana(**ubah)), p_alasan="null", p_request_key=q(str(uuid.uuid4())))
        R.ok(c.hitung("pet_hotel_plan", f"stay_id='{s}'") == 0)
        c.err("staff_a", "PET_HOTEL_INVALID", "public.pet_hotel_checkin_save", p_stay_id=q(s), p_plan="'[1]'::jsonb", p_alasan="null", p_request_key=q("abc"))
        c.err("staff_a", "PET_HOTEL_INVALID", "public.pet_hotel_checkin_save", p_stay_id=q(s), p_plan=J(c.rencana()), p_alasan="null", p_request_key=q("pendek"))

    @k("C3 jam feeding kosong dibolehkan (tanpa jadwal), plan tetap tersimpan")
    def _():
        s = c.stay("C3")
        c.checkin("staff_a", s, c.rencana(feeding_jam=[]))
        R.ok(c.scalar(f"select cardinality(feeding_jam) from public.pet_hotel_plan where stay_id='{s}';") == "0")
        R.ok(c.board()["tamu"][0]["slots"] == [])

    @k("C4 kunci anti-dobel: ulang = satu rencana; isi beda dengan kunci sama = IDEMPOTENCY_CONFLICT")
    def _():
        s = c.stay("C4")
        kk = str(uuid.uuid4())
        a = c.checkin("staff_a", s, k=kk)
        b = c.checkin("staff_a", s, k=kk)
        R.ok(a == b)
        R.ok(c.hitung("pet_hotel_plan", f"stay_id='{s}'") == 1 and c.hitung("pet_hotel_edits") == 0)
        c.err("staff_a", "IDEMPOTENCY_CONFLICT", "public.pet_hotel_checkin_save", p_stay_id=q(s), p_plan=J(c.rencana(porsi="2 cup")), p_alasan=q("ganti"), p_request_key=q(kk))

    @k("C5 ubah rencana: alasan wajib, snapshot sebelum diubah, revisi naik, kunci kedua dipakai ulang = konflik")
    def _():
        s = c.siap("C5")
        k2 = str(uuid.uuid4())
        c.err("staff_a", "PET_HOTEL_ALASAN", "public.pet_hotel_checkin_save", p_stay_id=q(s), p_plan=J(c.rencana(porsi="2 cup")), p_alasan="null", p_request_key=q(k2))
        c.err("staff_a", "PET_HOTEL_ALASAN", "public.pet_hotel_checkin_save", p_stay_id=q(s), p_plan=J(c.rencana(porsi="2 cup")), p_alasan=q("a"), p_request_key=q(k2))
        R.ok(c.scalar(f"select porsi from public.pet_hotel_plan where stay_id='{s}';") == "1 cup")
        c.checkin("staff_a", s, c.rencana(porsi="2 cup", feeding_jam=["09:00", "19:00"]), k=k2, alasan="pemilik minta ganti porsi")
        R.ok(c.scalar(f"select porsi||'|'||revision||'|'||cardinality(feeding_jam) from public.pet_hotel_plan where stay_id='{s}';") == "2 cup|2|2")
        before = json.loads(c.scalar(f"select before::text from public.pet_hotel_edits where stay_id='{s}';"))
        R.ok(before["porsi"] == "1 cup" and before["feeding_jam"] == JAM3 and before["revision"] == 1, before)
        R.ok(c.scalar(f"select alasan||'|'||edited_by from public.pet_hotel_edits where stay_id='{s}';") == f"pemilik minta ganti porsi|{V['staff_a']}")
        again = c.checkin("staff_a", s, c.rencana(porsi="2 cup", feeding_jam=["09:00", "19:00"]), k=k2, alasan="pemilik minta ganti porsi")
        R.ok(c.hitung("pet_hotel_edits", f"stay_id='{s}'") == 1 and len(again) == 36)
        c.err("staff_a", "IDEMPOTENCY_CONFLICT", "public.pet_hotel_checkin_save", p_stay_id=q(s), p_plan=J(c.rencana(porsi="3 cup")), p_alasan=q("lagi"), p_request_key=q(k2))
        c.checkin("staff_a", s, c.rencana(porsi="3 cup"), alasan="koreksi lagi")
        R.ok(c.hitung("pet_hotel_edits", f"stay_id='{s}'") == 2)

    @k("C6 hanya untuk rawat inap tipe pet_hotel yang belum pulang")
    def _():
        sakit = c.stay("sakit", tipe="sakit")
        c.err("staff_a", "PET_HOTEL_TIPE", "public.pet_hotel_checkin_save", p_stay_id=q(sakit), p_plan=J(c.rencana()), p_alasan="null", p_request_key=q(str(uuid.uuid4())))
        pulang = c.stay("pulang", pulang=(1, "10:00"), kondisi="sembuh")
        c.err("staff_a", "PET_HOTEL_SELESAI", "public.pet_hotel_checkin_save", p_stay_id=q(pulang), p_plan=J(c.rencana()), p_alasan="null", p_request_key=q(str(uuid.uuid4())))
        c.err("staff_a", "ACCESS_DENIED", "public.pet_hotel_checkin_save", p_stay_id=q(str(uuid.uuid4())), p_plan=J(c.rencana()), p_alasan="null", p_request_key=q(str(uuid.uuid4())))
        R.ok(c.hitung("pet_hotel_plan") == 0)

    @k("C7 tanggal masuk bawaan = tanggal masuk rawat inap (WIB)")
    def _():
        s = c.stay("C7", masuk_hari=1, jam="00:30")
        p = c.rencana()
        p.pop("tgl_masuk", None)
        c.checkin("staff_a", s, p)
        R.ok(c.scalar(f"select tgl_masuk::text from public.pet_hotel_plan where stay_id='{s}';") == tgl(-1), "tgl_masuk harus tanggal WIB, bukan UTC")


# ───────────── bagian 3: jadwal & papan ─────────────
def sec_jadwal(c, R):
    k = R.kasus

    @k("J1 tiga slot per hari dari rencana; papan memuat status Belum/Terlewat/Selesai/Dilewati menurut jam acuan")
    def _():
        s = c.siap("J1", masuk_hari=2)
        asof = f"{HARI}T09:30:00+07:00"
        b = c.board(asof=asof)
        R.ok(b["ringkas"]["tamu"] == 1 and b["ringkas"]["slot_total"] == 3, b["ringkas"])
        slots = {x["slot"]: x for x in b["tamu"][0]["slots"]}
        R.ok(slots[1]["status"] == "terlewat" and slots[2]["status"] == "belum" and slots[3]["status"] == "belum", slots)
        c.catat("staff_a", s, slot=1)
        c.catat("staff_a", s, slot=2, sesi={"status": "dilewati", "catatan": "kucing sedang tidur", "kondisi": None, "paramedic_id": None})
        b = c.board(asof=asof)
        st = [x["status"] for x in b["tamu"][0]["slots"]]
        R.ok(st == ["selesai", "dilewati", "belum"], st)
        b2 = c.board(asof=f"{HARI}T21:00:00+07:00")
        R.ok([x["status"] for x in b2["tamu"][0]["slots"]] == ["selesai", "dilewati", "terlewat"])
        R.ok(b2["ringkas"]["selesai"] == 1 and b2["ringkas"]["dilewati"] == 1 and b2["ringkas"]["terlewat"] == 1 and b2["ringkas"]["belum"] == 0)

    @k("J2 kepatuhan: selesai / slot yang sudah jatuh tempo (bukan yang belum waktunya)")
    def _():
        s = c.siap("J2")
        asof = f"{HARI}T13:30:00+07:00"
        R.ok(c.board(asof=asof)["ringkas"]["kepatuhan_pct"] == 0 and c.board(asof=asof)["ringkas"]["jatuh_tempo"] == 2)
        c.catat("staff_a", s, slot=1)
        r = c.board(asof=asof)["ringkas"]
        R.ok(r["kepatuhan_pct"] == 50 and r["selesai_jatuh_tempo"] == 1, r)
        c.catat("staff_a", s, slot=2, sesi={"status": "dilewati", "catatan": "kucing sedang tidur", "kondisi": None, "paramedic_id": None})   # dilewati TIDAK dihitung patuh
        r = c.board(asof=asof)["ringkas"]
        R.ok(r["kepatuhan_pct"] == 50 and r["selesai_jatuh_tempo"] == 1 and r["dilewati"] == 1 and r["jatuh_tempo"] == 2, r)
        c.catat("staff_a", s, slot=3)   # selesai lebih awal dari jamnya: tidak mengubah angka sebelum jatuh tempo
        r = c.board(asof=asof)["ringkas"]
        R.ok(r["kepatuhan_pct"] == 50 and r["selesai"] == 2, r)
        R.ok(c.board(asof=f"{HARI}T05:00:00+07:00")["ringkas"]["kepatuhan_pct"] is None)

    @k("J3 hari masuk: slot sebelum jam masuk tidak direncanakan; hari pulang: slot sesudah jam pulang tidak")
    def _():
        s = c.siap("J3", masuk_hari=0, jam="12:00")
        b = c.board(asof=f"{HARI}T23:00:00+07:00")
        R.ok([x["jam"] for x in b["tamu"][0]["slots"]] == ["13:00", "18:00"], b["tamu"][0]["slots"])
        s2 = c.stay("J3b", masuk_hari=3, pulang=(1, "14:00"), kondisi="sembuh")
        c.sql(f"insert into public.pet_hotel_plan(stay_id,branch_id,tgl_masuk,makanan_dari,feeding_jam,last_request_key,last_request_hash,created_by) values ('{s2}','{CAB_A}','{tgl(-3)}','klinik',array['08:00','13:00','18:00'],'kunci-j3b-xx','h','{V['staff_a']}');")
        n = c.scalar(f"select count(*) from clinic_private.pet_hotel_slots('{s2}','{tgl(-4)}','{tgl(0)}');")
        R.ok(n == "8", n)   # 3 hari penuh sebelum pulang x3 = 9 - ... hari pulang hanya 08:00 dan 13:00 => 3(masuk 07:00)+3+2 = 8
        R.ok(c.scalar(f"select max(jam)::text from clinic_private.pet_hotel_slots('{s2}','{tgl(-1)}','{tgl(-1)}');") == "13:00:00")

    @k("J4 rentang beberapa hari: slot per tanggal; rentang > 93 hari kosong")
    def _():
        s = c.siap("J4", masuk_hari=3)
        n = c.scalar(f"select count(*) from clinic_private.pet_hotel_slots('{s}','{tgl(-2)}','{tgl(0)}');")
        R.ok(n == "9", n)
        R.ok(c.scalar(f"select count(*) from clinic_private.pet_hotel_slots('{s}','{tgl(-120)}','{tgl(0)}');") == "0")
        R.ok(c.scalar(f"select count(*) from clinic_private.pet_hotel_slots('{s}','{tgl(0)}','{tgl(-1)}');") == "0")

    @k("J5 papan: hanya tamu pet hotel di cabang yang boleh diakses; tanpa nomor HP; sakit tanpa rencana tidak muncul")
    def _():
        a = c.siap("J5a")
        bb = c.stay("J5b", branch=CAB_B)
        c.checkin("owner", bb)
        c.stay("J5sakit", tipe="sakit")
        pulang = c.stay("J5lama", masuk_hari=6, pulang=(4, "10:00"), kondisi="sembuh")
        b = c.board("staff_a")
        R.ok([x["stay_id"] for x in b["tamu"]] == [a], b["ringkas"])
        R.ok(PONSEL_PEMILIK not in json.dumps(b) and "kontak_darurat" not in json.dumps(b))
        b = c.board("owner")
        R.ok(sorted(x["stay_id"] for x in b["tamu"]) == sorted([a, bb]))
        R.ok([x["stay_id"] for x in c.board("owner", branch=CAB_B)["tamu"]] == [bb])
        c.err("staff_a", "ACCESS_DENIED", "public.pet_hotel_board", p_branch=q(CAB_B))
        lama = c.board("staff_a", tanggal=tgl(-5))["tamu"]
        R.ok([x["stay_id"] for x in lama] == [pulang] and lama[0]["ada_rencana"] is False and lama[0]["slots"] == [], lama)   # tamu pet hotel lama tanpa check-in: tampil tanpa slot
        R.ok(pulang not in json.dumps(c.board("owner")))

    @k("J6 papan kosong: struktur tetap, angka nol, kepatuhan kosong")
    def _():
        b = c.board("owner")
        R.ok(b["tamu"] == [] and b["ringkas"]["tamu"] == 0 and b["ringkas"]["slot_total"] == 0 and b["ringkas"]["kepatuhan_pct"] is None, b)

    @k("J7 jam di sekitar tengah malam WIB dihitung menurut WIB (bukan UTC)")
    def _():
        s = c.stay("J7", masuk_hari=2, jam="00:30")
        c.checkin("staff_a", s, c.rencana(feeding_jam=["00:45", "23:30"]))
        n = c.scalar(f"select count(*) from clinic_private.pet_hotel_slots('{s}','{tgl(-2)}','{tgl(-2)}');")
        R.ok(n == "2", n)
        R.ok(c.scalar(f"select min(planned_at)::text from clinic_private.pet_hotel_slots('{s}','{tgl(-2)}','{tgl(-2)}');").startswith(f"{tgl(-3)} 17:45"))
        b = c.board(tanggal=tgl(-2), asof=f"{tgl(-2)}T23:50:00+07:00")
        R.ok(b["ringkas"]["slot_total"] == 2)


# ───────────── bagian 4: catat visit ─────────────
def sec_sesi(c, R):
    k = R.kasus

    @k("V1 catat visit di slot jadwal: semua isian tersimpan, petugas dari paramedis terpilih")
    def _():
        s = c.siap("V1")
        sid = c.catat("staff_a", s, slot=2)
        row = json.loads(c.scalar(f"select to_jsonb(x)::text from public.pet_hotel_session x where id='{sid}';"))
        R.ok(row["slot"] == 2 and row["jam_rencana"] == "13:00:00" and row["tanggal"] == HARI and row["status"] == "selesai" and row["jenis"] == "feeding", row)
        R.ok(row["makan_habis"] == "habis" and row["minum"] == "normal" and row["bab"] == "normal" and row["bak"] == "normal" and row["kondisi"] == "baik" and row["porsi"] == "1 cup")
        R.ok(row["paramedic_id"] == EMP_PARA and row["paramedic_name"] == "Paramedis Uji A" and row["recorded_by"] == V["staff_a"] and row["branch_id"] == CAB_A)

    @k("V2 visit di luar jadwal (monitoring/bermain/jalan/mandi/obat) boleh berkali-kali; enam jenis")
    def _():
        s = c.siap("V2")
        for jenis in ("feeding", "monitoring", "bermain", "jalan", "mandi", "obat", "monitoring"):
            c.catat("staff_a", s, sesi={"jenis": jenis, "makan_habis": None, "minum": None, "bab": None, "bak": None})
        R.ok(c.hitung("pet_hotel_session", f"stay_id='{s}' and slot is null") == 7)
        R.ok(c.board()["tamu"][0]["sesi_tambahan"] == 7)

    @k("V3 kunci anti-dobel: ulang = satu baris; isi beda / stay lain = IDEMPOTENCY_CONFLICT; pelaku lain = konflik")
    def _():
        s = c.siap("V3")
        kk = str(uuid.uuid4())
        a = c.catat("staff_a", s, slot=1, k=kk)
        b = c.catat("staff_a", s, slot=1, k=kk)
        R.ok(a == b and c.hitung("pet_hotel_session", f"stay_id='{s}'") == 1)
        c.catat_err("staff_a", "IDEMPOTENCY_CONFLICT", s, slot=1, k=kk, sesi={"catatan": "beda"})
        c.catat_err("doctor", "IDEMPOTENCY_CONFLICT", s, slot=1, k=kk)
        s2 = c.siap("V3b")
        c.catat_err("staff_a", "IDEMPOTENCY_CONFLICT", s2, slot=1, k=kk)

    @k("V4 slot: tidak ada pada jadwal / sudah terisi / bukan feeding / tanpa rencana")
    def _():
        s = c.siap("V4")
        c.catat("staff_a", s, slot=1)
        c.catat_err("staff_a", "PET_HOTEL_SLOT_TERISI", s, slot=1)
        c.catat_err("staff_a", "PET_HOTEL_SLOT", s, slot=4)
        c.catat_err("staff_a", "PET_HOTEL_SLOT", s, slot=0)
        c.catat_err("staff_a", "PET_HOTEL_SLOT", s, slot=2, sesi={"jenis": "bermain"})
        tanpa = c.stay("V4tanpa")
        c.catat_err("staff_a", "PET_HOTEL_SLOT", tanpa, slot=1)
        R.ok(c.catat("staff_a", tanpa) and c.hitung("pet_hotel_session", f"stay_id='{tanpa}'") == 1)   # di luar jadwal tetap boleh tanpa rencana
        R.ok(c.hitung("pet_hotel_session", f"stay_id='{s}'") == 1)

    @k("V5 tanggal & waktu: masa depan, terlalu lama, sebelum masuk, di luar tanggal")
    def _():
        s = c.siap("V5", masuk_hari=5)
        c.catat_err("staff_a", "PET_HOTEL_TANGGAL", s, hari=tgl(1))
        c.catat_err("staff_a", "PET_HOTEL_TANGGAL", s, hari=tgl(-3))
        c.catat_err("staff_a", "PET_HOTEL_WAKTU", s, hari=tgl(-1), sesi={"waktu": f"{HARI}T00:30:00+07:00"})
        c.catat_err("staff_a", "PET_HOTEL_WAKTU", s, sesi={"waktu": "bukan-waktu"})
        c.catat_err("staff_a", "PET_HOTEL_WAKTU", s, sesi={"waktu": "2999-01-01T00:00:00+07:00"})
        lama = c.stay("V5b", masuk_hari=0, jam="10:00")
        c.checkin("staff_a", lama, c.rencana(feeding_jam=["10:00"]))
        c.catat_err("staff_a", "PET_HOTEL_TANGGAL", lama, hari=tgl(-1))
        s0 = c.stay("V5c", masuk_hari=3)
        R.ok(c.catat("staff_a", s0, hari=tgl(-1), sesi={"waktu": f"{tgl(-1)}T10:00:00+07:00"}))   # mundur 1 hari boleh
        R.ok(c.catat("staff_a", s0, hari=tgl(-2), sesi={"waktu": f"{tgl(-2)}T10:00:00+07:00"}))   # tepat batas 2 hari
        R.ok(c.hitung("pet_hotel_session", f"stay_id='{s}'") == 0)

    @k("V6 pilihan isian di luar daftar ditolak; kondisi & paramedis wajib untuk visit selesai")
    def _():
        s = c.siap("V6")
        for sesi in ({"jenis": "tidur"}, {"status": "ngambek"}, {"makan_habis": "banyak"}, {"minum": "banyak"}, {"bab": "keras"}, {"bak": "keras"}, {"kondisi": "ceria"},
                     {"catatan": "x" * 1001}, {"porsi": "x" * 121}):
            c.catat_err("staff_a", "PET_HOTEL_INVALID", s, sesi=sesi)
        c.catat_err("staff_a", "PET_HOTEL_INVALID", s, sesi={"kondisi": None})
        c.catat_err("staff_a", "PET_HOTEL_INVALID", s, sesi={"paramedic_id": None})
        R.ok(c.hitung("pet_hotel_session", f"stay_id='{s}'") == 0)
        for kond in ("baik", "lesu", "muntah", "diare", "lainnya"):
            c.catat("staff_a", s, sesi={"kondisi": kond})
        for mk_ in ("habis", "sebagian", "tidak"):
            c.catat("staff_a", s, sesi={"makan_habis": mk_})
        for bab in ("normal", "lembek", "diare", "tidak"):
            c.catat("staff_a", s, sesi={"bab": bab})
        R.ok(c.hitung("pet_hotel_session", f"stay_id='{s}'") == 12)

    @k("V7 paramedis harus karyawan aktif ber-jabatan paramedis di cabang tamu")
    def _():
        s = c.siap("V7")
        for emp in (EMP_DOC, EMP_PARA_B, EMP_OFF, str(uuid.uuid4())):
            c.catat_err("staff_a", "CARE_INVALID", s, sesi={"paramedic_id": emp})
        R.ok(c.hitung("pet_hotel_session", f"stay_id='{s}'") == 0)

    @k("V8 slot dilewati: alasan wajib, hanya slot jadwal, tanpa foto; tercatat sebagai Dilewati")
    def _():
        s = c.siap("V8")
        lewati = {"status": "dilewati", "kondisi": None, "paramedic_id": None}
        c.catat_err("staff_a", "PET_HOTEL_ALASAN", s, slot=1, sesi={**lewati, "catatan": None})
        c.catat_err("staff_a", "PET_HOTEL_ALASAN", s, slot=1, sesi={**lewati, "catatan": "ab"})
        c.catat_err("staff_a", "PET_HOTEL_INVALID", s, sesi={**lewati, "catatan": "alasan cukup"})
        c.catat_err("staff_a", "PET_HOTEL_MEDIA", s, slot=1, sesi={**lewati, "catatan": "alasan cukup"}, media=c.media(s))
        c.catat("staff_a", s, slot=1, sesi={**lewati, "catatan": "kucing demam, tidak mau makan"})
        R.ok(c.scalar(f"select status||'|'||coalesce(paramedic_id::text,'-') from public.pet_hotel_session where stay_id='{s}';") == "dilewati|-")

    @k("V9 gerbang tulis: hanya tamu pet_hotel aktif; sakit / pulang / tidak ada ditolak")
    def _():
        sakit = c.stay("V9s", tipe="sakit")
        c.catat_err("staff_a", "PET_HOTEL_TIPE", sakit)
        pulang = c.stay("V9p", pulang=(0, "03:00"), kondisi="sembuh", masuk_hari=1)
        c.catat_err("staff_a", "PET_HOTEL_SELESAI", pulang)
        c.catat_err("staff_a", "ACCESS_DENIED", str(uuid.uuid4()))
        R.ok(c.hitung("pet_hotel_session") == 0)


# ───────────── bagian 5: foto/video ─────────────
def sec_media(c, R):
    k = R.kasus

    @k("M1 visit dengan 3 foto + 1 video: metadata tersimpan atomik bersama sesi")
    def _():
        s = c.siap("M1")
        m = c.media(s, 3) + c.media(s, 1, ext="mp4", tipe="video", mime="video/mp4", size=9_000_000)
        sid = c.catat("staff_a", s, slot=1, media=m)
        rows = json.loads(c.scalar(f"select jsonb_agg(to_jsonb(m) order by media_type, storage_path)::text from public.pet_hotel_media m where session_id='{sid}';"))
        R.ok(len(rows) == 4 and sum(1 for r in rows if r["media_type"] == "video") == 1)
        R.ok(all(r["uploaded_by"] == V["staff_a"] and r["stay_id"] == s and r["branch_id"] == CAB_A and r["hidden_at"] is None for r in rows))
        d = c.detail("staff_a", s)
        R.ok(len(d["sesi"][0]["media"]) == 4 and d["sesi"][0]["id"] == sid)

    @k("M2 batas: maks 6 per visit, 2 video; foto <= 5 MB, video <= 25 MB; jenis/mime sah")
    def _():
        s = c.siap("M2")
        c.catat_err("staff_a", "PET_HOTEL_MEDIA", s, media=c.media(s, 7))
        c.catat_err("staff_a", "PET_HOTEL_MEDIA", s, media=c.media(s, 3, ext="mp4", tipe="video", mime="video/mp4"))
        c.catat_err("staff_a", "PET_HOTEL_MEDIA", s, media=c.media(s, 1, size=5242881))
        c.catat_err("staff_a", "PET_HOTEL_MEDIA", s, media=c.media(s, 1, ext="mp4", tipe="video", mime="video/mp4", size=26214401))
        c.catat_err("staff_a", "PET_HOTEL_MEDIA", s, media=c.media(s, 1, ext="gif", mime="image/gif"))
        c.catat_err("staff_a", "PET_HOTEL_MEDIA", s, media=c.media(s, 1, mime="video/mp4"))
        c.catat_err("staff_a", "PET_HOTEL_MEDIA", s, media=c.media(s, 1, ext="mp4", tipe="foto", mime="video/mp4"))
        c.catat_err("staff_a", "PET_HOTEL_MEDIA", s, media=c.media(s, 1, tipe="dokumen"))
        c.catat_err("staff_a", "PET_HOTEL_MEDIA", s, media=c.media(s, 1, size=0))
        R.ok(c.hitung("pet_hotel_session", f"stay_id='{s}'") == 0 and c.hitung("pet_hotel_media") == 0)
        c.catat("staff_a", s, media=c.media(s, 4) + c.media(s, 2, ext="mp4", tipe="video", mime="video/mp4", size=26214400) , slot=None)
        c.catat("staff_a", s, media=c.media(s, 1, size=5242880, ext="png", mime="image/png"))

    @k("M3 jalur berkas harus <cabang>/<rawat inap>/<uuid>.<ext> milik tamu ini")
    def _():
        s = c.siap("M3")
        lain = c.siap("M3b")
        salah = [c.path(s, cabang=CAB_B), c.path(lain), f"{CAB_A}/{s}/berkas.jpg", f"{CAB_A}/{s}/{uuid.uuid4()}.exe", f"../{s}/{uuid.uuid4()}.jpg", f"{s}/{uuid.uuid4()}.jpg", f"{CAB_A}/{s}/{uuid.uuid4()}.JPG"]
        for p in salah:
            c.objek(p)
            c.catat_err("staff_a", "PET_HOTEL_MEDIA", s, media=[{"path": p, "type": "foto", "mime": "image/jpeg", "size": 1000}])
        R.ok(c.hitung("pet_hotel_media") == 0)

    @k("M4 berkas harus ada di storage dan diunggah akun yang sama; satu berkas tidak bisa dilampirkan dua kali")
    def _():
        s = c.siap("M4")
        p = c.path(s)
        c.catat_err("staff_a", "PET_HOTEL_MEDIA_MILIK", s, media=[{"path": p, "type": "foto", "mime": "image/jpeg", "size": 1000}])
        c.objek(p, owner="staff_b")
        c.catat_err("staff_a", "PET_HOTEL_MEDIA_MILIK", s, media=[{"path": p, "type": "foto", "mime": "image/jpeg", "size": 1000}])
        ok = c.media(s, 1)
        sid = c.catat("staff_a", s, media=ok)
        c.catat_err("staff_a", "PET_HOTEL_MEDIA", s, media=ok)
        R.ok(c.hitung("pet_hotel_media") == 1 and sid)

    @k("M5 tambah foto ke visit yang sudah ada (batas total 6); sembunyikan dengan alasan; hitungan tidak memasukkan yang tersembunyi")
    def _():
        s = c.siap("M5")
        sid = c.catat("staff_a", s, media=c.media(s, 5))
        R.ok(int(c.val("staff_a", "public.pet_hotel_media_add", p_session_id=q(sid), p_media=J(c.media(s, 1)))) == 1)
        c.err("staff_a", "PET_HOTEL_MEDIA", "public.pet_hotel_media_add", p_session_id=q(sid), p_media=J(c.media(s, 1)))
        mid = c.scalar(f"select id from public.pet_hotel_media where session_id='{sid}' order by created_at limit 1;")
        c.err("staff_a", "PET_HOTEL_ALASAN", "public.pet_hotel_media_hide", p_media_id=q(mid), p_alasan="null")
        c.err("staff_a", "PET_HOTEL_ALASAN", "public.pet_hotel_media_hide", p_media_id=q(mid), p_alasan=q("x"))
        R.ok(c.val("staff_a", "public.pet_hotel_media_hide", p_media_id=q(mid), p_alasan=q("foto buram")) == "true")
        R.ok(c.val("staff_a", "public.pet_hotel_media_hide", p_media_id=q(mid), p_alasan=q("sekali lagi")) == "false")
        R.ok(c.scalar(f"select hidden_reason||'|'||hidden_by from public.pet_hotel_media where id='{mid}';") == f"foto buram|{V['staff_a']}")
        R.ok(int(c.val("staff_a", "public.pet_hotel_media_add", p_session_id=q(sid), p_media=J(c.media(s, 1)))) == 1)   # yang tersembunyi tidak dihitung
        c.err("staff_a", "PET_HOTEL_TIDAK_ADA", "public.pet_hotel_media_add", p_session_id=q(str(uuid.uuid4())), p_media=J([]))
        c.err("staff_a", "PET_HOTEL_TIDAK_ADA", "public.pet_hotel_media_hide", p_media_id=q(str(uuid.uuid4())), p_alasan=q("abc"))

    @k("M6 metadata foto tidak bisa diubah/dihapus (hanya disembunyikan sekali), bahkan oleh pemilik database")
    def _():
        s = c.siap("M6")
        sid = c.catat("staff_a", s, media=c.media(s, 1))
        mid = c.scalar(f"select id from public.pet_hotel_media where session_id='{sid}';")
        c.tolak_sql(None, "tidak bisa dihapus (hanya disembunyikan)", f"delete from public.pet_hotel_media where id='{mid}';")
        c.tolak_sql(None, "PET_HOTEL_TETAP", f"update public.pet_hotel_media set storage_path='x/y.jpg' where id='{mid}';")
        c.tolak_sql(None, "PET_HOTEL_TETAP", f"update public.pet_hotel_media set size_bytes=1 where id='{mid}';")
        c.tolak_sql(None, ("PET_HOTEL_TETAP", "cannot truncate a table referenced"), "truncate public.pet_hotel_media;")
        c.val("staff_a", "public.pet_hotel_media_hide", p_media_id=q(mid), p_alasan=q("salah kandang"))
        c.tolak_sql(None, "PET_HOTEL_TETAP", f"update public.pet_hotel_media set hidden_reason='ubah' where id='{mid}';")
        R.ok(c.hitung("pet_hotel_media") == 1)

    @k("M7 visit selesai yang punya foto tidak bisa dikoreksi menjadi dilewati")
    def _():
        s = c.siap("M7")
        sid = c.catat("staff_a", s, slot=1, media=c.media(s, 1))
        c.err("staff_a", "PET_HOTEL_MEDIA", "public.pet_hotel_session_edit", p_session_id=q(sid), p_patch=J({"status": "dilewati", "catatan": "alasan cukup"}),
              p_alasan=q("salah pilih"), p_request_key=q(str(uuid.uuid4())))


# ───────────── bagian 6: koreksi, riwayat tidak bisa dihapus ─────────────
def sec_koreksi(c, R):
    k = R.kasus

    @k("E1 koreksi visit: alasan wajib, snapshot sebelum diubah, revisi naik, bagian tak dikenal ditolak")
    def _():
        s = c.siap("E1")
        sid = c.catat("staff_a", s, slot=1)
        patch = {"kondisi": "lesu", "catatan": "dikoreksi", "makan_habis": "sebagian"}
        kk = str(uuid.uuid4())
        c.err("staff_a", "PET_HOTEL_ALASAN", "public.pet_hotel_session_edit", p_session_id=q(sid), p_patch=J(patch), p_alasan="null", p_request_key=q(kk))
        c.err("staff_a", "PET_HOTEL_ALASAN", "public.pet_hotel_session_edit", p_session_id=q(sid), p_patch=J(patch), p_alasan=q("ab"), p_request_key=q(kk))
        c.err("staff_a", "PET_HOTEL_INVALID", "public.pet_hotel_session_edit", p_session_id=q(sid), p_patch=J({"stay_id": str(uuid.uuid4())}), p_alasan=q("coba pindah"), p_request_key=q(kk))
        c.err("staff_a", "PET_HOTEL_INVALID", "public.pet_hotel_session_edit", p_session_id=q(sid), p_patch=J({"slot": 3}), p_alasan=q("coba slot"), p_request_key=q(kk))
        c.err("staff_a", "PET_HOTEL_INVALID", "public.pet_hotel_session_edit", p_session_id=q(sid), p_patch=J({"kondisi": "ceria"}), p_alasan=q("coba nilai"), p_request_key=q(kk))
        R.ok(c.val("staff_a", "public.pet_hotel_session_edit", p_session_id=q(sid), p_patch=J(patch), p_alasan=q("salah pilih kondisi"), p_request_key=q(kk)) == sid)
        R.ok(c.scalar(f"select kondisi||'|'||catatan||'|'||makan_habis||'|'||revision from public.pet_hotel_session where id='{sid}';") == "lesu|dikoreksi|sebagian|2")
        before = json.loads(c.scalar(f"select before::text from public.pet_hotel_edits where ref_id='{sid}';"))
        R.ok(before["kondisi"] == "baik" and before["catatan"] == "makan lahap" and before["makan_habis"] == "habis" and before["revision"] == 1, before)
        R.ok(c.scalar(f"select kind||'|'||alasan||'|'||edited_by from public.pet_hotel_edits where ref_id='{sid}';") == f"session|salah pilih kondisi|{V['staff_a']}")
        R.ok(c.val("staff_a", "public.pet_hotel_session_edit", p_session_id=q(sid), p_patch=J(patch), p_alasan=q("salah pilih kondisi"), p_request_key=q(kk)) == sid)
        R.ok(c.hitung("pet_hotel_edits", f"ref_id='{sid}'") == 1)
        sid2 = c.catat("staff_a", s, slot=2)
        c.err("staff_a", "IDEMPOTENCY_CONFLICT", "public.pet_hotel_session_edit", p_session_id=q(sid2), p_patch=J(patch), p_alasan=q("kunci sama"), p_request_key=q(kk))

    @k("E2 koreksi: dilewati -> selesai perlu kondisi & paramedis; selesai -> dilewati perlu alasan dan slot; paramedis baru divalidasi")
    def _():
        s = c.siap("E2")
        lewat = c.catat("staff_a", s, slot=1, sesi={"status": "dilewati", "catatan": "tidur", "kondisi": None, "paramedic_id": None})
        c.err("staff_a", "PET_HOTEL_INVALID", "public.pet_hotel_session_edit", p_session_id=q(lewat), p_patch=J({"status": "selesai"}), p_alasan=q("ternyata makan"), p_request_key=q(str(uuid.uuid4())))
        c.val("staff_a", "public.pet_hotel_session_edit", p_session_id=q(lewat), p_patch=J({"status": "selesai", "kondisi": "baik", "paramedic_id": EMP_PARA}), p_alasan=q("ternyata makan"), p_request_key=q(str(uuid.uuid4())))
        R.ok(c.scalar(f"select status||'|'||paramedic_name from public.pet_hotel_session where id='{lewat}';") == "selesai|Paramedis Uji A")
        c.err("staff_a", "CARE_INVALID", "public.pet_hotel_session_edit", p_session_id=q(lewat), p_patch=J({"paramedic_id": EMP_DOC}), p_alasan=q("ganti petugas"), p_request_key=q(str(uuid.uuid4())))
        extra = c.catat("staff_a", s)
        c.err("staff_a", "PET_HOTEL_INVALID", "public.pet_hotel_session_edit", p_session_id=q(extra), p_patch=J({"status": "dilewati", "catatan": "alasan cukup"}), p_alasan=q("coba lewati"), p_request_key=q(str(uuid.uuid4())))
        slot2 = c.catat("staff_a", s, slot=2)
        c.err("staff_a", "PET_HOTEL_ALASAN", "public.pet_hotel_session_edit", p_session_id=q(slot2), p_patch=J({"status": "dilewati", "catatan": ""}), p_alasan=q("coba lewati"), p_request_key=q(str(uuid.uuid4())))
        c.err("staff_a", "PET_HOTEL_INVALID", "public.pet_hotel_session_edit", p_session_id=q(slot2), p_patch=J({"jenis": "mandi"}), p_alasan=q("jenis salah"), p_request_key=q(str(uuid.uuid4())))
        c.err("staff_a", "PET_HOTEL_WAKTU", "public.pet_hotel_session_edit", p_session_id=q(slot2), p_patch=J({"waktu": "2999-01-01T00:00:00+07:00"}), p_alasan=q("waktu salah"), p_request_key=q(str(uuid.uuid4())))

    @k("E3 riwayat tidak bisa diubah/dihapus: edits, share, escalation, sesi (hapus & ubah identitas), truncate")
    def _():
        s = c.siap("E3")
        sid = c.catat("staff_a", s, slot=1, media=c.media(s, 1))
        c.val("staff_a", "public.pet_hotel_session_edit", p_session_id=q(sid), p_patch=J({"catatan": "baru"}), p_alasan=q("perbaikan"), p_request_key=q(str(uuid.uuid4())))
        mid = c.scalar(f"select id from public.pet_hotel_media where session_id='{sid}';")
        c.val("staff_a", "public.pet_hotel_share_record", p_stay_id=q(s), p_media_ids=f"array['{mid}']::uuid[]", p_hari="3", p_request_key=q(str(uuid.uuid4())))
        c.val("doctor", "public.pet_hotel_escalate", p_stay_id=q(c.siap("E3b")), p_alasan=q("demam tinggi"), p_request_key=q(str(uuid.uuid4())))
        for t in ("pet_hotel_edits", "pet_hotel_share", "pet_hotel_escalation"):
            c.tolak_sql(None, "PET_HOTEL_TETAP", f"delete from public.{t};")
            c.tolak_sql(None, "PET_HOTEL_TETAP", f"update public.{t} set created_at=now() where true;") if t != "pet_hotel_edits" else c.tolak_sql(None, "PET_HOTEL_TETAP", "update public.pet_hotel_edits set alasan='x y z' where true;")
            c.tolak_sql(None, ("PET_HOTEL_TETAP", "cannot truncate a table referenced"), f"truncate public.{t};")
        c.tolak_sql(None, "PET_HOTEL_TETAP", f"delete from public.pet_hotel_session where id='{sid}';")
        c.tolak_sql(None, ("PET_HOTEL_TETAP", "cannot truncate a table referenced"), "truncate public.pet_hotel_session;")
        for kol, nilai in (("tanggal", f"date '{tgl(-1)}'"), ("slot", "3"), ("stay_id", f"'{c.stay('E3c')}'"), ("branch_id", f"'{CAB_B}'"), ("recorded_by", f"'{V['owner']}'"), ("request_key", "'kunci-lain-xx'"), ("request_hash", "'h'")):
            c.tolak_sql(None, "PET_HOTEL_TETAP", f"update public.pet_hotel_session set {kol}={nilai} where id='{sid}';")
        R.ok(c.hitung("pet_hotel_session") == 1 and c.hitung("pet_hotel_edits") == 1 and c.hitung("pet_hotel_share") == 1 and c.hitung("pet_hotel_escalation") == 1)

    @k("E4 klien tidak bisa mengubah riwayat lewat tabel (tanpa hak) walau mencoba sebagai pengguna sah")
    def _():
        s = c.siap("E4")
        sid = c.catat("staff_a", s, slot=1)
        for sql in (f"update public.pet_hotel_session set kondisi='lesu' where id='{sid}';", f"delete from public.pet_hotel_session where id='{sid}';",
                    "select count(*) from public.pet_hotel_session;", "insert into public.pet_hotel_edits(kind,ref_id,stay_id,branch_id,before,alasan,request_key,edited_by) select 'plan',id,stay_id,branch_id,'{}','xyz','kunci-xyz-123',created_by from public.pet_hotel_plan;"):
            c.tolak_sql("owner", "permission denied", sql)
        R.ok(c.scalar(f"select kondisi from public.pet_hotel_session where id='{sid}';") == "baik")


# ───────────── bagian 7: gerbang peran & cabang ─────────────
def sec_gerbang(c, R):
    k = R.kasus
    def tulis_semua(who, S):
        """Satu percobaan tiap fungsi tulis sebagai peran itu; mengembalikan daftar (fn, hasil)."""
        out = []
        for nama, fn, kw in (("checkin", "public.pet_hotel_checkin_save", dict(p_stay_id=q(S), p_plan=J(c.rencana(porsi="9")), p_alasan=q("uji peran"), p_request_key=q(str(uuid.uuid4())))),
                             ("session", "public.pet_hotel_session_save", c.sesi_kw(S)),
                             ("share", "public.pet_hotel_share_record", dict(p_stay_id=q(S), p_media_ids=f"array['{uuid.uuid4()}']::uuid[]", p_hari="1", p_request_key=q(str(uuid.uuid4()))))):
            try:
                c.val(who, fn, **kw)
                out.append((nama, "ok"))
            except RuntimeError as e:
                out.append((nama, str(e)))
        return out

    @k("G1 peran modul klinik (owner, admin, dokter, staf cabang) boleh menulis")
    def _():
        S = c.siap("G1")
        for who in ("owner", "admin", "doctor", "staff_a"):
            r = dict(tulis_semua(who, S))
            R.ok(r["checkin"] == "ok" and r["session"] == "ok", (who, r))
            R.ok("ACCESS_DENIED" not in r["share"] and "ADMIN_ONLINE" not in r["share"], (who, r["share"]))   # share gagal karena media palsu, bukan karena peran

    @k("G2 Admin Online ditolak di SEMUA fungsi publik (tulis, baca, kebijakan storage)")
    def _():
        s2 = c.siap("G2")
        sid = c.catat("staff_a", s2, slot=1)
        mid_set = c.media(s2, 1)
        c.catat("staff_a", s2, media=mid_set)
        mid = c.scalar(f"select id from public.pet_hotel_media where stay_id='{s2}';")
        panggil = [("public.pet_hotel_checkin_save", dict(p_stay_id=q(s2), p_plan=J(c.rencana()), p_alasan=q("abc"), p_request_key=q(str(uuid.uuid4())))),
                   ("public.pet_hotel_session_save", c.sesi_kw(s2)),
                   ("public.pet_hotel_session_edit", dict(p_session_id=q(sid), p_patch=J({"catatan": "x"}), p_alasan=q("abc"), p_request_key=q(str(uuid.uuid4())))),
                   ("public.pet_hotel_media_add", dict(p_session_id=q(sid), p_media=J([]))),
                   ("public.pet_hotel_media_hide", dict(p_media_id=q(mid), p_alasan=q("abc"))),
                   ("public.pet_hotel_share_record", dict(p_stay_id=q(s2), p_media_ids=f"array['{mid}']::uuid[]", p_hari="1", p_request_key=q(str(uuid.uuid4())))),
                   ("public.pet_hotel_escalate", dict(p_stay_id=q(s2), p_alasan=q("abc"), p_request_key=q(str(uuid.uuid4())))),
                   ("public.pet_hotel_board", dict(p_branch="null", p_tanggal=q(HARI), p_asof="now()")),
                   ("public.pet_hotel_stay_detail", dict(p_stay_id=q(s2), p_asof="now()")),
                   ("public.pet_hotel_report", dict(p_dari=q(tgl(-3)), p_sampai=q(HARI), p_branch="null", p_asof="now()"))]
        for fn, kw in panggil:
            c.err("ao", "ADMIN_ONLINE_FUNCTION_DENIED", fn, **kw)
        for fn, kw in (("public.pet_hotel_berkas_boleh_tulis", dict(p_name=q(c.path(s2)))), ("public.pet_hotel_berkas_boleh_baca", dict(p_name=q("x"), p_owner=q(V["ao"]))),
                       ("public.pet_hotel_berkas_boleh_hapus", dict(p_name=q("x"), p_owner=q(V["ao"])))):
            R.ok(c.val("ao", fn, **kw) == "false", fn)

    @k("G2b gerbang pelaku: Admin Online ditolak oleh pelaku pet hotel sendiri (bukan hanya oleh pagar fence); pengguna nonaktif ditolak; owner lolos")
    def _():
        def klaim(w):
            return (f"select set_config('request.jwt.claim.sub','{V[w]}',true); select set_config('request.jwt.claim.role','authenticated',true); "
                    f"select set_config('request.jwt.claims', json_build_object('sub','{V[w]}','role','authenticated')::text, true);")
        c.tolak_sql(None, "ADMIN_ONLINE_FUNCTION_DENIED", klaim("ao") + " select clinic_private.pet_hotel_actor(false);")
        c.tolak_sql(None, "ADMIN_ONLINE_FUNCTION_DENIED", klaim("ao") + " select clinic_private.pet_hotel_actor(true);")
        c.tolak_sql(None, "ACCESS_DENIED", klaim("off") + " select clinic_private.pet_hotel_actor(false);")
        R.ok(c.scalar(f"begin; {klaim('owner')} select clinic_private.pet_hotel_actor(true)::text; commit;") == V["owner"])

    @k("G3 pengguna nonaktif, Finance (tanpa modul klinik), dan staf yang modul kliniknya dicabut tidak boleh menulis")
    def _():
        s3 = c.siap("G3")
        for who, kode in (("off", "ACCESS_DENIED"), ("finance", "ACCESS_DENIED")):
            c.catat_err(who, kode, s3)
            c.err(who, kode, "public.pet_hotel_checkin_save", p_stay_id=q(s3), p_plan=J(c.rencana()), p_alasan=q("abc"), p_request_key=q(str(uuid.uuid4())))
        c.sql("insert into public.role_modules(role, module_id) values ('STAFF','pos');")
        c.catat_err("staff_a", "modul klinik", s3)
        c.err("staff_nomod", "modul klinik", "public.pet_hotel_checkin_save", p_stay_id=q(s3), p_plan=J(c.rencana()), p_alasan=q("abc"), p_request_key=q(str(uuid.uuid4())))
        c.sql("insert into public.role_modules(role, module_id) values ('STAFF','klinik');")
        R.ok(c.catat("staff_a", s3))

    @k("G4 cabang: staf cabang B tidak bisa menulis/membaca tamu cabang A; owner & admin lintas cabang")
    def _():
        s4 = c.siap("G4")
        c.catat_err("staff_b", "ACCESS_DENIED", s4)
        c.err("staff_b", "ACCESS_DENIED", "public.pet_hotel_stay_detail", p_stay_id=q(s4), p_asof="now()")
        c.err("staff_b", "ACCESS_DENIED", "public.pet_hotel_checkin_save", p_stay_id=q(s4), p_plan=J(c.rencana()), p_alasan=q("abc"), p_request_key=q(str(uuid.uuid4())))
        c.err("staff_b", "ACCESS_DENIED", "public.pet_hotel_report", p_dari=q(tgl(-3)), p_sampai=q(HARI), p_branch=q(CAB_A), p_asof="now()")
        R.ok(c.detail("owner", s4)["stay"]["id"] == s4 and c.detail("admin", s4)["stay"]["id"] == s4)
        R.ok(c.catat("owner", s4) and c.catat("admin", s4))
        R.ok(s4 not in json.dumps(c.board("staff_b")))

    @k("G5 membaca: peran non-klinik (finance) boleh membaca cabang yang diakses; nonaktif tidak")
    def _():
        s5 = c.siap("G5")
        R.ok(c.detail("finance", s5)["stay"]["id"] == s5)
        c.err("off", "ACCESS_DENIED", "public.pet_hotel_board")
        c.err("off", "ACCESS_DENIED", "public.pet_hotel_stay_detail", p_stay_id=q(s5), p_asof="now()")
        c.err("owner", "PET_HOTEL_TIPE", "public.pet_hotel_stay_detail", p_stay_id=q(c.stay("G5sakit", tipe="sakit")), p_asof="now()")

    @k("G6 eskalasi hanya dokter/admin/owner; staf & finance ditolak")
    def _():
        s6 = c.siap("G6")
        for who, kode in (("staff_a", "ACCESS_DENIED"), ("finance", "ACCESS_DENIED"), ("staff_b", "ACCESS_DENIED")):
            c.err(who, kode, "public.pet_hotel_escalate", p_stay_id=q(s6), p_alasan=q("demam"), p_request_key=q(str(uuid.uuid4())))
        R.ok(c.scalar(f"select stay_type from public.inpatient_records where id='{s6}';") == "pet_hotel")
        for who in ("doctor", "admin", "owner"):
            s7 = c.siap("G6" + who)
            R.ok(len(c.val(who, "public.pet_hotel_escalate", p_stay_id=q(s7), p_alasan=q("demam tinggi"), p_request_key=q(str(uuid.uuid4())))) == 36)


# ───────────── bagian 8: eskalasi ─────────────
def sec_eskalasi(c, R):
    k = R.kasus

    @k("X1 eskalasi: rawat inap yang SAMA menjadi sakit; riwayat catatan harian, sesi, foto, rencana tetap; jadwal berhenti; status log tercatat")
    def _():
        s = c.siap("X1")
        c.admin(f"insert into public.inpatient_daily_logs(inpatient_record_id,condition_note,log_date) values ('{s}','catatan lama',current_date);")
        sid = c.catat("staff_a", s, slot=1, media=c.media(s, 2))
        n_status = c.hitung("inpatient_status_log", f"inpatient_record_id='{s}'")
        kk = str(uuid.uuid4())
        eid = c.val("doctor", "public.pet_hotel_escalate", p_stay_id=q(s), p_alasan=q("muntah berulang, demam"), p_request_key=q(kk))
        R.ok(c.scalar(f"select stay_type||'|'||condition_status||'|'||coalesce(discharged_at::text,'-') from public.inpatient_records where id='{s}';") == "sakit|stabil|-")
        R.ok(c.hitung("inpatient_records", f"id='{s}'") == 1)
        R.ok(c.hitung("inpatient_status_log", f"inpatient_record_id='{s}'") == n_status + 1)
        R.ok("Pindah dari Pet hotel ke rawat inap sakit: muntah berulang, demam" == c.scalar(f"select notes from public.inpatient_status_log where inpatient_record_id='{s}' order by changed_at desc limit 1;"))
        R.ok(c.hitung("inpatient_daily_logs", f"inpatient_record_id='{s}'") == 1 and c.hitung("pet_hotel_session", f"stay_id='{s}'") == 1 and c.hitung("pet_hotel_media", f"stay_id='{s}'") == 2)
        R.ok(c.scalar(f"select (berakhir_at is not null)::text from public.pet_hotel_plan where stay_id='{s}';") == "true")
        R.ok(c.scalar(f"select alasan||'|'||created_by from public.pet_hotel_escalation where id='{eid}';") == f"muntah berulang, demam|{V['doctor']}")
        # idempoten, tidak dobel
        R.ok(c.val("doctor", "public.pet_hotel_escalate", p_stay_id=q(s), p_alasan=q("muntah berulang, demam"), p_request_key=q(kk)) == eid)
        R.ok(c.hitung("pet_hotel_escalation", f"stay_id='{s}'") == 1 and c.hitung("inpatient_status_log", f"inpatient_record_id='{s}'") == n_status + 1)
        d = c.detail("staff_a", s)
        R.ok(d["stay"]["stay_type"] == "sakit" and d["eskalasi"]["alasan"] == "muntah berulang, demam" and len(d["sesi"]) == 1 and d["sesi"][0]["id"] == sid and d["plan"]["berakhir_at"])
        R.ok(s not in json.dumps(c.board("owner")))

    @k("X2 sesudah eskalasi: catat visit/check-in/foto baru ditolak (stay bukan pet hotel lagi); eskalasi kedua ditolak; kunci beda stay = konflik")
    def _():
        s = c.siap("X2")
        sid = c.catat("staff_a", s, slot=1)
        kk = str(uuid.uuid4())
        c.val("owner", "public.pet_hotel_escalate", p_stay_id=q(s), p_alasan=q("sesak napas"), p_request_key=q(kk))
        c.catat_err("staff_a", "PET_HOTEL_TIPE", s)
        c.err("staff_a", "PET_HOTEL_TIPE", "public.pet_hotel_checkin_save", p_stay_id=q(s), p_plan=J(c.rencana()), p_alasan=q("abc"), p_request_key=q(str(uuid.uuid4())))
        c.err("staff_a", "PET_HOTEL_TIPE", "public.pet_hotel_media_add", p_session_id=q(sid), p_media=J([]))
        c.err("owner", "PET_HOTEL_TIPE", "public.pet_hotel_escalate", p_stay_id=q(s), p_alasan=q("sesak napas"), p_request_key=q(str(uuid.uuid4())))
        s2 = c.siap("X2b")
        c.err("owner", "IDEMPOTENCY_CONFLICT", "public.pet_hotel_escalate", p_stay_id=q(s2), p_alasan=q("sesak napas"), p_request_key=q(kk))
        R.ok(c.scalar(f"select stay_type from public.inpatient_records where id='{s2}';") == "pet_hotel")

    @k("X3 eskalasi: alasan wajib (3-500), hanya pet hotel aktif, bukan yang sakit/pulang")
    def _():
        s = c.siap("X3")
        for alasan in (None, "ab", "x" * 501):
            c.err("doctor", "PET_HOTEL_ALASAN", "public.pet_hotel_escalate", p_stay_id=q(s), p_alasan=q(alasan), p_request_key=q(str(uuid.uuid4())))
        c.err("doctor", "PET_HOTEL_ALASAN", "public.pet_hotel_escalate", p_stay_id=q(s), p_alasan=q("demam"), p_request_key=q("pendek"))
        R.ok(c.scalar(f"select stay_type from public.inpatient_records where id='{s}';") == "pet_hotel" and c.hitung("pet_hotel_escalation") == 0)
        c.err("doctor", "PET_HOTEL_TIPE", "public.pet_hotel_escalate", p_stay_id=q(c.stay("X3s", tipe="sakit")), p_alasan=q("demam"), p_request_key=q(str(uuid.uuid4())))
        c.err("doctor", "PET_HOTEL_SELESAI", "public.pet_hotel_escalate", p_stay_id=q(c.stay("X3p", pulang=(0, "03:00"), kondisi="sembuh", masuk_hari=1)), p_alasan=q("demam"), p_request_key=q(str(uuid.uuid4())))

    @k("X4 dokter cabang lain tidak bisa mengeskalasi tamu cabang ini")
    def _():
        s = c.stay("X4", branch=CAB_B)
        c.checkin("owner", s)
        c.err("doctor", "ACCESS_DENIED", "public.pet_hotel_escalate", p_stay_id=q(s), p_alasan=q("demam"), p_request_key=q(str(uuid.uuid4())))

    @k("X5 jadwal hari eskalasi: slot sesudah waktu eskalasi tidak lagi direncanakan")
    def _():
        s = c.siap("X5", masuk_hari=1)
        before = c.scalar(f"select count(*) from clinic_private.pet_hotel_slots('{s}','{tgl(0)}','{tgl(0)}');")
        R.ok(before == "3")
        c.val("doctor", "public.pet_hotel_escalate", p_stay_id=q(s), p_alasan=q("demam"), p_request_key=q(str(uuid.uuid4())))
        c.sql(f"update public.pet_hotel_plan set berakhir_at = {ts(0, '13:30')} where stay_id='{s}';")
        R.ok(c.scalar(f"select string_agg(jam::text,',' order by jam) from clinic_private.pet_hotel_slots('{s}','{tgl(0)}','{tgl(0)}');") == "08:00:00,13:00:00")


# ───────────── bagian 9: pembagian ke pemilik ─────────────
def sec_bagi(c, R):
    k = R.kasus

    @k("B1 catat pembagian: 1/3/7 hari, kadaluarsa dihitung, tercatat siapa; idempoten; kunci sama isi beda = konflik")
    def _():
        s = c.siap("B1")
        sid = c.catat("staff_a", s, media=c.media(s, 3))
        ids = c.scalar(f"select string_agg(id::text, ',' order by id) from public.pet_hotel_media where session_id='{sid}';").split(",")
        arr = "array[" + ",".join(f"'{i}'" for i in ids[:2]) + "]::uuid[]"
        kk = str(uuid.uuid4())
        r = c.call("staff_a", "public.pet_hotel_share_record", p_stay_id=q(s), p_media_ids=arr, p_hari="3", p_request_key=q(kk))
        R.ok(r["already_applied"] is False and r["expires_at"])
        R.ok(c.scalar(f"select hari||'|'||cardinality(media_ids)||'|'||created_by||'|'||(expires_at - created_at = interval '3 days')::text from public.pet_hotel_share where id='{r['id']}';") == f"3|2|{V['staff_a']}|true")
        r2 = c.call("staff_a", "public.pet_hotel_share_record", p_stay_id=q(s), p_media_ids=arr, p_hari="3", p_request_key=q(kk))
        R.ok(r2["already_applied"] is True and r2["id"] == r["id"] and c.hitung("pet_hotel_share") == 1)
        c.err("staff_a", "IDEMPOTENCY_CONFLICT", "public.pet_hotel_share_record", p_stay_id=q(s), p_media_ids=arr, p_hari="7", p_request_key=q(kk))
        for hari in (1, 7):
            R.ok(c.call("staff_a", "public.pet_hotel_share_record", p_stay_id=q(s), p_media_ids=arr, p_hari=str(hari), p_request_key=q(str(uuid.uuid4())))["id"])
        d = c.detail("staff_a", s)
        R.ok(len(d["bagi"]) == 3)

    @k("B2 pembagian ditolak: masa berlaku selain 1/3/7, kosong, >6, media tersembunyi, media tamu lain; staf cabang lain")
    def _():
        s = c.siap("B2")
        other = c.siap("B2b")
        sid = c.catat("staff_a", s, media=c.media(s, 2))
        oid = c.catat("staff_a", other, media=c.media(other, 1))
        ids = c.scalar(f"select string_agg(id::text, ',' order by id) from public.pet_hotel_media where session_id='{sid}';").split(",")
        om = c.scalar(f"select id from public.pet_hotel_media where session_id='{oid}';")
        def err(arr, hari, kode="PET_HOTEL_", who="staff_a"):
            c.err(who, kode, "public.pet_hotel_share_record", p_stay_id=q(s), p_media_ids=arr, p_hari=str(hari), p_request_key=q(str(uuid.uuid4())))
        ok_arr = f"array['{ids[0]}']::uuid[]"
        err(ok_arr, 2)
        err(ok_arr, 30)
        err("array[]::uuid[]", 3)
        err("array[" + ",".join(f"'{uuid.uuid4()}'" for _ in range(7)) + "]::uuid[]", 3)
        err(f"array['{om}']::uuid[]", 3)
        err(f"array['{uuid.uuid4()}']::uuid[]", 3)
        mid = ids[0]
        c.val("staff_a", "public.pet_hotel_media_hide", p_media_id=q(mid), p_alasan=q("buram"))
        err(ok_arr, 3)
        err(f"array['{ids[1]}']::uuid[]", 3, "ACCESS_DENIED", "staff_b")
        R.ok(c.hitung("pet_hotel_share") == 0)

    @k("B3 pembagian tetap bisa dicatat sesudah check-out dan sesudah eskalasi (laporan dikirim setelah pulang); tidak mengubah apa pun selain catatan pembagian")
    def _():
        s = c.siap("B3")
        sid = c.catat("staff_a", s, media=c.media(s, 1))
        mid = c.scalar(f"select id from public.pet_hotel_media where session_id='{sid}';")
        c.admin(f"update public.inpatient_records set discharged_at=now(), condition_status='sembuh' where id='{s}';")
        r = c.call("staff_a", "public.pet_hotel_share_record", p_stay_id=q(s), p_media_ids=f"array['{mid}']::uuid[]", p_hari="7", p_request_key=q(str(uuid.uuid4())))
        R.ok(r["expires_at"])
        s2 = c.siap("B3b")
        sid2 = c.catat("staff_a", s2, media=c.media(s2, 1))
        mid2 = c.scalar(f"select id from public.pet_hotel_media where session_id='{sid2}';")
        c.val("doctor", "public.pet_hotel_escalate", p_stay_id=q(s2), p_alasan=q("demam"), p_request_key=q(str(uuid.uuid4())))
        R.ok(c.call("staff_a", "public.pet_hotel_share_record", p_stay_id=q(s2), p_media_ids=f"array['{mid2}']::uuid[]", p_hari="1", p_request_key=q(str(uuid.uuid4())))["id"])
        R.ok(c.hitung("pet_hotel_session") == 2 and c.hitung("pet_hotel_media") == 2)


# ───────────── bagian 10: laporan ─────────────
def sec_laporan(c, R):
    k = R.kasus

    @k("R1 laporan per cabang: tamu, hari inap, kepatuhan, sesi tambahan, foto; per hari: hunian")
    def _():
        a1 = c.siap("R1a", masuk_hari=2)
        a2 = c.siap("R1b", masuk_hari=1)
        bb = c.stay("R1c", branch=CAB_B, masuk_hari=2)
        c.checkin("owner", bb)
        c.catat("staff_a", a1, slot=1)
        c.catat("staff_a", a1, slot=2, sesi={"status": "dilewati", "catatan": "kucing tidur", "kondisi": None, "paramedic_id": None})
        c.catat("staff_a", a1, media=c.media(a1, 2))
        asof = f"{HARI}T21:00:00+07:00"
        rep = c.call("owner", "public.pet_hotel_report", p_dari=q(tgl(-2)), p_sampai=q(HARI), p_branch="null", p_asof=q(asof) + "::timestamptz")
        cab = {x["branch_id"]: x for x in rep["per_cabang"]}
        R.ok(set(cab) == {CAB_A, CAB_B}, list(cab))
        a = cab[CAB_A]
        R.ok(a["tamu"] == 2 and a["hari_inap"] == 3 + 2, a)
        R.ok(a["sesi_total"] == 3 and a["sesi_tambahan"] == 1 and a["media"] == 2, a)
        # jatuh tempo (sampai 21:00): a1: 3 hari x3 = 9 slot (masuk 07:00 hari-2: semua), a2: masuk hari-1 07:00 => 2 hari x3 = 6; total 15
        R.ok(a["jatuh_tempo"] == 15 and a["selesai"] == 1 and a["dilewati"] == 1 and a["tanpa_catatan"] == 13, a)
        R.ok(a["kepatuhan_pct"] == round(100 * 1 / 15), a)
        R.ok(cab[CAB_B]["tamu"] == 1 and cab[CAB_B]["hari_inap"] == 3 and cab[CAB_B]["jatuh_tempo"] == 9 and cab[CAB_B]["selesai"] == 0 and cab[CAB_B]["kepatuhan_pct"] == 0)
        hunian = {x["tanggal"]: x["hunian"] for x in rep["per_hari"]}
        R.ok(hunian == {tgl(-2): 2, tgl(-1): 3, tgl(0): 3}, hunian)
        _ = a2

    @k("R2 laporan menghormati cabang: staf A hanya melihat A; filter cabang; cabang terlarang ditolak")
    def _():
        c.siap("R2a")
        bb = c.stay("R2b", branch=CAB_B)
        c.checkin("owner", bb)
        rep = c.call("staff_a", "public.pet_hotel_report", p_dari=q(tgl(-1)), p_sampai=q(HARI), p_branch="null", p_asof="now()")
        R.ok([x["branch_id"] for x in rep["per_cabang"]] == [CAB_A])
        rep = c.call("owner", "public.pet_hotel_report", p_dari=q(tgl(-1)), p_sampai=q(HARI), p_branch=q(CAB_B), p_asof="now()")
        R.ok([x["branch_id"] for x in rep["per_cabang"]] == [CAB_B])
        c.err("staff_a", "ACCESS_DENIED", "public.pet_hotel_report", p_dari=q(tgl(-1)), p_sampai=q(HARI), p_branch=q(CAB_B), p_asof="now()")

    @k("R3 rentang tidak sah ditolak; rentang kosong = struktur kosong; satu hari = satu baris hunian")
    def _():
        for dari, sampai in ((tgl(-1), tgl(-3)), (tgl(-200), HARI), ("null", "null")):
            c.err("owner", "PET_HOTEL_RENTANG", "public.pet_hotel_report", p_dari=q(dari) if dari != "null" else "null", p_sampai=q(sampai) if sampai != "null" else "null", p_branch="null", p_asof="now()")
        rep = c.call("owner", "public.pet_hotel_report", p_dari=q(HARI), p_sampai=q(HARI), p_branch="null", p_asof="now()")
        R.ok(rep["per_cabang"] == [] and rep["per_hari"] == [{"tanggal": HARI, "hunian": 0}], rep)
        R.ok(c.call("owner", "public.pet_hotel_report", p_dari=q(tgl(-92)), p_sampai=q(HARI), p_branch="null", p_asof="now()")["per_hari"].__len__() == 93)

    @k("R4 hunian: tamu pulang tidak dihitung sesudah tanggal pulang; tamu sakit (eskalasi) tetap dihitung bila punya rencana")
    def _():
        p = c.stay("R4p", masuk_hari=3, pulang=(1, "10:00"), kondisi="sembuh")
        c.sql(f"insert into public.pet_hotel_plan(stay_id,branch_id,tgl_masuk,makanan_dari,feeding_jam,last_request_key,last_request_hash,created_by) values ('{p}','{CAB_A}','{tgl(-3)}','pemilik','{{}}','kunci-r4p-xx','h','{V['staff_a']}');")
        rep = c.call("owner", "public.pet_hotel_report", p_dari=q(tgl(-3)), p_sampai=q(HARI), p_branch="null", p_asof="now()")
        hunian = {x["tanggal"]: x["hunian"] for x in rep["per_hari"]}
        R.ok(hunian == {tgl(-3): 1, tgl(-2): 1, tgl(-1): 1, tgl(0): 0}, hunian)
        R.ok(rep["per_cabang"][0]["hari_inap"] == 3, rep["per_cabang"])


# ───────────── bagian 11: kebijakan storage ─────────────
def sec_storage(c, R):
    k = R.kasus

    @k("T1 kebijakan tulis: hanya jalur sah ke tamu pet hotel aktif di cabang yang boleh diakses oleh peran klinik")
    def _():
        s = c.siap("T1")
        p = c.path(s)
        R.ok(c.val("staff_a", "public.pet_hotel_berkas_boleh_tulis", p_name=q(p)) == "true")
        for who in ("owner", "admin", "doctor"):
            R.ok(c.val(who, "public.pet_hotel_berkas_boleh_tulis", p_name=q(p)) == "true", who)
        for who in ("staff_b", "finance", "off", "ao"):
            R.ok(c.val(who, "public.pet_hotel_berkas_boleh_tulis", p_name=q(p)) == "false", who)
        for salah in (c.path(s, cabang=CAB_B), c.path(str(uuid.uuid4())), f"{CAB_A}/{s}/x.jpg", f"{CAB_A}/{s}/{uuid.uuid4()}.exe", "", f"{s}/{uuid.uuid4()}.jpg"):
            R.ok(c.val("staff_a", "public.pet_hotel_berkas_boleh_tulis", p_name=q(salah)) == "false", salah)
        sakit = c.stay("T1s", tipe="sakit")
        R.ok(c.val("staff_a", "public.pet_hotel_berkas_boleh_tulis", p_name=q(c.path(sakit))) == "false")
        pul = c.stay("T1p", pulang=(0, "03:00"), kondisi="sembuh", masuk_hari=1)
        R.ok(c.val("staff_a", "public.pet_hotel_berkas_boleh_tulis", p_name=q(c.path(pul))) == "false")

    @k("T2 kebijakan baca: berkas terdaftar dibaca yang punya akses cabang (bukan cabang lain, bukan Admin Online); belum terdaftar hanya pengunggah")
    def _():
        s = c.siap("T2")
        m = c.media(s, 1)
        c.catat("staff_a", s, media=m)
        p = m[0]["path"]
        for who, hasil in (("staff_a", "true"), ("owner", "true"), ("admin", "true"), ("finance", "true"), ("staff_b", "false"), ("ao", "false"), ("off", "false")):
            R.ok(c.val(who, "public.pet_hotel_berkas_boleh_baca", p_name=q(p), p_owner=q(V["staff_a"])) == hasil, who)
        lepas = c.path(s)
        R.ok(c.val("staff_a", "public.pet_hotel_berkas_boleh_baca", p_name=q(lepas), p_owner=q(V["staff_a"])) == "true")
        R.ok(c.val("owner", "public.pet_hotel_berkas_boleh_baca", p_name=q(lepas), p_owner=q(V["staff_a"])) == "false")
        R.ok(c.val("staff_a", "public.pet_hotel_berkas_boleh_baca", p_name=q(lepas), p_owner="null") == "false")

    @k("T3 kebijakan hapus: hanya unggahan sendiri yang belum terdaftar; berkas terdaftar tidak bisa dihapus siapa pun")
    def _():
        s = c.siap("T3")
        m = c.media(s, 1)
        c.catat("staff_a", s, media=m)
        for who in ("staff_a", "owner", "admin"):
            R.ok(c.val(who, "public.pet_hotel_berkas_boleh_hapus", p_name=q(m[0]["path"]), p_owner=q(V[who])) == "false", who)
        lepas = c.path(s)
        R.ok(c.val("staff_a", "public.pet_hotel_berkas_boleh_hapus", p_name=q(lepas), p_owner=q(V["staff_a"])) == "true")
        R.ok(c.val("staff_b", "public.pet_hotel_berkas_boleh_hapus", p_name=q(lepas), p_owner=q(V["staff_a"])) == "false")
        R.ok(c.val("ao", "public.pet_hotel_berkas_boleh_hapus", p_name=q(lepas), p_owner=q(V["ao"])) == "false")

    @k("T4 unggah/baca/hapus sungguhan lewat tabel storage.objects sebagai pengguna (kebijakan RLS bekerja)")
    def _():
        s = c.siap("T4")
        p = c.path(s)
        c.sql("grant select, insert, delete on storage.objects to authenticated;")
        c.jalan("staff_a", f"insert into storage.objects(bucket_id,name,owner,owner_id) values ('pet-hotel-media',{q(p)},'{V['staff_a']}','{V['staff_a']}');")
        c.tolak_sql("staff_b", "row-level security", f"insert into storage.objects(bucket_id,name,owner,owner_id) values ('pet-hotel-media',{q(c.path(s))},'{V['staff_b']}','{V['staff_b']}');")
        c.tolak_sql("ao", "row-level security", f"insert into storage.objects(bucket_id,name,owner,owner_id) values ('pet-hotel-media',{q(c.path(s))},'{V['ao']}','{V['ao']}');")
        c.tolak_sql("staff_a", "row-level security", f"insert into storage.objects(bucket_id,name,owner,owner_id) values ('pet-hotel-media','{CAB_A}/{s}/x.jpg','{V['staff_a']}','{V['staff_a']}');")
        n = lambda who: int(c.scalar(f"begin; {c.sesi(who)} select count(*) from storage.objects where bucket_id='pet-hotel-media'; commit;"))
        R.ok(n("staff_a") == 1 and n("owner") == 0 and n("staff_b") == 0)
        c.catat("staff_a", s, media=[{"path": p, "type": "foto", "mime": "image/jpeg", "size": 1000}])
        R.ok(n("owner") == 1 and n("admin") == 1 and n("staff_b") == 0 and n("ao") == 0)
        c.jalan("staff_a", f"delete from storage.objects where bucket_id='pet-hotel-media' and name={q(p)};")
        R.ok(c.scalar(f"select count(*) from storage.objects where name={q(p)};") == "1")   # terdaftar: tidak terhapus


# ───────────── bagian 12: penagihan & arsip tidak tersentuh ─────────────
def sec_tagihan(c, R):
    k = R.kasus
    TABEL_UANG = ["invoices", "invoice_items", "prescription_items", "clinic_inpatient_billable_entries", "items", "invoice_payments", "clinic_customer_advances", "medical_records", "visits", "journal_entries"]

    def sidik():
        return {t: c.scalar(f"select count(*)||'|'||coalesce(md5(string_agg(x::text, '' order by x::text)),'') from public.{t} x;") for t in TABEL_UANG}

    @k("P1 seluruh alur pet hotel (check-in, visit, foto, koreksi, bagi, eskalasi) tidak mengubah invoice, item tagihan, resep, harga, jurnal, kunjungan")
    def _():
        c.sql("""begin; set local session_replication_role = replica;
          insert into public.items(id,code,name,unit,item_type,is_active,sell_price) values ('99000000-0000-4000-8000-000000000001','PH1','Pet Hotel Kucing Tanpa Makan Klinik','hari','Jasa',true,60000);
          commit;""")
        s = c.siap("P1")
        vid = c.scalar(f"select visit_id from public.inpatient_records where id='{s}';")
        c.sql(f"""begin; set local session_replication_role = replica;
          insert into public.medical_records(id,visit_id,diagnosis) values ('99000000-0000-4000-8000-0000000000a1','{vid}','sehat');
          insert into public.prescription_items(medical_record_id,nama_obat,item_id,qty,harga,satuan,jenis) values ('99000000-0000-4000-8000-0000000000a1','Pet Hotel Kucing Tanpa Makan Klinik','99000000-0000-4000-8000-000000000001',2,60000,'hari','jasa');
          commit;""")
        sebelum = sidik()
        sid = c.catat("staff_a", s, slot=1, media=c.media(s, 2))
        c.catat("staff_a", s, sesi={"jenis": "mandi"})
        c.val("staff_a", "public.pet_hotel_session_edit", p_session_id=q(sid), p_patch=J({"kondisi": "lesu"}), p_alasan=q("perbaikan"), p_request_key=q(str(uuid.uuid4())))
        mid = c.scalar(f"select id from public.pet_hotel_media where session_id='{sid}' limit 1;")
        c.val("staff_a", "public.pet_hotel_share_record", p_stay_id=q(s), p_media_ids=f"array['{mid}']::uuid[]", p_hari="3", p_request_key=q(str(uuid.uuid4())))
        c.checkin("staff_a", s, c.rencana(porsi="3 cup"), alasan="uji perubahan")
        c.board(); c.detail("staff_a", s)
        c.call("owner", "public.pet_hotel_report", p_dari=q(tgl(-2)), p_sampai=q(HARI), p_branch="null", p_asof="now()")
        c.val("doctor", "public.pet_hotel_escalate", p_stay_id=q(s), p_alasan=q("demam"), p_request_key=q(str(uuid.uuid4())))
        R.ok(sidik() == sebelum, {t: (sebelum[t], v) for t, v in sidik().items() if v != sebelum[t]})
        R.ok(c.scalar("select harga::text from public.prescription_items where nama_obat like 'Pet Hotel%';") == "60000.00" and c.scalar("select sell_price::text from public.items where code='PH1';") == "60000.00")
        R.ok(c.hitung("invoices") == 0 and c.hitung("invoice_items") == 0)

    @k("P2 arsip: kunjungan dengan rawat inap pet hotel + sesi tetap HARD (riwayat rawat inap), diblokir diarsipkan")
    def _():
        s = c.siap("P2")
        c.catat("staff_a", s, slot=1, media=c.media(s, 1))
        vid = c.scalar(f"select visit_id from public.inpatient_records where id='{s}';")
        cl = json.loads(c.scalar(f"select clinic_private.visit_archive_classify('{vid}')::text;"))
        R.ok(any("rawat inap" in h for h in cl["hard"]), cl)
        c.admin(f"update public.inpatient_records set discharged_at=now(), condition_status='sembuh' where id='{s}';")
        cl = json.loads(c.scalar(f"select clinic_private.visit_archive_classify('{vid}')::text;"))
        R.ok(any("riwayat rawat inap" in h for h in cl["hard"]), cl)

    @k("P3 rawat inap pet hotel dengan sesi tidak bisa dihapus (riwayat dilindungi FK) dan catatan harian lama tetap jalan")
    def _():
        s = c.siap("P3")
        c.catat("staff_a", s, slot=1)
        c.tolak_sql(None, "violates foreign key constraint", f"delete from public.inpatient_records where id='{s}';")
        c.admin(f"insert into public.inpatient_daily_logs(inpatient_record_id,condition_note,log_date,log_kind) values ('{s}','catatan harian lama tetap jalan',current_date,'monitoring');")
        R.ok(c.hitung("inpatient_daily_logs", f"inpatient_record_id='{s}'") == 1)

    @k("P4 batal: blok 'drop/delete' di kepala migrasi dijalankan = semua objek pet hotel hilang, objek lama tetap, tracking katalog/registri kembali")
    def _():
        import re as _re
        s_ = c.siap("P4")
        c.catat("staff_a", s_, slot=1, media=c.media(s_, 1))
        n_lama = int(c.scalar("select count(*) from pg_proc p where p.pronamespace::regnamespace::text in ('public','clinic_private','admin_online_private','role_settings_private') and p.proname not like '%pet\\_hotel%';"))
        n_ranap = c.hitung("inpatient_records")
        blok, cur = [], None
        for l in MIGRASI.read_text().splitlines():
            if _re.match(r"^--   (drop|delete) ", l):
                cur = l[2:].strip(); blok.append(cur)
            elif cur is not None and _re.match(r"^--     \S", l):
                blok[-1] += " " + l[2:].strip()
            else:
                cur = None
        R.ok(len(blok) >= 8, blok)
        R.ok(c.scalar("select count(*) from role_settings_private.submenu_catalog where id='klinik.pet-hotel' and module_id='klinik';") == "1")
        c.admin("\n".join(x if x.endswith(";") else x + ";" for x in blok))
        R.ok(c.scalar("select count(*) from pg_class where relnamespace='public'::regnamespace and relname like 'pet\\_hotel\\_%';") == "0")
        R.ok(c.scalar("select count(*) from pg_proc p where p.proname like '%pet\\_hotel%';") == "0")
        R.ok(c.scalar("select count(*) from pg_policies where policyname like 'pet\\_hotel\\_%';") == "0")
        R.ok(c.scalar("select count(*) from public.activity_log_sources where entity like 'pet\\_hotel\\_%';") == "0")
        R.ok(c.scalar("select count(*) from role_settings_private.submenu_catalog where id='klinik.pet-hotel';") == "0")
        R.ok(int(c.scalar("select count(*) from pg_proc p where p.pronamespace::regnamespace::text in ('public','clinic_private','admin_online_private','role_settings_private') and p.proname not like '%pet\\_hotel%';")) == n_lama)
        R.ok(c.hitung("inpatient_records") == n_ranap)


def semua_bagian():
    return {"skema": sec_skema, "checkin": sec_checkin, "jadwal": sec_jadwal, "sesi": sec_sesi, "media": sec_media, "koreksi": sec_koreksi, "gerbang": sec_gerbang,
            "eskalasi": sec_eskalasi, "bagi": sec_bagi, "laporan": sec_laporan, "storage": sec_storage, "tagihan": sec_tagihan}


# ───────────── mutan ─────────────
S_ = semua_bagian
ANCHORS = {
    # nama: (lama, baru, bagian)
    "ao_actor": ("  perform admin_online_private.deny_admin_online();\n  if coalesce(auth.role(), '') <> 'authenticated' or auth.uid() is null\n     or not exists (select 1 from public.profiles where id = auth.uid() and is_active) then",
                 "  if coalesce(auth.role(), '') <> 'authenticated' or auth.uid() is null\n     or not exists (select 1 from public.profiles where id = auth.uid() and is_active) then", ["gerbang"]),
    "modul_klinik": ("  if p_tulis and not public.inpatient_clinic_module_access() then", "  if false then", ["gerbang"]),
    "cabang_stay": ("  if not found or not public.user_can_access_branch(r.branch_id) then\n    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: rawat inap tidak dapat diakses';",
                    "  if not found then\n    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: rawat inap tidak dapat diakses';", ["gerbang"]),
    "tipe_pet_hotel": ("    if r.stay_type is distinct from 'pet_hotel' then\n      raise exception using errcode = 'P0001', message = 'PET_HOTEL_TIPE: hanya untuk rawat inap bertipe Pet hotel';\n    end if;",
                       "", ["checkin", "sesi"]),
    "belum_pulang": ("    if r.discharged_at is not null then\n      raise exception using errcode = 'P0001', message = 'PET_HOTEL_SELESAI", "    if false then\n      raise exception using errcode = 'P0001', message = 'PET_HOTEL_SELESAI", ["checkin", "sesi"]),
    "hash_checkin": ("    if v_old.last_request_hash is distinct from v_hash then\n      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT: kunci check-in", "    if false then\n      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT: kunci check-in", ["checkin"]),
    "alasan_ubah_plan": ("  if v_alasan is null or length(v_alasan) < 3 then\n    raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: rencana check-in sudah ada", "  if false then\n    raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: rencana check-in sudah ada", ["checkin"]),
    "snapshot_plan": ("values ('plan', v_old.id, v_old.stay_id, v_old.branch_id, to_jsonb(v_old), v_alasan", "values ('plan', v_old.id, v_old.stay_id, v_old.branch_id, '{}'::jsonb, v_alasan", ["checkin"]),
    "jam_format": ("j !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'", "false", ["checkin"]),
    "slot_unik": ("create unique index pet_hotel_session_slot_uq on public.pet_hotel_session (stay_id, tanggal, slot) where slot is not null;", "", ["sesi", "laporan"]),
    "tanggal_depan": ("  if p_tanggal > v_hari_ini then", "  if false then", ["sesi"]),
    "mundur_hari": ("'mundur_hari', 2,", "'mundur_hari', 200,", ["sesi"]),
    "media_maks": ("'media_maks', 6,", "'media_maks', 60,", ["media"]),
    "video_maks": ("'video_maks', 2,", "'video_maks', 20,", ["media"]),
    "foto_maks": ("'foto_maks_byte', 5242880,", "'foto_maks_byte', 52428800,", ["media"]),
    "path_cabang": ("v_path !~ ('^' || p_sesi.branch_id::text || '/' || p_sesi.stay_id::text || '/", "v_path !~ ('^[0-9a-f-]{36}/' || p_sesi.stay_id::text || '/", ["media"]),
    "objek_milik": ("coalesce(o.owner_id, o.owner::text) = $3)'\n    into v using 'pet-hotel-media', p_path, auth.uid()::text;", "coalesce(o.owner_id, o.owner::text) = $3 or true)'\n    into v using 'pet-hotel-media', p_path, auth.uid()::text;", ["media"]),
    "media_unik": ("storage_path text not null unique check", "storage_path text not null check", ["media"]),
    "hide_alasan": ("  if v_alasan is null or length(v_alasan) < 3 or length(v_alasan) > 500 then\n    raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: isi alasan menyembunyikan", "  if false then\n    raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: isi alasan menyembunyikan", ["media"]),
    "edit_alasan": ("  if v_alasan is null or length(v_alasan) < 3 then\n    raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: isi alasan koreksi", "  if false then\n    raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: isi alasan koreksi", ["koreksi"]),
    "edit_snapshot": ("values ('session', s.id, s.stay_id, s.branch_id, to_jsonb(s), v_alasan", "values ('session', s.id, s.stay_id, s.branch_id, '{}'::jsonb, v_alasan", ["koreksi"]),
    "edit_append_only": ("create trigger pet_hotel_edits_append_only before update or delete on public.pet_hotel_edits for each row execute function public.guard_pet_hotel_append_only();", "", ["koreksi"]),
    "sesi_identitas": ("  if new.stay_id is distinct from old.stay_id or new.branch_id is distinct from old.branch_id or new.tanggal is distinct from old.tanggal\n     or new.slot is distinct from old.slot or",
                       "  if new.stay_id is distinct from old.stay_id or new.branch_id is distinct from old.branch_id\n     or", ["koreksi"]),
    "media_tak_hapus": ("  if tg_op = 'DELETE' or tg_op = 'TRUNCATE' then\n    raise exception using errcode = '42501', message = 'PET_HOTEL_TETAP: foto/video pet hotel tidak bisa dihapus", "  if tg_op = 'TRUNCATE' then\n    raise exception using errcode = '42501', message = 'PET_HOTEL_TETAP: foto/video pet hotel tidak bisa dihapus", ["media"]),
    "esk_peran": ("  if not exists (select 1 from public.profiles where id = auth.uid() and role in ('DOCTOR', 'OWNER', 'ADMIN', 'ADMIN_UMUM')) then", "  if false then", ["gerbang", "eskalasi"]),
    "esk_tipe": ("  update public.inpatient_records set stay_type = 'sakit' where id = p_stay_id;", "", ["eskalasi"]),
    "esk_jadwal": ("  update public.pet_hotel_plan set berakhir_at = now() where stay_id = p_stay_id and berakhir_at is null;", "", ["eskalasi"]),
    "esk_log": ("  insert into public.inpatient_status_log(inpatient_record_id, previous_status, new_status, changed_by, notes)\n  values (p_stay_id, r.condition_status, r.condition_status, auth.uid(), 'Pindah dari Pet hotel", "  insert into public.inpatient_status_log(inpatient_record_id, previous_status, new_status, changed_by, notes)\n  select p_stay_id, r.condition_status, r.condition_status, auth.uid(), 'Pindah dari Pet hotel", ["eskalasi"]),
    "slot_sebelum_masuk": ("     and ((d.d::date + j.t::time) at time zone 'Asia/Jakarta') >= r.admitted_at\n", "", ["jadwal"]),
    "slot_setelah_pulang": ("     and (r.discharged_at is null or ((d.d::date + j.t::time) at time zone 'Asia/Jakarta') <= r.discharged_at)\n", "", ["jadwal"]),
    "terlewat_menit": ("'terlewat_menit', 60,", "'terlewat_menit', 600,", ["jadwal"]),
    "wib_utc": ("  select (p_ts at time zone 'Asia/Jakarta')::date", "  select (p_ts at time zone 'UTC')::date", ["jadwal", "checkin"]),
    "share_tersembunyi": ("m.id = any (v_ids) and m.stay_id = p_stay_id and m.hidden_at is null) <> cardinality(v_ids)", "m.id = any (v_ids) and m.stay_id = p_stay_id) <> cardinality(v_ids)", ["bagi"]),
    "share_stay": ("m.id = any (v_ids) and m.stay_id = p_stay_id and m.hidden_at is null) <> cardinality(v_ids)", "m.id = any (v_ids) and m.hidden_at is null) <> cardinality(v_ids)", ["bagi"]),
    "share_hari": ("or p_hari is null or not (v_cfg -> 'bagi_hari') @> to_jsonb(p_hari) then", "or p_hari is null then", ["bagi"]),
    "paramedis": ("    v_para_nama := public.clinic_staff_name(v_para, r.branch_id, 'paramedic');", "    v_para_nama := 'x';", ["sesi"]),
    "dilewati_alasan": ("    if v_catatan is null or length(v_catatan) < 3 then\n      raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: slot yang dilewati", "    if false then\n      raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: slot yang dilewati", ["sesi"]),
    "kepatuhan_dilewati": ("'selesai_jatuh_tempo', count(*) filter (where status = 'selesai' and planned_at <= p_asof),", "'selesai_jatuh_tempo', count(*) filter (where status in ('selesai', 'dilewati') and planned_at <= p_asof),", ["jadwal"]),
    "hunian": ("and d.d::date <= coalesce(clinic_private.pet_hotel_wib(st.discharged_at), v_hari_ini))) order by d.d)", "and true)) order by d.d)", ["laporan"]),
    "revoke_tabel": ("revoke all on table public.pet_hotel_plan, public.pet_hotel_session, public.pet_hotel_media, public.pet_hotel_edits, public.pet_hotel_share, public.pet_hotel_escalation\n  from public, anon, authenticated, service_role;",
                     "revoke all on table public.pet_hotel_plan, public.pet_hotel_session, public.pet_hotel_media, public.pet_hotel_edits, public.pet_hotel_share, public.pet_hotel_escalation\n  from public, anon, service_role;", ["skema", "koreksi"]),
    "baca_cabang_storage": ("  if found then return public.user_can_access_branch(m.branch_id); end if;", "  if found then return true; end if;", ["storage"]),
    "hapus_terdaftar": ("  if exists (select 1 from public.pet_hotel_media where storage_path = p_name) then return false; end if;\n  return p_owner is not null and p_owner = auth.uid()::text;", "  return p_owner is not null and p_owner = auth.uid()::text;", ["storage"]),
    "bucket_publik": ("insert into storage.buckets(id, name, public) select 'pet-hotel-media', 'pet-hotel-media', false\non conflict (id) do update set public = false;", "insert into storage.buckets(id, name, public) select 'pet-hotel-media', 'pet-hotel-media', true\non conflict (id) do update set public = true;", ["skema"]),
    "tagihan_sentuh": ("  update public.pet_hotel_plan set berakhir_at = now() where stay_id = p_stay_id and berakhir_at is null;", "  update public.pet_hotel_plan set berakhir_at = now() where stay_id = p_stay_id and berakhir_at is null;\n  update public.prescription_items set harga = harga + 1 where nama_obat like 'Pet Hotel%';", ["tagihan"]),
}


# ───────────── pelari ─────────────
def nuevo(pg, nama, teks, dasar="tpl_base"):
    pg.sql(f"drop database if exists {nama} with (force);")
    pg.sql(f"create database {nama} template {dasar};")
    pg.sql_db(nama, "alter table storage.objects add column if not exists owner_id text;")
    if teks:
        pg.sql_db(nama, "alter default privileges for role postgres in schema clinic_private grant all on functions to anon, authenticated, service_role;"
                        "alter default privileges for role postgres in schema clinic_private grant all on tables to anon, authenticated, service_role;")
        pg.sql_db(nama, "begin;\n" + teks + "\ncommit;")
        pg.sql_db(nama, "select admin_online_private.fence_all(); select admin_online_private.guard_all();")
    pg.sql_db(nama, fixture_dasar())
    return Ctx(pg, nama)


def jalankan_bagian(pg, teks, nama_db, bagian=None, R=None):
    R = R or Rek()
    for nama, fn in semua_bagian().items():
        if bagian and nama not in bagian:
            continue
        db = f"{nama_db}_{nama}"
        try:
            nuevo(pg, db + "_t", teks)
            c = Ctx(pg, db)
            c.tpl = db + "_t"
            c.fresh()
            R.ctx = c
            fn(c, R)
        except Exception as e:  # noqa: BLE001
            import traceback
            R.hasil.append((f"SECTION {nama} runtuh", False, (str(e)[:300] + " @ " + " | ".join(traceback.format_exc().splitlines()[-4:-1]))[:700]))
        finally:
            R.ctx = None
            pg.sql(f"drop database if exists {db} with (force);")
            pg.sql(f"drop database if exists {db}_t with (force);")
    return R


def main():
    global HARI
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pg-bin", default=os.environ.get("KAMO_PG_BIN", "/usr/lib/postgresql/16/bin"))
    ap.add_argument("--baseline", action="store_true")
    ap.add_argument("--mutants", action="store_true")
    ap.add_argument("--only", default="")
    ap.add_argument("--sections", default="")
    ap.add_argument("--attach", default="")
    ap.add_argument("--json", default="")
    args = ap.parse_args()
    asli = MIGRASI.read_text()
    laporan = {"mode": "baseline" if args.baseline else "mutants" if args.mutants else "green"}
    pg_ctx = mk.Attached(args.pg_bin, args.attach) if args.attach else mk.DB(args.pg_bin)
    pilih_bagian = {x for x in args.sections.split(",") if x} or None
    with pg_ctx as pg:
        if not args.attach:
            build_chain(pg)
            pg.sql("create database tpl_base template postgres;")
        HARI = pg.sql_db("tpl_base", "select (now() at time zone 'Asia/Jakarta')::date::text;")
        print("chain siap; HARI =", HARI, flush=True)
        if args.baseline:
            R = jalankan_bagian(pg, None, "rb", pilih_bagian)
            gagal = [h for h in R.hasil if not h[1]]
            for n, ok, rinci in R.hasil:
                print(("PASS " if ok else "FAIL ") + n, flush=True)
            laporan.update(total=len(R.hasil), gagal=len(gagal))
            print(f"RED: {len(gagal)}/{len(R.hasil)} kasus gagal tanpa migrasi", flush=True)
            assert gagal, "baseline harus gagal"
        elif args.mutants:
            varian = [("kontrol", asli, None)]
            for nama, (lama, baru, bagian) in ANCHORS.items():
                assert asli.count(lama) == 1, f"jangkar mutan {nama} muncul {asli.count(lama)}x"
                varian.append((nama, asli.replace(lama, baru), bagian))
            pilih = {x for x in args.only.split(",") if x}
            hasil_mutan = {}
            for i, (nama, teks, bagian) in enumerate(varian):
                if pilih and nama not in pilih and nama != "kontrol":
                    continue
                try:
                    R = jalankan_bagian(pg, teks, f"mv{i}", set(bagian) if bagian else pilih_bagian)
                except Exception as e:  # noqa: BLE001
                    hasil_mutan[nama] = {"gagal": ["PASANG: " + str(e)[:200]], "total": 0, "crash": True}
                    print(f"{'KONTROL RUSAK' if nama == 'kontrol' else 'MATI(pasang)'} {nama}", flush=True)
                    continue
                gagal = [x[0] for x in R.hasil if not x[1]]
                hasil_mutan[nama] = {"gagal": gagal, "total": len(R.hasil), "asersi": R.asersi}
                print(f"{'KONTROL' if nama == 'kontrol' else 'MUTAN'} {nama}: {len(gagal)} kasus gagal" + ("" if nama == "kontrol" else "  -> " + ("MATI" if gagal else "HIDUP!")), flush=True)
            hidup = [n for n, v in hasil_mutan.items() if n != "kontrol" and not v["gagal"]]
            ctrl = hasil_mutan.get("kontrol", {})
            laporan.update(mutan=hasil_mutan, hidup=hidup, kontrol_gagal=ctrl.get("gagal"))
            if args.json:
                Path(args.json).write_text(json.dumps(laporan, indent=1, ensure_ascii=False))
            assert not ctrl.get("gagal"), f"kontrol harus 0 gagal: {ctrl}"
            assert not hidup, f"mutan hidup: {hidup}"
            print(f"MUTAN: {len(hasil_mutan) - 1} mutan, semua mati; kontrol 0 gagal", flush=True)
        else:
            R = jalankan_bagian(pg, asli, "g", pilih_bagian)
            for n, ok, rinci in R.hasil:
                print(("PASS " if ok else "FAIL ") + n + (((" [" + rinci + "]") if not ok else "")), flush=True)
            gagal = [h for h in R.hasil if not h[1]]
            laporan.update(total=len(R.hasil), gagal=len(gagal), asersi=R.asersi)
            assert not gagal, [g[0] for g in gagal]
            print(f"GREEN: {len(R.hasil)} kasus, {R.asersi} asersi lulus", flush=True)
    if args.json:
        Path(args.json).write_text(json.dumps(laporan, indent=1, ensure_ascii=False))
    print("SELESAI", flush=True)


if __name__ == "__main__":
    main()
