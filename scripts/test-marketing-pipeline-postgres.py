#!/usr/bin/env python3
"""Uji migrasi 20261222300000 (CRM Pipeline bertahap) di PostgreSQL 17 sungguhan, data fiktif.

Dasar: skema penuh repo (semua migrasi KECUALI migrasi ini) diputar dari nol; tiap bagian uji memakai klon database sendiri dengan data fiktifnya.
Mode:
  (default)    GREEN  - semua kasus harus lulus (+ uji pembeda 'tidak ada yang lama berubah')
  --baseline   RED    - tanpa migrasi; kasus yang bergantung padanya harus GAGAL
  --mutants    kloning database per mutan (>= 25); tiap mutan harus gagal di >= 1 kasus, kontrol 0 gagal
  --only a,b   (dengan --mutants) hanya mutan itu
  --attach DIR pakai klaster dev yang sudah punya database tpl_base (tanpa membangun ulang rantai migrasi)
  --json FILE  tulis hasil
Jalankan dengan: flock /opt/data/kamo-heavy-test.lock python3 -I scripts/test-marketing-pipeline-postgres.py --pg-bin /opt/data/kamo-pg-harness/bin
Tidak pernah terhubung ke Production: klaster lokal sekali pakai, socket unix, dibuang di akhir.
"""
import argparse
import importlib.util
import json
import os
import random
import sys
import uuid
from datetime import date, timedelta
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
MIGRASI = MIGRATIONS / "20261222300000_marketing_pipeline.sql"
CAB_A, CAB_B = mk.CAB_A, mk.CAB_B
CS = "99516b73-4075-4a08-8a10-2c404fe71cac"
V = {"owner": mk.U["owner"]}
for n, k in enumerate(["admin", "staff_a", "staff_b", "dokter", "finance", "ao", "off"], 11):
    V[k] = f"10000000-0000-4000-8000-0000000000{n:02d}"
q = mk.q
TAHAP_BUKA = ["Dihubungi", "Menjawab", "Booking"]
AKHIR = ["Selesai", "Tidak berminat", "Nomor salah", "Tidak menjawab"]
HARI = None  # tanggal WIB 'hari ini' di klaster (diisi sekali)
# 20261123084004 butuh 18 akun beban yang hanya ada di hosted; migrasi perbaikan data gagal-tertutup di basis kosong (sama dengan pelari lain).
SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008',"
        "'740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;")
DATA_FIX_KEYS = ("koreksi_saldo_awal_fb", "ralat_saldo_awal", "sambung_jurnal_pengeluaran", "saldo_awal_kas_toko_ke_cabang")


# ───────────── tanggal ─────────────
def tgl(n):
    """Tanggal n hari dari HARI (n negatif = lalu), format ISO."""
    return (date.fromisoformat(HARI) + timedelta(days=n)).isoformat()


def ts(n, jam="10:00"):
    """n hari SEBELUM HARI pada jam WIB (SQL)."""
    return f"(((date '{HARI}' - {n})::timestamp + time '{jam}') at time zone 'Asia/Jakarta')"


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
                continue   # migrasi perbaikan data hosted: gagal-tertutup di basis kosong (sama dengan pelari lain)
            raise AssertionError(f"Migrasi {berkas.name} gagal di klaster bersih:\n{str(error)[:2000]}") from None
    print(f"PASS A: {len(lain)} migrasi repo (tanpa migrasi ini) berjalan dari nol", flush=True)
    return len(lain)


# ───────────── perekam kasus ─────────────
class Rek:
    def __init__(self):
        self.hasil = []
        self.asersi = 0

    def kasus(self, nama):
        def dekor(fn):
            try:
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
        self.C, self.P, self.cabut = {}, {}, {}
        self.n = {"c": 0, "p": 0, "v": 0, "s": 0, "i": 0}
        self.pool = []

    # --- SQL
    def sql(self, s):
        return self.pg.sql_db(self.db, s)

    def sesi(self, who):
        if who == "anon":
            return "set local role anon; "
        return mk.sesi(V[who])

    def jalan(self, who, perintah):
        return self.sql(f"begin; {self.sesi(who)} {perintah} commit;")

    def call(self, who, fn, **kw):
        args = ", ".join(f"{k} => {v}" for k, v in kw.items())
        out = self.sql(f"begin; {self.sesi(who)} select {fn}({args})::text; commit;")
        return json.loads(out.splitlines()[-1])

    def err(self, who, kode, fn, **kw):
        args = ", ".join(f"{k} => {v}" for k, v in kw.items())
        try:
            self.sql(f"begin; {self.sesi(who)} select {fn}({args})::text; commit;")
        except RuntimeError as e:
            assert kode in str(e), (kode, str(e)[:400])
            return
        raise AssertionError(f"seharusnya ditolak ({kode}): {fn}")

    def scalar(self, s):
        return self.sql(s).splitlines()[-1] if self.sql(s) else ""

    # --- data
    def cust(self, key, nama=None, phone=None, hidden=False, cid=None):
        self.n["c"] += 1
        self.C[key] = cid or f"c1000000-0000-4000-8000-{self.n['c']:012d}"
        phone = phone if phone is not None else f"0812{self.n['c']:08d}"
        self.sql(f"insert into public.customers(id,name,phone,total_spending,hidden_at,hidden_by,hidden_reason) values ({q(self.C[key])},{q(nama or key)},{q(phone)},0,"
                 + (f"now(),{q(V['owner'])},'data percobaan'" if hidden else "null,null,null") + ");")
        self.n["p"] += 1
        self.P[key] = f"d1000000-0000-4000-8000-{self.n['p']:012d}"
        self.sql(f"insert into public.pets(id,customer_id,name,species,status) values ({q(self.P[key])},{q(self.C[key])},{q('Pet ' + key)},'Kucing','Aktif');")
        return self.C[key]

    def visit(self, key, hari, branch=CAB_A, status="Selesai"):
        self.n["v"] += 1
        vid = f"e1000000-0000-4000-8000-{self.n['v']:012d}"
        self.sql(f"insert into public.visits(id,branch_id,customer_id,pet_id,status,created_at,poli) values ({q(vid)},{q(branch)},{q(self.C[key])},{q(self.P[key])},{q(status)},{ts(hari)},'Poli Umum');")
        return vid

    def invoice(self, key, hari, voided=False, jam="12:00", branch=CAB_A):
        """Invoice klinik (kunjungan + invoice) pada n hari lalu jam WIB."""
        vid = self.visit(key, hari, branch)
        self.n["i"] += 1
        iid = f"b1000000-0000-4000-8000-{self.n['i']:012d}"
        self.sql(f"insert into public.invoices(id,visit_id,invoice_no,created_at,voided_at,paid_status) values ({q(iid)},{q(vid)},'PL-INV-{self.n['i']}',{ts(hari, jam)},"
                 + (ts(hari, jam) if voided else "null") + ",'Lunas');")
        return iid

    def sale(self, key, hari, voided=False, jam="12:00", branch=CAB_B, cid=None):
        self.n["s"] += 1
        sid = f"f1000000-0000-4000-8000-{self.n['s']:012d}"
        self.sql(f"insert into public.sales(id,branch_id,customer_id,no_struk,total,created_at,voided_at) values ({q(sid)},{q(branch)},{q(cid or self.C[key])},'PL-{self.n['s']}',1000,{ts(hari, jam)},"
                 + (ts(hari, jam) if voided else "null") + ");")
        return sid

    def plant(self, key, hasil, hari, jenis="lama_tidak_balik", pet=False, branch=CAB_A, who="owner", catatan=None, jam="10:00", cid=None):
        """Catatan kontak masa lalu (superuser; trigger tetap jalan). Mengembalikan request_key."""
        k = str(uuid.uuid4())
        self.sql(f"insert into public.marketing_followup_log(customer_id,pet_id,jenis,branch_id,hasil,catatan,created_by,created_at,request_key) values "
                 f"({q(cid or self.C[key])},{q(self.P[key]) if pet else 'null'},{q(jenis)},{q(branch)},{q(hasil)},{q(catatan)},{q(V[who])},{ts(hari, jam)},{q(k)});")
        return k

    # --- panggilan pipeline
    def kontak(self, who, key, hasil, pet=False, jenis="lama_tidak_balik", branch=CAB_A, catatan=None, k=None):
        k = k or str(uuid.uuid4())
        return self.call(who, "public.marketing_log_contact", p_customer_id=q(self.C[key]), p_pet_id=q(self.P[key]) if pet else "null", p_jenis=q(jenis),
                         p_branch_id=q(branch), p_hasil=q(hasil), p_catatan=q(catatan), p_request_key=q(k))

    def pindah_kw(self, key, ke, booking=None, tindak=None, catatan=None, hasil=None, k=None, hari_ini=None):
        return dict(p_customer_id=q(self.C[key]) if key in self.C else q(key), p_ke=q(ke), p_tanggal_booking=q(booking), p_tindak_lanjut=q(tindak), p_catatan=q(catatan),
                    p_request_key=q(k or str(uuid.uuid4())), p_hasil=q(hasil), p_hari_ini=q(hari_ini or HARI))

    def pindah(self, who, key, ke, **kw):
        return self.call(who, "public.marketing_pipeline_move", **self.pindah_kw(key, ke, **kw))

    def pindah_err(self, who, kode, key, ke, **kw):
        return self.err(who, kode, "public.marketing_pipeline_move", **self.pindah_kw(key, ke, **kw))

    def riwayat(self, key, who="owner", hari=30):
        return self.call(who, "public.marketing_pipeline_riwayat", p_customer_id=q(self.C[key]), p_hari=hari, p_hari_ini=q(HARI))

    def daftar(self, who="owner", **kw):
        kw = {("p_" + k if not k.startswith("p_") else k): v for k, v in kw.items()}
        kw.setdefault("p_hari_ini", q(HARI))
        return self.call(who, "public.marketing_pipeline_daftar", **kw)

    def hitung(self, who="owner", **kw):
        kw = {("p_" + k if not k.startswith("p_") else k): v for k, v in kw.items()}
        kw.setdefault("p_hari_ini", q(HARI))
        return self.call(who, "public.marketing_pipeline_hitung", **kw)

    def tindak(self, who="owner", **kw):
        kw = {("p_" + k if not k.startswith("p_") else k): v for k, v in kw.items()}
        kw.setdefault("p_hari_ini", q(HARI))
        return self.call(who, "public.marketing_pipeline_tindak", **kw)

    def events(self, key):
        out = self.sql(f"select coalesce(jsonb_agg(to_jsonb(e) order by seq),'[]'::jsonb)::text from public.marketing_pipeline_event e where customer_id={q(self.C[key])};")
        return json.loads(out.splitlines()[-1])

    def tahap(self, key, who="owner", hari=30):
        return self.riwayat(key, who, hari)["tahap"]

    def baru(self, prefix="P"):
        """Pelanggan baru dari kolam (tanpa kontak)."""
        key = f"{prefix}{len(self.C)}"
        self.cust(key, f"{prefix} {len(self.C)}")
        return key


# ───────────── fixture dasar ─────────────
def fixture_dasar():
    ids = ",".join(f"('{u}')" for u in V.values())
    return f"""
insert into auth.users(id) values {ids} on conflict do nothing;
insert into public.profiles(id, role, is_active, full_name) values
  ('{V['owner']}','OWNER',true,'Uji Owner'), ('{V['admin']}','ADMIN',true,'Uji Admin'), ('{V['staff_a']}','STAFF',true,'Staf A'),
  ('{V['staff_b']}','STAFF',true,'Staf B'), ('{V['dokter']}','DOCTOR',true,'Uji Dokter'), ('{V['finance']}','FINANCE',true,'Uji Finance'),
  ('{V['ao']}','ADMIN_ONLINE',true,'Uji Admin Online'), ('{V['off']}','ADMIN',false,'Uji Nonaktif')
  on conflict (id) do update set role=excluded.role, is_active=excluded.is_active, full_name=excluded.full_name;
insert into public.branches(id, code, name, type, is_active) values
  ('{CAB_A}','PL-A','Cabang Uji A','KLINIK',true), ('{CAB_B}','PL-B','Cabang Uji B','PETSHOP',true) on conflict do nothing;
insert into public.user_branches(user_id, branch_id) values ('{V['staff_a']}','{CAB_A}'), ('{V['staff_b']}','{CAB_B}'), ('{V['ao']}','{CAB_A}') on conflict do nothing;
begin;
set local session_replication_role = replica;
insert into role_settings_private.submenu_policies(role, module_id, allowed) values
  ('ADMIN','crm', array['crm.pelanggan','crm.follow-up-pelanggan']),
  ('STAFF','crm', array['crm.pelanggan','crm.follow-up-pelanggan']),
  ('ADMIN_ONLINE','crm', array['crm.pelanggan','crm.follow-up-pelanggan'])
  on conflict (role, module_id) do update set allowed = excluded.allowed;
commit;
insert into public.customers(id,name,phone,total_spending) values ('{CS}','CS KAMO PUSAT','081200000000',0) on conflict do nothing;
"""


# ───────────── pembantu tambahan ─────────────
def grosir(c, key, hari, status="berjalan", voided=False, kategori="umum", pengganti=None):
    c.n["s"] += 1
    fid = f"a2000000-0000-4000-8000-{c.n['s']:012d}"
    c.sql(f"insert into public.sales_invoices(id,no_faktur,customer_id,branch_id,tanggal,status,kategori,voided_on,replaces_invoice_id) values "
          f"({q(fid)},'PL-G-{c.n['s']}',{q(c.C[key])},{q(CAB_B)},date '{HARI}' - {hari},{q(status)},{q(kategori)},{('date ' + repr(HARI) + ' - ' + str(hari)) if voided else 'null'},{q(pengganti)});")
    return fid


def plant_event(c, key, ke, hari=0, book=None, nxt=None, perc=None, hasil=None, dari=None):
    last = c.events(key)[-1]
    c.sql("insert into public.marketing_pipeline_event(customer_id,pet_id,log_id,jenis,branch_id,from_stage,to_stage,hasil,percobaan,tanggal_booking,next_action_date,created_by,created_at,request_key) values "
          f"({q(c.C[key])},{q(last['pet_id'])},null,{q(last['jenis'])},{q(last['branch_id'])},{q(dari or last['to_stage'])},{q(ke)},{q(hasil)},{perc if perc else 'null'},"
          f"{q(book)},{q(nxt)},{q(V['owner'])},{ts(hari)},gen_random_uuid());")


def bentuk(e):
    """Ringkasan peristiwa untuk dibandingkan dengan model."""
    return (e["from_stage"], e["to_stage"], e["percobaan"], e["next_action_date"], e["tanggal_booking"])


# model referensi (tanpa Datang): aturan tahap dari kontak, ditulis ulang SECARA TERPISAH dari SQL
def model_langkah(cur, hasil, hari):
    d = date.fromisoformat(tgl(-hari))
    baru = cur is None or cur[1] in AKHIR
    dari = "Baru" if baru else cur[1]
    ke = perc = nxt = book = None
    if hasil == "Tertarik":
        if not baru and cur[1] == "Booking" and cur[4] >= d.isoformat():
            ke, book, nxt = "Booking", cur[4], cur[3]
        else:
            ke, nxt = "Menjawab", (d + timedelta(days=2)).isoformat()
    elif hasil == "Nanti":
        ke, nxt = "Menjawab", (d + timedelta(days=7)).isoformat()
    elif hasil == "Tidak diangkat":
        perc = 1 if baru else (cur[2] or 0) + 1
        if baru:
            ke, nxt = "Dihubungi", (d + timedelta(days=2)).isoformat()
        elif cur[1] == "Dihubungi":
            if perc >= 3:
                ke = "Tidak menjawab"
            else:
                ke, nxt = "Dihubungi", (d + timedelta(days=2)).isoformat()
        elif cur[1] == "Booking":
            ke, book, nxt = "Booking", cur[4], cur[3]
        else:
            ke, nxt = cur[1], (d + timedelta(days=2)).isoformat()
    else:
        ke = hasil
    return (dari, ke, perc, nxt, book)


# ───────────── bagian uji ─────────────
def sec_trans(c, R):
    k = R.kasus

    @k("T1 Tertarik pada pelanggan baru -> Menjawab, tindak lanjut +2 hari, episode baru dari kontak")
    def _():
        x = c.baru()
        r = c.kontak("owner", x, "Tertarik", catatan="mau grooming")
        R.ok(r["already_applied"] is False, r)
        ev = c.events(x)
        R.ok(len(ev) == 1, ev)
        e = ev[0]
        R.ok((e["from_stage"], e["to_stage"], e["hasil"]) == ("Baru", "Menjawab", "Tertarik"), e)
        R.ok(e["next_action_date"] == tgl(2) and e["percobaan"] is None and e["tanggal_booking"] is None, e)
        R.ok(e["log_id"] is not None and e["catatan"] == "mau grooming" and e["created_by"] == V["owner"], e)
        R.ok(c.tahap(x) == "Menjawab")

    @k("T2 Nanti -> Menjawab, tindak lanjut +7 hari")
    def _():
        x = c.baru()
        c.kontak("owner", x, "Nanti")
        e = c.events(x)[0]
        R.ok((e["to_stage"], e["next_action_date"], e["hasil"]) == ("Menjawab", tgl(7), "Nanti"), e)

    @k("T3 Tidak diangkat: tetap Dihubungi percobaan ke-1, ke-2; ke-3 = Tidak menjawab (tutup); kontak berikutnya = episode baru")
    def _():
        x = c.baru()
        c.kontak("owner", x, "Tidak diangkat")
        e = c.events(x)[-1]
        R.ok((e["from_stage"], e["to_stage"], e["percobaan"], e["next_action_date"]) == ("Baru", "Dihubungi", 1, tgl(2)), e)
        c.kontak("owner", x, "Tidak diangkat")
        e = c.events(x)[-1]
        R.ok((e["from_stage"], e["to_stage"], e["percobaan"], e["next_action_date"]) == ("Dihubungi", "Dihubungi", 2, tgl(2)), e)
        R.ok(c.tahap(x) == "Dihubungi")
        c.kontak("owner", x, "Tidak diangkat")
        e = c.events(x)[-1]
        R.ok((e["from_stage"], e["to_stage"], e["percobaan"], e["next_action_date"]) == ("Dihubungi", "Tidak menjawab", 3, None), e)
        R.ok(c.tahap(x) == "Tidak menjawab")
        c.kontak("owner", x, "Tidak diangkat")
        e = c.events(x)[-1]
        R.ok((e["from_stage"], e["to_stage"], e["percobaan"]) == ("Baru", "Dihubungi", 1), e)
        R.ok(c.tahap(x) == "Dihubungi")

    @k("T4 Tidak berminat dan Nomor salah = tutup, tanpa tindak lanjut")
    def _():
        for hasil in ("Tidak berminat", "Nomor salah"):
            x = c.baru()
            c.kontak("owner", x, hasil)
            e = c.events(x)[0]
            R.ok((e["to_stage"], e["next_action_date"], e["hasil"]) == (hasil, None, hasil), e)
            R.ok(c.tahap(x) == hasil)

    @k("T5 Tidak diangkat di tahap Menjawab: tahap tidak mundur, tidak pernah jadi Tidak menjawab")
    def _():
        x = c.baru()
        c.kontak("owner", x, "Tidak diangkat")
        c.kontak("owner", x, "Tertarik")
        e = c.events(x)[-1]
        R.ok((e["from_stage"], e["to_stage"], e["percobaan"]) == ("Dihubungi", "Menjawab", None), e)
        for n in (1, 2, 3):
            c.kontak("owner", x, "Tidak diangkat")
            e = c.events(x)[-1]
            R.ok((e["to_stage"], e["percobaan"], e["next_action_date"]) == ("Menjawab", n, tgl(2)), (n, e))
        R.ok(c.tahap(x) == "Menjawab")

    @k("T6 Booking: Tertarik/Tidak diangkat tetap Booking; Nanti kembali ke Menjawab")
    def _():
        x = c.baru()
        c.kontak("owner", x, "Tertarik")
        c.pindah("owner", x, "Booking", booking=tgl(3))
        R.ok(c.tahap(x) == "Booking")
        c.kontak("owner", x, "Tertarik")
        e = c.events(x)[-1]
        R.ok((e["from_stage"], e["to_stage"], e["tanggal_booking"], e["next_action_date"]) == ("Booking", "Booking", tgl(3), tgl(3)), e)
        c.kontak("owner", x, "Tidak diangkat")
        e = c.events(x)[-1]
        R.ok((e["to_stage"], e["percobaan"], e["tanggal_booking"]) == ("Booking", 1, tgl(3)), e)
        c.kontak("owner", x, "Nanti")
        e = c.events(x)[-1]
        R.ok((e["from_stage"], e["to_stage"], e["tanggal_booking"], e["next_action_date"]) == ("Booking", "Menjawab", None, tgl(7)), e)

    @k("T7 batas tanggal booking: booking hari ini masih dipertahankan; booking kemarin (tak datang) -> Tertarik lagi = Menjawab")
    def _():
        x = c.baru()
        c.plant(x, "Tertarik", 5)
        plant_event(c, x, "Booking", hari=4, book=tgl(0), nxt=tgl(0))
        c.kontak("owner", x, "Tertarik")
        R.ok(c.events(x)[-1]["to_stage"] == "Booking", c.events(x)[-1])
        y = c.baru()
        c.plant(y, "Tertarik", 5)
        plant_event(c, y, "Booking", hari=4, book=tgl(-1), nxt=tgl(-1))
        R.ok(c.tahap(y) == "Booking")
        c.kontak("owner", y, "Tertarik")
        e = c.events(y)[-1]
        R.ok((e["to_stage"], e["tanggal_booking"], e["next_action_date"]) == ("Menjawab", None, tgl(2)), e)

    @k("T8 pindah tahap mewarisi hewan, jenis dan cabang kontak")
    def _():
        x = c.baru()
        c.kontak("owner", x, "Tertarik", pet=True, jenis="grooming", branch=CAB_B)
        c.pindah("owner", x, "Booking", booking=tgl(5))
        e = c.events(x)[-1]
        R.ok((e["pet_id"], e["jenis"], e["branch_id"], e["log_id"]) == (c.P[x], "grooming", CAB_B, None), e)

    @k("T9 kontak yang ditolak (peran tanpa izin) tidak membuat peristiwa; log lama tidak berubah perilakunya")
    def _():
        x = c.baru()
        for who in ("finance", "dokter", "ao"):
            c.err(who, "MARKETING_DITOLAK" if who != "ao" else "ADMIN_ONLINE", "public.marketing_log_contact", p_customer_id=q(c.C[x]), p_pet_id="null",
                  p_jenis=q("grooming"), p_branch_id=q(CAB_A), p_hasil=q("Tertarik"), p_catatan="null", p_request_key=q(str(uuid.uuid4())))
        R.ok(c.events(x) == [])
        c.err("owner", "MARKETING_HASIL", "public.marketing_log_contact", p_customer_id=q(c.C[x]), p_pet_id="null", p_jenis=q("grooming"),
              p_branch_id=q(CAB_A), p_hasil=q("Ngambek"), p_catatan="null", p_request_key=q(str(uuid.uuid4())))
        R.ok(c.events(x) == [] and c.sql(f"select count(*) from public.marketing_followup_log where customer_id={q(c.C[x])};") == "0")

    @k("T10 kontak diulang dengan kunci sama = satu catatan, satu peristiwa")
    def _():
        x = c.baru()
        kk = str(uuid.uuid4())
        r1 = c.kontak("owner", x, "Nanti", k=kk)
        r2 = c.kontak("owner", x, "Nanti", k=kk)
        R.ok(r1["already_applied"] is False and r2["already_applied"] is True and r1["id"] == r2["id"], (r1, r2))
        R.ok(len(c.events(x)) == 1)
        R.ok(c.sql(f"select count(*) from public.marketing_followup_log where customer_id={q(c.C[x])};") == "1")

    @k("T11 kontak sesudah tutup = episode baru; riwayat memuat kedua episode")
    def _():
        x = c.baru()
        c.plant(x, "Tidak berminat", 100)
        c.kontak("owner", x, "Tertarik")
        r = c.riwayat(x)
        R.ok(len(r["baris"]) == 2, r)
        R.ok(r["baris"][0]["episode_baru"] is True and r["baris"][1]["episode_baru"] is True and r["baris"][1]["dari"] == "Baru", r["baris"])
        R.ok(r["tahap"] == "Menjawab" and r["nama"] == c.sql(f"select name from public.customers where id={q(c.C[x])};"), r)

    @k("T12 peristiwa dari kontak memakai pelaku, waktu dan kunci turunan dari catatan kontak")
    def _():
        x = c.baru()
        c.plant(x, "Nanti", 3, who="staff_a")
        n = c.sql(f"select count(*) from public.marketing_pipeline_event e join public.marketing_followup_log l on l.id=e.log_id where e.customer_id={q(c.C[x])} and e.created_by=l.created_by "
                  "and e.created_at=l.created_at and e.request_key=md5('pipeline-log:'||l.request_key::text)::uuid and e.jenis=l.jenis and e.branch_id is not distinct from l.branch_id;")
        R.ok(n == "1", n)
        R.ok(c.events(x)[0]["created_by"] == V["staff_a"])

    @k("T13 keempat jenis daftar terbawa ke peristiwa")
    def _():
        for jenis in ("lama_tidak_balik", "grooming", "followup_klinik", "baru_belum_balik"):
            x = c.baru()
            c.kontak("owner", x, "Tertarik", jenis=jenis)
            R.ok(c.events(x)[0]["jenis"] == jenis, jenis)

    @k("T14 satu catatan kontak paling banyak satu peristiwa (indeks unik log_id) dan semua catatan punya peristiwa")
    def _():
        R.ok(c.sql("select count(*) from public.marketing_followup_log l where not exists (select 1 from public.marketing_pipeline_event e where e.log_id=l.id);") == "0")
        R.ok(c.sql("select count(*) from (select log_id from public.marketing_pipeline_event where log_id is not null group by log_id having count(*)>1) z;") == "0")


def sec_datang(c, R):
    k = R.kasus

    def datang(x, hari=30):
        return c.riwayat(x, hari=hari)

    @k("D1 kontak lalu invoice klinik sesudahnya -> Datang (tahap simpan tetap Menjawab); tanggal Datang terbaca")
    def _():
        x = c.baru()
        c.plant(x, "Tertarik", 5)
        c.invoice(x, 2)
        r = datang(x)
        R.ok(r["tahap"] == "Datang" and r["tahap_simpan"] == "Menjawab", r)
        R.ok(r["datang"]["tanggal"] == tgl(-2), r["datang"])
        R.ok(r["tindak_lanjut"] is not None and r["terlambat_hari"] is None, r)

    @k("D2 invoice dibatalkan tidak membuat Datang; invoice SEBELUM kontak tidak dihitung")
    def _():
        x = c.baru()
        c.plant(x, "Tertarik", 5)
        c.invoice(x, 2, voided=True)
        R.ok(datang(x)["tahap"] == "Menjawab")
        y = c.baru()
        c.invoice(y, 8)
        c.plant(y, "Tertarik", 5)
        R.ok(datang(y)["tahap"] == "Menjawab")

    @k("D3 struk petshop sesudah kontak = Datang; struk batal tidak")
    def _():
        x = c.baru()
        c.plant(x, "Nanti", 6)
        c.sale(x, 3, voided=True)
        R.ok(datang(x)["tahap"] == "Menjawab")
        c.sale(x, 3)
        r = datang(x)
        R.ok(r["tahap"] == "Datang" and r["datang"]["tanggal"] == tgl(-3), r)

    @k("D4 faktur grosir hidup = Datang; dibatalkan / selisih stok / digantikan tidak (masing-masing pelanggan sendiri)")
    def _():
        for nama, kw in (("batal", dict(status="batal")), ("voided", dict(voided=True)), ("selisih", dict(kategori="selisih_stok"))):
            x = c.baru()
            c.plant(x, "Tertarik", 10)
            grosir(c, x, 4, **kw)
            R.ok(datang(x)["tahap"] == "Menjawab" and datang(x)["datang"] is None, nama)
        h = c.baru()
        c.plant(h, "Tertarik", 10)
        grosir(c, h, 4)
        R.ok(datang(h)["tahap"] == "Datang" and datang(h)["datang"]["tanggal"] == tgl(-4))
        y = c.baru()
        c.plant(y, "Tertarik", 10)
        asli = grosir(c, y, 4)
        grosir(c, y, 3, pengganti=asli)
        R.ok(datang(y)["datang"]["tanggal"] == tgl(-3), datang(y))

    @k("D5 akun tampungan CS KAMO PUSAT tidak pernah Datang (dan tidak jadi pelanggan)")
    def _():
        c.C["cs"] = CS
        c.P["cs"] = c.sql(f"select id from public.pets where customer_id='{CS}' limit 1;") or None
        c.sql(f"insert into public.marketing_followup_log(customer_id,pet_id,jenis,branch_id,hasil,created_by,created_at,request_key) values ('{CS}',null,'lama_tidak_balik','{CAB_A}','Tertarik','{V['owner']}',{ts(5)},gen_random_uuid());")
        c.sale("cs", 2, cid=CS)
        r = c.riwayat("cs")
        R.ok(r["tahap"] == "Menjawab" and r["datang"] is None, r)
        R.ok(c.sql(f"select count(*) from clinic_private.marketing_pipeline_datang(array['{CS}']::uuid[], array[{ts(5)}], 30);") == "0")

    @k("D6 jendela: Datang tepat hari ke-30 masuk, hari ke-31 tidak; sesudah 14 hari Datang = Selesai otomatis")
    def _():
        x = c.baru()
        c.plant(x, "Tertarik", 35)
        c.invoice(x, 5)       # kontak -35, transaksi -5: selisih 30 hari
        R.ok(datang(x)["tahap"] == "Datang")
        y = c.baru()
        c.plant(y, "Tertarik", 36)
        c.invoice(y, 5)       # selisih 31 hari
        R.ok(datang(y)["tahap"] == "Menjawab" and datang(y)["datang"] is None)
        z = c.baru()
        c.plant(z, "Tertarik", 40)
        c.invoice(z, 35)      # Datang -35: +14 hari = -21 <= hari ini -> Selesai otomatis
        r = datang(z)
        R.ok(r["tahap"] == "Selesai" and r["tahap_simpan"] == "Menjawab", r)
        w = c.baru()
        c.plant(w, "Tertarik", 20)
        c.invoice(w, 14)      # Datang -14: tepat 14 hari -> Selesai
        R.ok(datang(w)["tahap"] == "Selesai")
        v = c.baru()
        c.plant(v, "Tertarik", 20)
        c.invoice(v, 13)      # 13 hari -> masih Datang
        R.ok(datang(v)["tahap"] == "Datang")

    @k("D7 jendela 7/14/30 hari: transaksi 11 hari sesudah kontak = Datang hanya di 14 dan 30")
    def _():
        x = c.baru()
        c.plant(x, "Tertarik", 12)
        c.invoice(x, 1)
        R.ok(datang(x, 7)["tahap"] == "Menjawab")
        R.ok(datang(x, 14)["tahap"] == "Datang")
        R.ok(datang(x, 30)["tahap"] == "Datang")

    @k("D8 hari yang sama: transaksi pada jam yang sama dengan kontak atau sebelumnya tidak dihitung; sesudahnya dihitung")
    def _():
        x = c.baru()
        c.plant(x, "Tertarik", 3, jam="10:00")
        c.invoice(x, 3, jam="09:59")
        R.ok(datang(x)["tahap"] == "Menjawab")
        c.invoice(x, 3, jam="10:00")
        R.ok(datang(x)["tahap"] == "Menjawab")
        c.invoice(x, 3, jam="10:01")
        R.ok(datang(x)["tahap"] == "Datang")

    @k("D9 yang dihitung = transaksi PERTAMA sesudah kontak (bukan yang kedua)")
    def _():
        x = c.baru()
        c.plant(x, "Tertarik", 20)
        c.invoice(x, 10)
        c.invoice(x, 5)
        R.ok(datang(x)["datang"]["tanggal"] == tgl(-10))

    @k("D10 kontak baru sesudah Datang membuka episode baru; Datang lama tidak ikut")
    def _():
        x = c.baru()
        c.plant(x, "Tertarik", 20)
        c.invoice(x, 15)
        R.ok(datang(x)["tahap"] == "Selesai")
        c.kontak("owner", x, "Tertarik")
        r = datang(x)
        R.ok(len(r["baris"]) == 2 and r["baris"][1]["episode_baru"] is True and r["baris"][1]["dari"] == "Baru", r["baris"])
        R.ok(r["tahap"] == "Menjawab" and r["datang"] is None, r)
        y = c.baru()
        c.plant(y, "Tertarik", 8)
        c.invoice(y, 4)       # Datang (belum Selesai)
        c.kontak("owner", y, "Nanti")
        r = datang(y)
        R.ok(r["baris"][-1]["episode_baru"] is True and r["tahap"] == "Menjawab", r)

    @k("D11 Selesai manual dari Datang: peristiwa dari Datang ke Selesai; sesudahnya tertutup")
    def _():
        x = c.baru()
        c.plant(x, "Tertarik", 5)
        c.invoice(x, 2)
        R.ok(c.tahap(x) == "Datang")
        c.pindah("owner", x, "Selesai", catatan="sudah datang grooming")
        e = c.events(x)[-1]
        R.ok((e["from_stage"], e["to_stage"], e["next_action_date"], e["catatan"]) == ("Datang", "Selesai", None, "sudah datang grooming"), e)
        R.ok(c.tahap(x) == "Selesai")
        c.pindah_err("owner", "MARKETING_PIPELINE_TUTUP", x, "Menjawab")

    @k("D12 pelanggan yang sudah ditutup (Tidak berminat) tetapi datang lagi tampil sebagai Datang")
    def _():
        x = c.baru()
        c.plant(x, "Tidak berminat", 10)
        c.invoice(x, 5)
        r = datang(x)
        R.ok(r["tahap"] == "Datang" and r["tahap_simpan"] == "Tidak berminat", r)

    @k("D13 Datang dihitung di papan dan hitung; daftar memuat tanggal datang")
    def _():
        x = c.baru("DD")
        c.plant(x, "Tertarik", 5)
        c.invoice(x, 2)
        d = c.daftar(cari="'DD'")
        R.ok(d["tahap"]["Datang"] == 1 and d["tahap"]["Menjawab"] == 0, d["tahap"])
        R.ok(d["baris"][0]["tahap"] == "Datang" and d["baris"][0]["datang_at"] is not None)
        R.ok(c.hitung()["tahap"]["Datang"] >= 1)


MATRIKS = {  # dari -> {ke: boleh}
    "Dihubungi": {"Menjawab": 1, "Booking": 1, "Selesai": 0, "Tidak berminat": 1, "Nomor salah": 1, "Tidak menjawab": 1},
    "Menjawab": {"Menjawab": 1, "Booking": 1, "Selesai": 0, "Tidak berminat": 1, "Nomor salah": 1, "Tidak menjawab": 1},
    "Booking": {"Menjawab": 1, "Booking": 1, "Selesai": 0, "Tidak berminat": 1, "Nomor salah": 0, "Tidak menjawab": 1},
    "tutup": {"Menjawab": 0, "Booking": 0, "Selesai": 0, "Tidak berminat": 0, "Nomor salah": 0, "Tidak menjawab": 0},
    "Datang": {"Menjawab": 0, "Booking": 0, "Selesai": 1, "Tidak berminat": 0, "Nomor salah": 0, "Tidak menjawab": 0},
    "kosong": {"Menjawab": 0, "Booking": 0, "Selesai": 0, "Tidak berminat": 0, "Nomor salah": 0, "Tidak menjawab": 0},
}


def siap(c, st):
    x = c.baru()
    if st == "Dihubungi":
        c.kontak("owner", x, "Tidak diangkat")
    elif st == "Menjawab":
        c.kontak("owner", x, "Tertarik")
    elif st == "Booking":
        c.kontak("owner", x, "Tertarik")
        c.pindah("owner", x, "Booking", booking=tgl(3))
    elif st == "tutup":
        c.kontak("owner", x, "Tidak berminat")
    elif st == "Datang":
        c.plant(x, "Tertarik", 5)
        c.invoice(x, 2)
    return x


def sec_move(c, R):
    k = R.kasus

    @k("M1 matriks transisi: tiap pasangan (dari x ke) diizinkan atau ditolak dengan kode yang tepat (36 sel)")
    def _():
        for dari, baris in MATRIKS.items():
            for ke, boleh in baris.items():
                x = siap(c, dari)
                kw = dict(booking=tgl(3)) if ke == "Booking" else {}
                if boleh:
                    r = c.pindah("owner", x, ke, **kw)
                    R.ok(r["tahap"] == ke and r["already_applied"] is False, (dari, ke, r))
                    R.ok(c.tahap(x) == ke, (dari, ke, c.tahap(x)))
                else:
                    kode = "MARKETING_PIPELINE_BELUM_ADA" if dari == "kosong" else "MARKETING_PIPELINE_TUTUP" if dari == "tutup" else "MARKETING_PIPELINE_TRANSISI"
                    before = len(c.events(x))
                    c.pindah_err("owner", kode, x, ke, **kw)
                    R.ok(len(c.events(x)) == before, (dari, ke))

    @k("M2 validasi isian: tanggal booking, tindak lanjut Nanti, rentang, hasil, tahap, catatan, kunci, pelanggan")
    def _():
        x = siap(c, "Menjawab")
        for kode, ke, kw in [
            ("MARKETING_PIPELINE_BOOKING_TANGGAL", "Booking", {}),
            ("MARKETING_PIPELINE_BOOKING_RENTANG", "Booking", dict(booking=tgl(-1))),
            ("MARKETING_PIPELINE_BOOKING_RENTANG", "Booking", dict(booking=tgl(61))),
            ("MARKETING_PIPELINE_TINDAK_BOOKING", "Booking", dict(booking=tgl(3), tindak=tgl(2))),
            ("MARKETING_PIPELINE_BOOKING_HANYA", "Menjawab", dict(booking=tgl(3))),
            ("MARKETING_PIPELINE_TINDAK_WAJIB", "Menjawab", dict(hasil="Nanti")),
            ("MARKETING_PIPELINE_TINDAK_RENTANG", "Menjawab", dict(tindak=tgl(-1))),
            ("MARKETING_PIPELINE_TINDAK_RENTANG", "Menjawab", dict(tindak=tgl(181))),
            ("MARKETING_PIPELINE_TINDAK_HANYA", "Tidak menjawab", dict(tindak=tgl(2))),
            ("MARKETING_PIPELINE_TINDAK_HANYA", "Tidak berminat", dict(tindak=tgl(2))),
            ("MARKETING_PIPELINE_HASIL", "Booking", dict(booking=tgl(3), hasil="Tertarik")),
            ("MARKETING_PIPELINE_HASIL", "Menjawab", dict(hasil="Ngambek")),
            ("MARKETING_PIPELINE_TAHAP", "Datang", {}),
            ("MARKETING_PIPELINE_TAHAP", "Dihubungi", {}),
            ("MARKETING_PIPELINE_TAHAP", "Baru", {}),
            ("MARKETING_CATATAN", "Menjawab", dict(catatan="x" * 501)),
        ]:
            c.pindah_err("owner", kode, x, ke, **kw)
            R.ok(True)
        c.err("owner", "MARKETING_PIPELINE_TAHAP", "public.marketing_pipeline_move", p_customer_id=q(c.C[x]), p_ke="null", p_tanggal_booking="null", p_tindak_lanjut="null",
              p_catatan="null", p_request_key=q(str(uuid.uuid4())), p_hasil="null", p_hari_ini=q(HARI))
        c.err("owner", "MARKETING_KUNCI", "public.marketing_pipeline_move", p_customer_id=q(c.C[x]), p_ke=q("Menjawab"), p_tanggal_booking="null", p_tindak_lanjut="null",
              p_catatan="null", p_request_key="null", p_hasil="null", p_hari_ini=q(HARI))
        c.err("owner", "MARKETING_PELANGGAN", "public.marketing_pipeline_move", p_customer_id=q(str(uuid.uuid4())), p_ke=q("Menjawab"), p_tanggal_booking="null",
              p_tindak_lanjut="null", p_catatan="null", p_request_key=q(str(uuid.uuid4())), p_hasil="null", p_hari_ini=q(HARI))
        c.err("owner", "MARKETING_PELANGGAN", "public.marketing_pipeline_move", p_customer_id="null", p_ke=q("Menjawab"), p_tanggal_booking="null",
              p_tindak_lanjut="null", p_catatan="null", p_request_key=q(str(uuid.uuid4())), p_hasil="null", p_hari_ini=q(HARI))
        R.ok(len(c.events(x)) == 1, "validasi gagal tidak menulis apa pun")

    @k("M3 batas tanggal: booking hari ini dan hari ke-60 boleh; tindak lanjut hari ini dan hari ke-180 boleh")
    def _():
        x = siap(c, "Menjawab")
        c.pindah("owner", x, "Booking", booking=tgl(0))
        R.ok(c.events(x)[-1]["tanggal_booking"] == tgl(0))
        c.pindah("owner", x, "Booking", booking=tgl(60))
        R.ok(c.events(x)[-1]["next_action_date"] == tgl(60))
        y = siap(c, "Dihubungi")
        c.pindah("owner", y, "Menjawab", tindak=tgl(0), hasil="Nanti")
        R.ok(c.events(y)[-1]["next_action_date"] == tgl(0))
        c.pindah("owner", y, "Menjawab", tindak=tgl(180), hasil="Nanti")
        R.ok(c.events(y)[-1]["next_action_date"] == tgl(180))

    @k("M4 Menjawab tanpa tanggal: bawaan +2 (Tertarik) atau +7 (Nanti, hanya bila tanggal diisi wajib); hasil tercatat")
    def _():
        x = siap(c, "Dihubungi")
        c.pindah("owner", x, "Menjawab")
        e = c.events(x)[-1]
        R.ok((e["from_stage"], e["to_stage"], e["next_action_date"], e["hasil"], e["log_id"], e["percobaan"]) == ("Dihubungi", "Menjawab", tgl(2), None, None, None), e)
        y = siap(c, "Dihubungi")
        c.pindah("owner", y, "Menjawab", tindak=tgl(9), hasil="Nanti", catatan="bulan depan")
        e = c.events(y)[-1]
        R.ok((e["next_action_date"], e["hasil"], e["catatan"], e["created_by"]) == (tgl(9), "Nanti", "bulan depan", V["owner"]), e)

    @k("M5 Tidak berminat/Nomor salah lewat tombol ikut menulis catatan kontak (senyap 90 hari tetap berlaku); Tidak menjawab tidak")
    def _():
        x = siap(c, "Menjawab")
        r = c.pindah("owner", x, "Tidak berminat", catatan="sudah punya dokter")
        n = c.sql(f"select count(*) from public.marketing_followup_log where customer_id={q(c.C[x])} and hasil='Tidak berminat' and catatan='sudah punya dokter' and created_by='{V['owner']}';")
        R.ok(n == "1", n)
        e = c.events(x)[-1]
        R.ok(e["log_id"] is not None and e["to_stage"] == "Tidak berminat" and e["id"] == r["id"], (e, r))
        y = siap(c, "Menjawab")
        c.pindah("owner", y, "Nomor salah")
        R.ok(c.sql(f"select count(*) from public.marketing_followup_log where customer_id={q(c.C[y])} and hasil='Nomor salah';") == "1")
        z = siap(c, "Dihubungi")
        c.kontak("owner", z, "Tidak diangkat")
        c.pindah("owner", z, "Tidak menjawab")
        e = c.events(z)[-1]
        R.ok((e["from_stage"], e["to_stage"], e["percobaan"], e["log_id"]) == ("Dihubungi", "Tidak menjawab", 2, None), e)
        R.ok(c.sql(f"select count(*) from public.marketing_followup_log where customer_id={q(c.C[z])};") == "2", "Tidak menjawab dari tombol tidak menulis catatan kontak baru")

    @k("M6 kunci anti-dobel: ulang = already_applied tanpa peristiwa baru; isi beda = MARKETING_KUNCI_DIPAKAI (langsung dan lewat kontak)")
    def _():
        x = siap(c, "Menjawab")
        k1 = str(uuid.uuid4())
        r1 = c.pindah("owner", x, "Booking", booking=tgl(4), k=k1)
        n = len(c.events(x))
        r2 = c.pindah("owner", x, "Booking", booking=tgl(4), k=k1)
        R.ok(r1["already_applied"] is False and r2["already_applied"] is True and r1["id"] == r2["id"] and len(c.events(x)) == n, (r1, r2))
        c.pindah_err("owner", "MARKETING_KUNCI_DIPAKAI", x, "Booking", booking=tgl(5), k=k1)
        c.pindah_err("owner", "MARKETING_KUNCI_DIPAKAI", x, "Menjawab", k=k1)
        c.pindah_err("staff_a", "MARKETING_KUNCI_DIPAKAI", x, "Booking", booking=tgl(4), k=k1)
        y = siap(c, "Menjawab")
        k2 = str(uuid.uuid4())
        s1 = c.pindah("owner", y, "Tidak berminat", catatan="a", k=k2)
        s2 = c.pindah("owner", y, "Tidak berminat", catatan="a", k=k2)
        R.ok(s2["already_applied"] is True and s1["id"] == s2["id"], (s1, s2))
        R.ok(c.sql(f"select count(*) from public.marketing_followup_log where request_key='{k2}';") == "1")
        c.pindah_err("owner", "MARKETING_KUNCI_DIPAKAI", y, "Tidak berminat", catatan="b", k=k2)
        c.pindah_err("owner", "MARKETING_KUNCI_DIPAKAI", y, "Nomor salah", catatan="a", k=k2)
        z = siap(c, "Menjawab")
        kk = str(uuid.uuid4())
        c.kontak("owner", z, "Tertarik", k=kk)
        c.pindah_err("owner", "MARKETING_KUNCI_DIPAKAI", z, "Menjawab", k=kk)
        c.pindah_err("owner", "MARKETING_KUNCI_DIPAKAI", z, "Tidak berminat", k=kk)
        a = siap(c, "Menjawab"); b = siap(c, "Menjawab")
        k3 = str(uuid.uuid4())
        c.pindah("owner", a, "Tidak berminat", catatan="x", k=k3)
        c.pindah_err("owner", "MARKETING_KUNCI_DIPAKAI", b, "Tidak berminat", catatan="x", k=k3)   # kunci milik pelanggan lain
        R.ok(c.tahap(b) == "Menjawab")

    @k("M7 jadwal ulang Booking (Booking -> Booking) dan Booking -> Menjawab")
    def _():
        x = siap(c, "Booking")
        c.pindah("owner", x, "Booking", booking=tgl(9))
        e = c.events(x)[-1]
        R.ok((e["from_stage"], e["to_stage"], e["tanggal_booking"], e["next_action_date"]) == ("Booking", "Booking", tgl(9), tgl(9)), e)
        c.pindah("owner", x, "Menjawab", tindak=tgl(3), hasil="Nanti")
        e = c.events(x)[-1]
        R.ok((e["from_stage"], e["to_stage"], e["tanggal_booking"], e["next_action_date"]) == ("Booking", "Menjawab", None, tgl(3)), e)

    @k("M8 pindah tahap tanpa catatan kontak lain: pelaku = pemindah, waktu = sekarang, hanya baris peristiwa bertambah")
    def _():
        x = siap(c, "Menjawab")
        antes = c.sql("select count(*) from public.marketing_followup_log;")
        c.pindah("staff_a", x, "Booking", booking=tgl(2))
        R.ok(c.sql("select count(*) from public.marketing_followup_log;") == antes)
        e = c.events(x)[-1]
        R.ok(e["created_by"] == V["staff_a"] and e["log_id"] is None, e)

    @k("M9 percobaan dibawa ke Tidak menjawab; Dihubungi tanpa percobaan (planted) dihitung 0")
    def _():
        x = siap(c, "Dihubungi")
        c.pindah("owner", x, "Tidak menjawab")
        R.ok(c.events(x)[-1]["percobaan"] == 1)


FUNGSI_PUBLIK = {
    "daftar": "public.marketing_pipeline_daftar(uuid,boolean,text,uuid,date,date,text,text,integer,integer,date)",
    "hitung": "public.marketing_pipeline_hitung(uuid,boolean,text,uuid,date,date,integer,date)",
    "tindak": "public.marketing_pipeline_tindak(uuid,boolean,uuid,integer,integer,integer,date)",
    "riwayat": "public.marketing_pipeline_riwayat(uuid,integer,date)",
    "move": "public.marketing_pipeline_move(uuid,text,date,date,text,uuid,text,date)",
}
FUNGSI_PRIVAT = ["clinic_private.marketing_pipeline_kini(integer,date,uuid)", "clinic_private.marketing_pipeline_datang(uuid[],timestamptz[],integer)",
                 "clinic_private.marketing_pipeline_apply_log(public.marketing_followup_log)", "clinic_private.marketing_pipeline_trg()",
                 "clinic_private.marketing_pipeline_cfg()", "clinic_private.marketing_pipeline_tahap(text)", "clinic_private.marketing_pipeline_tampungan()",
                 "public.guard_marketing_pipeline_event()"]


def sec_gate(c, R):
    k = R.kasus
    x = c.baru("GX")
    c.kontak("owner", x, "Tertarik")

    def semua(who):
        return {
            "daftar": lambda: c.call(who, "public.marketing_pipeline_daftar", p_hari_ini=q(HARI)),
            "hitung": lambda: c.call(who, "public.marketing_pipeline_hitung", p_hari_ini=q(HARI)),
            "tindak": lambda: c.call(who, "public.marketing_pipeline_tindak", p_hari_ini=q(HARI)),
            "riwayat": lambda: c.call(who, "public.marketing_pipeline_riwayat", p_customer_id=q(c.C[x]), p_hari_ini=q(HARI)),
        }

    @k("G1 Owner, Admin dan Staf yang diizinkan boleh membaca kelima fungsi; hasil bentuk benar")
    def _():
        for who in ("owner", "admin", "staff_a"):
            for nama, fn in semua(who).items():
                r = fn()
                R.ok(isinstance(r, dict) and "hari_ini" in r, (who, nama, r))
        r = c.pindah("admin", x, "Booking", booking=tgl(4))
        R.ok(r["tahap"] == "Booking")

    @k("G2 peran tanpa izin ditolak di SEMUA fungsi: Dokter, Finance, nonaktif = MARKETING_DITOLAK; Admin Online ditolak walau dicentang")
    def _():
        for who in ("dokter", "finance", "off"):
            for nama, fn in semua(who).items():
                try:
                    fn()
                except RuntimeError as e:
                    R.ok("MARKETING_DITOLAK" in str(e), (who, nama, str(e)[:200]))
                else:
                    raise AssertionError(f"{who} {nama} tidak ditolak")
            c.pindah_err(who, "MARKETING_DITOLAK", x, "Menjawab")
        for nama, fn in semua("ao").items():
            try:
                fn()
            except RuntimeError as e:
                R.ok("ADMIN_ONLINE_FUNCTION_DENIED" in str(e), (nama, str(e)[:200]))   # pagar fungsi sendiri, bukan pagar tulis tabel
            else:
                raise AssertionError(f"ao {nama} tidak ditolak")
        c.pindah_err("ao", "ADMIN_ONLINE_FUNCTION_DENIED", x, "Menjawab")
        R.ok(c.tahap(x) == "Menjawab" or c.tahap(x) == "Booking")

    @k("G3 anon: tidak punya hak menjalankan kelima fungsi")
    def _():
        for nama, sig in FUNGSI_PUBLIK.items():
            R.ok(c.sql(f"select has_function_privilege('anon','{sig}','execute')::text||'|'||has_function_privilege('authenticated','{sig}','execute')::text;") == "false|true", nama)
        for fn in ("public.marketing_pipeline_daftar(p_hari_ini => '%s')" % HARI, "public.marketing_pipeline_hitung(p_hari_ini => '%s')" % HARI):
            try:
                c.jalan("anon", f"select {fn};")
            except RuntimeError as e:
                R.ok("permission denied" in str(e), str(e)[:200])
            else:
                raise AssertionError("anon boleh")

    @k("G4 cakupan cabang: staf cabang A hanya melihat A; staf B hanya B; Owner semua termasuk tanpa cabang")
    def _():
        a = c.baru("GA"); b = c.baru("GB"); n = c.baru("GN")
        c.kontak("owner", a, "Tertarik", branch=CAB_A)
        c.kontak("owner", b, "Tertarik", branch=CAB_B)
        c.kontak("owner", n, "Tertarik", branch=None)
        nama = lambda d: sorted(r["nama"] for r in d["baris"])  # noqa: E731
        da = c.daftar("staff_a"); db_ = c.daftar("staff_b"); do = c.daftar("owner")
        R.ok(set(nama(da)) >= {c.sql(f"select name from public.customers where id={q(c.C[a])};")} and not any(s.startswith(("GB", "GN")) for s in nama(da)), nama(da))
        R.ok(not any(s.startswith(("GA", "GN")) for s in nama(db_)) and any(s.startswith("GB") for s in nama(db_)), nama(db_))
        R.ok({"GA", "GB", "GN"} <= {s[:2] for s in nama(do)}, nama(do))
        R.ok(da["total"] == len(da["baris"]) and da["tahap"]["Menjawab"] + da["tahap"]["Booking"] == da["total"] - da["tahap"]["Dihubungi"] - da["tahap"]["Datang"] - da["tahap"]["Selesai"] - da["tahap"]["Tidak berminat"] - da["tahap"]["Nomor salah"] - da["tahap"]["Tidak menjawab"])
        R.ok(c.hitung("staff_a")["total"] == da["total"] and c.hitung("staff_b")["total"] == db_["total"])
        R.ok(c.tindak("staff_a", depan=14)["total"] <= da["total"])
        R.ok(all(r["cabang_id"] == CAB_A for r in da["baris"]) and all(r["cabang_id"] == CAB_B for r in db_["baris"]))
        R.ok(all(o["id"] in (CAB_A,) for o in da["cabang"]) and len(da["cabang"]) == 1, da["cabang"])

    @k("G5 pindah tahap dan riwayat di cabang lain ditolak; kontak lama tetap menolak cabang lain; cabang sendiri boleh")
    def _():
        b = c.baru("GB2"); n = c.baru("GN2"); a = c.baru("GA2")
        c.kontak("owner", b, "Tertarik", branch=CAB_B)
        c.kontak("owner", n, "Tertarik", branch=None)
        c.kontak("owner", a, "Tertarik", branch=CAB_A)
        c.pindah_err("staff_a", "MARKETING_CABANG_DITOLAK", b, "Booking", booking=tgl(3))
        c.pindah_err("staff_a", "MARKETING_CABANG_DITOLAK", n, "Booking", booking=tgl(3))
        c.err("staff_a", "MARKETING_CABANG_DITOLAK", "public.marketing_pipeline_riwayat", p_customer_id=q(c.C[b]), p_hari_ini=q(HARI))
        c.err("staff_a", "MARKETING_CABANG_DITOLAK", "public.marketing_pipeline_riwayat", p_customer_id=q(c.C[n]), p_hari_ini=q(HARI))
        R.ok(c.pindah("staff_a", a, "Booking", booking=tgl(3))["tahap"] == "Booking")
        R.ok(c.riwayat(a, "staff_a")["tahap"] == "Booking")
        R.ok(c.pindah("owner", b, "Booking", booking=tgl(3))["tahap"] == "Booking")
        c.err("staff_a", "MARKETING_CABANG_DITOLAK", "public.marketing_log_contact", p_customer_id=q(c.C[b]), p_pet_id="null", p_jenis=q("grooming"),
              p_branch_id=q(CAB_B), p_hasil=q("Tertarik"), p_catatan="null", p_request_key=q(str(uuid.uuid4())))
        R.ok(len(c.events(b)) == 2)

    @k("G6 hak akses objek: fungsi publik authenticated saja; fungsi dalam tidak bisa dipanggil klien; tabel tertutup untuk anon/authenticated/service_role; RLS aktif")
    def _():
        for sig in FUNGSI_PRIVAT:
            R.ok(c.sql(f"select has_function_privilege('authenticated','{sig}','execute')::text||'|'||has_function_privilege('anon','{sig}','execute')::text||'|'||has_function_privilege('service_role','{sig}','execute')::text;") == "false|false|false", sig)
        for sig in FUNGSI_PUBLIK.values():
            R.ok(c.sql(f"select has_function_privilege('service_role','{sig}','execute')::text;") == "false", sig)
        for role in ("anon", "authenticated", "service_role"):
            for hak in ("select", "insert", "update", "delete", "truncate"):
                R.ok(c.sql(f"select has_table_privilege('{role}','public.marketing_pipeline_event','{hak}')::text;") == "false", (role, hak))
        R.ok(c.sql("select relrowsecurity::text from pg_class where oid='public.marketing_pipeline_event'::regclass;") == "true")
        R.ok(c.sql("select count(*) from pg_policies where tablename='marketing_pipeline_event' and policyname<>'admin_online_fence_r';") == "0")
        try:
            c.jalan("owner", "select * from public.marketing_pipeline_event;")
        except RuntimeError as e:
            R.ok("permission denied" in str(e), str(e)[:200])
        else:
            raise AssertionError("authenticated membaca tabel peristiwa langsung")
        for fn in ("clinic_private.marketing_pipeline_kini(30, date '%s')" % HARI, "clinic_private.marketing_pipeline_cfg()"):
            try:
                c.jalan("owner", f"select * from {fn};")
            except RuntimeError as e:
                R.ok("permission denied" in str(e), str(e)[:200])
            else:
                raise AssertionError("fungsi dalam bisa dipanggil klien")

    @k("G7 atribut fungsi: SECURITY DEFINER, search_path kosong; bacaan STABLE; move VOLATILE; pagar Admin Online ada di badan fungsi")
    def _():
        for nama, sig in FUNGSI_PUBLIK.items():
            a = c.sql(f"select prosecdef::text||'|'||coalesce(array_to_string(proconfig,','),'')||'|'||provolatile::text||'|'||(prosrc ~ 'admin_online_private\\.deny_admin_online')::text from pg_proc where oid='{sig}'::regprocedure;")
            R.ok(a.startswith("true|search_path=\"\"") or a.startswith("true|search_path=\"\",lock_timeout"), (nama, a))
            R.ok(a.endswith("|true"), (nama, a))
            R.ok(a.split("|")[2] == ("v" if nama == "move" else "s"), (nama, a))

    @k("G8 fence Admin Online: tabel peristiwa punya pagar tulis dan kebijakan baca terbatasi; Admin Online tidak bisa menulis langsung")
    def _():
        R.ok(c.sql("select count(*) from pg_trigger where tgrelid='public.marketing_pipeline_event'::regclass and tgname='zz_admin_online_write_fence';") == "1")
        R.ok(c.sql("select count(*) from pg_policies where tablename='marketing_pipeline_event' and policyname='admin_online_fence_r';") == "1")


def sec_read(c, R):
    k = R.kasus
    N = {}

    def s(key, nama, hasil, hari, **kw):
        c.cust(key, nama)
        c.plant(key, hasil, hari, **kw)
        N[key] = nama

    s("r1", "Rd01 Alfa", "Tertarik", 10, jenis="lama_tidak_balik", who="staff_a")
    s("r2", "Rd02 Zebra", "Nanti", 7, jenis="grooming", who="staff_a")
    s("r3", "Rd03 Gamma", "Nanti", 3, jenis="grooming", branch=CAB_B, who="staff_b")
    s("r4", "Rd04 Delta", "Tidak diangkat", 5, jenis="followup_klinik", branch=CAB_B, who="staff_b")
    s("r5", "Rd05 Epsilon", "Tertarik", 4, jenis="baru_belum_balik")
    plant_event(c, "r5", "Booking", hari=3, book=tgl(-1), nxt=tgl(-1))
    s("r6", "Rd06 Zeta", "Tidak berminat", 20)
    s("r7", "Rd07 Eta", "Tertarik", 6, jenis="grooming", branch=None)
    c.invoice("r7", 2)
    s("r8", "Rd08 Theta", "Tertarik", 40)
    c.invoice("r8", 35)
    c.cust("r9", "Rd09 Iota")
    for h in (9, 8, 7):
        c.plant("r9", "Tidak diangkat", h)
    s("r10", "Rd10 Kappa", "Nomor salah", 15, branch=None)
    s("r11", "Rd11 Tersembunyi", "Tertarik", 3)
    c.sql(f"update public.customers set hidden_at=now(), hidden_by='{V['owner']}', hidden_reason='data percobaan' where id={q(c.C['r11'])};")
    s("r12a", "Wild%Card", "Tertarik", 1)
    s("r12b", "WildXCard", "Tertarik", 1)

    @k("R1 papan: jumlah per tahap, terlambat dan hari ini sesuai data (pelanggan tersembunyi tidak ikut)")
    def _():
        d = c.daftar()
        R.ok(d["tahap"] == {"Dihubungi": 1, "Menjawab": 5, "Booking": 1, "Datang": 1, "Selesai": 1, "Tidak berminat": 1, "Nomor salah": 1, "Tidak menjawab": 1}, d["tahap"])
        R.ok(d["total"] == 12 and d["terlambat"] == 3 and d["hari_ini_n"] == 1, (d["total"], d["terlambat"], d["hari_ini_n"]))
        R.ok(d["jendela"] == 30 and d["hari_ini"] == HARI)
        h = c.hitung()
        R.ok(h["tahap"] == d["tahap"] and h["terlambat"] == 3 and h["hari_ini_n"] == 1 and h["total"] == 12 and "baris" not in h, h)

    @k("R2 tindak lanjut: hari ini + terlambat terurut paling lama dulu; depan menambah yang akan datang; berisi nomor HP seperti tab Hari ini")
    def _():
        t = c.tindak()
        R.ok([r["nama"] for r in t["baris"]] == [N["r1"], N["r4"], N["r5"], N["r2"]], [r["nama"] for r in t["baris"]])
        R.ok([r["terlambat_hari"] for r in t["baris"]] == [8, 3, 1, 0], [r["terlambat_hari"] for r in t["baris"]])
        R.ok((t["total"], t["terlambat"], t["hari_ini_n"], t["akan_datang"]) == (4, 3, 1, 0), t)
        t7 = c.tindak(depan=7)
        R.ok((t7["total"], t7["akan_datang"]) == (7, 3), t7)
        R.ok(t7["baris"][-1]["terlambat_hari"] < 0)
        R.ok(t["baris"][0]["hp"] is not None and t["baris"][0]["wa"].startswith("62"), t["baris"][0])
        R.ok(len(c.tindak(limit=2)["baris"]) == 2 and c.tindak(limit=2)["total"] == 4)
        R.ok(c.tindak(limit=0)["baris"] == [] and c.tindak(limit=0)["total"] == 4)
        R.ok(c.tindak(staf=q(V["staff_a"]))["total"] == 2)
        R.ok(c.tindak(cabang=q(CAB_B))["total"] == 1 and c.tindak(cabang_kosong="true")["total"] == 0)
        R.ok(c.tindak(cabang_kosong="true", depan=14)["total"] == 0)

    @k("R3 saringan jenis, staf, cabang (A/B/tanpa cabang), periode, tahap, cari")
    def _():
        R.ok(c.daftar(jenis="'grooming'")["total"] == 3)
        R.ok(c.daftar(staf=q(V["staff_a"]))["total"] == 2 and c.daftar(staf=q(V["staff_b"]))["total"] == 2)
        R.ok(c.daftar(cabang=q(CAB_A))["total"] == 8 and c.daftar(cabang=q(CAB_B))["total"] == 2 and c.daftar(cabang_kosong="true")["total"] == 2)
        d = c.daftar(dari=q(tgl(-7)), sampai=q(tgl(-3)))
        R.ok(d["total"] == 5, d["total"])
        R.ok(c.daftar(dari=q(tgl(-1)))["total"] == 2 and c.daftar(sampai=q(tgl(-39)))["total"] == 1)
        d = c.daftar(tahap="'Menjawab'")
        R.ok(len(d["baris"]) == 5 and all(r["tahap"] == "Menjawab" for r in d["baris"]) and d["tahap"]["Menjawab"] == 5 and d["total"] == 12)
        R.ok([r["nama"] for r in c.daftar(cari="'zebra'")["baris"]] == [N["r2"]])
        R.ok(c.daftar(cari="'Wild%'")["total"] == 1, c.daftar(cari="'Wild%'")["total"])
        R.ok(c.daftar(cari="'Wild_ard'")["total"] == 0)
        R.ok(c.daftar(cari="'WILD'")["total"] == 2)
        R.ok(c.daftar(cari="'Tersembunyi'")["total"] == 0)
        for key, tgt in (("jenis", "'x'"), ("tahap", "'Baru'"), ("hari", 5), ("limit", 501), ("limit", -1), ("cari", "'" + "x" * 61 + "'")):
            try:
                c.daftar(**{key: tgt})
            except RuntimeError as e:
                R.ok("MARKETING_" in str(e), (key, str(e)[:200]))
            else:
                raise AssertionError(f"parameter {key}={tgt} diterima")
        c.err("owner", "MARKETING_PIPELINE_PERIODE", "public.marketing_pipeline_daftar", p_dari=q(tgl(0)), p_sampai=q(tgl(-1)), p_hari_ini=q(HARI))
        c.err("owner", "MARKETING_PIPELINE_HARI", "public.marketing_pipeline_tindak", p_hari=9, p_hari_ini=q(HARI))
        c.err("owner", "MARKETING_DEPAN", "public.marketing_pipeline_tindak", p_depan=15, p_hari_ini=q(HARI))
        c.err("owner", "MARKETING_PIPELINE_HARI", "public.marketing_pipeline_riwayat", p_customer_id=q(c.C["r1"]), p_hari=9, p_hari_ini=q(HARI))

    @k("R4 urutan dalam tahap: tindak lanjut paling terlambat dulu, lalu terbaru; batas per tahap")
    def _():
        d = c.daftar(tahap="'Menjawab'")
        R.ok(d["baris"][0]["nama"] == N["r1"] and d["baris"][1]["nama"] == N["r2"], [r["nama"] for r in d["baris"]])
        d1 = c.daftar(limit=1)
        R.ok(len(d1["baris"]) == 8 and d1["ditampilkan"] == 8 and d1["total"] == 12, (len(d1["baris"]), d1["ditampilkan"]))
        R.ok(sum(1 for r in d1["baris"] if r["tahap"] == "Menjawab") == 1)
        d0 = c.daftar(limit=0)
        R.ok(d0["baris"] == [] and d0["total"] == 12)

    @k("R5 isi kartu: hewan, tindak lanjut, terlambat, booking, pelaku; kartu tutup tanpa tanggal tindak")
    def _():
        d = c.daftar()
        per = {r["nama"]: r for r in d["baris"]}
        r1 = per[N["r1"]]
        R.ok((r1["tahap"], r1["tindak_lanjut"], r1["terlambat_hari"], r1["oleh"], r1["hasil"]) == ("Menjawab", tgl(-8), 8, "Staf A", "Tertarik"), r1)
        R.ok(per[N["r5"]]["tanggal_booking"] == tgl(-1) and per[N["r5"]]["terlambat_hari"] == 1 and per[N["r5"]]["tahap"] == "Booking")
        R.ok(per[N["r4"]]["percobaan"] == 1 and per[N["r4"]]["tahap"] == "Dihubungi" and per[N["r4"]]["terlambat_hari"] == 3)
        R.ok(per[N["r6"]]["terlambat_hari"] is None and per[N["r6"]]["tindak_lanjut"] is None)
        R.ok(per["Rd09 Iota"]["tahap"] == "Tidak menjawab" and per["Rd09 Iota"]["percobaan"] == 3)
        R.ok(per[N["r7"]]["tahap"] == "Datang" and per[N["r7"]]["terlambat_hari"] is None and per[N["r7"]]["cabang_id"] is None)
        R.ok(per[N["r8"]]["tahap"] == "Selesai")
        R.ok(r1["hewan"] == ["Pet r1"] or r1["hewan"] == [], r1["hewan"])
        R.ok(per[N["r2"]]["terlambat_hari"] == 0 and per[N["r3"]]["terlambat_hari"] == -4)
        R.ok({o["nama"] for o in d["staf"]} >= {"Staf A", "Staf B", "Uji Owner"}, d["staf"])
        R.ok({o["nama"] for o in d["cabang"]} >= {"Cabang Uji A", "Cabang Uji B", None}, d["cabang"])

    @k("R6 tidak ada nomor HP di papan, hitung dan riwayat (hanya tindak lanjut yang memuat nomor, sama dengan tab Hari ini)")
    def _():
        for nama, hasil in (("daftar", c.daftar()), ("hitung", c.hitung()), ("riwayat", c.riwayat("r1"))):
            teks = json.dumps(hasil)
            R.ok("0812" not in teks and '"hp"' not in teks and '"wa"' not in teks and "phone" not in teks, nama)
        R.ok("0812" in json.dumps(c.tindak()))

    @k("R7 riwayat: urut waktu, Datang terbaca, pelanggan tanpa peristiwa, pelanggan tak dikenal")
    def _():
        r = c.riwayat("r9")
        R.ok([b["ke"] for b in r["baris"]] == ["Dihubungi", "Dihubungi", "Tidak menjawab"] and [b["percobaan"] for b in r["baris"]] == [1, 2, 3], r["baris"])
        R.ok(r["tahap"] == "Tidak menjawab" and r["terlambat_hari"] is None)
        r7 = c.riwayat("r7")
        R.ok(r7["tahap"] == "Datang" and r7["datang"]["tanggal"] == tgl(-2) and len(r7["baris"]) == 1)
        R.ok(c.riwayat("r1")["terlambat_hari"] == 8)
        y = c.baru()
        ry = c.riwayat(y)
        R.ok(ry["tahap"] is None and ry["baris"] == [] and ry["datang"] is None and ry["nama"], ry)
        c.err("owner", "MARKETING_PELANGGAN", "public.marketing_pipeline_riwayat", p_customer_id=q(str(uuid.uuid4())), p_hari_ini=q(HARI))
        c.err("owner", "MARKETING_PELANGGAN", "public.marketing_pipeline_riwayat", p_customer_id="null", p_hari_ini=q(HARI))

    @k("R8 hanya baca: papan/hitung/tindak/riwayat tidak mengubah tabel; bawaan hari ini = tanggal WIB")
    def _():
        snap = "select md5(coalesce(string_agg(e::text,'|' order by e.seq),'')) from public.marketing_pipeline_event e;"
        a = c.sql(snap)
        c.daftar(); c.hitung(); c.tindak(); c.riwayat("r1")
        R.ok(c.sql(snap) == a)
        d = c.call("owner", "public.marketing_pipeline_daftar")
        R.ok(d["hari_ini"] == c.sql("select (now() at time zone 'Asia/Jakarta')::date::text;"))


def sec_immut(c, R):
    k = R.kasus
    x = c.baru()
    c.kontak("owner", x, "Tertarik")
    e = c.events(x)[0]

    def tolak(sql, frag):
        try:
            c.sql(f"begin; select set_config('request.jwt.claim.sub','{V['owner']}',true); {sql} commit;")
        except RuntimeError as err:
            R.ok(frag in str(err), (frag, str(err)[:300]))
            return
        raise AssertionError(f"seharusnya ditolak ({frag}): {sql}")

    ins = ("insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,log_id,hasil,percobaan,tanggal_booking,next_action_date,catatan,created_by,request_key) values "
           f"('{c.C[x]}','grooming',%s);")

    @k("I1 riwayat hanya bisa ditambah: update, delete, truncate ditolak (superuser sekalipun)")
    def _():
        tolak(f"update public.marketing_pipeline_event set catatan='x' where id='{e['id']}';", "MARKETING_PIPELINE_TETAP")
        tolak(f"update public.marketing_pipeline_event set to_stage='Selesai' where id='{e['id']}';", "MARKETING_PIPELINE_TETAP")
        tolak(f"delete from public.marketing_pipeline_event where id='{e['id']}';", "MARKETING_PIPELINE_TETAP")
        tolak("truncate public.marketing_pipeline_event;", "MARKETING_PIPELINE_TETAP")
        R.ok(len(c.events(x)) == 1)
        for role in ("authenticated", "anon", "service_role"):
            tolak(f"set local role {role}; update public.marketing_pipeline_event set catatan='x';", "permission denied")
            tolak(f"set local role {role}; delete from public.marketing_pipeline_event;", "permission denied")
            tolak(f"set local role {role}; insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,request_key) values (gen_random_uuid(),'grooming','Baru','Dihubungi',gen_random_uuid());", "permission denied")

    @k("I2 batasan data: Booking wajib tanggal, tanggal hanya Booking, tutup tanpa tindak lanjut, episode dari kontak, tahap/jenis/hasil sah, catatan, percobaan")
    def _():
        lg = c.sql(f"select id from public.marketing_followup_log where customer_id='{c.C[x]}' limit 1;")
        tolak("insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,request_key) values "
              f"('{c.C[x]}','grooming','Menjawab','Booking',gen_random_uuid());", "mpe_booking_wajib_tanggal")
        tolak("insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,tanggal_booking,request_key) values "
              f"('{c.C[x]}','grooming','Menjawab','Menjawab','{tgl(3)}',gen_random_uuid());", "mpe_tanggal_hanya_booking")
        tolak("insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,next_action_date,request_key) values "
              f"('{c.C[x]}','grooming','Menjawab','Tidak berminat','{tgl(3)}',gen_random_uuid());", "mpe_akhir_tanpa_tindak")
        tolak("insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,request_key) values "
              f"('{c.C[x]}','grooming','Baru','Menjawab',gen_random_uuid());", "mpe_episode_dari_kontak")
        tolak("insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,request_key) values "
              f"('{c.C[x]}','grooming','Menjawab','Datang',gen_random_uuid());", "to_stage_check")
        tolak("insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,request_key) values "
              f"('{c.C[x]}','grooming','Ngawur','Menjawab',gen_random_uuid());", "from_stage_check")
        tolak("insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,request_key) values "
              f"('{c.C[x]}','ngawur','Menjawab','Menjawab',gen_random_uuid());", "jenis_check")
        tolak("insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,hasil,request_key) values "
              f"('{c.C[x]}','grooming','Menjawab','Menjawab','Ngambek',gen_random_uuid());", "hasil_check")
        tolak("insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,catatan,request_key) values "
              f"('{c.C[x]}','grooming','Menjawab','Menjawab','{'x' * 501}',gen_random_uuid());", "catatan_check")
        tolak("insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,percobaan,request_key) values "
              f"('{c.C[x]}','grooming','Menjawab','Menjawab',0,gen_random_uuid());", "percobaan_check")
        tolak("insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,request_key) values "
              f"('{c.C[x]}','grooming','Menjawab','Menjawab','{e['request_key']}');", "request_key")
        tolak("insert into public.marketing_pipeline_event(customer_id,jenis,from_stage,to_stage,log_id,request_key) values "
              f"('{c.C[x]}','grooming','Menjawab','Menjawab','{lg}',gen_random_uuid());", "marketing_pipeline_event_log_uq")

    @k("I3 urutan seq naik terus; tabel tanpa kunci asing ke pelanggan/hewan; kunci permintaan unik")
    def _():
        y = c.baru()
        for h in ("Tidak diangkat", "Tertarik", "Nanti"):
            c.kontak("owner", y, h)
        seqs = [ev["seq"] for ev in c.events(y)]
        R.ok(seqs == sorted(seqs) and len(set(seqs)) == 3, seqs)
        R.ok(c.sql("select count(*) from pg_constraint where conrelid='public.marketing_pipeline_event'::regclass and contype='f' and confrelid in ('public.customers'::regclass,'public.pets'::regclass);") == "0")
        R.ok(c.sql("select count(*) from pg_indexes where tablename='marketing_pipeline_event' and indexdef ilike '%unique%request_key%';") == "1")

    @k("I4 log kontak lama tetap append-only (tidak berubah oleh migrasi)")
    def _():
        tolak(f"update public.marketing_followup_log set catatan='x' where customer_id='{c.C[x]}';", "MARKETING_LOG_TETAP")
        tolak(f"delete from public.marketing_followup_log where customer_id='{c.C[x]}';", "MARKETING_LOG_TETAP")


def sec_model(c, R):
    k = R.kasus
    rng = random.Random(20261201)
    HASIL5 = ["Tertarik", "Tidak diangkat", "Nanti", "Tidak berminat", "Nomor salah"]
    BOBOT = [3, 5, 2, 1, 1]

    @k("X1 model referensi: 40 pelanggan dengan 1-8 kontak acak (+ Booking disisipkan) = tahap/percobaan/tindak lanjut sama dengan fungsi")
    def _():
        total = 0
        for n in range(40):
            x = c.baru("MD")
            cur = None
            hari = 60 - rng.randint(0, 5)
            salah = []
            for langkah in range(rng.randint(1, 8)):
                hari -= rng.randint(1, 7)
                if hari < 1:
                    break
                if cur is not None and cur[1] in TAHAP_BUKA and rng.random() < 0.25:
                    b = tgl(-hari + rng.randint(-3, 5))
                    plant_event(c, x, "Booking", hari=hari, book=b, nxt=b)
                    cur = (cur[1], "Booking", None, b, b)
                    salah.append(cur)
                    hari -= 1
                    if hari < 1:
                        break
                h = rng.choices(HASIL5, BOBOT)[0]
                c.plant(x, h, hari)
                baru = model_langkah(cur, h, hari)
                cur = baru
                salah.append(baru)
            sim = [bentuk(e) for e in c.events(x)]
            R.ok(sim == salah, (n, sim, salah))
            total += 1
            t = c.tahap(x)
            R.ok(t == cur[1], (n, t, cur))
        R.ok(total == 40)


def semua_bagian():
    return {"trans": sec_trans, "datang": sec_datang, "move": sec_move, "gate": sec_gate, "read": sec_read, "immut": sec_immut, "model": sec_model}


# ───────────── pembeda: sidik, daftar lama, backfill, tampungan, rollback ─────────────
def sidik(pg, db):
    """Sidik semua objek LAMA: fungsi (isi + hak), kebijakan, kolom, pemicu, batasan, indeks, RLS dan hak tabel — tanpa objek baru pipeline."""
    return pg.sql_db(db, """select md5(string_agg(x, '|' order by x)) from (
      select 'fn:'||p.oid::regprocedure::text||md5(pg_get_functiondef(p.oid))||coalesce(p.proacl::text,'') as x from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname in ('public','clinic_private','role_settings_private','admin_online_private') and p.prokind='f' and p.proname not like 'marketing\\_pipeline%' and p.proname <> 'guard_marketing_pipeline_event'
      union all select 'pol:'||schemaname||tablename||policyname||coalesce(qual,'') from pg_policies where tablename<>'marketing_pipeline_event'
      union all select 'col:'||table_schema||table_name||column_name||data_type||is_nullable from information_schema.columns where table_schema in ('public','role_settings_private','clinic_private') and table_name<>'marketing_pipeline_event'
      union all select 'trg:'||tgrelid::regclass::text||tgname from pg_trigger where not tgisinternal and tgrelid::regclass::text<>'marketing_pipeline_event' and tgname<>'marketing_followup_log_pipeline'
      union all select 'con:'||conrelid::regclass::text||conname||pg_get_constraintdef(oid) from pg_constraint where connamespace in ('public'::regnamespace,'clinic_private'::regnamespace) and conrelid::regclass::text<>'marketing_pipeline_event'
      union all select 'idx:'||tablename||indexname||indexdef from pg_indexes where schemaname in ('public','clinic_private') and tablename<>'marketing_pipeline_event'
      union all select 'rel:'||c.oid::regclass::text||c.relrowsecurity::text||coalesce(c.relacl::text,'') from pg_class c where c.relnamespace in ('public'::regnamespace,'clinic_private'::regnamespace) and c.relkind='r' and c.relname<>'marketing_pipeline_event') s;""")


def rollback_sql(teks):
    """Perintah 'drop' dari blok Batal di kepala migrasi."""
    baris = [b[2:].strip() for b in teks.splitlines() if b.startswith("--   drop") or b.startswith("--   drop")]
    baris = [b for b in baris if b.startswith("drop ")]
    return "\n".join(baris)


def data_diff(c, seed=11):
    """Data acak deterministik untuk uji pembeda (kandidat daftar lama + catatan kontak acak)."""
    rng = random.Random(seed)
    for i in range(45):
        x = c.baru("DF")
        v = rng.choice([8, 31, 45, 61, 70, 95, 130, 200, 400])
        c.visit(x, v, branch=rng.choice([CAB_A, CAB_B]))
        if rng.random() < 0.3:
            c.sale(x, rng.choice([20, 40, 80]))
        if rng.random() < 0.2:
            c.visit(x, rng.choice([33, 41]), branch=CAB_A)
    keys = list(c.C)
    rencana = []
    for _ in range(70):
        rencana.append((rng.choice(keys), rng.choice(["Tertarik", "Tidak diangkat", "Nanti", "Tidak berminat", "Nomor salah"]), rng.randint(1, 120),
                        rng.choice(["lama_tidak_balik", "grooming", "followup_klinik", "baru_belum_balik"]), rng.choice([CAB_A, CAB_B])))
    # kronologis (kontak nyata selalu berurutan waktu) dengan jam unik supaya urutan backfill (created_at, id) = urutan pemicu
    rencana.sort(key=lambda r: -r[2])
    for n, (x, hasil, hari, jenis, cab) in enumerate(rencana):
        c.plant(x, hasil, hari, jenis=jenis, branch=cab, jam=f"{1 + n // 60:02d}:{n % 60:02d}")


def kombinasi(c):
    out = []
    for tab, ekstra in (("lama", [dict(hari=h, tunggu=t, status=s) for h in (60, 90, 180) for t in (7, 14, 30) for s in ("belum", "sudah", "semua")]),
                        ("grooming", [dict(interval=i, status=s) for i in (21, 30, 45) for s in ("belum", "sudah", "semua")]),
                        ("hari_ini", [dict(depan=d, status="semua") for d in (0, 7)]),
                        ("baru", [dict(status=s) for s in ("belum", "sudah", "semua")])):
        for kw in ekstra:
            args = {"p_tab": q(tab), "p_hari_ini": q(HARI), "p_limit": 500}
            if "hari" in kw:
                args["p_hari"] = kw["hari"]
            if "tunggu" in kw:
                args["p_cooldown"] = kw["tunggu"]
            if "status" in kw:
                args["p_status"] = q(kw["status"])
            if "interval" in kw:
                args["p_interval"] = kw["interval"]
            if "depan" in kw:
                args["p_depan"] = kw["depan"]
            out.append(c.call("owner", "public.marketing_followup_daftar", **args))
    return out


def bagian_pembeda(pg, teks, R):
    k = R.kasus

    @k("P1 pembeda: marketing_followup_daftar (cooldown 7/14/30, senyap 90 hari) IDENTIK sebelum migrasi, sesudah (catatan lama diisi ulang) dan sesudah (pemicu)")
    def _():
        pg.sql("drop database if exists dfa with (force); create database dfa template tpl_base;")
        pg.sql("drop database if exists dfb with (force); create database dfb template tpl_base;")
        pg.sql("drop database if exists dfc with (force); create database dfc template tpl_base;")
        a = Ctx(pg, "dfa"); a.sql(fixture_dasar()); data_diff(a)
        hasil_a = kombinasi(a)
        b = Ctx(pg, "dfb"); b.sql(fixture_dasar()); data_diff(b)
        pg.sql_db("dfb", "begin;\n" + teks + "\ncommit;")
        hasil_b = kombinasi(b)
        cc = Ctx(pg, "dfc"); pg.sql_db("dfc", "begin;\n" + teks + "\ncommit;"); cc.sql(fixture_dasar()); data_diff(cc)
        hasil_c = kombinasi(cc)
        R.ok(len(hasil_a) == 27 + 9 + 2 + 3, len(hasil_a))
        R.ok(sum(len(h["baris"]) for h in hasil_a) > 100, "data uji terlalu sedikit")
        for i, (x, y, z) in enumerate(zip(hasil_a, hasil_b, hasil_c)):
            R.ok(x == y, ("sesudah backfill beda", i))
            R.ok(x == z, ("sesudah pemicu beda", i))
        # backfill: tiap catatan lama punya tepat satu peristiwa, dan jumlah peristiwa sama dengan jumlah catatan di kedua jalur
        for ctx in (b, cc):
            R.ok(ctx.sql("select count(*) from public.marketing_followup_log;") == ctx.sql("select count(*) from public.marketing_pipeline_event;") != "0")
        # jalur backfill dan jalur pemicu menghasilkan rangkaian tahap yang sama per pelanggan
        def ringkas(ctx):
            return ctx.sql("select md5(string_agg(customer_id::text||from_stage||to_stage||coalesce(percobaan::text,'')||coalesce(next_action_date::text,'')||hasil, ',' order by customer_id, seq)) from public.marketing_pipeline_event;")
        R.ok(ringkas(b) == ringkas(cc), "backfill != pemicu")

    @k("P2 'tidak ada yang lama berubah': sidik fungsi/kebijakan/kolom/pemicu/batasan/indeks/hak LAMA sama sebelum dan sesudah migrasi")
    def _():
        pg.sql("drop database if exists dfd with (force); create database dfd template tpl_base;")
        s0 = sidik(pg, "dfd")
        pg.sql_db("dfd", "begin;\n" + teks + "\ncommit;")
        R.ok(sidik(pg, "dfd") == s0, "ada objek lama yang berubah")
        pg.sql_db("dfd", "select admin_online_private.fence_all(); select admin_online_private.guard_all();")
        R.ok(sidik(pg, "dfd") == s0, "fence/guard mengubah objek lama")
        R.ok(pg.sql_db("dfd", "select count(*) from role_settings_private.submenu_catalog;") == pg.sql_db("dfd", "select count(*) from role_settings_private.submenu_catalog;"))

    @k("P3 pasang ulang aman? migrasi berhenti bila akun tampungan bernama lain; lolos bila namanya benar atau tidak ada; berhenti bila Follow up belum ada")
    def _():
        pg.sql("drop database if exists dfe with (force); create database dfe template tpl_base;")
        pg.sql_db("dfe", f"insert into public.customers(id,name,phone) values ('{CS}','Orang Lain','0811');")
        try:
            pg.sql_db("dfe", "begin;\n" + teks + "\ncommit;")
        except RuntimeError as e:
            R.ok("MARKETING_PIPELINE_TAMPUNGAN" in str(e), str(e)[:300])
        else:
            raise AssertionError("migrasi harus berhenti")
        pg.sql_db("dfe", f"update public.customers set name='CS KAMO PUSAT' where id='{CS}';")
        pg.sql_db("dfe", "begin;\n" + teks + "\ncommit;")
        R.ok(pg.sql_db("dfe", "select count(*) from public.marketing_pipeline_event;") == "0")
        pg.sql("drop database if exists dff with (force); create database dff template tpl_base;")
        pg.sql_db("dff", "drop table public.marketing_followup_log cascade;")
        try:
            pg.sql_db("dff", "begin;\n" + teks + "\ncommit;")
        except RuntimeError as e:
            R.ok("MARKETING_PIPELINE_DASAR" in str(e), str(e)[:300])
        else:
            raise AssertionError("migrasi harus berhenti tanpa Follow up pelanggan")

    @k("P4 rollback: blok 'Batal' di kepala migrasi mengembalikan sidik penuh ke keadaan sebelum migrasi; catatan kontak lama tetap bekerja")
    def _():
        pg.sql("drop database if exists dfg with (force); create database dfg template tpl_base;")
        s0 = sidik(pg, "dfg")
        full0 = pg.sql_db("dfg", "select count(*) from pg_proc where proname like 'marketing%';")
        pg.sql_db("dfg", "begin;\n" + teks + "\ncommit;")
        rb = rollback_sql(teks)
        R.ok(rb.count("drop ") == 15, rb)
        pg.sql_db("dfg", "begin;\n" + rb + "\ncommit;")
        R.ok(sidik(pg, "dfg") == s0)
        R.ok(pg.sql_db("dfg", "select count(*) from pg_proc where proname like 'marketing%';") == full0)
        R.ok(pg.sql_db("dfg", "select to_regclass('public.marketing_pipeline_event') is null;") == "t")
        pg.sql_db("dfg", fixture_dasar())
        x = Ctx(pg, "dfg"); x.cust("rb", "Rb")
        r = x.kontak("owner", "rb", "Tertarik")
        R.ok(r["already_applied"] is False)

    @k("P5 setelah migrasi, marketing_log_contact masih menolak/menerima persis seperti sebelumnya (bentuk hasil, galat, kunci)")
    def _():
        pg.sql("drop database if exists dfh with (force); create database dfh template tpl_base;")
        pg.sql("drop database if exists dfi with (force); create database dfi template tpl_base;")
        pg.sql_db("dfi", "begin;\n" + teks + "\ncommit;")
        hasil = []
        for db in ("dfh", "dfi"):
            c = Ctx(pg, db); c.sql(fixture_dasar())
            x = c.baru("LC"); y = c.baru("LC")
            kk = "00000000-0000-4000-8000-0000000000aa"
            out = []
            def coba(who, key, hasil_, pet, branch, k_=None):
                try:
                    r = c.kontak(who, key, hasil_, pet=pet, branch=branch, k=k_)
                    out.append(("ok", sorted(r)))
                    out.append(("again", c.kontak(who, key, hasil_, pet=pet, branch=branch, k=k_)["already_applied"]) if k_ else None)
                except RuntimeError as e:
                    import re
                    out.append(("err", re.findall(r"MARKETING_[A-Z_]+|permission denied|ADMIN_ONLINE", str(e))[:1]))
            coba("owner", x, "Tertarik", False, CAB_A, kk)
            coba("owner", x, "Tidak diangkat", True, CAB_A)
            coba("owner", y, "Ngambek", False, CAB_A)
            coba("finance", x, "Tertarik", False, CAB_A)
            coba("staff_a", x, "Nanti", False, CAB_B)
            coba("staff_a", x, "Nanti", False, CAB_A)
            coba("owner", x, "Tertarik", False, CAB_A, kk)
            out.append(c.sql("select count(*)||'|'||count(distinct request_key) from public.marketing_followup_log;"))
            hasil.append(out)
        R.ok(hasil[0] == hasil[1], hasil)
        R.ok(len(hasil[0]) >= 8)


# ───────────── pelari ─────────────
def nuevo(pg, nama, teks, dasar="tpl_base"):
    pg.sql(f"drop database if exists {nama} with (force);")
    pg.sql(f"create database {nama} template {dasar};")
    if teks:
        # hosted: hak bawaan Supabase untuk tabel/fungsi baru; tanpa ini mutan 'revoke dihapus' setara di rantai telanjang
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
            c = nuevo(pg, db, teks)
            fn(c, R)
        except Exception as e:  # noqa: BLE001
            import traceback
            R.hasil.append((f"SECTION {nama} runtuh", False, (str(e)[:300] + " @ " + " | ".join(traceback.format_exc().splitlines()[-4:-1]))[:700]))
        finally:
            pg.sql(f"drop database if exists {db} with (force);")
    return R


# nama mutan: (teks lama, teks baru, bagian yang dijalankan)
ANCHORS = {
    # --- aturan tahap dari kontak (trigger) ---
    "percobaan_maks_99": ("'maks_percobaan', 3,", "'maks_percobaan', 99,", ["trans", "model"]),
    "tindak_nanti_6": ("'tindak_nanti', 7,", "'tindak_nanti', 6,", ["trans", "model"]),
    "tindak_tertarik_3": ("'tindak_tertarik', 2,", "'tindak_tertarik', 3,", ["trans", "model"]),
    "tindak_ulang_1": ("'tindak_ulang', 2,", "'tindak_ulang', 1,", ["trans", "model"]),
    "booking_tidak_dibawa": ("if not v_baru and cur.to_stage = 'Booking' and cur.tanggal_booking >= v_tgl then", "if false then", ["trans"]),
    "booking_lewat_dibawa": ("and cur.tanggal_booking >= v_tgl then", "and cur.tanggal_booking >= v_tgl - 999 then", ["trans"]),
    "episode_datang_diabaikan": ("if found and k.datang_at is not null and k.datang_at < p_log.created_at then v_baru := true; end if;", "if false then v_baru := true; end if;", ["datang"]),
    "menjawab_mundur_dihubungi": ("v_to := cur.to_stage; v_next := v_tgl + (cfg ->> 'tindak_ulang')::integer;\n    end if;", "v_to := 'Dihubungi'; v_next := v_tgl + (cfg ->> 'tindak_ulang')::integer;\n    end if;", ["trans", "model"]),
    "tidak_menjawab_di_menjawab": ("elsif cur.to_stage = 'Dihubungi' then\n      if v_perc >=", "elsif cur.to_stage in ('Dihubungi', 'Menjawab') then\n      if v_perc >=", ["trans", "model"]),
    "tidak_berminat_jadi_menjawab": ("elsif p_log.hasil = 'Tidak berminat' then\n    v_to := 'Tidak berminat';", "elsif p_log.hasil = 'Tidak berminat' then\n    v_to := 'Menjawab';", ["trans", "model"]),
    "percobaan_lompat_dua": ("v_perc := case when v_baru then 1 else coalesce(cur.percobaan, 0) + 1 end;", "v_perc := case when v_baru then 1 else coalesce(cur.percobaan, 0) + 2 end;", ["trans", "model"]),
    "pemicu_mati": ("for each row execute function clinic_private.marketing_pipeline_trg();", "for each row when (false) execute function clinic_private.marketing_pipeline_trg();", ["trans"]),
    "peristiwa_terakhir_terlama": ("     where p_customer is null or e.customer_id = p_customer\n     order by e.customer_id, e.seq desc", "     where p_customer is null or e.customer_id = p_customer\n     order by e.customer_id, e.seq asc", ["trans"]),
    "awal_episode_terlama": ("     order by e.customer_id, e.seq desc\n  ), l2 as (", "     order by e.customer_id, e.seq asc\n  ), l2 as (", ["datang"]),
    # --- Datang otomatis ---
    "datang_struk_batal_ikut": ("where s.voided_at is null and s.created_at > m.mulai", "where s.created_at > m.mulai", ["datang"]),
    "datang_invoice_batal_ikut": ("where i.voided_at is null and i.created_at > m.mulai", "where i.created_at > m.mulai", ["datang"]),
    "datang_sebelum_kontak_ikut": ("where i.voided_at is null and i.created_at > m.mulai", "where i.voided_at is null and i.created_at > m.mulai - interval '30 days'", ["datang"]),
    "datang_jam_sama_ikut": ("where i.voided_at is null and i.created_at > m.mulai", "where i.voided_at is null and i.created_at >= m.mulai", ["datang"]),
    "datang_tanpa_batas_hari": ("where (d.ts at time zone 'Asia/Jakarta')::date <= (m.mulai at time zone 'Asia/Jakarta')::date + p_hari", "where true", ["datang"]),
    "datang_batas_lebih_satu": ("(m.mulai at time zone 'Asia/Jakarta')::date + p_hari\n   order by", "(m.mulai at time zone 'Asia/Jakarta')::date + p_hari + 1\n   order by", ["datang"]),
    "tampungan_dihitung": ("where u.cid <> all (clinic_private.marketing_pipeline_tampungan())", "where true", ["datang"]),
    "datang_terakhir_bukan_pertama": ("order by d.cid, d.ts;", "order by d.cid, d.ts desc;", ["datang"]),
    "grosir_batal_ikut": ("and lower(btrim(coalesce(f.status, ''))) <> 'batal' and f.voided_on is null", "and f.voided_on is null", ["datang"]),
    "grosir_selisih_ikut": ("and coalesce(f.kategori, 'umum') <> 'selisih_stok'", "and true", ["datang"]),
    "grosir_digantikan_ikut": ("and not exists (select 1 from public.sales_invoices g where g.replaces_invoice_id = f.id)", "", ["datang"]),
    "selesai_otomatis_mati": ("'selesai_otomatis', 14,", "'selesai_otomatis', 9999,", ["datang"]),
    "selesai_otomatis_13": ("'selesai_otomatis', 14,", "'selesai_otomatis', 13,", ["datang"]),
    "selesai_manual_tak_dihitung": (["case when l2.to_stage = 'Selesai' then 'Selesai'", "from l2 where l2.to_stage <> 'Selesai'"], ["case when false then 'Selesai'", "from l2 where true"], ["datang"]),
    # --- pindah tahap ---
    "selesai_dari_datang_dan_menjawab": ("when 'Datang'    then array['Selesai']", "when 'Datang'    then array['Selesai', 'Menjawab']", ["move"]),
    "selesai_dari_menjawab": ("when 'Menjawab'  then array['Menjawab', 'Booking', 'Tidak berminat', 'Nomor salah', 'Tidak menjawab']", "when 'Menjawab'  then array['Menjawab', 'Booking', 'Tidak berminat', 'Nomor salah', 'Tidak menjawab', 'Selesai']", ["move"]),
    "tutup_masih_bisa_pindah": ("if v_cur.tahap = any (clinic_private.marketing_pipeline_tahap('akhir')) then\n    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_TUTUP", "if false then\n    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_TUTUP", ["move"]),
    "booking_tanggal_opsional": ("if p_tanggal_booking is null then\n      raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_BOOKING_TANGGAL", "if false then\n      raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_BOOKING_TANGGAL", ["move"]),
    "nanti_tanggal_opsional": ("if p_hasil = 'Nanti' and p_tindak_lanjut is null then", "if false then", ["move"]),
    "booking_rentang_dihapus": ("if p_tanggal_booking < v_hari or p_tanggal_booking > v_hari + (cfg ->> 'booking_maks_hari')::integer then", "if false then", ["move"]),
    "booking_maks_61": ("'booking_maks_hari', 60,", "'booking_maks_hari', 61,", ["move"]),
    "tindak_maks_181": ("'tindak_maks_hari', 180", "'tindak_maks_hari', 181", ["move"]),
    "tutup_tanpa_catatan_kontak": ("if p_ke in ('Tidak berminat', 'Nomor salah') then\n    -- lewat jalur", "if false then\n    -- lewat jalur", ["move"]),
    "kunci_beda_pelaku_diterima": ("or v_dup.hasil is distinct from p_hasil or v_dup.catatan is distinct from v_catatan or v_dup.created_by is distinct from v_actor then", "or false then", ["move"]),
    "kunci_catatan_kontak_diterima": ("if p_ke not in ('Tidak berminat', 'Nomor salah') or v_log.customer_id <> p_customer_id", "if false and v_log.customer_id <> p_customer_id", ["move"]),
    "tidak_menjawab_tanpa_percobaan": ("case when p_ke = 'Tidak menjawab' then v_cur.percobaan end", "null", ["move"]),
    # --- izin, cabang, hak ---
    "daftar_tanpa_izin": ("v_cari text := nullif(btrim(coalesce(p_cari, '')), ''); v_like text;\nbegin\n  perform admin_online_private.deny_admin_online();\n  if not public.marketing_followup_allowed() then", "v_cari text := nullif(btrim(coalesce(p_cari, '')), ''); v_like text;\nbegin\n  perform admin_online_private.deny_admin_online();\n  if false then", ["gate"]),
    "move_tanpa_izin": ("v_boleh text[]; v_next date; v_res jsonb; v_id uuid; v_at timestamptz;\nbegin\n  perform admin_online_private.deny_admin_online();\n  if not public.marketing_followup_allowed() then", "v_boleh text[]; v_next date; v_res jsonb; v_id uuid; v_at timestamptz;\nbegin\n  perform admin_online_private.deny_admin_online();\n  if false then", ["gate"]),
    "move_tanpa_pagar_admin_online": ("begin\n  perform admin_online_private.deny_admin_online();\n  if not public.marketing_followup_allowed() then\n    raise exception using errcode = '42501', message = 'MARKETING_DITOLAK: hanya Owner atau peran yang diberi akses Follow up pelanggan.';\n  end if;\n  if p_request_key is null", "begin\n  null; -- admin_online_private.deny_admin_online\n  if not public.marketing_followup_allowed() then\n    raise exception using errcode = '42501', message = 'MARKETING_DITOLAK: hanya Owner atau peran yang diberi akses Follow up pelanggan.';\n  end if;\n  if p_request_key is null", ["gate"]),
    "daftar_tanpa_pagar_admin_online": ("v_cari text := nullif(btrim(coalesce(p_cari, '')), ''); v_like text;\nbegin\n  perform admin_online_private.deny_admin_online();", "v_cari text := nullif(btrim(coalesce(p_cari, '')), ''); v_like text;\nbegin\n  null; -- admin_online_private.deny_admin_online", ["gate"]),
    "daftar_tanpa_batas_cabang": ("where c.hidden_at is null and ((x.branch_id is null and v_null_ok) or x.branch_id = any (v_vis))\n  ), f0 as (", "where c.hidden_at is null\n  ), f0 as (", ["gate"]),
    "daftar_tanpa_cabang_selalu_boleh": ("v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);\n\n  with k as (\n    select x.*, c.name as nama\n", "v_null_ok := true;\n\n  with k as (\n    select x.*, c.name as nama\n", ["gate"]),
    "move_tanpa_cek_cabang": ("if not public.user_can_access_branch(v_cur.branch_id) then", "if false then", ["gate"]),
    "riwayat_tanpa_cek_cabang": ("if found and not public.user_can_access_branch(kn.branch_id) then", "if false then", ["gate"]),
    "tabel_klien_bisa_menulis": ("revoke all on table public.marketing_pipeline_event from public, anon, authenticated, service_role;", "revoke all on table public.marketing_pipeline_event from public, anon, authenticated, service_role;\ngrant insert on table public.marketing_pipeline_event to authenticated;", ["gate"]),
    "anon_boleh_daftar": ("revoke all on function public.marketing_pipeline_daftar(uuid, boolean, text, uuid, date, date, text, text, integer, integer, date) from public, anon, service_role;", "revoke all on function public.marketing_pipeline_daftar(uuid, boolean, text, uuid, date, date, text, text, integer, integer, date) from public, service_role;", ["gate"]),
    "kini_bisa_dipanggil_klien": ("revoke all on function clinic_private.marketing_pipeline_kini(integer, date, uuid) from public, anon, authenticated, service_role;", "revoke all on function clinic_private.marketing_pipeline_kini(integer, date, uuid) from public, anon, service_role;", ["gate"]),
    # --- baca ---
    "tindak_depan_diabaikan": ("and x.next_action_date <= v_hari + p_depan", "and true", ["read"]),
    "tindak_urut_terbalik": ("row_number() over (order by k.next_action_date, k.nama, k.customer_id)", "row_number() over (order by k.next_action_date desc, k.nama, k.customer_id)", ["read"]),
    "terlambat_termasuk_hari_ini": ("'terlambat', (select count(*) from fc where tahap = any (clinic_private.marketing_pipeline_tahap('buka')) and next_action_date < v_hari),", "'terlambat', (select count(*) from fc where tahap = any (clinic_private.marketing_pipeline_tahap('buka')) and next_action_date <= v_hari),", ["read"]),
    "tersembunyi_ikut": ("where c.hidden_at is null and ((x.branch_id is null and v_null_ok) or x.branch_id = any (v_vis))\n  ), f0 as (", "where ((x.branch_id is null and v_null_ok) or x.branch_id = any (v_vis))\n  ), f0 as (", ["read"]),
    "cari_wildcard_tak_diescape": ("v_like := '%' || replace(replace(replace(v_cari, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%';", "v_like := '%' || v_cari || '%';", ["read"]),
    "batas_per_tahap_diabaikan": ("select * from rk where rn <= p_limit", "select * from rk", ["read"]),
    "hari_tidak_divalidasi": ("if p_hari is null or p_hari not in (7, 14, 30) then\n    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_HARI: pilih 7, 14 atau 30 hari.';\n  end if;\n  if p_jenis is not null", "if false then\n    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_HARI: pilih 7, 14 atau 30 hari.';\n  end if;\n  if p_jenis is not null", ["read"]),
    "nomor_hp_bocor_di_papan": ("'customer_id', t.customer_id, 'pet_id', t.pet_id, 'nama', t.nama, 'hewan', coalesce(hw.nama, '[]'::jsonb),", "'customer_id', t.customer_id, 'pet_id', t.pet_id, 'nama', t.nama, 'hp', (select phone from public.customers where id = t.customer_id), 'hewan', coalesce(hw.nama, '[]'::jsonb),", ["read"]),
    # --- riwayat tidak bisa diubah & batasan ---
    "riwayat_hanya_hapus_ditolak": ("create trigger marketing_pipeline_event_append_only before update or delete on", "create trigger marketing_pipeline_event_append_only before delete on", ["immut"]),
    "batasan_booking_dihapus": ("  constraint mpe_booking_wajib_tanggal check (to_stage <> 'Booking' or tanggal_booking is not null),\n", "", ["immut"]),
    "batasan_tutup_tanpa_tindak_dihapus": ("  constraint mpe_akhir_tanpa_tindak check (to_stage <> all (clinic_private.marketing_pipeline_tahap('akhir')) or next_action_date is null),\n", "", ["immut"]),
    "kunci_tidak_unik": ("request_key uuid not null unique,", "request_key uuid not null,", ["immut"]),
    "log_id_tidak_unik": ("create unique index marketing_pipeline_event_log_uq on public.marketing_pipeline_event (log_id) where log_id is not null;", "create index marketing_pipeline_event_log_uq on public.marketing_pipeline_event (log_id) where log_id is not null;", ["immut"]),
    "backfill_urutan_terbalik": ("for l in select * from public.marketing_followup_log x order by x.created_at, x.id loop", "for l in select * from public.marketing_followup_log x order by x.created_at desc, x.id loop", ["__pembeda__"]),
}


def main():
    global HARI
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pg-bin", default=os.environ.get("KAMO_PG_BIN", "/usr/lib/postgresql/16/bin"))
    ap.add_argument("--baseline", action="store_true")
    ap.add_argument("--mutants", action="store_true")
    ap.add_argument("--only", default="")
    ap.add_argument("--sections", default="")
    ap.add_argument("--pembeda", action="store_true")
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
                teks_m = asli
                for l1, b1 in (zip(lama, baru) if isinstance(lama, list) else [(lama, baru)]):
                    assert asli.count(l1) == 1, f"jangkar mutan {nama} muncul {asli.count(l1)}x"
                    teks_m = teks_m.replace(l1, b1)
                varian.append((nama, teks_m, bagian))
            pilih = {x for x in args.only.split(",") if x}
            hasil_mutan = {}
            for i, (nama, teks, bagian) in enumerate(varian):
                if pilih and nama not in pilih and nama != "kontrol":
                    continue
                try:
                    R = jalankan_bagian(pg, teks, f"mv{i}", ((set(bagian) - {"__pembeda__"}) or {"__none__"}) if bagian else pilih_bagian)
                    if nama == "kontrol" or (bagian and "__pembeda__" in bagian):
                        bagian_pembeda(pg, teks, R)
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
            if args.pembeda or not pilih_bagian:
                bagian_pembeda(pg, asli, R)
            for n, ok, rinci in R.hasil:
                print(("PASS " if ok else "FAIL ") + n + ((("  [" + rinci + "]") if not ok else "")), flush=True)
            gagal = [h for h in R.hasil if not h[1]]
            laporan.update(total=len(R.hasil), gagal=len(gagal), asersi=R.asersi)
            assert not gagal, [g[0] for g in gagal]
            print(f"GREEN: {len(R.hasil)} kasus, {R.asersi} asersi lulus", flush=True)
    if args.json:
        Path(args.json).write_text(json.dumps(laporan, indent=1, ensure_ascii=False))
    print("SELESAI", flush=True)


if __name__ == "__main__":
    main()
