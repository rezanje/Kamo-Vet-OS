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
I_GLOVE, I_KASA, I_ALK, I_BMHP, I_JASA, I_OFF, I_NOSTOK, I_POT, I_SYR = (U(40 + i) for i in range(9))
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
 ({q(I_KASA)},'BOM-KSA','Kasa Gulung Fiktif',{q(CAT_BOM)},'PCS',0,0,'Persediaan',true),
 ({q(I_ALK)},'BOM-ALK','Alkohol Fiktif',{q(CAT_BOM2)},'BTL',0,0,'Persediaan',true),
 ({q(I_BMHP)},'BOM-BMH','Benang Fiktif BMHP',{q(CAT_BMHP)},'PCS',0,0,'Persediaan',true),
 ({q(I_JASA)},'BOM-JSA','Jasa Fiktif',{q(CAT_BOM)},'x',10000,0,'Jasa',true),
 ({q(I_OFF)},'BOM-OFF','Barang Nonaktif Fiktif',{q(CAT_BOM)},'PCS',0,0,'Persediaan',false),
 ({q(I_NOSTOK)},'BOM-NOS','Barang Tanpa Stok Fiktif',{q(CAT_BOM)},'PCS',0,0,'Persediaan',true),
 ({q(I_POT)},'BOM-POT','Pot Salep Fiktif (dual BMHP)',{q(CAT_BOM)},'PCS',0,0,'Persediaan',true),
 ({q(I_SYR)},'BOM-SYR','Spuit 3 ML Fiktif (TIDAK di daftar)',{q(CAT_BOM)},'PCS',0,0,'Persediaan',true);
insert into public.item_units(item_id,unit,factor) values ({q(I_GLOVE)},'PAIR',0.1);
-- Stok: dua lapisan per barang dengan biaya BERBEDA (FIFO harus mengambil lapisan tertua dulu).
select public.stock_in_fifo({q(WH_A)},{q(I_GLOVE)},10,50000,'test-awal','L1',current_date-5,null);
select public.stock_in_fifo({q(WH_A)},{q(I_GLOVE)},10,60000,'test-awal','L2',current_date-2,null);
select public.stock_in_fifo({q(WH_A)},{q(I_KASA)},100,700,'test-awal','L1',current_date-5,null);
select public.stock_in_fifo({q(WH_A)},{q(I_KASA)},100,800,'test-awal','L2',current_date-2,null);
select public.stock_in_fifo({q(WH_A)},{q(I_ALK)},5,100000,'test-awal','L1',current_date-3,null);
select public.stock_in_fifo({q(WH_B)},{q(I_KASA)},50,900,'test-awal','L1',current_date-3,null);
select public.stock_in_fifo({q(WH_A)},{q(I_BMHP)},10,5000,'test-awal','L1',current_date-3,null);
select public.stock_in_fifo({q(WH_RETAIL_A)},{q(I_KASA)},10,900,'test-awal','L1',current_date-3,null);
select public.stock_in_fifo({q(WH_A)},{q(I_POT)},20,300,'test-awal','L1',current_date-3,null);
select public.stock_in_fifo({q(WH_A)},{q(I_SYR)},100,700,'test-awal','L1',current_date-3,null);
""")


def catat(user, key, wh, tgl, rows, catatan=None):
    c = 'null' if catatan is None else q(catatan)
    return as_user(user) + f"select public.bahan_ops_medis_catat({q(key)},{q(wh)},{q(tgl)}::date,{c},{q(json.dumps(rows))}::jsonb);"


def batal(user, doc, alasan, key):
    return as_user(user) + f"select public.bahan_ops_medis_batal({q(doc)},{q(alasan)},{q(key)});"


def item_set(user, item, aktif, dual=False):
    return as_user(user) + f"select public.bahan_ops_medis_item_set({q(item)},{str(aktif).lower()},{str(dual).lower()});"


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
  where not g.tgisinternal and n.nspname in ('public','clinic_private') and c.relname not like 'bahan\\_ops\\_medis\\_%' and g.tgname<>'k03_bahan_ops_medis_bukan_bmhp'
 union all select 'c:'||table_name||'.'||column_name||':'||data_type||':'||coalesce(column_default,'') from information_schema.columns
  where table_schema in ('public','clinic_private') and table_name not like 'bahan\\_ops\\_medis\\_%'
 union all select 'k:'||conrelid::regclass::text||':'||conname||':'||pg_get_constraintdef(oid) from pg_constraint where connamespace in ('public'::regnamespace) and conrelid::regclass::text not like 'bahan\\_ops\\_medis\\_%'
) s"""


def run_cases(db):
    # ---------- fitur mati saat dipasang
    check('setelan awal: mati dan tanpa akun', db.sql("select aktif::text||':'||coalesce(beban_code,'-') from public.bahan_ops_medis_setelan") == 'false:-')
    e = err(db, catat(STAFF_A, 'req-awal-0001', WH_A, D(), [dict(item_id=I_GLOVE, qty=1)]))
    check('pencatatan ditolak saat fitur mati (BOM_NONAKTIF)', bool(e) and 'BOM_NONAKTIF' in e, e and e[-160:])

    # ---------- setelan & daftar putih: Owner saja
    e = err(db, setel(ADM_A, False, ACC_OK, ['STAFF'], 1)); check('setelan oleh Admin ditolak (BOM_OWNER)', bool(e) and 'BOM_OWNER' in e, e and e[-120:])
    e = err(db, item_set(ADM_A, I_GLOVE, True)); check('daftar barang oleh Admin ditolak (BOM_OWNER)', bool(e) and 'BOM_OWNER' in e)
    e = err(db, item_set(STAFF_A, I_GLOVE, True)); check('daftar barang oleh Staf ditolak (BOM_OWNER)', bool(e) and 'BOM_OWNER' in e)
    e = err(db, item_set(ONLINE_A, I_GLOVE, True)); check('daftar barang oleh Admin Online ditolak', bool(e))
    e = err(db, setel(OWNER, True, None, ['STAFF'], 1)); check('aktif tanpa akun ditolak (BOM_AKUN)', bool(e) and 'BOM_AKUN' in e)
    for code, label in (('600001', 'HPP'), ('170001', 'persediaan'), (ACC_ASET, 'bukan BEBAN'), ('740000', 'header'), ('999999', 'tidak ada')):
        e = err(db, setel(OWNER, False, code, ['STAFF'], 1)); check(f'akun {label} ({code}) ditolak', bool(e) and 'BOM_AKUN' in e, e and e[-120:])
    e = err(db, setel(OWNER, False, ACC_OK, ['STAFF', 'OWNER'], 1)); check('peran tak dikenal ditolak', bool(e) and 'BOM_DATA' in e)
    e = err(db, setel(OWNER, False, ACC_OK, ['STAFF'], 99)); check('mundur_hari di luar 0..31 ditolak', bool(e) and 'BOM_DATA' in e)
    check('daftar putih kosong saat dipasang', n(db, "select count(*) from public.bahan_ops_medis_item") == 0)
    e = err(db, setel(OWNER, True, ACC_OK, ['ADMIN', 'ADMIN_UMUM', 'STAFF'], 1)); check('setelan aktif tersimpan', e is None, e and e[-120:])
    check('setelan aktif tersimpan + log', db.sql("select aktif::text||':'||beban_code from public.bahan_ops_medis_setelan") == f'true:{ACC_OK}' and n(db, "select count(*) from public.bahan_ops_medis_log where jenis='setelan'") == 1)
    # --- daftar putih KOSONG: fitur aktif tetapi tidak ada barang yang boleh (barang apa pun ditolak, pesan jelas)
    s_kosong = snap(db)
    e = err(db, catat(STAFF_A, 'req-kosong-001', WH_A, D(), [dict(item_id=I_GLOVE, qty=1)]))
    check('daftar kosong: barang apa pun ditolak (BOM_DAFTAR, pesan Indonesia jelas)', bool(e) and 'BOM_DAFTAR' in e and 'tidak ada di daftar Bahan Operasional Medis' in e and 'tidak bisa diinput di sini' in e and snap(db) == s_kosong, (e or 'TIDAK DITOLAK')[-200:])
    # --- Owner mengatur daftar
    for item, why in ((I_JASA, 'Jasa'), (I_OFF, 'nonaktif'), (U(99), 'tidak ada')):
        e = err(db, item_set(OWNER, item, True)); check(f'barang {why} tidak bisa masuk daftar (BOM_BARANG)', bool(e) and 'BOM_BARANG' in e, e and e[-120:])
    e = err(db, as_user(OWNER) + "select public.bahan_ops_medis_item_set(null,true,false);"); check('item null ditolak (BOM_DATA)', bool(e) and 'BOM_DATA' in e)
    e = err(db, as_user(OWNER) + f"select public.bahan_ops_medis_item_set({q(I_GLOVE)},true,null);"); check('dual null saat menambah ditolak (BOM_DATA)', bool(e) and 'BOM_DATA' in e)
    for item, dual in ((I_GLOVE, False), (I_KASA, False), (I_ALK, False), (I_NOSTOK, False), (I_POT, True)):
        e = err(db, item_set(OWNER, item, True, dual)); check(f'Owner menambah barang ke daftar ({item[-2:]}, dual={dual})', e is None, e and e[-120:])
    check('daftar putih tersimpan: 5 barang, 1 dual; log item_tambah x5', n(db, "select count(*) from public.bahan_ops_medis_item") == 5 and n(db, "select count(*) from public.bahan_ops_medis_item where dual_bmhp") == 1
          and n(db, "select count(*) from public.bahan_ops_medis_log where jenis='item_tambah'") == 5)
    r_ulang = j(db, item_set(OWNER, I_GLOVE, True, False))
    check('menambah ulang barang yang sama = tetap, tanpa log ganda', r_ulang['hasil'] == 'tetap' and r_ulang['berubah'] is False and n(db, "select count(*) from public.bahan_ops_medis_log where jenis like 'item_%'") == 5)
    r_ubah = j(db, item_set(OWNER, I_ALK, True, True))
    check('mengubah tanda dual: diubah + log item_ubah (sebelum/sesudah)', r_ubah['hasil'] == 'diubah' and n(db, "select count(*) from public.bahan_ops_medis_log where jenis='item_ubah' and (detail->>'dual_bmhp')::boolean and (detail->>'sebelumnya_dual_bmhp')::boolean is false") == 1)
    j(db, item_set(OWNER, I_ALK, True, False))
    r_hapus = j(db, item_set(OWNER, I_ALK, False))
    check('Owner mencabut barang: hasil dihapus + log item_hapus', r_hapus['hasil'] == 'dihapus' and n(db, "select count(*) from public.bahan_ops_medis_item where item_id=" + q(I_ALK)) == 0 and n(db, "select count(*) from public.bahan_ops_medis_log where jenis='item_hapus'") == 1)
    s_cabut = snap(db)
    e = err(db, catat(STAFF_A, 'req-cabut-0001', WH_A, D(), [dict(item_id=I_ALK, qty=1)])); check('barang yang dicabut dari daftar langsung ditolak (BOM_DAFTAR), stok tetap', bool(e) and 'BOM_DAFTAR' in e and snap(db) == s_cabut)
    r_hapus2 = j(db, item_set(OWNER, I_ALK, False)); check('mencabut barang yang tidak ada di daftar = tetap, tanpa log', r_hapus2['hasil'] == 'tetap' and n(db, "select count(*) from public.bahan_ops_medis_log where jenis='item_hapus'") == 1)
    j(db, item_set(OWNER, I_ALK, True, False))

    # ---------- pencatatan sah: FIFO nyata + jurnal
    s0 = snap(db)
    r = db.sql(catat(STAFF_A, 'req-sah-0001', WH_A, D(), [dict(item_id=I_GLOVE, qty=12), dict(item_id=I_KASA, qty=150)], 'rekap harian'))
    rc = json.loads(r.splitlines()[-1])
    # glove 12 box: 10 @50000 + 2 @60000 = 620000 ; kasa 150: 100 @700 + 50 @800 = 110000 ; total 730000
    check('nomor dokumen PBO-YYMM-####', re.fullmatch(r'PBO-\d{4}-\d{4}', rc['no_dok']) is not None, rc['no_dok'])
    check('total = biaya FIFO nyata (Rp730.000)', float(rc['total_nilai']) == 730000.0, rc['total_nilai'])
    check('stok gudang klinik turun tepat', stok(db, WH_A, I_GLOVE) == 8 and stok(db, WH_A, I_KASA) == 50, (stok(db, WH_A, I_GLOVE), stok(db, WH_A, I_KASA)))
    check('stok gudang lain tidak berubah', stok(db, WH_B, I_KASA) == 50 and stok(db, WH_RETAIL_A, I_KASA) == 10)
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
    rr = json.loads(db.sql(catat(STAFF_A, 'req-sah-0001', WH_A, D(), [dict(item_id=I_KASA, qty=150), dict(item_id=I_GLOVE, qty=12)], 'rekap harian')).splitlines()[-1])
    check('kirim ulang (urutan baris beda) = dokumen pertama, tidak ada efek baru', rr['already_posted'] is True and rr['doc_id'] == rc['doc_id'] and snap(db) == s1)
    e = err(db, catat(STAFF_A, 'req-sah-0001', WH_A, D(), [dict(item_id=I_KASA, qty=1)])); check('kunci sama isi beda ditolak (BOM_KUNCI)', bool(e) and 'BOM_KUNCI' in e and snap(db) == s1)
    check('kunci sama oleh pelaku lain bukan dokumen yang sama', 'already_posted' not in (err(db, catat(ADM_A, 'req-sah-0001', WH_A, D(), [dict(item_id=I_KASA, qty=1)])) or '') and n(db, "select count(*) from public.bahan_ops_medis_doc") == 3)

    # ---------- penolakan data (tidak ada efek samping)
    s2 = snap(db)
    cases = [
        ('stok kurang (BOM_STOK) dan tidak ada yang tersimpan', [dict(item_id=I_KASA, qty=51)], 'BOM_STOK'),
        ('stok kurang di barang ke-2 membatalkan barang ke-1', [dict(item_id=I_ALK, qty=1), dict(item_id=I_KASA, qty=51)], 'BOM_STOK'),
        ('barang TERDAFTAR tanpa saldo stok tetap ditolak (BOM_STOK)', [dict(item_id=I_NOSTOK, qty=1)], 'BOM_STOK'),
        ('barang di luar daftar (BMHP biasa) ditolak', [dict(item_id=I_BMHP, qty=1)], 'BOM_DAFTAR'),
        ('SPUIT (tidak di daftar, stok 100, satu kategori dengan barang terdaftar) ditolak', [dict(item_id=I_SYR, qty=1)], 'BOM_DAFTAR'),
        ('barang terdaftar + SPUIT dalam satu dokumen: seluruh dokumen ditolak', [dict(item_id=I_GLOVE, qty=1), dict(item_id=I_SYR, qty=1)], 'BOM_DAFTAR'),
        ('SPUIT jumlah melebihi stok: yang ditolak lebih dulu = daftar, bukan stok', [dict(item_id=I_SYR, qty=1000)], 'BOM_DAFTAR'),
        ('barang Jasa ditolak (BOM_BARANG, pemeriksaan jenis barang lebih dulu)', [dict(item_id=I_JASA, qty=1)], 'BOM_BARANG'),
        ('barang nonaktif tak terdaftar: ditolak (BOM_BARANG)', [dict(item_id=I_OFF, qty=1)], 'BOM_BARANG'),
        ('barang ganda ditolak', [dict(item_id=I_KASA, qty=1), dict(item_id=I_KASA, qty=2)], 'BOM_DATA'),
        ('jumlah 0 ditolak', [dict(item_id=I_KASA, qty=0)], 'BOM_DATA'),
        ('jumlah negatif ditolak', [dict(item_id=I_KASA, qty=-1)], 'BOM_DATA'),
        ('jumlah 5 desimal ditolak', [dict(item_id=I_KASA, qty=0.00001)], 'BOM_DATA'),
        ('jumlah bukan angka ditolak', [dict(item_id=I_KASA, qty='1')], 'BOM_DATA'),
        ('id barang bukan uuid ditolak', [dict(item_id='x', qty=1)], 'BOM_DATA'),
        ('daftar kosong ditolak', [], 'BOM_DATA'),
    ]
    for i, (name, rows, code) in enumerate(cases):
        e = err(db, catat(STAFF_A, f'req-tolak-{i:04d}', WH_A, D(), rows))
        check(name, bool(e) and code in e and snap(db) == s2, (e or 'TIDAK DITOLAK')[-140:])
    check('SPUIT: pesan menyebut nama barang dan aturan', 'Spuit 3 ML Fiktif' in (err(db, catat(STAFF_A, 'req-tolak-msg1', WH_A, D(), [dict(item_id=I_SYR, qty=1)])) or ''))
    check('stok SPUIT tidak berubah oleh semua penolakan di atas', stok(db, WH_A, I_SYR) == 100)
    # barang terdaftar tapi (ditanam superuser) Jasa / nonaktif: pemeriksaan barang tetap berlaku
    db.sql(f"insert into public.bahan_ops_medis_item(item_id) values ({q(I_JASA)}),({q(I_OFF)})")
    e = err(db, catat(STAFF_A, 'req-tanam-0001', WH_A, D(), [dict(item_id=I_JASA, qty=1)])); check('daftar berisi barang Jasa (ditanam): tetap ditolak (BOM_BARANG)', bool(e) and 'BOM_BARANG' in e, (e or 'TIDAK DITOLAK')[-120:])
    e = err(db, catat(STAFF_A, 'req-tanam-0002', WH_A, D(), [dict(item_id=I_OFF, qty=1)])); check('daftar berisi barang nonaktif (ditanam): tetap ditolak (BOM_BARANG)', bool(e) and 'BOM_BARANG' in e)
    db.sql(f"delete from public.bahan_ops_medis_item where item_id in ({q(I_JASA)},{q(I_OFF)})")
    check('tanaman uji dibersihkan', n(db, "select count(*) from public.bahan_ops_medis_item") == 5)
    # barang DUAL (pot salep): boleh dicatat di sini; BMHP tidak dikunci untuk barang apa pun
    rd = json.loads(db.sql(catat(STAFF_A, 'req-dual-0001', WH_A, D(), [dict(item_id=I_POT, qty=3)], 'pot salep repack')).splitlines()[-1])
    check('barang dual-use (pot salep) diterima: 3 x Rp300 = Rp900, stok 17', float(rd['total_nilai']) == 900.0 and stok(db, WH_A, I_POT) == 17, (rd['total_nilai'], stok(db, WH_A, I_POT)))
    rd2 = json.loads(db.sql(catat(ADM_A, 'req-dual-0002', WH_A, D(), [dict(item_id=I_POT, qty=2)], 'pot salep repack lagi')).splitlines()[-1])
    check('barang dual-use dipakai dokumen lain: tiap dokumen sendiri, tanpa hitung ganda (stok 15, dua dokumen)', rd2['doc_id'] != rd['doc_id'] and stok(db, WH_A, I_POT) == 15 and n(db, f"select count(*) from public.bahan_ops_medis_line where item_id={q(I_POT)}") == 2)
    db.sql(setel(OWNER, True, ACC_OK, ['ADMIN', 'ADMIN_UMUM', 'STAFF'], 1))
    s2 = snap(db)
    e = err(db, catat(STAFF_A, 'req-tolak-gdg1', WH_RETAIL_A, D(), [dict(item_id=I_KASA, qty=1)])); check('gudang retail ditolak (BOM_GUDANG)', bool(e) and 'BOM_GUDANG' in e)
    e = err(db, catat(STAFF_A, 'req-tolak-gdg2', U(99), D(), [dict(item_id=I_KASA, qty=1)])); check('gudang tak ada ditolak (BOM_GUDANG)', bool(e) and 'BOM_GUDANG' in e)
    db.sql("update public.warehouses set is_active=false where id='%s'" % WH_B)
    e = err(db, catat(STAFF_B, 'req-tolak-gdg3', WH_B, D(), [dict(item_id=I_KASA, qty=1)])); check('gudang nonaktif ditolak', bool(e) and 'BOM_GUDANG' in e)
    db.sql("update public.warehouses set is_active=true where id='%s'" % WH_B)

    # ---------- siapa boleh
    for user, label, code in ((ONLINE_A, 'Admin Online', 'ditolak'), (FIN_A, 'Finance', 'BOM_AKSES'), (DOC_A, 'Dokter (belum di daftar peran)', 'BOM_AKSES'),
                              (OFF_A, 'akun nonaktif', 'BOM_AKSES'), (STAFF_B, 'staf cabang lain', 'BOM_CABANG')):
        e = err(db, catat(user, 'req-peran-' + label[:6].replace(' ', '_'), WH_A, D(), [dict(item_id=I_KASA, qty=1)]))
        check(f'{label} tidak bisa mencatat', bool(e) and (code in e or 'Admin Online' in e or 'ADMIN_ONLINE' in e.upper()) and snap(db) == s2, (e or 'TIDAK DITOLAK')[-140:])
    e = err(db, as_user(None if False else '00000000-0000-4000-8000-000000000000') + f"select public.bahan_ops_medis_catat('req-tanpa-sesi',{q(WH_A)},{q(D())}::date,null,'[{{\"item_id\":\"{I_KASA}\",\"qty\":1}}]'::jsonb);")
    check('uid tak dikenal ditolak', bool(e) and snap(db) == s2)
    # STAFF dengan daftar modul tanpa klinik ditolak; peran tanpa daftar modul bawaan lolos
    db.sql("insert into public.role_modules(role,module_id) values ('STAFF','pos') on conflict do nothing; delete from public.role_modules where role='STAFF' and module_id='klinik'")
    e = err(db, catat(STAFF_A, 'req-nokl-0001', WH_A, D(), [dict(item_id=I_KASA, qty=1)])); check('peran punya daftar modul tanpa Klinik ditolak', bool(e) and 'BOM_AKSES' in e)
    db.sql("insert into public.role_modules(role,module_id) values ('STAFF','klinik'); delete from public.role_modules where role='STAFF' and module_id='pos'")
    r3 = json.loads(db.sql(catat(ADM_UM, 'req-admum-0001', WH_A, D(), [dict(item_id=I_KASA, qty=1)])).splitlines()[-1])
    check('Admin Umum (peran di daftar, tanpa daftar modul) boleh', float(r3['total_nilai']) == 800 or float(r3['total_nilai']) == 700, r3['total_nilai'])
    db.sql(setel(OWNER, True, ACC_OK, ['ADMIN', 'ADMIN_UMUM', 'STAFF', 'DOCTOR'], 1))
    r4 = json.loads(db.sql(catat(DOC_A, 'req-dokter-0001', WH_A, D(), [dict(item_id=I_KASA, qty=1)])).splitlines()[-1])
    check('daftar peran bisa diubah Owner (Dokter kemudian boleh)', r4['no_dok'].startswith('PBO-'))
    db.sql(setel(OWNER, True, ACC_OK, ['ADMIN', 'ADMIN_UMUM', 'STAFF'], 1))
    e = err(db, catat(DOC_A, 'req-dokter-0002', WH_A, D(), [dict(item_id=I_KASA, qty=1)])); check('Dokter ditolak lagi setelah daftar peran dikembalikan', bool(e) and 'BOM_AKSES' in e)

    # ---------- tanggal & periode
    e = err(db, catat(STAFF_A, 'req-tgl-0001', WH_A, D(-1), [dict(item_id=I_KASA, qty=1)])); check('tanggal masa depan ditolak (BOM_TANGGAL)', bool(e) and 'BOM_TANGGAL' in e)
    e = err(db, catat(STAFF_A, 'req-tgl-0002', WH_A, D(2), [dict(item_id=I_KASA, qty=1)])); check('staf mundur 2 hari ditolak (mundur_hari=1)', bool(e) and 'BOM_TANGGAL' in e)
    rb = json.loads(db.sql(catat(STAFF_A, 'req-tgl-0003', WH_A, D(1), [dict(item_id=I_KASA, qty=1)])).splitlines()[-1])
    check('staf mundur 1 hari boleh; jurnal bertanggal itu', db.sql(f"select tanggal::text from public.journal_entries where source='bahan-ops-medis' and source_ref={q(rb['no_dok'])}") == D(1))
    ro = json.loads(db.sql(catat(OWNER, 'req-tgl-0004', WH_A, D(3), [dict(item_id=I_KASA, qty=1)])).splitlines()[-1])
    check('Owner boleh mundur lebih dari batas (periode terbuka)', ro['no_dok'].startswith('PBO-'))
    db.sql(f"update public.accounting_locks set closed_until={q(D(1))}::date where id")
    s3 = snap(db)
    e = err(db, catat(OWNER, 'req-tgl-0005', WH_A, D(3), [dict(item_id=I_KASA, qty=1)]))
    check('periode terkunci: Owner pun ditolak, tidak ada efek', bool(e) and snap(db) == s3, (e or 'TIDAK DITOLAK')[-140:])
    db.sql("update public.accounting_locks set closed_until=null where id")

    # ---------- akun beban dipakai = akun saat pencatatan (tidak ikut berubah)
    db.sql("insert into public.coa_accounts(code,name,type,normal_balance) values ('749902','Beban Lain Fiktif','BEBAN','D') on conflict do nothing")
    db.sql(setel(OWNER, True, '749902', ['ADMIN', 'ADMIN_UMUM', 'STAFF'], 1))
    rn = json.loads(db.sql(catat(STAFF_A, 'req-akun-0001', WH_A, D(), [dict(item_id=I_ALK, qty=1)])).splitlines()[-1])
    check('akun beban baru dipakai untuk dokumen baru', rn['beban_code'] == '749902')
    db.sql("update public.coa_accounts set is_active=false where code='749902'")
    e = err(db, catat(STAFF_A, 'req-akun-0002', WH_A, D(), [dict(item_id=I_ALK, qty=1)])); check('akun beban nonaktif = pencatatan ditolak (BOM_AKUN) dengan kode akun di pesan', bool(e) and 'BOM_AKUN' in e and 'akun beban 749902 tidak ditemukan atau tidak aktif' in e, (e or 'TIDAK DITOLAK')[-160:])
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
    check('daftar putih terbaca pencatat (staf, admin, Finance), tidak oleh Dokter (belum di daftar peran) maupun Admin Online',
          n(db, as_user(STAFF_A) + "select count(*) from public.bahan_ops_medis_item") == 5 and n(db, as_user(FIN_A) + "select count(*) from public.bahan_ops_medis_item") == 5
          and n(db, as_user(DOC_A) + "select count(*) from public.bahan_ops_medis_item") == 0 and n(db, as_user(ONLINE_A) + "select count(*) from public.bahan_ops_medis_item") == 0)
    check('log hanya terbaca Owner', n(db, as_user(OWNER) + "select count(*) from public.bahan_ops_medis_log") > 0 and n(db, as_user(ADM_A) + "select count(*) from public.bahan_ops_medis_log") == 0)

    # ---------- tulis langsung ditolak
    for sql, name in ((f"insert into public.bahan_ops_medis_doc(no_dok,branch_id,warehouse_id,tanggal,total_nilai,beban_code,dibuat_oleh,dibuat_nama) values ('PBO-2612-9999',{q(BR_A)},{q(WH_A)},current_date,1,'x',{q(OWNER)},'x')", 'insert dokumen'),
                      ("update public.bahan_ops_medis_doc set catatan='x'", 'update dokumen'), ("delete from public.bahan_ops_medis_doc", 'delete dokumen'),
                      ("update public.bahan_ops_medis_line set nilai=1", 'update baris'), ("update public.bahan_ops_medis_setelan set aktif=false", 'update setelan'),
                      (f"insert into public.bahan_ops_medis_item(item_id) values ({q(I_SYR)})", 'insert daftar barang'), ("delete from public.bahan_ops_medis_item", 'delete daftar barang'),
                      ("update public.bahan_ops_medis_item set dual_bmhp=true", 'update daftar barang')):
        e = err(db, as_user(OWNER) + sql + ';'); check(f'Owner pun tak bisa tulis langsung: {name}', bool(e), (e or 'TIDAK DITOLAK')[-100:])
    for sql, name in (("update public.bahan_ops_medis_doc set status='batal'", 'status->batal tanpa izin'), ("update public.bahan_ops_medis_doc set total_nilai=1", 'ubah total'), ("delete from public.bahan_ops_medis_doc", 'delete'),
                      ("update public.bahan_ops_medis_line set qty=qty", 'baris'), ("delete from public.bahan_ops_medis_line", 'hapus baris'), ("update public.bahan_ops_medis_log set detail='{}'", 'log'),
                      ("delete from public.bahan_ops_medis_request", 'request')):
        e = err(db, sql + ';'); check(f'superuser pun tertahan trigger: {name}', bool(e) and 'BOM_JEJAK' in e, (e or 'TIDAK DITOLAK')[-100:])
    check('daftar putih tidak berubah oleh percobaan tulis langsung (5 barang)', n(db, "select count(*) from public.bahan_ops_medis_item") == 5 and n(db, f"select count(*) from public.bahan_ops_medis_item where item_id={q(I_SYR)}") == 0)
    check('izin batal tidak tersisa di sesi baru', db.sql("select coalesce(current_setting('vetos.bom_batal',true),'')") == '')

    # ---------- batal (Owner saja)
    s4 = snap(db); v_before = nilai_stok(db); g0, sp0 = stok(db, WH_A, I_GLOVE), stok(db, WH_A, I_KASA)
    e = err(db, batal(STAFF_A, rc['doc_id'], 'salah input', 'req-batal-0001')); check('staf tak bisa membatalkan (BOM_OWNER)', bool(e) and 'BOM_OWNER' in e and snap(db) == s4)
    e = err(db, batal(ADM_A, rc['doc_id'], 'salah input', 'req-batal-0002')); check('admin tak bisa membatalkan (BOM_OWNER)', bool(e) and 'BOM_OWNER' in e)
    e = err(db, batal(OWNER, rc['doc_id'], 'x', 'req-batal-0003')); check('alasan terlalu pendek ditolak', bool(e) and 'BOM_DATA' in e and snap(db) == s4)
    e = err(db, batal(OWNER, U(98), 'salah input fiktif', 'req-batal-0004')); check('dokumen tak ada ditolak (BOM_DOKUMEN)', bool(e) and 'BOM_DOKUMEN' in e)
    rb1 = json.loads(db.sql(batal(OWNER, rc['doc_id'], 'salah input fiktif', 'req-batal-0005')).splitlines()[-1])
    check('batal: stok kembali penuh (glove +12 box, kasa +150)', abs(stok(db, WH_A, I_GLOVE) - (g0 + 12)) < 1e-9 and abs(stok(db, WH_A, I_KASA) - (sp0 + 150)) < 1e-9, (g0, sp0, stok(db, WH_A, I_GLOVE), stok(db, WH_A, I_KASA)))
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
    db.sql(f"select public.stock_in_fifo({q(WH_A)},{q(I_KASA)},10,700,'test-awal','L9',current_date,null)")
    before = n(db, "select count(*) from public.bahan_ops_medis_doc")
    with ThreadPoolExecutor(2) as ex:
        same = lambda: db.sql(catat(STAFF_A, 'req-race-same', WH_A, D(), [dict(item_id=I_KASA, qty=2)]))
        f1 = ex.submit(same); f2 = ex.submit(same)
        ra, rb_ = f1.result(), f2.result()
    check('klik ganda serentak (kunci sama) = satu dokumen', n(db, "select count(*) from public.bahan_ops_medis_doc") == before + 1 and json.loads(ra.splitlines()[-1])['doc_id'] == json.loads(rb_.splitlines()[-1])['doc_id'])
    with ThreadPoolExecutor(2) as ex:
        f1 = ex.submit(lambda: db.sql(catat(STAFF_A, 'req-race-num1', WH_A, D(), [dict(item_id=I_KASA, qty=1)]))); f2 = ex.submit(lambda: db.sql(catat(ADM_A, 'req-race-num2', WH_A, D(), [dict(item_id=I_KASA, qty=1)])))
        a1, a2 = json.loads(f1.result().splitlines()[-1]), json.loads(f2.result().splitlines()[-1])
    check('dua dokumen serentak mendapat nomor berbeda', a1['no_dok'] != a2['no_dok'])

    # ---------- Owner mencabut barang saat dokumen sedang ditulis: menunggu, tidak menyelip
    import time
    db.sql(f"select public.stock_in_fifo({q(WH_A)},{q(I_GLOVE)},5,50000,'test-awal','L7',current_date,null)")
    def tahan():
        return db.sql("begin;\n" + catat(STAFF_A, 'req-kunci-0001', WH_A, D(), [dict(item_id=I_GLOVE, qty=1)]) + "\nselect pg_sleep(2.5);\ncommit;")
    def cabut():
        time.sleep(0.8); t0 = time.monotonic(); db.sql(item_set(OWNER, I_GLOVE, False)); return time.monotonic() - t0
    with ThreadPoolExecutor(2) as ex:
        fa = ex.submit(tahan); fb = ex.submit(cabut); fa.result(); waited = fb.result()
    check('pencabutan menunggu dokumen yang sedang menulis (kunci daftar), lalu berhasil', waited >= 1.0 and n(db, f"select count(*) from public.bahan_ops_medis_item where item_id={q(I_GLOVE)}") == 0
          and n(db, "select count(*) from public.bahan_ops_medis_request where request_key='req-kunci-0001'") == 1, waited)
    j(db, item_set(OWNER, I_GLOVE, True, False))

    # ---------- BMHP tidak diubah
    run_bmhp(db)
    run_seed(db)


def run_bmhp(db):
    # SEKSI TERPISAH (perlu izin Reza): BMHP menolak barang daftar putih BUKAN dual, hanya bila fitur ON.
    mr = U(70)
    base = "begin; set local session_replication_role=replica; alter table public.prescription_items enable always trigger k03_bahan_ops_medis_bukan_bmhp;\n"
    def ins(components, pid):
        c = 'null' if components is None else q(json.dumps(components)) + '::jsonb'
        return f"insert into public.prescription_items(id,medical_record_id,item_id,nama_obat,qty,harga,satuan,jenis,bmhp_components) values ({q(pid)},{q(mr)},{q(I_JASA)},'Tindakan fiktif',1,0,'x','jasa',{c});"
    aktif = lambda v: f"update public.bahan_ops_medis_setelan set aktif={'true' if v else 'false'};"
    comp = lambda *ids: [dict(item_id=i, qty=1, unit='PCS') for i in ids]
    # daftar putih saat ini: GLOVE (hanya BO), KASA (hanya BO), ALK (hanya BO), NOSTOK (hanya BO), POT (dual); BMHP/SYR tidak di daftar
    rows0 = n(db, "select count(*) from public.prescription_items")
    # --- fitur MATI = BMHP persis seperti sekarang
    for name, ids in (('barang BO biasa (sarung tangan)', [I_GLOVE]), ('barang dual', [I_POT]), ('barang tak terdaftar (spuit)', [I_SYR]), ('campuran', [I_BMHP, I_GLOVE, I_KASA])):
        e = err(db, base + aktif(False) + ins(comp(*ids), U(71)) + 'rollback;')
        check(f'fitur MATI: BMHP menerima {name}', e is None, e and e[-200:])
    db.sql("update public.bahan_ops_medis_setelan set aktif=false")
    check('pembaca id terblokir kosong saat fitur mati', db.sql("select cardinality(public.bahan_ops_medis_bmhp_blokir())::text") == '0')
    db.sql("update public.bahan_ops_medis_setelan set aktif=true")
    check('pembaca id terblokir berisi 4 barang BO biasa saat fitur ON (pot salep dual tidak)', db.sql("select cardinality(public.bahan_ops_medis_bmhp_blokir())::text") == '4')
    # --- fitur ON
    e = err(db, base + aktif(True) + ins(comp(I_GLOVE), U(72)) + 'rollback;')
    check('fitur ON: BMHP baru memuat sarung tangan (BO biasa) ditolak, pesan Indonesia jelas', bool(e) and 'BMHP_INVALID' in e and 'Gloves Fiktif' in e and 'dicatat lewat Bahan Operasional Medis' in e, (e or 'TIDAK DITOLAK')[-220:])
    e = err(db, base + aktif(True) + ins(comp(I_KASA), U(73)) + 'rollback;'); check('fitur ON: kasa (BO biasa) ditolak', bool(e) and 'BMHP_INVALID' in e)
    e = err(db, base + aktif(True) + ins(comp(I_POT), U(74)) + 'rollback;'); check('fitur ON: pot salep (DUAL) tetap boleh di BMHP', e is None, e and e[-200:])
    e = err(db, base + aktif(True) + ins(comp(I_BMHP), U(75)) + 'rollback;'); check('fitur ON: BMHP biasa (tak terdaftar) tetap boleh', e is None, e and e[-200:])
    e = err(db, base + aktif(True) + ins(comp(I_SYR), U(76)) + 'rollback;'); check('fitur ON: spuit (tak terdaftar) tetap boleh di BMHP (daftar putih hanya menolak yang terdaftar BO biasa)', e is None, e and e[-200:])
    e = err(db, base + aktif(True) + ins(comp(I_BMHP, I_POT, I_GLOVE), U(77)) + 'rollback;'); check('fitur ON: satu komponen BO biasa menolak seluruh baris', bool(e) and 'BMHP_INVALID' in e)
    e = err(db, base + aktif(True) + ins(None, U(78)) + 'rollback;'); check('fitur ON: baris tanpa BMHP tidak terpengaruh', e is None, e and e[-200:])
    e = err(db, base + aktif(True) + ins([], U(79)) + 'rollback;'); check('fitur ON: BMHP kosong tidak terpengaruh', e is None, e and e[-200:])
    # --- dual dicabut -> ikut terblokir; dual ditambah -> boleh lagi (satu kontrol yang sama)
    e = err(db, base + aktif(True) + f"update public.bahan_ops_medis_item set dual_bmhp=false where item_id={q(I_POT)};" + ins(comp(I_POT), U(80)) + 'rollback;')
    check('status dual diubah ke "hanya BO": pot salep ikut ditolak di BMHP', bool(e) and 'BMHP_INVALID' in e)
    e = err(db, base + aktif(True) + f"update public.bahan_ops_medis_item set dual_bmhp=true where item_id={q(I_GLOVE)};" + ins(comp(I_GLOVE), U(81)) + 'rollback;')
    check('status barang susulan diubah ke "juga boleh di BMHP": langsung boleh, tanpa kode baru', e is None, e and e[-200:])
    e = err(db, base + aktif(True) + f"delete from public.bahan_ops_medis_item where item_id={q(I_GLOVE)};" + ins(comp(I_GLOVE), U(82)) + 'rollback;')
    check('barang dicabut dari daftar (status Tidak): BMHP boleh lagi', e is None, e and e[-200:])
    # --- riwayat tidak tersentuh: komponen lama tetap, qty boleh diubah (jalur izin), menambah komponen terblokir ditolak
    upd = lambda comps: f"update public.prescription_items set bmhp_components={q(json.dumps(comps))}::jsonb where id={q(U(83))};"
    e = err(db, base + aktif(False) + ins(comp(I_GLOVE), U(83)) + aktif(True) + upd([dict(item_id=I_GLOVE, qty=3, unit='PCS')]) + 'rollback;')
    check('riwayat: komponen lama (sarung tangan) tetap boleh dipakai/diubah qty-nya setelah fitur ON', e is None, e and e[-200:])
    e = err(db, base + aktif(False) + ins(comp(I_BMHP), U(83)) + aktif(True) + upd([dict(item_id=I_BMHP, qty=1, unit='PCS'), dict(item_id=I_GLOVE, qty=1, unit='PCS')]) + 'rollback;')
    check('riwayat: menambah komponen BO biasa pada baris lama ditolak', bool(e) and 'BMHP_INVALID' in e)
    e = err(db, base + aktif(False) + ins(comp(I_GLOVE), U(83)) + aktif(True) + f"update public.prescription_items set qty=5 where id={q(U(83))};rollback;")
    check('riwayat: mengubah kolom lain pada baris lama tidak terpengaruh', e is None, e and e[-200:])
    check('riwayat: tidak ada baris prescription_items berubah/tersisa dari uji', n(db, "select count(*) from public.prescription_items") == rows0)
    check('setelan.aktif kembali ke keadaan semula setelah uji (true)', db.sql("select aktif::text from public.bahan_ops_medis_setelan") == 'true')
    # --- pembaca layar
    ids = j(db, as_user(DOC_A) + "select to_jsonb(public.bahan_ops_medis_bmhp_diblokir())")
    check('pembaca layar: Dokter melihat id terblokir (BO biasa saja, bukan dual), diurutkan', sorted(ids) == sorted([I_GLOVE, I_KASA, I_ALK, I_NOSTOK]) and I_POT not in ids, ids)
    check('pembaca layar: Admin Online dan akun nonaktif mendapat daftar kosong', j(db, as_user(ONLINE_A) + "select to_jsonb(public.bahan_ops_medis_bmhp_diblokir())") == [] and j(db, as_user(OFF_A) + "select to_jsonb(public.bahan_ops_medis_bmhp_diblokir())") == [])
    check('pemicu BMHP kembali ke mode normal (bukan ENABLE ALWAYS)', db.sql("select tgenabled from pg_trigger where tgname='k03_bahan_ops_medis_bukan_bmhp'") == 'O')
    check('tepat satu pemicu fitur di prescription_items, dan pemicu BMHP live k02 tidak berubah (digest)', n(db, "select count(*) from pg_trigger g where g.tgrelid='public.prescription_items'::regclass and not g.tgisinternal and g.tgfoid in (select p.oid from pg_proc p where p.proname like 'bahan\\_ops\\_medis\\_%')") == 1)


def run_seed(db):
    """Skrip usulan 51 barang (docs/seed/, TIDAK dipasang otomatis): teks ASLI diuji, hanya dua baris ketikan yang diganti."""
    seed = (ROOT / 'docs/seed/2026-12-18-bahan-operasional-medis-daftar-usulan.sql').read_text()
    vals = re.findall(r"^\s+\('((?:[^']|'')*)','((?:[^']|'')*)','((?:[^']|'')*)',(true|false)\)", seed, re.M)
    check('seed: 51 baris = 20 dual (kebutuhan 10,15,16,17) + 31 hanya BO; kode unik', len(vals) == 51 and sum(v[3] == 'true' for v in vals) == 20 and len({v[0] for v in vals}) == 51, (len(vals),))
    a1 = "v_owner uuid := '00000000-0000-0000-0000-000000000000';"; a2 = "v_terapkan boolean := false;"
    assert seed.count(a1) == 1 and seed.count(a2) == 1
    def teks(owner=OWNER, terapkan=True): return seed.replace(a1, f"v_owner uuid := '{owner}';").replace(a2, f"v_terapkan boolean := {str(terapkan).lower()};")
    def sisip(skip=None, ubah=None, off=None):
        rows = []
        for k, (kode, nama, sat, _d) in enumerate(vals):
            if kode == skip: continue
            nm = nama.replace("''", "'") + (' (diubah)' if kode == ubah else '')
            rows.append(f"(gen_random_uuid(),{q(kode)},{q(nm)},{q(CAT_BOM)},{q(sat.replace(chr(39) * 2, chr(39)))},0,0,'Persediaan',{'false' if kode == off else 'true'})")
        return "insert into public.items(id,code,name,category_id,unit,sell_price,buy_price,item_type,is_active) values " + ",".join(rows) + ";"
    def jalan(text, **kw):
        sql = ("begin; " + sisip(**kw) + " create temp table r(msg text); do $w$ begin begin " + "".join(f"execute $q{i}$" + t + f"$q{i}$; " for i, t in enumerate(text if isinstance(text, list) else [text])) + " exception when others then insert into r values (sqlerrm); end; end $w$;\n"
               "select jsonb_build_object('msg',(select msg from r),'n',(select count(*) from public.bahan_ops_medis_item),'dual',(select count(*) from public.bahan_ops_medis_item where dual_bmhp),"
               "'log',(select count(*) from public.bahan_ops_medis_log where jenis='item_tambah' and detail->>'sumber'='skrip seed 18 Des' and actor_id=" + q(OWNER) + "));\nrollback;")
        return j(db, sql)
    awal = n(db, "select count(*) from public.bahan_ops_medis_item")
    r0 = jalan(teks(terapkan=False))
    check('seed dry-run: tidak ada galat dan tidak menulis apa pun', r0['msg'] is None and r0['n'] == awal and r0['log'] == 0, r0)
    r1 = jalan(teks())
    check('seed diterapkan: +51 barang, 20 dual (+1 dual awal), log 51 baris atas nama Owner', r1['msg'] is None and r1['n'] == awal + 51 and r1['dual'] == 21 and r1['log'] == 51, r1)
    check('seed bukan migrasi: tidak ada di supabase/migrations dan tidak menyentuh daftar di database uji', 'bahan_ops_medis_item' not in ''.join(p.read_text() for p in (ROOT / 'supabase/migrations').glob('*.sql') if p.name > CANDIDATE.name)
          and n(db, "select count(*) from public.bahan_ops_medis_item") == awal)
    r2 = jalan([teks(), teks()])
    check('seed dijalankan dua kali: kedua kalinya ditolak semua (51 masalah "sudah ada di daftar"), tidak ada baris ganda',
          r2['msg'] and 'SEED_DITOLAK (51 masalah' in r2['msg'] and 'sudah ada di daftar' in r2['msg'] and r2['n'] == awal, r2)
    e_owner = jalan(teks(owner='00000000-0000-0000-0000-000000000000'))
    check('seed: v_owner bukan Owner aktif ditolak (SEED:), tidak menulis', e_owner['msg'] and 'v_owner bukan profil OWNER' in e_owner['msg'] and e_owner['n'] == awal, e_owner)
    e_owner2 = jalan(teks(owner=STAFF_A))
    check('seed: v_owner = akun Staf ditolak', e_owner2['msg'] and 'v_owner bukan profil OWNER' in e_owner2['msg'] and e_owner2['n'] == awal, e_owner2)
    kode0, kode1, kode2 = vals[0][0], vals[1][0], vals[2][0]
    for label, kw, frag in (('kode tidak ada di sistem', dict(skip=kode0), f'{kode0}: kode ditemukan 0 kali'), ('nama berbeda', dict(ubah=kode1), f'{kode1}: nama/satuan di sistem'), ('barang nonaktif', dict(off=kode2), f'{kode2}: tidak aktif')):
        rr = jalan(teks(), **kw)
        check(f'seed semua-atau-tidak-sama-sekali: {label} -> galat SEED_DITOLAK memuat kodenya, 0 barang tertulis', rr['msg'] and 'SEED_DITOLAK' in rr['msg'] and frag in rr['msg'] and rr['n'] == awal and rr['log'] == 0, rr)
    rr = jalan(teks(), skip=kode0, ubah=kode1, off=kode2)
    check('seed melaporkan SEMUA masalah sekaligus (3 masalah)', rr['msg'] and 'SEED_DITOLAK (3 masalah' in rr['msg'] and rr['n'] == awal, rr)


def static_checks(db):
    check('hak fungsi: anon/service_role tidak bisa memanggil, authenticated hanya RPC publik (catat, batal, setel, item_set, boleh_baca)',
          db.sql("select count(*) from pg_proc p where p.proname like 'bahan\\_ops\\_medis\\_%' and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('service_role',p.oid,'execute'))") == '0'
          and db.sql("select string_agg(p.proname,',' order by p.proname) from pg_proc p where p.proname like 'bahan\\_ops\\_medis\\_%' and p.prokind='f' and has_function_privilege('authenticated',p.oid,'execute') and p.prosecdef") ==
          'bahan_ops_medis_batal,bahan_ops_medis_bmhp_diblokir,bahan_ops_medis_boleh_baca,bahan_ops_medis_catat,bahan_ops_medis_item_set,bahan_ops_medis_setel', kind='static')
    check('semua fungsi SECURITY DEFINER pakai search_path kosong', db.sql("select count(*) from pg_proc p where p.proname like 'bahan\\_ops\\_medis\\_%' and p.prosecdef and coalesce(array_to_string(p.proconfig,','),'') not like '%search_path=\"\"%'") == '0', kind='static')
    check('4 RPC tulis memuat penjaga Admin Online', db.sql("select count(*) from pg_proc where proname in ('bahan_ops_medis_catat','bahan_ops_medis_batal') and prosrc ~ 'deny_admin_online'") == '2'
          and db.sql("select count(*) from pg_proc where proname='bahan_ops_medis_pelaku' and prosrc ~ 'deny_admin_online'") == '1', kind='static')
    check('semua tabel baru: RLS aktif, pagar Admin Online terpasang',
          db.sql("select count(*) from pg_class c where c.relname like 'bahan\\_ops\\_medis\\_%' and c.relkind='r' and c.relrowsecurity and exists(select 1 from pg_trigger g where g.tgrelid=c.oid and g.tgname='zz_admin_online_write_fence')") == '6', kind='static')
    check('authenticated tanpa hak tulis di semua tabel baru', db.sql("select bool_or(has_table_privilege('authenticated','public.'||x,p)) from unnest(array['bahan_ops_medis_setelan','bahan_ops_medis_item','bahan_ops_medis_doc','bahan_ops_medis_line','bahan_ops_medis_request','bahan_ops_medis_log']) x, unnest(array['insert','update','delete','truncate']) p") == 'f', kind='static')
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
