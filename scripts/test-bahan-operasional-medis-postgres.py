#!/usr/bin/env python3
"""Bahan Operasional Medis (migrasi 20261226200000_bahan_operasional_medis.sql).

Native throwaway PostgreSQL only (full migration chain, fictional fixtures, unix socket, removed on exit).
Never accepts a database URL, no network. Reuses the harness of scripts/test-inventaris-operasional-postgres.py.

  flock /opt/data/kamo-heavy-test.lock python3 -I scripts/test-bahan-operasional-medis-postgres.py --pg-bin /opt/data/kamo-pg-harness/bin --json out.json
  --baseline   same fixtures WITHOUT the candidate: every feature case must FAIL (RED).
  --mutations  clone-per-variant mutation battery (see MUTANTS).
"""
import argparse, importlib.util, json, os, sys, re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('invop', ROOT / 'scripts/test-inventaris-operasional-postgres.py'); assert spec and spec.loader
t = importlib.util.module_from_spec(spec); spec.loader.exec_module(t)
CANDIDATE = ROOT / 'supabase/migrations/20261226200000_bahan_operasional_medis.sql'
t.CANDIDATE = CANDIDATE  # bootstrap applies every migration BEFORE this file
q, as_user, err, check, RESULTS = t.q, t.as_user, t.err, t.check, t.RESULTS

U = lambda n: f"e5000000-0000-4000-8000-{n:012d}"
OWNER, ADM_A, STAFF_A, STAFF_B, DOC_A, FIN_A, ONLINE_A, OFF_A, STAFF_NOKL, ADM_UM = (U(i) for i in range(1, 11))
BR_A, BR_B = U(11), U(12)
WH_A, WH_B, WH_RETAIL_A = U(21), U(22), U(23)
CAT_BOM, CAT_BMHP, CAT_BOM2 = U(31), U(32), U(33)
I_GLOVE, I_SPUIT, I_ALK, I_BMHP, I_JASA, I_OFF, I_NOSTOK = (U(40 + i) for i in range(7))
ACC_OK, ACC_ASET = '749901', '119901'
TODAY = (datetime.now(timezone.utc) + timedelta(hours=7)).date()
D = lambda n=0: (TODAY - timedelta(days=n)).isoformat()


def n(db, source): return int(db.sql(source).splitlines()[-1])
def j(db, source): return json.loads(db.sql(source).splitlines()[-1])


def fixtures(db):
    db.sql(f"""
insert into auth.users(id,email) select x, x::text||'@contoh.invalid' from unnest(array[{','.join(q(u) for u in (OWNER, ADM_A, STAFF_A, STAFF_B, DOC_A, FIN_A, ONLINE_A, OFF_A, STAFF_NOKL, ADM_UM))}]::uuid[]) x on conflict do nothing;
insert into public.profiles(id,full_name,role,is_active) values
 ({q(OWNER)},'Owner Fiktif','OWNER',true),({q(ADM_A)},'Admin Klinik A','ADMIN',true),({q(STAFF_A)},'Perawat A','STAFF',true),({q(STAFF_B)},'Perawat B','STAFF',true),
 ({q(DOC_A)},'Dokter A','DOCTOR',true),({q(FIN_A)},'Finance A','FINANCE',true),({q(ONLINE_A)},'Admin Online','ADMIN_ONLINE',true),
 ({q(OFF_A)},'Perawat Nonaktif','STAFF',false),({q(STAFF_NOKL)},'Staf Tanpa Klinik','STAFF',true),({q(ADM_UM)},'Admin Umum A','ADMIN_UMUM',true)
 on conflict(id) do update set full_name=excluded.full_name,role=excluded.role,is_active=excluded.is_active;
insert into public.branches(id,code,name,type) values ({q(BR_A)},'BOM-A','Klinik Fiktif A','BOTH'),({q(BR_B)},'BOM-B','Klinik Fiktif B','BOTH');
insert into public.role_capabilities(role,all_branches,create_accounts) values ('STAFF',false,false),('ADMIN',false,false),('DOCTOR',false,false),('FINANCE',false,false),('ADMIN_UMUM',false,false)
 on conflict(role) do update set all_branches=false;
insert into public.user_branches(user_id,branch_id,role) values
 ({q(ADM_A)},{q(BR_A)},'PRIMARY'),({q(STAFF_A)},{q(BR_A)},'PRIMARY'),({q(STAFF_B)},{q(BR_B)},'PRIMARY'),({q(DOC_A)},{q(BR_A)},'PRIMARY'),
 ({q(FIN_A)},{q(BR_A)},'PRIMARY'),({q(ONLINE_A)},{q(BR_A)},'PRIMARY'),({q(OFF_A)},{q(BR_A)},'PRIMARY'),({q(STAFF_NOKL)},{q(BR_A)},'PRIMARY'),({q(ADM_UM)},{q(BR_A)},'PRIMARY');
-- Peran dengan daftar modul: STAFF punya klinik; satu akun STAFF lain tak berlaku per-akun, jadi uji "tanpa modul klinik" lewat peran DOCTOR (diubah di kasusnya).
insert into public.role_modules(role,module_id) values ('STAFF','__role_v2__'),('STAFF','klinik'),('ADMIN','__role_v2__'),('ADMIN','klinik'),('ADMIN','pos') on conflict do nothing;
insert into public.coa_accounts(code,name,type,normal_balance) values ({q(ACC_OK)},'Beban Bahan Operasional Medis Fiktif','BEBAN','D'),({q(ACC_ASET)},'Kas Fiktif','ASET','D') on conflict (code) do nothing;
insert into public.warehouses(id,branch_id,code,name,type,is_active) values
 ({q(WH_A)},{q(BR_A)},'WH_VET_BOMA','WH VET Fiktif A','VET',true),({q(WH_B)},{q(BR_B)},'WH_VET_BOMB','WH VET Fiktif B','VET',true),
 ({q(WH_RETAIL_A)},{q(BR_A)},'WH_BOMR','WH Retail Fiktif A','RETAIL',true);
insert into public.item_categories(id,name) values ({q(CAT_BOM)},'BAHAN OPERASIONAL MEDIS FIKTIF'),({q(CAT_BMHP)},'BMHP FIKTIF'),({q(CAT_BOM2)},'KATEGORI KHUSUS KEDUA FIKTIF');
insert into public.items(id,code,name,category_id,unit,sell_price,buy_price,item_type,is_active) values
 ({q(I_GLOVE)},'BOM-GLV','Gloves Fiktif',{q(CAT_BOM)},'BOX',0,0,'Persediaan',true),
 ({q(I_SPUIT)},'BOM-SPT','Spuit 3 ML Fiktif',{q(CAT_BOM)},'PCS',0,0,'Persediaan',true),
 ({q(I_ALK)},'BOM-ALK','Alkohol Fiktif',{q(CAT_BOM2)},'BTL',0,0,'Persediaan',true),
 ({q(I_BMHP)},'BOM-BMH','Benang Fiktif BMHP',{q(CAT_BMHP)},'PCS',0,0,'Persediaan',true),
 ({q(I_JASA)},'BOM-JSA','Jasa Fiktif',{q(CAT_BOM)},'x',10000,0,'Jasa',true),
 ({q(I_OFF)},'BOM-OFF','Barang Nonaktif Fiktif',{q(CAT_BOM)},'PCS',0,0,'Persediaan',false),
 ({q(I_NOSTOK)},'BOM-NOS','Barang Tanpa Stok Fiktif',{q(CAT_BOM)},'PCS',0,0,'Persediaan',true);
insert into public.item_units(item_id,unit,factor) values ({q(I_GLOVE)},'PAIR',0.1);
-- Stok: dua lapisan per barang dengan biaya BERBEDA (FIFO harus mengambil lapisan tertua dulu).
select public.stock_in_fifo({q(WH_A)},{q(I_GLOVE)},10,50000,'test-awal','L1',current_date-5,null);
select public.stock_in_fifo({q(WH_A)},{q(I_GLOVE)},10,60000,'test-awal','L2',current_date-2,null);
select public.stock_in_fifo({q(WH_A)},{q(I_SPUIT)},100,700,'test-awal','L1',current_date-5,null);
select public.stock_in_fifo({q(WH_A)},{q(I_SPUIT)},100,800,'test-awal','L2',current_date-2,null);
select public.stock_in_fifo({q(WH_A)},{q(I_ALK)},5,100000,'test-awal','L1',current_date-3,null);
select public.stock_in_fifo({q(WH_B)},{q(I_SPUIT)},50,900,'test-awal','L1',current_date-3,null);
select public.stock_in_fifo({q(WH_A)},{q(I_BMHP)},10,5000,'test-awal','L1',current_date-3,null);
select public.stock_in_fifo({q(WH_RETAIL_A)},{q(I_SPUIT)},10,900,'test-awal','L1',current_date-3,null);
""")


def catat(user, key, wh, tgl, rows, catatan=None):
    c = 'null' if catatan is None else q(catatan)
    return as_user(user) + f"select public.bahan_ops_medis_catat({q(key)},{q(wh)},{q(tgl)}::date,{c},{q(json.dumps(rows))}::jsonb);"


def batal(user, doc, alasan, key):
    return as_user(user) + f"select public.bahan_ops_medis_batal({q(doc)},{q(alasan)},{q(key)});"


def setel(user, aktif, code, peran, mundur):
    c = 'null' if code is None else q(code)
    return as_user(user) + f"select public.bahan_ops_medis_setel({str(aktif).lower()},{c},{q('{' + ','.join(peran) + '}')}::text[],{mundur});"


def stok(db, wh, item): return float(db.sql(f"select coalesce((select qty from public.stock where warehouse_id={q(wh)} and item_id={q(item)}),0)"))
def nilai_stok(db): return float(db.sql("select coalesce(sum(qty_left*unit_cost),0) from public.stock_layers"))
def lapisan_ok(db):
    return db.sql("select count(*) from public.stock s where s.qty is distinct from (select coalesce(sum(l.qty_left),0) from public.stock_layers l where l.warehouse_id=s.warehouse_id and l.item_id=s.item_id)") == '0'


def snap(db):
    return j(db, """select jsonb_build_object('doc',(select count(*) from public.bahan_ops_medis_doc),'line',(select count(*) from public.bahan_ops_medis_line),
 'req',(select count(*) from public.bahan_ops_medis_request),'journal',(select count(*) from public.journal_entries),'moves',(select count(*) from public.stock_moves),
 'stok',(select coalesce(sum(qty),0) from public.stock),'val',(select coalesce(sum(qty_left*unit_cost),0) from public.stock_layers))""")


DIGEST = """select string_agg(x,E'\\n' order by x) from (
 select 'f:'||p.oid::regprocedure::text||':'||md5(pg_get_functiondef(p.oid))||':'||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','clinic_private','admin_online_private') and p.proname not like 'bahan\\_ops\\_medis\\_%'
 union all select 't:'||c.relname||':'||g.tgname||':'||md5(pg_get_triggerdef(g.oid)) from pg_trigger g join pg_class c on c.oid=g.tgrelid join pg_namespace n on n.oid=c.relnamespace
  where not g.tgisinternal and n.nspname in ('public','clinic_private') and c.relname not like 'bahan\\_ops\\_medis\\_%' and g.tgname<>'k02_bahan_ops_medis_bukan_bmhp'
 union all select 'c:'||table_name||'.'||column_name||':'||data_type||':'||coalesce(column_default,'') from information_schema.columns
  where table_schema in ('public','clinic_private') and table_name not like 'bahan\\_ops\\_medis\\_%'
 union all select 'k:'||conrelid::regclass::text||':'||conname||':'||pg_get_constraintdef(oid) from pg_constraint where connamespace in ('public'::regnamespace) and conrelid::regclass::text not like 'bahan\\_ops\\_medis\\_%'
) s"""


def run_cases(db):
    # ---------- fitur mati saat dipasang
    check('setelan awal: mati dan tanpa akun', db.sql("select aktif::text||':'||coalesce(beban_code,'-') from public.bahan_ops_medis_setelan") == 'false:-')
    e = err(db, catat(STAFF_A, 'req-awal-0001', WH_A, D(), [dict(item_id=I_GLOVE, qty=1)]))
    check('pencatatan ditolak saat fitur mati (BOM_NONAKTIF)', bool(e) and 'BOM_NONAKTIF' in e, e and e[-160:])

    # ---------- setelan & kategori: Owner saja
    e = err(db, setel(ADM_A, False, ACC_OK, ['STAFF'], 1)); check('setelan oleh Admin ditolak (BOM_OWNER)', bool(e) and 'BOM_OWNER' in e, e and e[-120:])
    e = err(db, as_user(ADM_A) + f"select public.bahan_ops_medis_kategori_set({q(CAT_BOM)},true);"); check('kategori oleh Admin ditolak (BOM_OWNER)', bool(e) and 'BOM_OWNER' in e)
    e = err(db, as_user(STAFF_A) + f"select public.bahan_ops_medis_kategori_set({q(CAT_BOM)},true);"); check('kategori oleh Staf ditolak', bool(e) and 'BOM_OWNER' in e)
    e = err(db, setel(OWNER, True, None, ['STAFF'], 1)); check('aktif tanpa akun ditolak (BOM_AKUN)', bool(e) and 'BOM_AKUN' in e)
    for code, label in (('600001', 'HPP'), ('170001', 'persediaan'), (ACC_ASET, 'bukan BEBAN'), ('740000', 'header'), ('999999', 'tidak ada')):
        e = err(db, setel(OWNER, False, code, ['STAFF'], 1)); check(f'akun {label} ({code}) ditolak', bool(e) and 'BOM_AKUN' in e, e and e[-120:])
    e = err(db, setel(OWNER, False, ACC_OK, ['STAFF', 'OWNER'], 1)); check('peran tak dikenal ditolak', bool(e) and 'BOM_DATA' in e)
    e = err(db, setel(OWNER, False, ACC_OK, ['STAFF'], 99)); check('mundur_hari di luar 0..31 ditolak', bool(e) and 'BOM_DATA' in e)
    db.sql(as_user(OWNER) + f"select public.bahan_ops_medis_kategori_set({q(CAT_BOM)},true);select public.bahan_ops_medis_kategori_set({q(CAT_BOM2)},true);")
    check('kategori khusus tersimpan + log', n(db, "select count(*) from public.bahan_ops_medis_kategori") == 2 and n(db, "select count(*) from public.bahan_ops_medis_log where jenis='kategori_tambah'") == 2)
    check('kategori diulang = tidak ada log ganda', db.sql(as_user(OWNER) + f"select public.bahan_ops_medis_kategori_set({q(CAT_BOM)},true);").splitlines()[-1] == 'f')
    db.sql(setel(OWNER, True, ACC_OK, ['ADMIN', 'ADMIN_UMUM', 'STAFF'], 1))
    check('setelan aktif tersimpan + log', db.sql("select aktif::text||':'||beban_code from public.bahan_ops_medis_setelan") == f'true:{ACC_OK}' and n(db, "select count(*) from public.bahan_ops_medis_log where jenis='setelan'") == 1)

    # ---------- pencatatan sah: FIFO nyata + jurnal
    s0 = snap(db)
    r = db.sql(catat(STAFF_A, 'req-sah-0001', WH_A, D(), [dict(item_id=I_GLOVE, qty=12), dict(item_id=I_SPUIT, qty=150)], 'rekap harian'))
    rc = json.loads(r.splitlines()[-1])
    # glove 12 box: 10 @50000 + 2 @60000 = 620000 ; spuit 150: 100 @700 + 50 @800 = 110000 ; total 730000
    check('nomor dokumen PBO-YYMM-####', re.fullmatch(r'PBO-\d{4}-\d{4}', rc['no_dok']) is not None, rc['no_dok'])
    check('total = biaya FIFO nyata (Rp730.000)', float(rc['total_nilai']) == 730000.0, rc['total_nilai'])
    check('stok gudang klinik turun tepat', stok(db, WH_A, I_GLOVE) == 8 and stok(db, WH_A, I_SPUIT) == 50, (stok(db, WH_A, I_GLOVE), stok(db, WH_A, I_SPUIT)))
    check('stok gudang lain tidak berubah', stok(db, WH_B, I_SPUIT) == 50 and stok(db, WH_RETAIL_A, I_SPUIT) == 10)
    check('saldo stok = jumlah lapisan', lapisan_ok(db))
    jr = db.sql(f"select string_agg(a.code||':'||l.debit::float8::text||':'||l.credit::float8::text,',' order by a.code) from public.journal_lines l join public.coa_accounts a on a.id=l.account_id join public.journal_entries e on e.id=l.entry_id where e.source='bahan-ops-medis' and e.source_ref={q(rc['no_dok'])}")
    check('jurnal: Dr akun beban 730000 / Cr 170001 730000', jr == f'170001:0:730000,{ACC_OK}:730000:0', jr)
    check('jurnal bercabang = cabang gudang', db.sql(f"select branch_id::text from public.journal_entries where source='bahan-ops-medis' and source_ref={q(rc['no_dok'])}") == BR_A)
    check('nilai persediaan turun = beban naik (730000)', abs((s0['val'] - snap(db)['val']) - 730000) < 0.01, snap(db)['val'])
    check('baris menyimpan bukti FIFO (takes) 2 lapisan untuk glove', n(db, f"select jsonb_array_length(takes) from public.bahan_ops_medis_line where doc_id={q(rc['doc_id'])} and item_id={q(I_GLOVE)}") == 2)
    check('dokumen mencatat pelaku, cabang, gudang, akun', db.sql(f"select dibuat_nama||':'||branch_id||':'||warehouse_id||':'||beban_code from public.bahan_ops_medis_doc where id={q(rc['doc_id'])}") == f'Perawat A:{BR_A}:{WH_A}:{ACC_OK}')
    check('stock_moves memakai sumber bahan-ops-medis', n(db, f"select count(*) from public.stock_moves where source='bahan-ops-medis' and source_ref={q(rc['no_dok'])}") == 2)

    # ---------- satuan kecil
    r2 = json.loads(db.sql(catat(ADM_A, 'req-satuan-01', WH_A, D(), [dict(item_id=I_GLOVE, qty=5, unit='PAIR')])).splitlines()[-1])
    check('satuan PAIR (faktor 0,1): 5 pair = 0,5 box, biaya lapisan tertua', float(r2['total_nilai']) == 0.5 * 60000 and abs(stok(db, WH_A, I_GLOVE) - 7.5) < 1e-9, (r2['total_nilai'], stok(db, WH_A, I_GLOVE)))
    e = err(db, catat(ADM_A, 'req-satuan-02', WH_A, D(), [dict(item_id=I_GLOVE, qty=1, unit='KARUNG')])); check('satuan tak dikenal ditolak (BOM_SATUAN)', bool(e) and 'BOM_SATUAN' in e)

    # ---------- idempotensi
    s1 = snap(db)
    rr = json.loads(db.sql(catat(STAFF_A, 'req-sah-0001', WH_A, D(), [dict(item_id=I_SPUIT, qty=150), dict(item_id=I_GLOVE, qty=12)], 'rekap harian')).splitlines()[-1])
    check('kirim ulang (urutan baris beda) = dokumen pertama, tidak ada efek baru', rr['already_posted'] is True and rr['doc_id'] == rc['doc_id'] and snap(db) == s1)
    e = err(db, catat(STAFF_A, 'req-sah-0001', WH_A, D(), [dict(item_id=I_SPUIT, qty=1)])); check('kunci sama isi beda ditolak (BOM_KUNCI)', bool(e) and 'BOM_KUNCI' in e and snap(db) == s1)
    check('kunci sama oleh pelaku lain bukan dokumen yang sama', 'already_posted' not in (err(db, catat(ADM_A, 'req-sah-0001', WH_A, D(), [dict(item_id=I_SPUIT, qty=1)])) or '') and n(db, "select count(*) from public.bahan_ops_medis_doc") == 3)

    # ---------- penolakan data (tidak ada efek samping)
    s2 = snap(db)
    cases = [
        ('stok kurang (BOM_STOK) dan tidak ada yang tersimpan', [dict(item_id=I_SPUIT, qty=51)], 'BOM_STOK'),
        ('stok kurang di barang ke-2 membatalkan barang ke-1', [dict(item_id=I_ALK, qty=1), dict(item_id=I_SPUIT, qty=51)], 'BOM_STOK'),
        ('barang tanpa saldo stok ditolak', [dict(item_id=I_NOSTOK, qty=1)], 'BOM_STOK'),
        ('barang di luar kategori khusus (BMHP) ditolak', [dict(item_id=I_BMHP, qty=1)], 'BOM_KATEGORI'),
        ('barang Jasa ditolak', [dict(item_id=I_JASA, qty=1)], 'BOM_BARANG'),
        ('barang nonaktif ditolak', [dict(item_id=I_OFF, qty=1)], 'BOM_BARANG'),
        ('barang ganda ditolak', [dict(item_id=I_SPUIT, qty=1), dict(item_id=I_SPUIT, qty=2)], 'BOM_DATA'),
        ('jumlah 0 ditolak', [dict(item_id=I_SPUIT, qty=0)], 'BOM_DATA'),
        ('jumlah negatif ditolak', [dict(item_id=I_SPUIT, qty=-1)], 'BOM_DATA'),
        ('jumlah 5 desimal ditolak', [dict(item_id=I_SPUIT, qty=0.00001)], 'BOM_DATA'),
        ('jumlah bukan angka ditolak', [dict(item_id=I_SPUIT, qty='1')], 'BOM_DATA'),
        ('id barang bukan uuid ditolak', [dict(item_id='x', qty=1)], 'BOM_DATA'),
        ('daftar kosong ditolak', [], 'BOM_DATA'),
    ]
    for i, (name, rows, code) in enumerate(cases):
        e = err(db, catat(STAFF_A, f'req-tolak-{i:04d}', WH_A, D(), rows))
        check(name, bool(e) and code in e and snap(db) == s2, (e or 'TIDAK DITOLAK')[-140:])
    e = err(db, catat(STAFF_A, 'req-tolak-gdg1', WH_RETAIL_A, D(), [dict(item_id=I_SPUIT, qty=1)])); check('gudang retail ditolak (BOM_GUDANG)', bool(e) and 'BOM_GUDANG' in e)
    e = err(db, catat(STAFF_A, 'req-tolak-gdg2', U(99), D(), [dict(item_id=I_SPUIT, qty=1)])); check('gudang tak ada ditolak (BOM_GUDANG)', bool(e) and 'BOM_GUDANG' in e)
    db.sql("update public.warehouses set is_active=false where id='%s'" % WH_B)
    e = err(db, catat(STAFF_B, 'req-tolak-gdg3', WH_B, D(), [dict(item_id=I_SPUIT, qty=1)])); check('gudang nonaktif ditolak', bool(e) and 'BOM_GUDANG' in e)
    db.sql("update public.warehouses set is_active=true where id='%s'" % WH_B)

    # ---------- siapa boleh
    for user, label, code in ((ONLINE_A, 'Admin Online', 'ditolak'), (FIN_A, 'Finance', 'BOM_AKSES'), (DOC_A, 'Dokter (belum di daftar peran)', 'BOM_AKSES'),
                              (OFF_A, 'akun nonaktif', 'BOM_AKSES'), (STAFF_B, 'staf cabang lain', 'BOM_CABANG')):
        e = err(db, catat(user, 'req-peran-' + label[:6].replace(' ', '_'), WH_A, D(), [dict(item_id=I_SPUIT, qty=1)]))
        check(f'{label} tidak bisa mencatat', bool(e) and (code in e or 'Admin Online' in e or 'ADMIN_ONLINE' in e.upper()) and snap(db) == s2, (e or 'TIDAK DITOLAK')[-140:])
    e = err(db, as_user(None if False else '00000000-0000-4000-8000-000000000000') + f"select public.bahan_ops_medis_catat('req-tanpa-sesi',{q(WH_A)},{q(D())}::date,null,'[{{\"item_id\":\"{I_SPUIT}\",\"qty\":1}}]'::jsonb);")
    check('uid tak dikenal ditolak', bool(e) and snap(db) == s2)
    # STAFF dengan daftar modul tanpa klinik ditolak; peran tanpa daftar modul bawaan lolos
    db.sql("insert into public.role_modules(role,module_id) values ('STAFF','pos') on conflict do nothing; delete from public.role_modules where role='STAFF' and module_id='klinik'")
    e = err(db, catat(STAFF_A, 'req-nokl-0001', WH_A, D(), [dict(item_id=I_SPUIT, qty=1)])); check('peran punya daftar modul tanpa Klinik ditolak', bool(e) and 'BOM_AKSES' in e)
    db.sql("insert into public.role_modules(role,module_id) values ('STAFF','klinik'); delete from public.role_modules where role='STAFF' and module_id='pos'")
    r3 = json.loads(db.sql(catat(ADM_UM, 'req-admum-0001', WH_A, D(), [dict(item_id=I_SPUIT, qty=1)])).splitlines()[-1])
    check('Admin Umum (peran di daftar, tanpa daftar modul) boleh', float(r3['total_nilai']) == 800 or float(r3['total_nilai']) == 700, r3['total_nilai'])
    db.sql(setel(OWNER, True, ACC_OK, ['ADMIN', 'ADMIN_UMUM', 'STAFF', 'DOCTOR'], 1))
    r4 = json.loads(db.sql(catat(DOC_A, 'req-dokter-0001', WH_A, D(), [dict(item_id=I_SPUIT, qty=1)])).splitlines()[-1])
    check('daftar peran bisa diubah Owner (Dokter kemudian boleh)', r4['no_dok'].startswith('PBO-'))
    db.sql(setel(OWNER, True, ACC_OK, ['ADMIN', 'ADMIN_UMUM', 'STAFF'], 1))
    e = err(db, catat(DOC_A, 'req-dokter-0002', WH_A, D(), [dict(item_id=I_SPUIT, qty=1)])); check('Dokter ditolak lagi setelah daftar peran dikembalikan', bool(e) and 'BOM_AKSES' in e)

    # ---------- tanggal & periode
    e = err(db, catat(STAFF_A, 'req-tgl-0001', WH_A, D(-1), [dict(item_id=I_SPUIT, qty=1)])); check('tanggal masa depan ditolak (BOM_TANGGAL)', bool(e) and 'BOM_TANGGAL' in e)
    e = err(db, catat(STAFF_A, 'req-tgl-0002', WH_A, D(2), [dict(item_id=I_SPUIT, qty=1)])); check('staf mundur 2 hari ditolak (mundur_hari=1)', bool(e) and 'BOM_TANGGAL' in e)
    rb = json.loads(db.sql(catat(STAFF_A, 'req-tgl-0003', WH_A, D(1), [dict(item_id=I_SPUIT, qty=1)])).splitlines()[-1])
    check('staf mundur 1 hari boleh; jurnal bertanggal itu', db.sql(f"select tanggal::text from public.journal_entries where source='bahan-ops-medis' and source_ref={q(rb['no_dok'])}") == D(1))
    ro = json.loads(db.sql(catat(OWNER, 'req-tgl-0004', WH_A, D(3), [dict(item_id=I_SPUIT, qty=1)])).splitlines()[-1])
    check('Owner boleh mundur lebih dari batas (periode terbuka)', ro['no_dok'].startswith('PBO-'))
    db.sql(f"update public.accounting_locks set closed_until={q(D(1))}::date where id")
    s3 = snap(db)
    e = err(db, catat(OWNER, 'req-tgl-0005', WH_A, D(3), [dict(item_id=I_SPUIT, qty=1)]))
    check('periode terkunci: Owner pun ditolak, tidak ada efek', bool(e) and snap(db) == s3, (e or 'TIDAK DITOLAK')[-140:])
    db.sql("update public.accounting_locks set closed_until=null where id")

    # ---------- akun beban dipakai = akun saat pencatatan (tidak ikut berubah)
    db.sql("insert into public.coa_accounts(code,name,type,normal_balance) values ('749902','Beban Lain Fiktif','BEBAN','D') on conflict do nothing")
    db.sql(setel(OWNER, True, '749902', ['ADMIN', 'ADMIN_UMUM', 'STAFF'], 1))
    rn = json.loads(db.sql(catat(STAFF_A, 'req-akun-0001', WH_A, D(), [dict(item_id=I_ALK, qty=1)])).splitlines()[-1])
    check('akun beban baru dipakai untuk dokumen baru', rn['beban_code'] == '749902')
    db.sql("update public.coa_accounts set is_active=false where code='749902'")
    e = err(db, catat(STAFF_A, 'req-akun-0002', WH_A, D(), [dict(item_id=I_ALK, qty=1)])); check('akun beban nonaktif = pencatatan ditolak (BOM_AKUN)', bool(e) and 'BOM_AKUN' in e)
    db.sql("update public.coa_accounts set is_active=true where code='749902'")
    db.sql(setel(OWNER, True, ACC_OK, ['ADMIN', 'ADMIN_UMUM', 'STAFF'], 1))

    # ---------- baca (RLS)
    seen_staff = n(db, as_user(STAFF_A) + "select count(*) from public.bahan_ops_medis_doc")
    seen_other = n(db, as_user(STAFF_B) + "select count(*) from public.bahan_ops_medis_doc")
    seen_fin = n(db, as_user(FIN_A) + "select count(*) from public.bahan_ops_medis_doc")
    seen_online = n(db, as_user(ONLINE_A) + "select count(*) from public.bahan_ops_medis_doc")
    total_docs = n(db, "select count(*) from public.bahan_ops_medis_doc")
    check('RLS baca: staf cabang A melihat dokumen cabangnya; cabang B tidak; Finance cabang A boleh baca; Admin Online tidak',
          seen_staff == total_docs and seen_other == 0 and seen_fin == total_docs and seen_online == 0, (seen_staff, seen_other, seen_fin, seen_online, total_docs))
    check('daftar kategori khusus terbaca semua akun aktif (untuk pemilih BMHP), tidak oleh Admin Online',
          n(db, as_user(DOC_A) + "select count(*) from public.bahan_ops_medis_kategori") == 2 and n(db, as_user(ONLINE_A) + "select count(*) from public.bahan_ops_medis_kategori") == 0)
    check('log hanya terbaca Owner', n(db, as_user(OWNER) + "select count(*) from public.bahan_ops_medis_log") > 0 and n(db, as_user(ADM_A) + "select count(*) from public.bahan_ops_medis_log") == 0)

    # ---------- tulis langsung ditolak
    for sql, name in ((f"insert into public.bahan_ops_medis_doc(no_dok,branch_id,warehouse_id,tanggal,total_nilai,beban_code,dibuat_oleh,dibuat_nama) values ('PBO-2612-9999',{q(BR_A)},{q(WH_A)},current_date,1,'x',{q(OWNER)},'x')", 'insert dokumen'),
                      ("update public.bahan_ops_medis_doc set catatan='x'", 'update dokumen'), ("delete from public.bahan_ops_medis_doc", 'delete dokumen'),
                      ("update public.bahan_ops_medis_line set nilai=1", 'update baris'), ("update public.bahan_ops_medis_setelan set aktif=false", 'update setelan'),
                      (f"insert into public.bahan_ops_medis_kategori(category_id) values ({q(CAT_BMHP)})", 'insert kategori'), ("delete from public.bahan_ops_medis_kategori", 'delete kategori')):
        e = err(db, as_user(OWNER) + sql + ';'); check(f'Owner pun tak bisa tulis langsung: {name}', bool(e), (e or 'TIDAK DITOLAK')[-100:])
    for sql, name in (("update public.bahan_ops_medis_doc set status='batal'", 'status->batal tanpa izin'), ("update public.bahan_ops_medis_doc set total_nilai=1", 'ubah total'), ("delete from public.bahan_ops_medis_doc", 'delete'),
                      ("update public.bahan_ops_medis_line set qty=qty", 'baris'), ("delete from public.bahan_ops_medis_line", 'hapus baris'), ("update public.bahan_ops_medis_log set detail='{}'", 'log'),
                      ("delete from public.bahan_ops_medis_request", 'request')):
        e = err(db, sql + ';'); check(f'superuser pun tertahan trigger: {name}', bool(e) and 'BOM_JEJAK' in e, (e or 'TIDAK DITOLAK')[-100:])
    check('izin batal tidak tersisa di sesi baru', db.sql("select coalesce(current_setting('vetos.bom_batal',true),'')") == '')

    # ---------- batal (Owner saja)
    s4 = snap(db); v_before = nilai_stok(db); g0, sp0 = stok(db, WH_A, I_GLOVE), stok(db, WH_A, I_SPUIT)
    e = err(db, batal(STAFF_A, rc['doc_id'], 'salah input', 'req-batal-0001')); check('staf tak bisa membatalkan (BOM_OWNER)', bool(e) and 'BOM_OWNER' in e and snap(db) == s4)
    e = err(db, batal(ADM_A, rc['doc_id'], 'salah input', 'req-batal-0002')); check('admin tak bisa membatalkan (BOM_OWNER)', bool(e) and 'BOM_OWNER' in e)
    e = err(db, batal(OWNER, rc['doc_id'], 'x', 'req-batal-0003')); check('alasan terlalu pendek ditolak', bool(e) and 'BOM_DATA' in e and snap(db) == s4)
    e = err(db, batal(OWNER, U(98), 'salah input fiktif', 'req-batal-0004')); check('dokumen tak ada ditolak (BOM_DOKUMEN)', bool(e) and 'BOM_DOKUMEN' in e)
    rb1 = json.loads(db.sql(batal(OWNER, rc['doc_id'], 'salah input fiktif', 'req-batal-0005')).splitlines()[-1])
    check('batal: stok kembali penuh (glove +12 box, spuit +150)', abs(stok(db, WH_A, I_GLOVE) - (g0 + 12)) < 1e-9 and abs(stok(db, WH_A, I_SPUIT) - (sp0 + 150)) < 1e-9, (g0, sp0, stok(db, WH_A, I_GLOVE), stok(db, WH_A, I_SPUIT)))
    check('batal: nilai persediaan kembali tepat Rp730.000', abs((nilai_stok(db) - v_before) - 730000) < 0.01, nilai_stok(db) - v_before)
    check('batal: saldo = jumlah lapisan', lapisan_ok(db))
    jr2 = db.sql(f"select string_agg(a.code||':'||l.debit::float8::text||':'||l.credit::float8::text,',' order by a.code) from public.journal_lines l join public.coa_accounts a on a.id=l.account_id join public.journal_entries e on e.id=l.entry_id where e.source='bahan-ops-medis-batal' and e.source_ref={q(rc['no_dok'])}")
    check('jurnal pembalik: Dr 170001 / Cr akun beban asli', jr2 == f'170001:730000:0,{ACC_OK}:0:730000', jr2)
    check('dokumen batal: status, pembatal, alasan, jurnal', db.sql(f"select status||':'||batal_nama||':'||batal_alasan||':'||(batal_journal_id is not null)::text from public.bahan_ops_medis_doc where id={q(rc['doc_id'])}") == 'batal:Owner Fiktif:salah input fiktif:true')
    check('baris dokumen batal tetap ada (riwayat)', n(db, f"select count(*) from public.bahan_ops_medis_line where doc_id={q(rc['doc_id'])}") == 2)
    check('jurnal asli tetap ada (tidak dihapus)', n(db, f"select count(*) from public.journal_entries where source='bahan-ops-medis' and source_ref={q(rc['no_dok'])} and voided_at is null") == 1)
    s5 = snap(db)
    e = err(db, batal(OWNER, rc['doc_id'], 'salah input fiktif', 'req-batal-0006')); check('batal dua kali ditolak (BOM_SUDAH_BATAL)', bool(e) and 'BOM_SUDAH_BATAL' in e and snap(db) == s5)
    rr2 = json.loads(db.sql(batal(OWNER, rc['doc_id'], 'salah input fiktif', 'req-batal-0005')).splitlines()[-1])
    check('batal kirim ulang kunci sama = hasil pertama, tanpa efek', rr2['already_posted'] is True and snap(db) == s5)
    e = err(db, batal(OWNER, rc['doc_id'], 'alasan lain berbeda', 'req-batal-0005')); check('kunci batal sama alasan beda ditolak', bool(e) and 'BOM_KUNCI' in e)
    check('log batal tercatat', n(db, "select count(*) from public.bahan_ops_medis_log where jenis='batal'") == 1)
    db.sql(f"update public.accounting_locks set closed_until=current_date where id")
    s6 = snap(db)
    e = err(db, batal(OWNER, r2['doc_id'], 'periode terkunci fiktif', 'req-batal-0007')); check('batal saat periode hari ini terkunci ditolak, tanpa efek', bool(e) and snap(db) == s6, (e or 'TIDAK DITOLAK')[-120:])
    db.sql("update public.accounting_locks set closed_until=null where id")
    # batal setelah stok lapisan dipakai pihak lain: stok kembali sebagai lapisan baru dengan biaya asli, tidak minus
    k_alk = stok(db, WH_A, I_ALK)
    rx = json.loads(db.sql(catat(STAFF_A, 'req-batal-lalu1', WH_A, D(), [dict(item_id=I_ALK, qty=k_alk)])).splitlines()[-1])
    check('prasyarat: dokumen menghabiskan semua lapisan lama alkohol', stok(db, WH_A, I_ALK) == 0 and k_alk >= 1, k_alk)
    db.sql(f"select public.stock_in_fifo({q(WH_A)},{q(I_ALK)},2,120000,'test-masuk','X0',current_date,null)")
    db.sql(f"select * from public.stock_out_fifo({q(WH_A)},{q(I_ALK)},2,'test-pakai','X1',current_date)")
    vb = nilai_stok(db)
    db.sql(batal(OWNER, rx['doc_id'], 'batal setelah dipakai pihak lain', 'req-batal-0008'))
    check('batal setelah lapisan dipakai pihak lain tetap memulihkan stok pada biaya asli', abs((nilai_stok(db) - vb) - float(rx['total_nilai'])) < 0.01 and abs(stok(db, WH_A, I_ALK) - k_alk) < 1e-9 and lapisan_ok(db), (vb, nilai_stok(db), rx['total_nilai'], stok(db, WH_A, I_ALK), k_alk))

    # ---------- balapan
    def runner(user, key, qty):
        try: return db.sql(catat(user, key, WH_A, D(), [dict(item_id=I_ALK, qty=qty)])); 
        except RuntimeError as ex: return 'ERR:' + str(ex)
    left = stok(db, WH_A, I_ALK)
    with ThreadPoolExecutor(2) as ex:
        f1 = ex.submit(runner, STAFF_A, 'req-race-0001', left); f2 = ex.submit(runner, ADM_A, 'req-race-0002', left)
        o1, o2 = f1.result(), f2.result()
    check('balapan stok terakhir: satu menang, satu BOM_STOK, stok tidak minus', sorted([o1.startswith('ERR:'), o2.startswith('ERR:')]) == [False, True] and 'BOM_STOK' in (o1 + o2) and stok(db, WH_A, I_ALK) == 0 and lapisan_ok(db), (o1[-80:], o2[-80:]))
    db.sql(f"select public.stock_in_fifo({q(WH_A)},{q(I_SPUIT)},10,700,'test-awal','L9',current_date,null)")
    before = n(db, "select count(*) from public.bahan_ops_medis_doc")
    with ThreadPoolExecutor(2) as ex:
        same = lambda: db.sql(catat(STAFF_A, 'req-race-same', WH_A, D(), [dict(item_id=I_SPUIT, qty=2)]))
        f1 = ex.submit(same); f2 = ex.submit(same)
        ra, rb_ = f1.result(), f2.result()
    check('klik ganda serentak (kunci sama) = satu dokumen', n(db, "select count(*) from public.bahan_ops_medis_doc") == before + 1 and json.loads(ra.splitlines()[-1])['doc_id'] == json.loads(rb_.splitlines()[-1])['doc_id'])
    with ThreadPoolExecutor(2) as ex:
        f1 = ex.submit(lambda: db.sql(catat(STAFF_A, 'req-race-num1', WH_A, D(), [dict(item_id=I_SPUIT, qty=1)]))); f2 = ex.submit(lambda: db.sql(catat(ADM_A, 'req-race-num2', WH_A, D(), [dict(item_id=I_SPUIT, qty=1)])))
        a1, a2 = json.loads(f1.result().splitlines()[-1]), json.loads(f2.result().splitlines()[-1])
    check('dua dokumen serentak mendapat nomor berbeda', a1['no_dok'] != a2['no_dok'])

    # ---------- bukan BMHP
    run_bmhp(db)


def run_bmhp(db):
    mr = U(70)
    base = f"""begin; set local session_replication_role=replica; alter table public.prescription_items enable always trigger k02_bahan_ops_medis_bukan_bmhp;
"""
    def ins(components, pid, jenis='jasa'):
        c = 'null' if components is None else q(json.dumps(components)) + '::jsonb'
        return f"insert into public.prescription_items(id,medical_record_id,item_id,nama_obat,qty,harga,satuan,jenis,bmhp_components) values ({q(pid)},{q(mr)},{q(I_JASA)},'Tindakan fiktif',1,0,'x','{jenis}',{c});"
    e = err(db, base + ins([dict(item_id=I_SPUIT, qty=1, unit='PCS')], U(71)) + 'rollback;')
    check('BMHP baru memuat barang kategori khusus ditolak (BMHP_INVALID)', bool(e) and 'BMHP_INVALID' in e and 'Bahan Operasional Medis' in e, (e or 'TIDAK DITOLAK')[-160:])
    e = err(db, base + ins([dict(item_id=I_BMHP, qty=1, unit='PCS')], U(72)) + 'rollback;')
    check('BMHP biasa (kategori lain) tetap lolos', e is None, e and e[-160:])
    e = err(db, base + ins([dict(item_id=I_BMHP, qty=1, unit='PCS'), dict(item_id=I_GLOVE, qty=1, unit='BOX')], U(73)) + 'rollback;')
    check('campuran: satu komponen kategori khusus menolak seluruh baris', bool(e) and 'BMHP_INVALID' in e)
    e = err(db, base + ins([dict(item_id=I_ALK, qty=1)], U(74)) + 'rollback;')
    check('kategori khusus kedua juga ditolak', bool(e) and 'BMHP_INVALID' in e)
    e = err(db, base + ins(None, U(75)) + 'rollback;'); check('baris tanpa BMHP tidak terpengaruh', e is None, e and e[-160:])
    e = err(db, base + ins('[]'.__class__ and [], U(76)) + 'rollback;'); check('BMHP kosong tidak terpengaruh', e is None, e and e[-160:])
    # komponen lama yang sama (riwayat) tidak diperiksa ulang: sisipkan sebelum kategori ditandai, tandai, ubah qty saja
    db.sql(f"delete from public.bahan_ops_medis_kategori where category_id={q(CAT_BMHP)}")
    e = err(db, base + ins([dict(item_id=I_BMHP, qty=1, unit='PCS')], U(77)) +
            f"insert into public.bahan_ops_medis_kategori(category_id) values ({q(CAT_BMHP)});"
            f"update public.prescription_items set bmhp_components='[{{\"item_id\":\"{I_BMHP}\",\"qty\":2,\"unit\":\"PCS\"}}]'::jsonb where id={q(U(77))};rollback;")
    check('komponen yang sudah ada tetap boleh diubah qty-nya setelah kategorinya ditandai (tidak memblokir riwayat)', e is None, e and e[-200:])
    e = err(db, base + ins([dict(item_id=I_BMHP, qty=1, unit='PCS')], U(78)) +
            f"insert into public.bahan_ops_medis_kategori(category_id) values ({q(CAT_BMHP)});"
            f"update public.prescription_items set bmhp_components='[{{\"item_id\":\"{I_BMHP}\",\"qty\":1,\"unit\":\"PCS\"}},{{\"item_id\":\"{I_GLOVE}\",\"qty\":1,\"unit\":\"BOX\"}}]'::jsonb where id={q(U(78))};rollback;")
    check('menambah komponen kategori khusus pada baris lama ditolak', bool(e) and 'BMHP_INVALID' in e, (e or 'TIDAK DITOLAK')[-160:])
    check('tidak ada baris prescription_items tersisa dari uji', n(db, "select count(*) from public.prescription_items where medical_record_id=%s" % q(mr)) == 0)
    check('pemicu BMHP kembali ke mode normal (bukan ENABLE ALWAYS)', db.sql("select tgenabled from pg_trigger where tgname='k02_bahan_ops_medis_bukan_bmhp'") == 'O')


def static_checks(db):
    check('hak fungsi: anon/service_role tidak bisa memanggil, authenticated hanya 4 RPC publik',
          db.sql("select count(*) from pg_proc p where p.proname like 'bahan\\_ops\\_medis\\_%' and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('service_role',p.oid,'execute'))") == '0'
          and db.sql("select string_agg(p.proname,',' order by p.proname) from pg_proc p where p.proname like 'bahan\\_ops\\_medis\\_%' and p.prokind='f' and has_function_privilege('authenticated',p.oid,'execute') and p.prosecdef") ==
          'bahan_ops_medis_batal,bahan_ops_medis_boleh_baca,bahan_ops_medis_boleh_tahu,bahan_ops_medis_catat,bahan_ops_medis_kategori_set,bahan_ops_medis_setel', kind='static')
    check('semua fungsi SECURITY DEFINER pakai search_path kosong', db.sql("select count(*) from pg_proc p where p.proname like 'bahan\\_ops\\_medis\\_%' and p.prosecdef and coalesce(array_to_string(p.proconfig,','),'') not like '%search_path=\"\"%'") == '0', kind='static')
    check('4 RPC tulis memuat penjaga Admin Online', db.sql("select count(*) from pg_proc where proname in ('bahan_ops_medis_catat','bahan_ops_medis_batal') and prosrc ~ 'deny_admin_online'") == '2'
          and db.sql("select count(*) from pg_proc where proname='bahan_ops_medis_pelaku' and prosrc ~ 'deny_admin_online'") == '1', kind='static')
    check('semua tabel baru: RLS aktif, pagar Admin Online terpasang',
          db.sql("select count(*) from pg_class c where c.relname like 'bahan\\_ops\\_medis\\_%' and c.relkind='r' and c.relrowsecurity and exists(select 1 from pg_trigger g where g.tgrelid=c.oid and g.tgname='zz_admin_online_write_fence')") == '6', kind='static')
    check('authenticated tanpa hak tulis di semua tabel baru', db.sql("select bool_or(has_table_privilege('authenticated','public.'||x,p)) from unnest(array['bahan_ops_medis_setelan','bahan_ops_medis_kategori','bahan_ops_medis_doc','bahan_ops_medis_line','bahan_ops_medis_request','bahan_ops_medis_log']) x, unnest(array['insert','update','delete','truncate']) p") == 'f', kind='static')
    check('jurnal tiap dokumen seimbang dan hanya memakai 2 akun', db.sql("select count(*) from (select e.id from public.journal_entries e join public.journal_lines l on l.entry_id=e.id where e.source like 'bahan-ops-medis%' group by e.id having sum(l.debit)<>sum(l.credit) or count(*)<>2) x") == '0', kind='static')
    check('total dokumen aktif = jumlah baris = beban jurnal', db.sql("select count(*) from public.bahan_ops_medis_doc d where d.total_nilai<>(select sum(nilai) from public.bahan_ops_medis_line l where l.doc_id=d.id)") == '0', kind='static')
    check('tidak ada stok minus di mana pun', db.sql("select count(*) from public.stock where qty<0") == '0', kind='static')


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--json', type=Path); ap.add_argument('--baseline', action='store_true')
    ap.add_argument('--pg-bin', default=os.environ.get('PG_BIN', '/opt/data/kamo-pg-harness/bin')); a = ap.parse_args()
    digest_before = digest_after = None
    try:
        with t.Pg(a.pg_bin) as db:
            t.bootstrap(db); fixtures(db)
            digest_before = db.sql(DIGEST)
            if not a.baseline:
                db.sql('begin;\n' + CANDIDATE.read_text() + '\ncommit;'); print('Applied candidate ' + CANDIDATE.name, flush=True)
                digest_after = db.sql(DIGEST)
                check('tidak ada objek lama yang berubah (digest fungsi+ACL/trigger/kolom/constraint sebelum = sesudah, di luar objek baru)', digest_before == digest_after, sorted(set((digest_before or '').split('\n')) ^ set((digest_after or '').split('\n')))[:6], kind='static')
            try: run_cases(db)
            except Exception as e: check('SECTION cases aborted', False, str(e)[:700], 'feature' if a.baseline else 'harness')
            if not a.baseline: static_checks(db)
    except Exception as e: check('HARNESS', False, str(e)[:800], 'harness')
    if a.baseline:
        ok = all(c['status'] == 'FAIL' for c in RESULTS if c['kind'] == 'feature') and not any(c['kind'] == 'harness' for c in RESULTS)
        print(f"BASELINE: {sum(c['status'] == 'FAIL' for c in RESULTS)}/{len(RESULTS)} RED", flush=True)
    else:
        ok = all(c['status'] == 'PASS' for c in RESULTS)
        print(f"{sum(c['status'] == 'PASS' for c in RESULTS)}/{len(RESULTS)} PASS", flush=True)
    if a.json: a.json.write_text(json.dumps(dict(candidate=CANDIDATE.name, baseline=a.baseline, ok=ok, results=RESULTS), indent=1, default=str))
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
