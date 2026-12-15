#!/usr/bin/env python3
"""Impor Pencairan Shopee, bagian DB (20261226200000_online_disburse_import.sql) di PostgreSQL native sekali pakai.

Rantai migrasi penuh repo (fixture fiktif, tanpa jaringan, tanpa database produksi). Kasus:
  jurnal seimbang (Dr bank + Dr 740020 / Cr 130009), komisi per order, idempoten, mutasi bank tidak cocok DIBLOK,
  baris anomali dikecualikan & sisanya terposting, rollback penuh bila gagal di tengah, Admin Online ditolak,
  peran non-keuangan ditolak, periode tutup ditolak, pembatalan per order (cancel_online_disbursement) mengembalikan piutang.

  python3 -I scripts/test-online-disburse-import-postgres.py [--pg-bin DIR] [--baseline]
  --baseline  rantai TANPA migrasi kandidat: kasus fitur harus GAGAL (RED, fungsi belum ada).
"""
import argparse, importlib.util, json, sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

spec = importlib.util.spec_from_file_location("fixture", ROOT / "scripts/test-accurate-inventory-accounting-postgres.py")
fixture = importlib.util.module_from_spec(spec); spec.loader.exec_module(fixture)
CANDIDATE = ROOT / "supabase/migrations/20261226200000_online_disburse_import.sql"
RESULTS = []
U = lambda n: f"d1d00000-0000-4000-8000-{n:012d}"
OWNER, STAFF_NOBR, STAFF_NOMOD, AO = U(1), U(2), U(3), U(4)
BANK = "d3d00000-0000-4000-8000-000000000001"
TGL = "(now() at time zone 'Asia/Jakarta')::date"


SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008','740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;\n")
# Migrasi koreksi data khusus hosted gagal di rantai kosong; ditoleransi dan tidak pernah menjadi bagian bukti.
DATA_FIX = [f.read_text() for f in (ROOT / "supabase/migrations").glob("*.sql")
            if any(k in f.name for k in ("koreksi_saldo_awal_fb", "ralat_saldo_awal", "sambung_jurnal_pengeluaran", "saldo_awal_kas_toko_ke_cabang"))]


class HoldBack:
    """Bootstrap bersama: semua migrasi KECUALI kandidat."""
    def __init__(self, db): self.db = db
    def sql(self, source):
        if source == "begin;\n" + CANDIDATE.read_text() + "\ncommit;": return ""
        if source.startswith("begin;\n-- Kategori pengeluaran rinci"): source = SEED + source
        if any(t in source for t in DATA_FIX):
            try: return self.db.sql(source)
            except RuntimeError: return ""
        return self.db.sql(source)


def check(name, ok, detail=None):
    RESULTS.append(dict(case=name, status="PASS" if ok else "FAIL", detail=detail))
    print(RESULTS[-1]["status"], name, json.dumps(detail, default=str)[:300], flush=True)


def q(v): return "'" + str(v).replace("'", "''") + "'"


def as_user(db, uid, body):
    """Jalankan SQL sebagai pengguna login (authenticated). Mengembalikan (ok, keluaran/galat)."""
    pre = f"set role authenticated; select set_config('request.jwt.claims','{{\"role\":\"authenticated\"}}',false); select set_config('request.jwt.claim.sub','{uid}',false);\n"
    try:
        return True, db.sql(pre + body)
    except RuntimeError as e:
        return False, str(e)


def call(db, uid, branch, lines, dana, *, mp="Shopee", tgl=TGL, h="h" * 24 + "0001", acct="DEFAULT", name="Penghasilan.xlsx"):
    acct = BANK if acct == "DEFAULT" else acct
    body = (f"select public.online_disburse_import({q(mp)},{q(branch)},{tgl},{q(acct) if acct else 'null'},{dana},{q(json.dumps(lines))}::jsonb,{q(name)},{q(h)});")
    ok, out = as_user(db, uid, body)
    if ok:
        out = json.loads(out.splitlines()[-1])
    return ok, out


def scalar(db, s):
    try: return db.last(s)
    except RuntimeError as e: return "ERR:" + str(e)[:80]


def order(db, branch, ref, total, channel="Shopee"):
    return db.last(f"insert into sales(no_struk,branch_id,subtotal,total,metode_bayar,channel,external_ref,marketplace_status) "
                   f"values({q('ONL-' + ref)},{q(branch)},{total},{total},{q(channel)},{q(channel)},{q(ref)},'piutang') returning id;")


def setup(db):
    global BANK
    db.sql(f"""
insert into branches(id,code,name,type,is_active) values ('d2d00000-0000-4000-8000-000000000001','OL1','Toko Online Satu','ONLINE',true),
  ('d2d00000-0000-4000-8000-000000000002','OL2','Toko Online Dua','ONLINE',true);
insert into auth.users(id,raw_user_meta_data) values ({q(OWNER)},'{{"full_name":"Finance test"}}'),({q(STAFF_NOBR)},'{{"full_name":"Staf luar"}}'),
  ({q(STAFF_NOMOD)},'{{"full_name":"Staf tanpa modul"}}'),({q(AO)},'{{"full_name":"Admin Online test"}}');
update profiles set role='OWNER' where id={q(OWNER)};
update profiles set role='STAFF' where id in ({q(STAFF_NOBR)},{q(STAFF_NOMOD)});
update profiles set role='ADMIN_ONLINE' where id={q(AO)};
insert into user_branches(user_id,branch_id) select u,b.id from (values ({q(OWNER)}::uuid),({q(STAFF_NOMOD)}::uuid),({q(AO)}::uuid)) t(u), branches b where b.code in ('OL1','OL2');
insert into role_modules(role,module_id) values ('STAFF','pos') on conflict do nothing;
update accounting_locks set closed_until=null;
update coa_accounts set is_active=true,is_header=false where code in ('120003','130009','740020');
insert into cash_accounts(id,nama,jenis,coa_code,bank_nama) values ({q(BANK)},'Bank BCA Toko','Bank','120003','BCA') on conflict (coa_code) do nothing;
update cash_accounts set is_active=true,branch_id=null where coa_code='120003';
""")
    BANK = db.last("select id from cash_accounts where coa_code='120003'")


def sums(db, ref):
    return json.loads(db.last(f"""select json_build_object('n',count(distinct e.id),'d',sum(l.debit),'c',sum(l.credit),
      'bank',sum(l.debit) filter (where a.code='120003'),'fee',sum(l.debit) filter (where a.code='740020'),'ar',sum(l.credit) filter (where a.code='130009'))
      from journal_entries e join journal_lines l on l.entry_id=e.id join coa_accounts a on a.id=l.account_id
      where e.source='sale-online-cair' and e.source_ref={q(ref)};"""))


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--pg-bin", default="/opt/data/kamo-pg-harness/bin"); ap.add_argument("--baseline", action="store_true")
    ap.add_argument("--json")
    a = ap.parse_args()
    with NativePostgres(a.pg_bin) as db:
        fixture.DisposablePostgres.bootstrap(HoldBack(db))
        if not a.baseline:
            db.sql("begin;\n" + CANDIDATE.read_text() + "\ncommit;")
        setup(db)
        B1 = scalar(db, "select id from branches where code='OL1'"); B2 = scalar(db, "select id from branches where code='OL2'")
        exists = scalar(db, "select to_regprocedure('public.online_disburse_import(text,uuid,date,uuid,numeric,jsonb,text,text)') is not null")
        check("fungsi online_disburse_import ada", exists == "t", exists)

        # --- A. jalan utama: 3 baik + 5 anomali
        o1 = order(db, B1, "A1", 100000); o2 = order(db, B1, "A2", 50000); o3 = order(db, B1, "A3", 33333)
        o4 = order(db, B1, "A4", 20000); o5 = order(db, B1, "A5", 70000); o6 = order(db, B1, "A6", 10000); o7 = order(db, B1, "A7", 12000)
        o_other = order(db, B2, "A8", 9000)
        lines = [dict(order_ref="A1", dana=90000, potongan=10000), dict(order_ref="A2", dana=45000, potongan=5000),
                 dict(order_ref="A3", dana=30000, potongan=3333),
                 dict(order_ref="A4", dana=25000, potongan=0),       # dana > total
                 dict(order_ref="A5", dana=0, potongan=70000),       # dana nol
                 dict(order_ref="A6", dana=10000, potongan=-5),      # potongan negatif
                 dict(order_ref="A7", dana=8000, potongan=1000),     # total <> dana+potongan
                 dict(order_ref="NOPE", dana=5000, potongan=0),      # tidak ditemukan
                 dict(order_ref="A8", dana=1000, potongan=0)]        # order toko lain
        H = "h" * 24 + "0001"
        ok, r = call(db, OWNER, B1, lines, 214000, h=H)
        check("A. impor jalan: 3 order terposting, anomali dikecualikan", ok and r["orders"] == 3 and len(r["anomali"]) == 6 and not r["idempotent"], r if not ok else {k: r[k] for k in ("orders", "total", "nominal", "komisi", "dana_dikecualikan")})
        if ok:
            reasons = sorted(x["alasan"] for x in r["anomali"])
            check("A. alasan anomali benar", reasons == sorted(["dana_melebihi_total", "dana_nol_atau_negatif", "potongan_negatif", "total_tidak_cocok", "order_tidak_ditemukan", "order_tidak_ditemukan"]), reasons)
            s = sums(db, r["reference"])
            check("A. jurnal seimbang: Dr bank 165000 + Dr 740020 18333 / Cr 130009 183333", s["n"] == 1 and s["d"] == s["c"] and s["bank"] == 165000 and s["fee"] == 18333 and s["ar"] == 183333, s)
            kom = db.last(f"select string_agg(external_ref||':'||komisi||':'||marketplace_status,',' order by external_ref) from sales where id in ({q(o1)},{q(o2)},{q(o3)})")
            check("A. komisi per order = potongan, status cair", kom == "A1:10000.00:cair,A2:5000.00:cair,A3:3333.00:cair" or kom == "A1:10000:cair,A2:5000:cair,A3:3333:cair", kom)
            rest = scalar(db, f"select count(*) from sales where id in ({q(o4)},{q(o5)},{q(o6)},{q(o7)},{q(o_other)}) and marketplace_status='piutang' and disbursed_at is null")
            check("A. order anomali tetap piutang", rest == "5", rest)
            same = scalar(db, f"select count(*) from sales where id in ({q(o1)},{q(o2)},{q(o3)}) and disbursed_at=(select created_at from journal_entries where source_ref={q(r['reference'])})")
            check("A. disbursed_at = created_at jurnal (syarat jalur batal)", same == "3", same)
        # --- B. idempoten
        before = scalar(db, "select (select count(*) from journal_entries where source='sale-online-cair')||'/'||(select count(*) from online_disbursement_imports)")
        ok, r2 = call(db, OWNER, B1, lines, 214000, h=H)
        after = scalar(db, "select (select count(*) from journal_entries where source='sale-online-cair')||'/'||(select count(*) from online_disbursement_imports)")
        check("B. panggilan kedua idempotent=true tanpa menulis", ok and r2.get("idempotent") is True and before == after, [before, after, r2 if not ok else r2.get("reference")])
        # --- C. mutasi tidak cocok diblok
        c1 = order(db, B1, "C1", 40000); c2 = order(db, B1, "C2", 60000)
        lc = [dict(order_ref="C1", dana=36000, potongan=4000), dict(order_ref="C2", dana=55000, potongan=5000)]
        ok, e = call(db, OWNER, B1, lc, 90999, h="h" * 24 + "0002")
        st = scalar(db, f"select count(*) from sales where id in ({q(c1)},{q(c2)}) and marketplace_status='piutang'")
        check("C. dana masuk <> jumlah file DIBLOK, tidak ada yang tertulis", (not ok) and "tidak sama" in e and st == "2" and scalar(db, "select count(*) from online_disbursement_imports") == "1", e[:160] if not ok else r)
        # --- D. rollback bila gagal di tengah
        db.sql("""create function public.zz_force_fail() returns trigger language plpgsql as $$ begin
          if current_setting('test.fail',true)='1' then raise exception 'GAGAL_PAKSA'; end if; return new; end $$;
          create trigger zz_force_fail before insert on public.journal_lines for each row execute function public.zz_force_fail();""")
        pre = "select set_config('test.fail','1',false);\n"
        body = pre + f"select public.online_disburse_import('Shopee',{q(B1)},{TGL},{q(BANK)},91000,{q(json.dumps(lc))}::jsonb,'x.xlsx',{q('h' * 24 + '0003')});"
        ok, e = as_user(db, OWNER, body)
        n = scalar(db, f"select (select count(*) from sales where id in ({q(c1)},{q(c2)}) and marketplace_status='piutang' and komisi is not distinct from 0 or id in ({q(c1)},{q(c2)}) and komisi is null and marketplace_status='piutang')||'/'||(select count(*) from online_disbursement_imports)||'/'||(select count(*) from journal_entries where source='sale-online-cair')")
        check("D. gagal di tengah: rollback penuh (order tetap piutang, tanpa audit/jurnal baru)", (not ok) and "GAGAL_PAKSA" in e and n == "2/1/1", [n, e[:100]])
        db.sql("drop trigger zz_force_fail on public.journal_lines; drop function public.zz_force_fail();")
        # --- E/F. peran
        ok, e = call(db, AO, B1, lc, 91000, h="h" * 24 + "0004")
        check("E. Admin Online ditolak (ADMIN_ONLINE_FUNCTION_DENIED)", (not ok) and "ADMIN_ONLINE_FUNCTION_DENIED" in e, e[:140] if not ok else r)
        ok, e = call(db, STAFF_NOBR, B1, lc, 91000, h="h" * 24 + "0005")
        check("F1. peran tanpa akses cabang ditolak (42501)", (not ok) and "tidak dapat diakses" in e, e[:140] if not ok else "lolos")
        ok, e = call(db, STAFF_NOMOD, B1, lc, 91000, h="h" * 24 + "0006")
        check("F2. peran tanpa modul penjualan ditolak (42501)", (not ok) and "tidak dapat diakses" in e, e[:140] if not ok else "lolos")
        ok, e = as_user(db, OWNER, "select count(*) from public.online_disbursement_imports;")
        check("F3. tabel audit tak bisa dibaca langsung (tanpa grant)", (not ok) and "permission denied" in e, e[:100])
        # --- G. periode tutup
        db.sql(f"update accounting_locks set closed_until={TGL}")
        ok, e = call(db, OWNER, B1, lc, 91000, h="h" * 24 + "0007")
        st = scalar(db, f"select count(*) from sales where id in ({q(c1)},{q(c2)}) and marketplace_status='piutang'")
        check("G. periode tertutup ditolak, tanpa tulisan", (not ok) and "Periode akuntansi" in e and st == "2", e[:140] if not ok else r)
        db.sql("update accounting_locks set closed_until=null")
        # --- H. jalan sukses kedua + batalkan per order
        ok, r3 = call(db, OWNER, B1, lc, 91000, h="h" * 24 + "0008")
        check("H0. impor kedua (toko sama, berkas beda) terposting", ok and r3["orders"] == 2 and r3["komisi"] == 9000 and r3["reference"].endswith("-002"), r3)
        if ok:
            rev = scalar(db, f"select revision from sales where id={q(c1)}")
            ok2, v = as_user(db, OWNER, f"select public.cancel_online_disbursement({q(c1)},{rev},'void-c1-0001','Salah impor uji',null);")
            if ok2:
                st = db.last(f"select marketplace_status||'/'||komisi||'/'||coalesce(disbursed_at::text,'null') from sales where id={q(c1)}")
                rv = json.loads(db.last("""select json_build_object('d',sum(l.debit),'c',sum(l.credit),'ar',sum(l.debit) filter (where a.code='130009'),
                   'bank',sum(l.credit) filter (where a.code='120003'),'fee',sum(l.credit) filter (where a.code='740020'))
                   from journal_entries e join journal_lines l on l.entry_id=e.id join coa_accounts a on a.id=l.account_id where e.source='sale-online-cair-void';"""))
                check("H. batalkan per order: piutang kembali, jurnal balik tepat (Dr 130009 40000 / Cr bank 36000 + 740020 4000)",
                      st.startswith("piutang/0") and st.endswith("null") and rv["d"] == rv["c"] == 40000 and rv["ar"] == 40000 and rv["bank"] == 36000 and rv["fee"] == 4000, [st, rv])
            else:
                check("H. batalkan per order", False, v[:200])
        # --- I. batas & bentuk
        ok, e = call(db, OWNER, B1, [dict(order_ref="Z%d" % i, dana=1, potongan=0) for i in range(1001)], 1001, h="h" * 24 + "0009")
        check("I1. >1000 baris ditolak", (not ok) and "1000" in e, e[:100] if not ok else r)
        ok, e = call(db, OWNER, B1, [dict(order_ref="NOPE1", dana=100, potongan=0)], 100, h="h" * 24 + "0010")
        check("I2. semua baris anomali: tidak membukukan apa pun", (not ok) and "Tidak ada baris" in e, e[:100] if not ok else r)
        ok, e = call(db, OWNER, B1, lines, 214000, h="h" * 24 + "0011")
        check("I3. berkas lain berisi order yang sudah cair: tidak membukukan ganda ('Tidak ada baris')",
              (not ok) and "Tidak ada baris" in e and scalar(db, "select count(*) from journal_entries where source='sale-online-cair'") == "2", e[:100] if not ok else e["orders"])
        ok, e = call(db, OWNER, B1, lc, 91000, mp="Bukan Marketplace", h="h" * 24 + "0012")
        check("I4. marketplace tidak dikenal ditolak", (not ok) and "Hanya marketplace" in e, e[:100] if not ok else r)
        ok, e = call(db, OWNER, B1, lc, 91000, tgl="(now() at time zone 'Asia/Jakarta')::date + 2", h="h" * 24 + "0013")
        check("I5. tanggal masa depan ditolak", (not ok) and "masa depan" in e, e[:100] if not ok else r)
        ok, e = call(db, OWNER, B1, [dict(sale_id=c2, dana=55000, potongan=5000)], 55000, h="h" * 24 + "0014")
        check("I6. order yang sudah cair lewat sale_id -> anomali sudah_cair (semua anomali -> ditolak)", (not ok) and "Tidak ada baris" in e, e[:100] if not ok else r)

    fails = [x for x in RESULTS if x["status"] != "PASS"]
    print(f"\nRESULT: {len(RESULTS) - len(fails)}/{len(RESULTS)} PASS", flush=True)
    if a.json: Path(a.json).write_text(json.dumps(RESULTS, indent=1, default=str))
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
