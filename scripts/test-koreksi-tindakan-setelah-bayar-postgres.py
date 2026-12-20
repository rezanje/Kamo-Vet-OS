#!/usr/bin/env python3
"""'Koreksi tindakan setelah bayar' (klinik rawat jalan): satu aksi atomik untuk mengganti/membuang baris tagihan yang SUDAH dibayar
(migrasi 20261226800000_koreksi_tindakan_setelah_bayar.sql). Native full schema, fixtures fiktif, klaster lokal, tanpa jaringan.

  flock /opt/data/kamo-heavy-test.lock python3 -I scripts/test-koreksi-tindakan-setelah-bayar-postgres.py --pg-bin DIR --json out.json
  --baseline    rantai TANPA kandidat: semua kasus fitur baru harus FAIL (RED)
  --mutations   rantai tanpa kandidat sekali, lalu tiap mutan kandidat di database klon; semua harus mati
  --attach DIR  dev saja: klaster berjalan dengan database tpl_base (rantai tanpa kandidat)
"""
import argparse, importlib.util, json, os, sys, time
from decimal import Decimal
from pathlib import Path
sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]; sys.path.insert(0, str(ROOT / 'scripts'))
spec = importlib.util.spec_from_file_location('bk_batal', ROOT / 'scripts/test-batalkan-penerimaan-klinik-postgres.py'); assert spec and spec.loader
bk = importlib.util.module_from_spec(spec); spec.loader.exec_module(bk)
okr, x, r, q, j, c = bk.okr, bk.x, bk.r, bk.q, bk.j, bk.c
CANDIDATE = '20261226800000_koreksi_tindakan_setelah_bayar.sql'
MIG = ROOT / 'supabase/migrations'
CAND_DIR = ROOT / 'supabase/candidates'
RESULTS = []
OWNER, ADMIN, FINANCE, STAFF = r.OWNER, r.ADMIN, r.FINANCE, r.STAFF
bk.NEXT[0] = 7000
GRANT = 'klinik.batalkan_penerimaan'
RPC, QUOTE, CTX, STATE = 'clinic_correct_paid_invoice', 'clinic_correct_paid_invoice_quote', 'clinic_paid_correction_context', 'clinic_invoice_receipt_state'
JASA_P, JASA_D, OBAT2, GRUP, JASA_N = (r.uid('e', 9300 + i) for i in range(5))   # jasa murah, jasa mahal, obat pengganti, paket, jasa komponen paket
D = Decimal


CAND_OVERRIDE = [None]   # --candidate-file: jalankan suite ini terhadap teks kandidat lain (bukti RED terhadap versi sebelum review)


def cand_path():
    if CAND_OVERRIDE[0]: return Path(CAND_OVERRIDE[0])
    return MIG / CANDIDATE if (MIG / CANDIDATE).exists() else CAND_DIR / CANDIDATE


def check(name, ok, detail):
    RESULTS.append(dict(case=name, status='PASS' if ok else 'FAIL', detail=detail)); print(RESULTS[-1]['status'], name, json.dumps(detail, default=str)[:420], flush=True)


def has(err, *words): return bool(err) and all(w in err for w in words)


def nxt(): return bk.nxt()


def catalog(h):
    h.sistem(f"""
insert into public.items (id,code,name,unit,buy_price,sell_price,item_type,is_active,is_compound_material) values
 ({q(JASA_P)},'KT-JP','Jasa Pengganti Fiktif','kali',0,80000,'Jasa',true,false),
 ({q(JASA_D)},'KT-JD','Jasa Mahal Fiktif','kali',0,200000,'Jasa',true,false),
 ({q(OBAT2)},'KT-OB2','Obat Pengganti Fiktif','pcs',3000,5000,'Persediaan',true,false),
 ({q(JASA_N)},'KT-JN','Jasa Komponen Paket Fiktif','kali',0,100000,'Jasa',true,false),
 ({q(GRUP)},'KT-PKT','Paket Fiktif','paket',0,150000,'Grup',true,false);
insert into public.stock (warehouse_id,item_id,qty) values ({q(r.WH)},{q(OBAT2)},100);
insert into public.stock_layers (warehouse_id,item_id,tanggal,qty_in,qty_left,unit_cost,source) values ({q(r.WH)},{q(OBAT2)},current_date,100,100,3000,'purchase');
insert into public.item_group_components(group_item_id,component_item_id,qty,unit,factor) values
 ({q(GRUP)},{q(JASA_N)},1,'kali',1),({q(GRUP)},{q(OBAT2)},2,'pcs',1);""")


def rj(h, n, metode='QRIS', slots=(1, 2), user=OWNER): return bk.rj(h, n, metode, slots=slots, user=user)


def ii(h, F, slot):
    return h.nilai(f"select id from public.invoice_items where invoice_id={q(F['inv'])} and prescription_item_id={q(r.uid(9, F['n'] * 10 + slot))}")


def rx(h, F, slot): return r.uid(9, F['n'] * 10 + slot)


def add_jasa(item, price, qty=1): return dict(item_id=item, qty=qty, price=price, unit='kali')


def add_pkg(price_jasa=140000, price_obat=5000, qty=1):
    """paket Grup = baris isinya (jasa 1 + obat 2 per paket) membawa asal paket; jumlah harga paket = price_jasa*qty + 2*price_obat*qty"""
    return [dict(item_id=JASA_N, qty=qty, price=price_jasa, unit='kali', package_item_id=GRUP, package_qty=qty),
            dict(item_id=OBAT2, qty=2 * qty, price=price_obat, unit='pcs', package_item_id=GRUP, package_qty=qty)]


def corr_sql(inv, rm, add, key, reason='Salah tindakan, diganti sesuai pemeriksaan dokter'):
    return f"select public.{RPC}({q(inv)},{j(rm)},{j(add)},{q(reason)},{q(key)});"


def corr(h, inv, rm, add, key, user=OWNER, reason='Salah tindakan, diganti sesuai pemeriksaan dokter'):
    try: return None, json.loads(h.nilai(corr_sql(inv, rm, add, key, reason), user))
    except RuntimeError as e: return str(e), None


def quote(h, inv, rm, add, user=OWNER):
    try: return None, json.loads(h.nilai(f"select public.{QUOTE}({q(inv)},{j(rm)},{j(add)});", user))
    except RuntimeError as e: return str(e), None


def acct(h, refs, code):
    return D(h.nilai("select coalesce(sum(l.debit-l.credit),0) from public.journal_lines l join public.journal_entries e on e.id=l.entry_id join public.coa_accounts a on a.id=l.account_id "
                     f"where e.source_ref = any(array[{','.join(q(x_) for x_ in refs)}]) and a.code={q(code)} and e.source not in ('klinik-hpp','klinik-hpp-edit','klinik-hpp-void')"))


def acct_all(h, refs, code):
    return D(h.nilai("select coalesce(sum(l.debit-l.credit),0) from public.journal_lines l join public.journal_entries e on e.id=l.entry_id join public.coa_accounts a on a.id=l.account_id "
                     f"where e.source_ref = any(array[{','.join(q(x_) for x_ in refs)}]) and a.code={q(code)}"))


def adv_nos(h, inv): return [x_ for x_ in h.nilai(f"select coalesce(string_agg(a.no_uang_muka,','),'') from public.clinic_customer_advances a join public.clinic_payment_receipts rc on rc.id=a.receipt_id where rc.visit_id=(select visit_id from public.invoices where id={q(inv)})").split(',') if x_]


def lines_now(h, inv): return json.loads(h.nilai(f"select coalesce(jsonb_agg(jsonb_build_object('d',deskripsi,'q',qty,'h',harga,'item',item_id,'pkg',package_item_id,'rx',prescription_item_id,'hpp',hpp) order by created_at,id),'[]') from public.invoice_items where invoice_id={q(inv)}"))


def snapshot(h):
    """semua yang harus utuh bila koreksi ditolak"""
    out = bk.money_state(h)
    out['items'] = h.nilai("select md5(coalesce(string_agg(to_jsonb(p)::text,',' order by p.id),'')) from public.invoice_items p")
    out['stock'] = h.nilai("select md5(coalesce(string_agg(to_jsonb(p)::text,',' order by p.warehouse_id,p.item_id),'')) from public.stock p")
    out['layers'] = h.nilai("select md5(coalesce(string_agg(to_jsonb(p)::text,',' order by p.id),'')) from public.stock_layers p")
    out['moves'] = h.angka("select count(*) from public.stock_moves")
    out['rx'] = h.nilai("select md5(coalesce(string_agg(to_jsonb(p)::text,',' order by p.id),'')) from public.prescription_items p")
    out['aud'] = h.angka("select count(*) from clinic_private.paid_invoice_corrections") if h.angka("select count(*) from pg_class where oid='clinic_private.paid_invoice_corrections'::regclass") else -1
    return out


def stock(h, item): return D(h.nilai(f"select coalesce(sum(qty),0) from public.stock where item_id={q(item)}"))


def layers_left(h, item): return D(h.nilai(f"select coalesce(sum(qty_left),0) from public.stock_layers where item_id={q(item)}"))


def hpp_net(h, no):
    return D(h.nilai("select coalesce(sum(l.debit-l.credit),0) from public.journal_lines l join public.journal_entries e on e.id=l.entry_id join public.coa_accounts a on a.id=l.account_id "
                     f"where e.source_ref={q(no)} and a.code='600001' and e.source in ('klinik-hpp','klinik-hpp-edit')"))


# ---------------------------------------------------------------- sections
def sec_pre(h):
    objs = dict(
        fungsi=h.angka("select count(*) from pg_proc where proname in ('clinic_correct_paid_invoice','clinic_correct_paid_invoice_quote','clinic_paid_correction_context','clinic_invoice_receipt_state')"),
        tabel=h.angka("select count(*) from pg_class where oid::regclass::text='clinic_private.paid_invoice_corrections'"),
        patch=h.angka("select count(*) from pg_proc where proname='clinic_edit_invoice_core' and prosrc like '%koreksi_tarik_resep%'"))
    check('prasyarat: 4 RPC publik, tabel jejak, dan patch clinic_edit_invoice_core terpasang', objs == dict(fungsi=4, tabel=1, patch=1), objs)


def sec_swap(h):
    """Tukar jasa (lebih murah -> uang muka; lebih mahal -> piutang), nomor tagihan sama, rekam medis ikut."""
    for label, price, kind in (('lebih murah', 80000, 'murah'), ('lebih mahal', 200000, 'mahal')):
        F = rj(h, nxt(), 'QRIS', slots=(1, 2)); no = F['no']; old_total = F['total']      # 100.000 + 120.000
        item = JASA_P if kind == 'murah' else JASA_D
        before_inv = h.angka("select count(*) from public.invoices")
        err, res = corr(h, F['inv'], [dict(invoice_item_id=ii(h, F, 2))], [add_jasa(item, price)], f"k-{F['n']}")
        new_total = 100000 + price; refs = [no] + adv_nos(h, F['inv'])
        row = bk.inv_row(h, F['inv']); ls = lines_now(h, F['inv'])
        check(f'tukar jasa {label}: berhasil; tagihan SAMA (nomor sama), tidak ada tagihan kedua, total baru {new_total}',
              err is None and row['invoice_no'] == no and h.angka("select count(*) from public.invoices") == before_inv and D(row['total']) == new_total and row['voided_at'] is None,
              dict(err=(err or '')[:300], total=row['total']))
        check(f'tukar jasa {label}: baris tagihan = yang BARU saja (jasa lama hilang, pengganti ada), nilai pas',
              sorted(l_['d'] for l_ in ls) == sorted(['Jasa Rawat Inap Fiktif', 'Jasa Pengganti Fiktif' if kind == 'murah' else 'Jasa Mahal Fiktif']) and sum(l_['q'] * D(l_['h']) for l_ in ls) == new_total, dict(ls=ls))
        old_rx = json.loads(h.nilai(f"select to_jsonb(p) from public.prescription_items p where id={q(rx(h, F, 2))}"))
        new_rx = h.angka(f"select count(*) from public.prescription_items p join public.invoice_items i on i.prescription_item_id=p.id where i.invoice_id={q(F['inv'])} and p.item_id={q(item)} and p.billing_withdrawn_at is null")
        check(f'tukar jasa {label}: rekam medis ikut: baris lama DITARIK dari penagihan (jejak pelaku+alasan), baris pengganti tertaut ke tagihan',
              old_rx['billing_withdrawn_at'] is not None and old_rx['billing_withdrawn_by'] == OWNER and 'Koreksi' in (old_rx['billing_withdrawal_reason'] or '') and new_rx == 1, dict(old=old_rx.get('billing_withdrawn_at'), new=new_rx))
        bank = sum(acct(h, refs, '120002') for _ in [0]); rev = acct(h, [no], '510002'); piu = acct(h, [no], '150001'); adv = acct(h, refs, '314001')
        advamt = max(0, old_total - new_total)
        check(f'tukar jasa {label}: pembukuan: bank = uang diterima {old_total}, pendapatan = {new_total}, piutang = {max(0, new_total - old_total)}, uang muka = {advamt}, neraca saldo 0',
              bank == old_total and rev == -new_total and piu == max(0, new_total - old_total) and adv == -advamt and bk.tb(h) == 0,
              dict(bank=str(bank), rev=str(rev), piu=str(piu), adv=str(adv)))
        if kind == 'murah':
            check('tukar jasa lebih murah: kelebihan = UANG MUKA pasien (jalur yang ada), tagihan Lunas, kunjungan Selesai, hasil mencatatnya',
                  advamt == 40000 and row['paid_status'] == 'Lunas' and res['advance'] and D(res['advance']['amount']) == 40000 and h.nilai(f"select status from public.visits where id={q(F['v'])}") == 'Selesai'
                  and h.angka(f"select count(*) from public.clinic_customer_advances where visit_id={q(F['v'])} and amount=40000 and status='aktif'") == 1, dict(res=str(res)[:300]))
        else:
            check('tukar jasa lebih mahal: tagihan DP dengan sisa 80.000, hasil menyebut sisa, kunjungan belum Selesai; selisih diterima lewat jalur biasa -> Lunas',
                  row['paid_status'] == 'DP' and D(res['still_due']) == 80000 and h.nilai(f"select status from public.visits where id={q(F['v'])}") != 'Selesai', dict(res=str(res)[:300]))
            e2 = h.gagal(f"select public.clinic_receive_invoice_payment({q(F['inv'])},current_date,80000,'QRIS','120002','selisih koreksi',{q('sel-' + str(F['n']))});", OWNER)
            check('tukar jasa lebih mahal: terima selisih lewat clinic_receive_invoice_payment -> Lunas, bank = total baru, piutang 0, neraca 0',
                  e2 is None and bk.inv_row(h, F['inv'])['paid_status'] == 'Lunas' and acct(h, [no], '120002') == new_total and acct(h, [no], '150001') == 0 and bk.tb(h) == 0, dict(err=(e2 or '')[:200]))
        a = json.loads(h.nilai(f"select to_jsonb(a) from clinic_private.paid_invoice_corrections a where invoice_id={q(F['inv'])}"))
        check(f'tukar jasa {label}: SATU baris jejak: pelaku, peran, alasan, kunci, state A, baris dibuang+ditambah, total, uang, kwitansi, hasil',
              a['actor_id'] == OWNER and a['actor_role'] == 'OWNER' and a['state'] == 'A' and a['request_key'] == f"k-{F['n']}" and D(a['total_before']) == old_total and D(a['total_after']) == new_total
              and D(a['received']) == old_total and len(a['removed_lines']) == 1 and len(a['added_lines']) == 1 and a['receipt_id'] and a['cancellation_id'] and a['reason'].startswith('Salah tindakan'),
              dict(keys=sorted(a)[:5]))


def sec_obat(h):
    """Tukar obat: stok, FIFO, HPP, jurnal HPP seimbang; stok obat lama kembali."""
    F = rj(h, nxt(), 'Tunai', slots=(1, 3)); no = F['no']            # jasa 100.000 + obat 2 x 25.000 (HPP 4.000)
    s_old, s_new, l_old, l_new = stock(h, r.ITEM), stock(h, OBAT2), layers_left(h, r.ITEM), layers_left(h, OBAT2)
    hpp0 = hpp_net(h, no)
    err, res = corr(h, F['inv'], [dict(invoice_item_id=ii(h, F, 3))], [dict(item_id=OBAT2, qty=3, price=20000, unit='pcs')], f"k-{F['n']}")
    ls = lines_now(h, F['inv']); new = [l_ for l_ in ls if l_['item'] == OBAT2]
    check('tukar obat (Tunai): berhasil; stok obat lama kembali +2, obat baru -3 (kartu stok + lapisan FIFO), HPP baris baru = 3 x 3.000',
          err is None and stock(h, r.ITEM) == s_old + 2 and stock(h, OBAT2) == s_new - 3 and layers_left(h, r.ITEM) == l_old + 2 and layers_left(h, OBAT2) == l_new - 3
          and len(new) == 1 and D(new[0]['hpp']) == 9000, dict(err=(err or '')[:300], hpp=[l_['hpp'] for l_ in ls]))
    check('tukar obat: jurnal HPP bersih = HPP baris sekarang (9.000), neraca saldo 0; kas Tunai = uang diterima 150.000, total baru 160.000 -> sisa 10.000',
          hpp_net(h, no) == 9000 and bk.tb(h) == 0 and acct(h, [no], '110003') == 150000 and err is None and D(res['still_due']) == 10000, dict(hpp0=str(hpp0), hpp=str(hpp_net(h, no)), res=str(res)[:200]))
    moves = json.loads(h.nilai(f"select coalesce(jsonb_agg(jsonb_build_object('s',source,'i',item_id,'q',qty) order by created_at,id),'[]') from public.stock_moves where source_ref={q(no)}"))
    check('tukar obat: kartu stok memuat pengembalian obat lama (+2) dan pengeluaran obat baru (-3) atas nomor tagihan yang sama',
          any(m_['i'] == r.ITEM and D(str(m_['q'])) == 2 for m_ in moves) and any(m_['i'] == OBAT2 and D(str(m_['q'])) == -3 for m_ in moves), dict(moves=moves[-4:]))
    # shift: Tunai dicatat ulang dalam shift pelaku: kas shift bersih tidak berubah (batal -150k, terima +150k)
    pay = D(h.nilai(f"select coalesce(sum(amount),0) from public.invoice_payments where invoice_id={q(F['inv'])}"))
    check('tukar obat (Tunai): uang diterima tercatat ulang 150.000 pada tagihan yang sama (baris pembayaran bersih 150.000)', pay == 150000, dict(pay=str(pay)))


def sec_paket(h):
    """Ganti baris dengan PAKET (Grup): isi paket membawa asal paket; harga paket pas; stok isi keluar; paket tidak lengkap ditolak."""
    F = rj(h, nxt(), 'QRIS', slots=(1, 2)); no = F['no']
    s0 = stock(h, OBAT2)
    pk = add_pkg(140000, 5000, 1)             # 140.000 + 2 x 5.000 = 150.000
    snap = snapshot(h)
    e1, _ = corr(h, F['inv'], [dict(invoice_item_id=ii(h, F, 2))], [pk[0]], f"kp-bad-{F['n']}")
    check('paket tidak lengkap (isi obat tidak ada) -> PACKAGE_INCOMPLETE, tidak ada yang berubah', has(e1, 'PACKAGE_INCOMPLETE') and snapshot(h) == snap, dict(err=(e1 or '')[:200]))
    bad = [dict(pk[0]), dict(pk[1], qty=3)]
    e2, _ = corr(h, F['inv'], [dict(invoice_item_id=ii(h, F, 2))], bad, f"kp-bad2-{F['n']}")
    check('paket jumlah isi tidak sesuai resep (obat 3, resep 2) -> PACKAGE_INCOMPLETE, tidak ada yang berubah', has(e2, 'PACKAGE_INCOMPLETE') and snapshot(h) == snap, dict(err=(e2 or '')[:200]))
    e3, _ = corr(h, F['inv'], [dict(invoice_item_id=ii(h, F, 2))], [dict(pk[0], package_item_id=JASA_P), pk[1]], f"kp-bad3-{F['n']}")
    check('asal paket bukan paket (Grup) aktif -> ditolak, tidak ada yang berubah', e3 is not None and snapshot(h) == snap, dict(err=(e3 or '')[:200]))
    err, res = corr(h, F['inv'], [dict(invoice_item_id=ii(h, F, 2))], pk, f"kp-{F['n']}")
    ls = lines_now(h, F['inv'])
    tagged = [l_ for l_ in ls if l_['pkg'] == GRUP]
    check('ganti dengan PAKET (Grup): berhasil di tagihan yang sama; dua baris isi membawa asal paket; total = 100.000 + 150.000 = 250.000 (sisa 30.000 karena uang 220.000)',
          err is None and len(tagged) == 2 and D(bk.inv_row(h, F['inv'])['total']) == 250000 and D(res['still_due']) == 30000, dict(err=(err or '')[:300], n=len(tagged)))
    check('paket: stok isi keluar (obat -2), HPP baris obat 6.000, pendapatan = total baru, neraca saldo 0',
          stock(h, OBAT2) == s0 - 2 and any(D(l_['hpp'] or 0) == 6000 for l_ in tagged) and acct(h, [no], '510002') == -250000 and bk.tb(h) == 0, dict(stock=str(stock(h, OBAT2)), s0=str(s0)))
    pkg_rx = h.angka(f"select count(*) from public.prescription_items p join public.invoice_items i on i.prescription_item_id=p.id where i.invoice_id={q(F['inv'])} and i.package_item_id={q(GRUP)}")
    check('paket: tiap baris isi tertaut ke baris rekam medis baru (resep susulan), tidak ada baris tagihan tanpa rekam medis', pkg_rx == 2, dict(rx=pkg_rx))


def sec_keadaan_b(h):
    """Kasus Marco: penerimaan SUDAH dibatalkan lebih dulu, tagihan diedit sehingga baris FeLV hilang dari tagihan tetapi masih di rekam medis."""
    F = rj(h, nxt(), 'QRIS', slots=(1, 2)); no = F['no']; total = F['total']
    st0 = json.loads(h.nilai(f"select public.{STATE}({q(F['inv'])});", OWNER))
    check('keadaan tagihan Lunas: banner TIDAK muncul (cancelled_unpaid=false), pemilik boleh koreksi', st0['cancelled_unpaid'] is False and st0['can_correct'] is True, st0)
    err, _ = bk.do_cancel(h, F['inv'], f"c-{F['n']}", OWNER, 'Salah item')
    st1 = json.loads(h.nilai(f"select public.{STATE}({q(F['inv'])});", STAFF))
    check('sesudah Batalkan penerimaan: banner muncul untuk SEMUA peran (STAFF): cancelled_unpaid=true, jumlah dibatalkan = 220.000, STAFF tidak boleh koreksi',
          err is None and st1['cancelled_unpaid'] is True and D(str(st1['cancelled_amount'])) == total and st1['can_correct'] is False and st1['refuse'] is None, st1)
    e1 = h.gagal(bk.r.koreksi_sql(h, F['inv'], f"e-{F['n']}", r.baris(F['n'], 1)), OWNER)
    ls = lines_now(h, F['inv']); w = h.nilai(f"select billing_withdrawn_at is not null from public.prescription_items where id={q(rx(h, F, 2))}")
    check('Edit tagihan biasa membuang baris jasa: BARIS REKAM MEDIS IKUT DITARIK (tidak lagi bayangan), bukan tertinggal tanpa jejak',
          e1 is None and len(ls) == 1 and w == 't', dict(err=(e1 or '')[:200], w=w))
    # keadaan B ditambah baris yatim: pasang ulang baris resep yang belum ditarik untuk meniru kondisi sebelum patch (FeLV tertinggal)
    h.sistem(f"alter table public.prescription_items disable trigger user; update public.prescription_items set billing_withdrawn_at=null,billing_withdrawn_by=null,billing_withdrawal_reason=null where id={q(rx(h, F, 2))}; alter table public.prescription_items enable trigger user;")
    ctx = json.loads(h.nilai(f"select public.{CTX}({q(F['inv'])});", OWNER))
    orphans = [rr for rr in ctx['record_rows'] if not rr['on_invoice'] and not rr['withdrawn'] and rr['id'] == rx(h, F, 2)]
    check('konteks (sisi-ke-sisi): keadaan B, uang diterima 220.000 metode QRIS, baris tagihan = 1, baris rekam medis yatim (tidak di tagihan, belum ditarik) = 1',
          ctx['state'] == 'B' and D(str(ctx['received'])) == total and ctx['parts'] == [dict(method='QRIS', amount=220000)] and len(ctx['invoice_lines']) == 1 and len(orphans) == 1, dict(state=ctx['state'], parts=ctx['parts'], n=len(orphans)))
    before_inv = h.angka("select count(*) from public.invoices")
    err2, res = corr(h, F['inv'], [dict(prescription_item_id=rx(h, F, 2))], [add_jasa(JASA_P, 80000)], f"kb-{F['n']}")
    row = bk.inv_row(h, F['inv']); adv = adv_nos(h, F['inv'])
    check('keadaan B: koreksi memulihkan uang yang SUDAH diterima: tagihan sama, baris yatim DITARIK, pengganti ada, total 180.000, Lunas, uang muka 40.000, tidak ada tagihan kedua',
          err2 is None and res['state'] == 'B' and row['paid_status'] == 'Lunas' and D(row['total']) == 180000 and h.angka("select count(*) from public.invoices") == before_inv
          and h.nilai(f"select billing_withdrawn_at is not null from public.prescription_items where id={q(rx(h, F, 2))}") == 't' and len(adv) == 1 and D(res['advance']['amount']) == 40000, dict(err=(err2 or '')[:300], res=str(res)[:200]))
    check('keadaan B: pembukuan: bank bersih 220.000 (180.000 tagihan + 40.000 uang muka), pendapatan 180.000, piutang 0, neraca 0',
          acct(h, [no] + adv, '120002') == 220000 and acct(h, [no], '510002') == -180000 and acct(h, [no], '150001') == 0 and bk.tb(h) == 0, dict(bank=str(acct(h, [no] + adv, '120002'))))
    st2 = json.loads(h.nilai(f"select public.{STATE}({q(F['inv'])});", STAFF))
    check('sesudah koreksi: banner hilang (tagihan Lunas lagi)', st2['cancelled_unpaid'] is False, st2)
    # tagihan yang sudah ditagih ulang (ada uang baru) tidak dihitung keadaan B
    G = rj(h, nxt(), 'QRIS', slots=(1, 2)); bk.do_cancel(h, G['inv'], f"c-{G['n']}", OWNER, 'Salah item')
    h.sql(r.bayar_sql(G['v'], f"re-{G['n']}", [{'method': 'QRIS', 'amount': 50000}], G['inv']), OWNER)
    st3 = json.loads(h.nilai(f"select public.{STATE}({q(G['inv'])});", OWNER))
    e3, _ = corr(h, G['inv'], [dict(invoice_item_id=ii(h, G, 2))], [add_jasa(JASA_P, 80000)], f"kb2-{G['n']}")
    check('ditagih ulang sebagian (uang baru 50.000 tercatat): bukan keadaan B lagi; koreksi dikerjakan dari keadaan A atas uang yang tercatat sekarang (bukan menebak yang lama)',
          st3['state'] == 'A' and (e3 is None or has(e3, 'KOREKSI_')), dict(st=st3['state'], err=(e3 or '')[:200]))

    # jejak pembatalan yang jumlahnya tidak cocok dengan rincian: tidak ditebak (JEJAK_TIDAK_COCOK), tanpa efek
    J = rj(h, nxt(), 'QRIS', slots=(1, 2)); bk.do_cancel(h, J['inv'], f"c-{J['n']}", OWNER, 'Salah item')
    h.sistem(f"alter table public.clinic_receipt_cancellations disable trigger user; update public.clinic_receipt_cancellations set total_amount = total_amount - 1000 where invoice_id={q(J['inv'])}; alter table public.clinic_receipt_cancellations enable trigger user;")
    snapj = snapshot(h)
    ej, _ = corr(h, J['inv'], [dict(invoice_item_id=ii(h, J, 2))], [add_jasa(JASA_P, 80000)], f"jejak-{J['n']}")
    check('keadaan B dengan jejak yang jumlahnya tidak cocok dengan rinciannya: ditolak KOREKSI_JEJAK_TIDAK_COCOK (tidak menebak uang), tidak ada yang berubah',
          has(ej, 'KOREKSI_JEJAK_TIDAK_COCOK') and snapshot(h) == snapj, dict(err=(ej or '')[:200]))


def sec_ulang(h):
    """Idempotensi: ulang kunci sama = hasil sama, satu efek; kunci sama payload beda = konflik."""
    F = rj(h, nxt(), 'QRIS', slots=(1, 2)); key = f"idem-{F['n']}"
    rm, ad = [dict(invoice_item_id=ii(h, F, 2))], [add_jasa(JASA_P, 80000)]
    e1, r1 = corr(h, F['inv'], rm, ad, key)
    s1 = snapshot(h)
    e2, r2 = corr(h, F['inv'], rm, ad, key)
    s2 = snapshot(h)
    check('ulang kunci sama (kirim ulang): hasil sama + replayed=true, TIDAK ada efek baru (jurnal, pembayaran, stok, jejak, uang muka tetap sama)',
          e1 is None and e2 is None and r2.get('replayed') is True and r2['audit_id'] == r1['audit_id'] and s1 == s2, dict(e2=(e2 or '')[:200]))
    e3, _ = corr(h, F['inv'], rm, [add_jasa(JASA_D, 200000)], key)
    check('kunci sama, isi koreksi BEDA -> IDEMPOTENCY_CONFLICT, tidak ada efek', has(e3, 'IDEMPOTENCY_CONFLICT') and snapshot(h) == s2, dict(err=(e3 or '')[:200]))
    e4, _ = corr(h, F['inv'], rm, ad, key, user=ADMIN)
    check('kunci sama dipakai peran lain (ADMIN tanpa izin) -> ditolak; tidak ada efek', e4 is not None and snapshot(h) == s2, dict(err=(e4 or '')[:200]))
    n = h.angka(f"select count(*) from clinic_private.paid_invoice_corrections where invoice_id={q(F['inv'])}")
    check('tepat satu baris jejak untuk tagihan ini setelah tiga percobaan', n == 1, dict(n=n))


def sec_tolak(h):
    """Penolakan: periode terkunci, tanpa shift, peran, cabang, keadaan tagihan; selalu tanpa efek."""
    F = rj(h, nxt(), 'QRIS', slots=(1, 2)); rm, ad = [dict(invoice_item_id=ii(h, F, 2))], [add_jasa(JASA_P, 80000)]
    snap = snapshot(h)
    # periode terkunci
    h.sistem("update public.accounting_locks set closed_until=current_date + 1 where id;")
    e, _ = corr(h, F['inv'], rm, ad, f"lock-{F['n']}")
    h.sistem("update public.accounting_locks set closed_until=null where id;")
    check('periode akuntansi terkunci (sampai hari ini): ditolak PERIOD_LOCKED, tidak ada yang berubah', has(e, 'PERIOD_LOCKED') and 'PERIODE_TERKUNCI' not in e and snapshot(h) == snap, dict(err=(e or '')[:200]))
    # tanpa shift terbuka
    bk.set_shift(h, OWNER, 'closed')
    e, _ = corr(h, F['inv'], rm, ad, f"shift-{F['n']}")
    bk.set_shift(h, OWNER, 'open')
    check('Owner tanpa shift klinik terbuka: ditolak SHIFT_BELUM_DIBUKA dengan pesan jelas, tidak ada yang berubah', has(e, 'SHIFT_BELUM_DIBUKA') and snapshot(h) == snap, dict(err=(e or '')[:200]))
    # peran
    for role, user in (('ADMIN', ADMIN), ('FINANCE', FINANCE), ('STAFF', STAFF), ('DOCTOR', r.DOCTOR)):
        e, _ = corr(h, F['inv'], rm, ad, f"role-{role}-{F['n']}", user=user)
        check(f'peran {role} tanpa izin: ditolak ACCESS_DENIED (pesan koreksi sendiri, bukan pesan fungsi dalam), tidak ada yang berubah', has(e, 'ACCESS_DENIED', 'koreksi tindakan setelah bayar') and snapshot(h) == snap, dict(err=(e or '')[:200]))
        e2, _ = quote(h, F['inv'], rm, ad, user=user)
        e3 = h.gagal(f"select public.{CTX}({q(F['inv'])});", user)
        check(f'peran {role} tanpa izin: pratinjau dan konteks juga ditolak', has(e2, 'ACCESS_DENIED') and has(e3, 'ACCESS_DENIED'), dict(e2=(e2 or '')[:100], e3=(e3 or '')[:100]))
    # peran diberi izin tertulis
    try:
        h.sql(f"insert into role_settings_private.action_policies(role,allowed) values ('ADMIN', array[{q(GRANT)}]), ('STAFF', array['bank.refund_clinic.cancel']) on conflict (role) do update set allowed=excluded.allowed;")
        e, res = corr(h, F['inv'], rm, ad, f"role-ok-{F['n']}", user=ADMIN)
        check('ADMIN dengan izin tertulis "Batalkan penerimaan": BOLEH; jejak mencatat peran ADMIN', e is None and h.nilai(f"select actor_role from clinic_private.paid_invoice_corrections where invoice_id={q(F['inv'])}") == 'ADMIN', dict(err=(e or '')[:300]))
        G = rj(h, nxt(), 'QRIS', slots=(1, 2)); snap2 = snapshot(h)
        e2, _ = corr(h, G['inv'], [dict(invoice_item_id=ii(h, G, 2))], ad, f"role-staff-{G['n']}", user=STAFF)
        check('STAFF dengan kebijakan kustom tanpa izin ini: ditolak', has(e2, 'ACCESS_DENIED') and snapshot(h) == snap2, dict(err=(e2 or '')[:200]))
        h.sql(f"update role_settings_private.action_policies set allowed=array[{q(GRANT)}] where role='STAFF';")
        e3, _ = corr(h, G['inv'], [dict(invoice_item_id=ii(h, G, 2))], ad, f"role-staff2-{G['n']}", user=STAFF)
        check('STAFF diberi izin tertulis tetapi peran STAFF tidak termasuk daftar edit tagihan: ditolak (dua syarat harus terpenuhi)', has(e3, 'ACCESS_DENIED') and snapshot(h) == snap2, dict(err=(e3 or '')[:200]))
    finally:
        h.sql("delete from role_settings_private.action_policies where role in ('ADMIN','STAFF');")
    # cabang lain
    H2 = rj(h, nxt(), 'QRIS', slots=(1, 2)); snap3 = snapshot(h)
    try:
        h.sql(f"insert into role_settings_private.action_policies(role,allowed) values ('FINANCE', array[{q(GRANT)}]);")
        e, _ = corr(h, H2['inv'], [dict(invoice_item_id=ii(h, H2, 2))], ad, f"luar-{H2['n']}", user=r.FIN_LUAR)
        check('FINANCE cabang lain MESKI diberi izin: ditolak karena cabang (pesan koreksi), tidak ada yang berubah', has(e, 'ACCESS_DENIED', 'koreksi: tagihan') and snapshot(h) == snap3, dict(err=(e or '')[:200]))
    finally:
        h.sql("delete from role_settings_private.action_policies where role='FINANCE';")
    # keadaan tagihan
    snap4 = snapshot(h)
    U = bk.rj(h, nxt(), 'Tunai', status='Belum Lunas', slots=(1, 2))
    e, _ = corr(h, U['inv'], [dict(invoice_item_id=ii(h, U, 2))], ad, f"unpaid-{U['n']}")
    check('tagihan yang belum pernah dibayar: ditolak BELUM_DIBAYAR (arahkan ke Edit tagihan biasa)', has(e, 'BELUM_DIBAYAR'), dict(err=(e or '')[:200]))
    Dq = rj(h, nxt(), 'QRIS', slots=(1, 2)); h.sistem(f"update public.invoices set discount=1000,subtotal=subtotal where id={q(Dq['inv'])};")
    e, _ = corr(h, Dq['inv'], [dict(invoice_item_id=ii(h, Dq, 2))], ad, f"disc-{Dq['n']}")
    check('tagihan dengan diskon: ditolak KOREKSI_DISKON (tidak menebak), tidak ada efek', has(e, 'KOREKSI_DISKON'), dict(err=(e or '')[:200]))
    S = bk.ranap(h, nxt(), 'qris')
    e, _ = corr(h, S['inv'], [dict(invoice_item_id=h.nilai(f"select id from public.invoice_items where invoice_id={q(S['inv'])} limit 1"))], ad, f"ranap-{S['n']}")
    check('tagihan tahap rawat inap: ditolak KOREKSI_RAWAT_INAP (pakai Tagihan rawat inap)', has(e, 'KOREKSI_RAWAT_INAP'), dict(err=(e or '')[:200]))
    V = rj(h, nxt(), 'QRIS', slots=(1, 2)); h.sistem(f"update public.invoices set voided_at=now() where id={q(V['inv'])};")
    e, _ = corr(h, V['inv'], [dict(invoice_item_id=ii(h, V, 2))], ad, f"void-{V['n']}")
    check('tagihan yang sudah di-void: ditolak KOREKSI_TAGIHAN_BATAL', has(e, 'KOREKSI_TAGIHAN_BATAL'), dict(err=(e or '')[:200]))
    # semua baris dibuang tanpa pengganti / total nol / input salah
    W = rj(h, nxt(), 'QRIS', slots=(1, 2)); snap5 = snapshot(h)
    e1, _ = corr(h, W['inv'], [dict(invoice_item_id=ii(h, W, 1)), dict(invoice_item_id=ii(h, W, 2))], [], f"all-{W['n']}")
    e2, _ = corr(h, W['inv'], [], [], f"nol-{W['n']}")
    e3, _ = corr(h, W['inv'], [dict(invoice_item_id=ii(h, W, 2))], [add_jasa(JASA_P, 80000)], f"short-{W['n']}", reason='ab')
    e4, _ = corr(h, W['inv'], [dict(invoice_item_id=ii(h, W, 2)), dict(invoice_item_id=ii(h, W, 2))], [add_jasa(JASA_P, 80000)], f"dup-{W['n']}")
    e5, _ = corr(h, W['inv'], [dict(invoice_item_id=ii(h, W, 2))], [add_jasa(JASA_P, -5)], f"neg-{W['n']}")
    e6, _ = corr(h, W['inv'], [dict(invoice_item_id=ii(h, W, 2))], [dict(item_id=GRUP, qty=1, price=1000)], f"grup-{W['n']}")
    e7, _ = corr(h, W['inv'], [dict(invoice_item_id=r.uid(9, 1))], [add_jasa(JASA_P, 80000)], f"asing-{W['n']}")
    e8, _ = corr(h, W['inv'], [dict(invoice_item_id=ii(h, W, 1)), dict(invoice_item_id=ii(h, W, 2))], [add_jasa(JASA_P, 0)], f"nolrp-{W['n']}")
    check('semua baris diganti satu baris Rp 0 (total baru nol): ditolak dengan pesan "harus lebih dari nol", tanpa efek', has(e8, 'harus lebih dari nol') and snapshot(h) == snap5, dict(err=(e8 or '')[:200]))
    check('kosongkan semua baris / tanpa isi / alasan terlalu pendek / baris dobel / harga negatif / paket sebagai satu baris / baris milik tagihan lain: semuanya ditolak, tanpa efek',
          has(e1, 'LAST_LINE') and has(e2, 'LINE_INVALID') and has(e3, 'REASON_REQUIRED') and has(e4, 'LINE_INVALID') and has(e5, 'LINE_INVALID') and has(e6, 'LINE_INVALID') and has(e7, 'LINE_INVALID') and snapshot(h) == snap5,
          dict(e1=(e1 or '')[:60], e2=(e2 or '')[:60], e3=(e3 or '')[:60], e4=(e4 or '')[:60], e5=(e5 or '')[:60], e6=(e6 or '')[:60], e7=(e7 or '')[:60]))


def sec_pratinjau(h):
    F = rj(h, nxt(), 'QRIS', slots=(1, 2)); rm, ad = [dict(invoice_item_id=ii(h, F, 2))], [add_jasa(JASA_P, 80000)]
    snap = snapshot(h)
    e, qres = quote(h, F['inv'], rm, ad)
    check('pratinjau: mengembalikan hasil lengkap (total baru, selisih, uang muka) TANPA satu pun efek (semua tabel uang/stok/rekam medis/jejak identik)',
          e is None and D(str(qres['total_after'])) == 180000 and D(str(qres['selisih'])) == -40000 and D(str(qres['advance']['amount'])) == 40000 and snapshot(h) == snap, dict(err=(e or '')[:200], q=str(qres)[:200]))
    e2, qres2 = quote(h, F['inv'], rm, [add_jasa(JASA_P, 80000)] * 1)
    err, real = corr(h, F['inv'], rm, ad, f"pv-{F['n']}")
    check('pratinjau = hasil sebenarnya (total, uang muka, sisa sama)', err is None and D(str(real['total_after'])) == D(str(qres['total_after'])) and D(str(real['advance']['amount'])) == D(str(qres['advance']['amount'])) and real['still_due'] == qres['still_due'], dict(err=(err or '')[:200]))
    G = rj(h, nxt(), 'QRIS', slots=(1, 2)); e3, _ = quote(h, G['inv'], [dict(invoice_item_id=ii(h, G, 2))], [add_jasa(JASA_P, 80000)], user=STAFF)
    check('pratinjau oleh peran tanpa izin: ditolak', has(e3, 'ACCESS_DENIED'), dict(err=(e3 or '')[:100]))


def sec_edit_biasa(h):
    """Edit tagihan biasa (belum dibayar): baris yang dibuang menarik barisnya dari rekam medis; baris yang tetap tidak tersentuh."""
    F = bk.rj(h, nxt(), 'Tunai', status='Belum Lunas', slots=(1, 2, 4))
    e = h.gagal(r.koreksi_sql(h, F['inv'], f"eb-{F['n']}", r.baris(F['n'], 1, 4)), OWNER)
    st = {s_: h.nilai(f"select billing_withdrawn_at is not null from public.prescription_items where id={q(rx(h, F, s_))}") for s_ in (1, 2, 4)}
    check('Edit tagihan biasa membuang 1 dari 3 baris: baris rekam medis yang dibuang ditarik, dua yang tetap TIDAK', e is None and st == {1: 'f', 2: 't', 4: 'f'}, dict(err=(e or '')[:200], st=st))
    reason = h.nilai(f"select billing_withdrawal_reason from public.prescription_items where id={q(rx(h, F, 2))}")
    check('jejak penarikan memuat pelaku dan alasan koreksi', 'Koreksi tagihan' in (reason or '') and h.nilai(f"select billing_withdrawn_by from public.prescription_items where id={q(rx(h, F, 2))}") == OWNER, dict(reason=reason))
    e2 = h.gagal(r.koreksi_sql(h, F['inv'], f"eb2-{F['n']}", r.baris(F['n'], 1, 4)), OWNER)
    check('Edit yang tidak membuang baris apa pun tidak menarik apa pun (idempoten terhadap baris tetap)', e2 is None and h.nilai(f"select billing_withdrawn_at is null from public.prescription_items where id={q(rx(h, F, 1))}") == 't', dict(err=(e2 or '')[:200]))


def sec_balapan(h, db):
    def session(name, user):
        s = c.Session(db, name); s.sql(x.claims(user)); return s
    F = rj(h, nxt(), 'QRIS', slots=(1, 2)); rm, ad = [dict(invoice_item_id=ii(h, F, 2))], [add_jasa(JASA_P, 80000)]
    sql = corr_sql(F['inv'], rm, ad, f"race-{F['n']}")
    with c.Session(db, 'obs') as obs, session('a', OWNER) as a, session('b', OWNER) as b:
        a.sql('begin;' + sql); b.send(sql)
        wait = bk.blocked(obs, b); a.sql('commit;'); res = c.attempt(b, commit=False)
    check('balapan: dua permintaan IDENTIK serentak: yang kedua MENUNGGU (advisory) lalu mengembalikan hasil tersimpan; satu efek (satu jejak, satu kwitansi)',
          wait.endswith('advisory') and res['ok'] and h.angka(f"select count(*) from clinic_private.paid_invoice_corrections where invoice_id={q(F['inv'])}") == 1
          and h.angka(f"select count(*) from public.clinic_payment_receipts where visit_id={q(F['v'])} and status='aktif'") == 1 and bk.tb(h) == 0, dict(wait=wait, res=str(res)[:200]))
    G = rj(h, nxt(), 'QRIS', slots=(1, 2)); rm2 = [dict(invoice_item_id=ii(h, G, 2))]
    s1 = corr_sql(G['inv'], rm2, [add_jasa(JASA_P, 80000)], f"race1-{G['n']}"); s2 = corr_sql(G['inv'], rm2, [add_jasa(JASA_D, 200000)], f"race2-{G['n']}")
    with c.Session(db, 'obs2') as obs, session('c', OWNER) as a, session('d', OWNER) as b:
        a.sql('begin;' + s1); b.send(s2)
        wait2 = bk.blocked(obs, b); a.sql('commit;'); res2 = c.attempt(b, commit=False)
    check('balapan: dua koreksi BEDA kunci pada baris yang sama: yang kedua menunggu koordinator tagihan lalu ditolak (baris sudah dibuang); satu efek; neraca 0',
          wait2.endswith('advisory') and not res2['ok'] and 'LINE_INVALID' in res2.get('error', '') and h.angka(f"select count(*) from clinic_private.paid_invoice_corrections where invoice_id={q(G['inv'])}") == 1 and bk.tb(h) == 0, dict(wait=wait2, res=str(res2)[:200]))
    # koreksi berbarengan dengan penerimaan kasir pada kunjungan yang sama: kunci koordinator yang sama
    H3 = rj(h, nxt(), 'QRIS', slots=(1, 2))
    pay = r.bayar_sql(H3['v'], f"race-pay-{H3['n']}", [{'method': 'QRIS', 'amount': 1000}], H3['inv'])
    with c.Session(db, 'obs3') as obs, session('e', OWNER) as a, session('f', OWNER) as b:
        a.sql('begin;' + pay); b.send(corr_sql(H3['inv'], [dict(invoice_item_id=ii(h, H3, 2))], [add_jasa(JASA_P, 80000)], f"race3-{H3['n']}"))
        wait3 = bk.blocked(obs, b); a.sql('rollback;'); res3 = c.attempt(b, commit=False)
    check('balapan: koreksi menunggu penerimaan kasir yang sedang berjalan pada kunjungan sama (koordinator tagihan), lalu berhasil', wait3.endswith('advisory') and res3['ok'] and bk.tb(h) == 0, dict(wait=wait3, res=str(res3)[:200]))


def sec_static(h):
    funcs = json.loads(h.nilai("select coalesce(jsonb_agg(jsonb_build_object('f',p.proname,'sec',p.prosecdef,'cfg',p.proconfig,'priv',has_function_privilege('anon',p.oid,'execute'),'auth',has_function_privilege('authenticated',p.oid,'execute'),'svc',has_function_privilege('service_role',p.oid,'execute'),'ns',n.nspname) order by p.proname),'[]') "
                               "from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname in ('clinic_correct_paid_invoice','clinic_correct_paid_invoice_quote','clinic_paid_correction_context','clinic_invoice_receipt_state','koreksi_bayar','koreksi_bayar_prasyarat','koreksi_bayar_actor','koreksi_tarik_resep')"))
    pub = [f for f in funcs if f['ns'] == 'public']; priv = [f for f in funcs if f['ns'] == 'clinic_private']
    check('ACL: 4 RPC publik hanya authenticated (anon/service_role tidak), definer + search_path kosong; 4 fungsi privat tanpa hak app',
          len(pub) == 4 and all(f['sec'] and f['auth'] and not f['priv'] and not f['svc'] and 'search_path=""' in ' '.join(f['cfg'] or []) for f in pub) and len(priv) == 4 and all(not f['auth'] and not f['priv'] and not f['svc'] for f in priv), dict(funcs=[(f['f'], f['auth'], f['priv']) for f in funcs]))
    e1 = h.gagal("update clinic_private.paid_invoice_corrections set reason='diubah';"); e2 = h.gagal("delete from clinic_private.paid_invoice_corrections;"); e3 = h.gagal("truncate clinic_private.paid_invoice_corrections;")
    check('jejak tidak dapat diubah/dihapus/dikosongkan', all(e_ and 'tidak dapat diubah' in e_ for e_ in (e1, e2, e3)), dict(e1=(e1 or '')[:60], e2=(e2 or '')[:60], e3=(e3 or '')[:60]))
    t = h.gagal("set role authenticated; select set_config('request.jwt.claim.role','authenticated',false); select set_config('request.jwt.claim.sub'," + q(OWNER) + ",false); select count(*) from clinic_private.paid_invoice_corrections;")
    check('akun aplikasi (bahkan Owner) tidak dapat membaca/menulis tabel jejak langsung', bool(t) and 'permission denied' in t, dict(err=(t or '')[:100]))
    anon = h.gagal(f"set role anon; select public.{RPC}('00000000-0000-4000-8000-000000000001','[]','[]','alasan cukup','k');")
    check('anon tidak dapat memanggil RPC', bool(anon) and 'permission denied' in anon, dict(err=(anon or '')[:100]))
    text = cand_path().read_text() if cand_path().exists() else ''
    check('statik: tanpa begin/commit sendiri; patch clinic_edit_invoice_core memakai jangkar tepat-satu + pemeriksaan pasca-pasang', text != '' and not any(l_.strip().lower() in ('begin;', 'commit;') for l_ in text.splitlines()) and 'jangkar clinic_edit_invoice_core harus tepat satu' in text and '$check$' in text, {})



# ---------------------------------------------------------------- temuan review independen (20 Des): B1, M1-M4
def adv_rows(h, v):
    return json.loads(h.nilai(f"select coalesce(jsonb_agg(jsonb_build_object('no',no_uang_muka,'amt',amount,'st',status) order by no_uang_muka),'[]') from public.clinic_customer_advances where visit_id={q(v)}"))


def aktif_um(h, v): return sum(D(str(a['amt'])) for a in adv_rows(h, v) if a['st'] == 'aktif')


def uang_utuh(h, F, bank_code, paid):
    """uang pelanggan: rekening kas/bank bersih atas tagihan + semua uang muka kunjungan = yang dibayar; 314001 = -(uang muka aktif)"""
    refs = [F['no']] + adv_nos(h, F['inv'])
    bank = acct_all(h, refs, bank_code); um = acct_all(h, refs, '314001'); act = aktif_um(h, F['v'])
    return bank == paid and um == -act, dict(bank=str(bank), um=str(um), aktif=str(act), adv=adv_rows(h, F['v']))


def sec_uang_muka(h):
    """B1: uang muka dari kwitansi yang sama tidak boleh hilang (koreksi kedua; kelebihan bayar di kasir)."""
    F = rj(h, nxt(), 'QRIS', slots=(1, 2)); no = F['no']                       # 220.000 QRIS
    e1, r1 = corr(h, F['inv'], [dict(invoice_item_id=ii(h, F, 2))], [add_jasa(JASA_P, 80000)], f"um1-{F['n']}")
    ok1, d1 = uang_utuh(h, F, '120002', 220000)
    check('B1 koreksi #1 (220k -> 180k): uang muka 40.000 aktif, uang pelanggan utuh 220.000', e1 is None and ok1 and aktif_um(h, F['v']) == 40000, dict(err=(e1 or '')[:200], **d1))
    jp = h.nilai(f"select id from public.invoice_items where invoice_id={q(F['inv'])} and item_id={q(JASA_P)}")
    e2, r2 = corr(h, F['inv'], [dict(invoice_item_id=jp)], [add_jasa(JASA_N, 100000)], f"um2-{F['n']}")
    ok2, d2 = uang_utuh(h, F, '120002', 220000); row = bk.inv_row(h, F['inv'])
    check('B1 koreksi #2 pada tagihan yang sama (180k -> 200k): uang muka lama ikut dicatat ulang: bank 220.000, tagihan Lunas, uang muka aktif 20.000, piutang 0, neraca 0',
          e2 is None and ok2 and row['paid_status'] == 'Lunas' and aktif_um(h, F['v']) == 20000 and acct(h, [no], '150001') == 0 and bk.tb(h) == 0
          and r2 and r2.get('advance_carried') and D(str(r2['advance_carried']['amount'])) == 40000 and D(str(r2['advance']['amount'])) == 20000, dict(err=(e2 or '')[:300], res=str(r2)[:300], **d2))
    jn = h.nilai(f"select id from public.invoice_items where invoice_id={q(F['inv'])} and item_id={q(JASA_N)}")
    e3, r3 = corr(h, F['inv'], [dict(invoice_item_id=jn)], [add_jasa(JASA_D, 200000)], f"um3-{F['n']}")
    ok3, d3 = uang_utuh(h, F, '120002', 220000); row = bk.inv_row(h, F['inv'])
    check('B1 koreksi #3 lebih mahal dari semua uang (200k -> 300k): uang muka 20.000 terpakai ke tagihan, sisa piutang 80.000, tidak ada uang muka aktif, bank tetap 220.000',
          e3 is None and ok3 and row['paid_status'] == 'DP' and r3 and D(str(r3['still_due'])) == 80000 and aktif_um(h, F['v']) == 0 and acct(h, [no], '150001') == 80000 and bk.tb(h) == 0,
          dict(err=(e3 or '')[:300], **d3))
    # kelebihan bayar di kasir (kwitansi 250k untuk tagihan 220k -> uang muka 30k), lalu koreksi lebih murah
    U = bk.rj(h, nxt(), 'QRIS', status='Belum Lunas', slots=(1, 2))
    h.sql(r.bayar_sql(U['v'], f"lebih-{U['n']}", [{'method': 'QRIS', 'amount': 250000}], U['inv']), OWNER)
    e4, r4 = corr(h, U['inv'], [dict(invoice_item_id=ii(h, U, 2))], [add_jasa(JASA_P, 80000)], f"um4-{U['n']}")
    ok4, d4 = uang_utuh(h, U, '120002', 250000)
    check('B1 kwitansi kasir dengan kelebihan bayar (uang muka 30.000) lalu koreksi 220k -> 180k: uang muka baru 70.000, uang muka lama batal, bank 250.000, neraca 0',
          e4 is None and ok4 and aktif_um(h, U['v']) == 70000 and bk.inv_row(h, U['inv'])['paid_status'] == 'Lunas' and bk.tb(h) == 0
          and any(a['st'] == 'batal' and D(str(a['amt'])) == 30000 for a in adv_rows(h, U['v'])), dict(err=(e4 or '')[:300], **d4))
    # uang muka kwitansi yang sedang dikembalikan (refund dipesan): ditolak tanpa efek
    W = bk.rj(h, nxt(), 'QRIS', status='Belum Lunas', slots=(1, 2))
    h.sql(r.bayar_sql(W['v'], f"lebih-{W['n']}", [{'method': 'QRIS', 'amount': 250000}], W['inv']), OWNER)
    h.sistem(f"alter table public.clinic_customer_advances disable trigger user; update public.clinic_customer_advances set refund_reserved=1000 where visit_id={q(W['v'])}; alter table public.clinic_customer_advances enable trigger user;")
    snap = snapshot(h)
    e5, _ = corr(h, W['inv'], [dict(invoice_item_id=ii(h, W, 2))], [add_jasa(JASA_P, 80000)], f"um5-{W['n']}")
    check('B1 uang muka kwitansi sedang dikembalikan (refund dipesan): ditolak dengan pesan pembatalan penerimaan, tidak ada yang berubah',
          has(e5, 'KOREKSI_PENERIMAAN_UANG_MUKA_DIKEMBALIKAN') and snapshot(h) == snap, dict(err=(e5 or '')[:200]))
    n_aud = h.angka(f"select count(*) from clinic_private.paid_invoice_corrections where invoice_id={q(F['inv'])} and advance_carried > 0 and cardinality(carried_advance_ids) = 1")
    check('B1 jejak: koreksi yang membawa uang muka lama mencatat jumlah + id uang muka yang dibawa (koreksi #2 dan #3)', n_aud == 2, dict(n=n_aud))


def sec_b_uang_muka(h):
    """M1: keadaan B yang pembatalannya juga membatalkan uang muka kwitansi: ditolak, tidak ditebak."""
    U = bk.rj(h, nxt(), 'QRIS', status='Belum Lunas', slots=(1, 2))
    h.sql(r.bayar_sql(U['v'], f"lebih-{U['n']}", [{'method': 'QRIS', 'amount': 250000}], U['inv']), OWNER)
    err, _ = bk.do_cancel(h, U['inv'], f"c-{U['n']}", OWNER, 'Salah item')
    snap = snapshot(h)
    e, _ = corr(h, U['inv'], [dict(invoice_item_id=ii(h, U, 2))], [add_jasa(JASA_P, 80000)], f"bum-{U['n']}")
    ctx = json.loads(h.nilai(f"select public.{CTX}({q(U['inv'])});", OWNER))
    check('M1 keadaan B, pembatalan terdahulu ikut membatalkan uang muka kwitansi: koreksi ditolak KOREKSI_UANG_MUKA_BATAL, konteks menolak juga, tidak ada yang berubah',
          err is None and has(e, 'KOREKSI_UANG_MUKA_BATAL') and snapshot(h) == snap and (ctx.get('refuse') or {}).get('code') == 'UANG_MUKA_BATAL', dict(err=(e or '')[:200], ctx=ctx.get('refuse')))


def peta_qris(h, on):
    if on:
        h.sistem(f"""insert into public.coa_accounts(code,name,type,normal_balance) values ('120099','Bank Fiktif Baru','ASET','D') on conflict (code) do nothing;
insert into public.cash_accounts(id,nama,jenis,coa_code,branch_id,is_active) values ('fae00000-0000-4000-8000-00000000c099','Bank Fiktif Baru','Bank','120099',{q(r.BRANCH)},true) on conflict (id) do nothing;
insert into public.payment_account_map(metode,branch_id,cash_account_id) values ('QRIS',{q(r.BRANCH)},'fae00000-0000-4000-8000-00000000c099');""")
    else:
        h.sistem("delete from public.payment_account_map where cash_account_id='fae00000-0000-4000-8000-00000000c099';")


def sec_kas(h):
    """M2: rekening asal harus sama dengan rekening pencatatan ulang (peta rekening berubah = ditolak)."""
    F = rj(h, nxt(), 'QRIS', slots=(1, 2)); G = rj(h, nxt(), 'QRIS', slots=(1, 2)); bk.do_cancel(h, G['inv'], f"c-{G['n']}", OWNER, 'Salah item')
    try:
        peta_qris(h, True)
        snap = snapshot(h)
        e, _ = corr(h, F['inv'], [dict(invoice_item_id=ii(h, F, 2))], [add_jasa(JASA_P, 80000)], f"kas-{F['n']}")
        e2, _ = corr(h, G['inv'], [dict(invoice_item_id=ii(h, G, 2))], [add_jasa(JASA_P, 80000)], f"kasb-{G['n']}")
        ctx = json.loads(h.nilai(f"select public.{CTX}({q(F['inv'])});", OWNER))
        check('M2 peta rekening QRIS cabang berubah (120002 -> 120099): koreksi keadaan A dan B ditolak KOREKSI_KAS_BERBEDA (menyebut rekening lama+baru), konteks menolak, tidak ada yang berubah',
              has(e, 'KOREKSI_KAS_BERBEDA', '120002', '120099') and has(e2, 'KOREKSI_KAS_BERBEDA') and snapshot(h) == snap and (ctx.get('refuse') or {}).get('code') == 'KAS_BERBEDA',
              dict(err=(e or '')[:240], err2=(e2 or '')[:120], ctx=ctx.get('refuse')))
    finally:
        peta_qris(h, False)
    e3, _ = corr(h, F['inv'], [dict(invoice_item_id=ii(h, F, 2))], [add_jasa(JASA_P, 80000)], f"kas2-{F['n']}")
    refs = [F['no']] + adv_nos(h, F['inv'])
    check('M2 peta rekening kembali sama: koreksi berhasil, bank asal 120002 = 220.000, rekening lain tidak tersentuh',
          e3 is None and acct_all(h, refs, '120002') == 220000 and acct_all(h, refs, '120099') == 0 and bk.tb(h) == 0, dict(err=(e3 or '')[:200]))


def sec_laci(h):
    """M3: uang Tunai tidak boleh berpindah laci shift (shift asal masih terbuka milik kasir lain; Tunai tanpa laci)."""
    F = rj(h, nxt(), 'Tunai', user=STAFF)                                      # Tunai di laci shift STAFF yang masih terbuka
    snap = snapshot(h)
    e, _ = corr(h, F['inv'], [dict(invoice_item_id=ii(h, F, 2))], [add_jasa(JASA_P, 80000)], f"laci-{F['n']}")
    check('M3 Tunai kepala tagihan di shift STAFF yang masih TERBUKA: Owner ditolak KOREKSI_TUNAI_SHIFT_LAIN, tidak ada yang berubah',
          has(e, 'KOREKSI_TUNAI_SHIFT_LAIN') and snapshot(h) == snap, dict(err=(e or '')[:200]))
    U = bk.rj(h, nxt(), 'Tunai', status='Belum Lunas', user=FINANCE)
    h.sql(r.bayar_sql(U['v'], f"tun-{U['n']}", [{'method': 'Tunai', 'amount': U['total']}], U['inv']), FINANCE)
    snap = snapshot(h)
    e2, _ = corr(h, U['inv'], [dict(invoice_item_id=ii(h, U, 2))], [add_jasa(JASA_P, 80000)], f"laci2-{U['n']}")
    check('M3 kwitansi Tunai di shift FINANCE yang masih TERBUKA: Owner ditolak KOREKSI_TUNAI_SHIFT_LAIN, tidak ada yang berubah',
          has(e2, 'KOREKSI_TUNAI_SHIFT_LAIN') and snapshot(h) == snap, dict(err=(e2 or '')[:200]))
    T = bk.rj(h, nxt(), 'Tunai', status='Belum Lunas')
    h.sql(f"select public.clinic_receive_invoice_payment({q(T['inv'])},current_date,{T['total']},'Tunai','110003','pelunasan fiktif',{q('pl-' + str(T['n']))});", OWNER)
    snap = snapshot(h)
    e3, _ = corr(h, T['inv'], [dict(invoice_item_id=ii(h, T, 2))], [add_jasa(JASA_P, 80000)], f"laci3-{T['n']}")
    check('M3 pelunasan Tunai tanpa kwitansi/laci: ditolak KOREKSI_TUNAI_TANPA_LACI (laci Owner tidak bertambah tanpa uang fisik), tidak ada yang berubah',
          has(e3, 'KOREKSI_TUNAI_TANPA_LACI') and snapshot(h) == snap, dict(err=(e3 or '')[:200]))
    B = rj(h, nxt(), 'Tunai', user=STAFF); eb, rb = bk.do_cancel(h, B['inv'], f"c-{B['n']}", OWNER, 'Salah item')
    V = bk.rj(h, nxt(), 'Tunai', status='Belum Lunas', user=FINANCE)
    h.sql(r.bayar_sql(V['v'], f"tun-{V['n']}", [{'method': 'Tunai', 'amount': V['total']}], V['inv']), FINANCE)
    ev, _ = bk.do_cancel(h, V['inv'], f"c-{V['n']}", OWNER, 'Salah item')
    snap = snapshot(h)
    e4, _ = corr(h, B['inv'], [dict(invoice_item_id=ii(h, B, 2))], [add_jasa(JASA_P, 80000)], f"laci4-{B['n']}")
    e5, _ = corr(h, V['inv'], [dict(invoice_item_id=ii(h, V, 2))], [add_jasa(JASA_P, 80000)], f"laci5-{V['n']}")
    check('M3 keadaan B: Tunai dikeluarkan dari laci shift STAFF/FINANCE yang masih terbuka (kepala tagihan dan kwitansi): ditolak KOREKSI_TUNAI_SHIFT_LAIN, tidak ada yang berubah',
          eb is None and ev is None and rb['shift_mode'] == 'shift_asal_terbuka' and has(e4, 'KOREKSI_TUNAI_SHIFT_LAIN') and has(e5, 'KOREKSI_TUNAI_SHIFT_LAIN') and snapshot(h) == snap,
          dict(e4=(e4 or '')[:160], e5=(e5 or '')[:160]))
    bk.set_shift(h, STAFF, 'closed')
    try:
        e6, r6 = corr(h, F['inv'], [dict(invoice_item_id=ii(h, F, 2))], [add_jasa(JASA_P, 80000)], f"laci6-{F['n']}")
        c6 = json.loads(h.nilai(f"select to_jsonb(c) from public.clinic_receipt_cancellations c where invoice_id={q(F['inv'])} order by created_at desc limit 1") or 'null') or {}
        rc = json.loads(h.nilai(f"select coalesce(jsonb_build_object('shift',rc.shift_id,'tunai',(select sum(amount) from public.clinic_payment_receipt_parts pt where pt.receipt_id=rc.id and pt.metode='Tunai')),'null') from public.clinic_payment_receipts rc where rc.id={q((r6 or {}).get('receipt_id') or '00000000-0000-4000-8000-000000000000')}") or 'null') or {}
        check('M3 shift STAFF sudah TUTUP: koreksi berhasil; pembatalan Tunai dan kwitansi ulang sama-sama di shift Owner (220.000 keluar, 220.000 masuk: laci Owner bersih 0), shift tertutup tidak berubah',
              e6 is None and c6.get('shift_mode') == 'shift_berjalan' and c6.get('cancel_shift_id') == r.SHIFT[OWNER] and D(str(c6.get('cash_amount'))) == 220000
              and rc.get('shift') == r.SHIFT[OWNER] and D(str(rc.get('tunai'))) == 220000 and bk.tb(h) == 0, dict(err=(e6 or '')[:200], c=c6.get('shift_mode'), rc=rc))
    finally:
        bk.set_shift(h, STAFF, 'open')


def sec_ranap_edit(h):
    """M4: Edit tagihan biasa pada tagihan TAHAP rawat inap tidak menarik baris rekam medis (baris kembali menunggu ditagih)."""
    S = bk.ranap(h, nxt(), 'none', slots=(1, 2))
    e = h.gagal(r.koreksi_sql(h, S['inv'], f"re-{S['n']}", r.baris(S['n'], 1)), OWNER)
    w = h.nilai(f"select coalesce(billing_withdrawn_at::text,'NULL') from public.prescription_items where id={q(rx(h, S, 2))}")
    on = h.angka(f"select count(*) from public.invoice_items where invoice_id={q(S['inv'])}")
    check('M4 tagihan tahap rawat inap: Edit tagihan membuang 1 baris -> baris rekam medis TIDAK ditarik (tetap bisa ditagih di tahap berikutnya)',
          e is None and on == 1 and w == 'NULL', dict(err=(e or '')[:200], withdrawn=w, lines=on))


def sec_laci_b(h):
    """M3b (review ulang): keadaan B Tunai hanya dicatat ulang ke laci tempat uang itu dikeluarkan (= shift terbuka pemanggil)."""
    NEW_OWNER_SHIFT = 'fab00000-0000-4000-8000-0000000000f1'
    # (1) pembatalan tanpa laci (Owner tanpa shift, shift asal tutup): kepala tagihan Tunai dan kwitansi Tunai
    X = rj(h, nxt(), 'Tunai', user=ADMIN)
    K = bk.rj(h, nxt(), 'Tunai', status='Belum Lunas', user=FINANCE)
    h.sql(r.bayar_sql(K['v'], f"tun-{K['n']}", [{'method': 'Tunai', 'amount': K['total']}], K['inv']), FINANCE)
    for u in (ADMIN, FINANCE, OWNER): bk.set_shift(h, u, 'closed')
    try:
        ex, rx_ = bk.do_cancel(h, X['inv'], f"c-{X['n']}", OWNER, 'Salah item')
        ek, rk = bk.do_cancel(h, K['inv'], f"c-{K['n']}", OWNER, 'Salah item')
    finally:
        for u in (ADMIN, FINANCE, OWNER): bk.set_shift(h, u, 'open')
    snap = snapshot(h)
    e1, _ = corr(h, X['inv'], [dict(invoice_item_id=ii(h, X, 2))], [add_jasa(JASA_P, 80000)], f"lb1-{X['n']}")
    e2, _ = corr(h, K['inv'], [dict(invoice_item_id=ii(h, K, 2))], [add_jasa(JASA_P, 80000)], f"lb2-{K['n']}")
    check('M3b keadaan B, pembatalan Tunai TANPA laci (mode tanpa_shift / kwitansi void_shift kosong): koreksi ditolak KOREKSI_TUNAI_TANPA_LACI, laci Owner tidak bertambah, tidak ada yang berubah',
          ex is None and ek is None and rx_['shift_mode'] == 'tanpa_shift' and has(e1, 'KOREKSI_TUNAI_TANPA_LACI') and has(e2, 'KOREKSI_TUNAI_TANPA_LACI') and snapshot(h) == snap,
          dict(mode=(rx_ or {}).get('shift_mode'), e1=(e1 or '')[:160], e2=(e2 or '')[:160]))
    # (2) pembatalan di shift Owner yang kemudian DITUTUP, koreksi di shift Owner yang baru
    Y = rj(h, nxt(), 'Tunai', user=STAFF)
    bk.set_shift(h, STAFF, 'closed')
    try:
        ey, ry = bk.do_cancel(h, Y['inv'], f"c-{Y['n']}", OWNER, 'Salah item')
    finally:
        bk.set_shift(h, STAFF, 'open')
    bk.set_shift(h, OWNER, 'closed')
    h.sistem(f"insert into public.cashier_shifts(id,branch_id,opened_by,opening_balance,status,shift_type) values ({q(NEW_OWNER_SHIFT)},{q(r.BRANCH)},{q(OWNER)},0,'open','klinik') on conflict (id) do update set status='open', closed_at=null;")
    try:
        snap = snapshot(h)
        e3, _ = corr(h, Y['inv'], [dict(invoice_item_id=ii(h, Y, 2))], [add_jasa(JASA_P, 80000)], f"lb3-{Y['n']}")
        check('M3b keadaan B, Tunai dikeluarkan dari laci shift yang sudah DITUTUP, koreksi di shift baru: ditolak KOREKSI_TUNAI_SHIFT_TUTUP, tidak ada yang berubah',
              ey is None and ry['shift_mode'] == 'shift_berjalan' and has(e3, 'KOREKSI_TUNAI_SHIFT_TUTUP') and snapshot(h) == snap, dict(e3=(e3 or '')[:200]))
    finally:
        h.sistem(f"update public.cashier_shifts set status='closed', closed_at=now() where id={q(NEW_OWNER_SHIFT)};")
        bk.set_shift(h, OWNER, 'open')
    # (3) positif: pembatalan dicatat di shift Owner yang MASIH terbuka -> koreksi berhasil, laci Owner bersih 0
    Z = rj(h, nxt(), 'Tunai', user=STAFF)
    bk.set_shift(h, STAFF, 'closed')
    try:
        ez, rz = bk.do_cancel(h, Z['inv'], f"c-{Z['n']}", OWNER, 'Salah item')
    finally:
        bk.set_shift(h, STAFF, 'open')
    e4, r4 = corr(h, Z['inv'], [dict(invoice_item_id=ii(h, Z, 2))], [add_jasa(JASA_P, 80000)], f"lb4-{Z['n']}")
    tun = h.nilai(f"select coalesce(sum(pt.amount),0) from public.clinic_payment_receipt_parts pt join public.clinic_payment_receipts rc on rc.id=pt.receipt_id where rc.id={q((r4 or {}).get('receipt_id') or '00000000-0000-4000-8000-000000000000')} and rc.shift_id={q(r.SHIFT[OWNER])} and pt.metode='Tunai'")
    check('M3b keadaan B, Tunai dikeluarkan dari laci shift Owner yang masih terbuka: koreksi berhasil; keluar 220.000 dan masuk 220.000 di laci yang sama (bersih 0)',
          ez is None and rz['shift_mode'] == 'shift_berjalan' and rz['cancel_shift_id'] == r.SHIFT[OWNER] and e4 is None and r4['state'] == 'B' and D(str(tun)) == 220000 and bk.tb(h) == 0,
          dict(e4=(e4 or '')[:200], tun=tun))

# ---------------------------------------------------------------- run
SECTIONS = ['pre', 'swap', 'obat', 'paket', 'b', 'ulang', 'tolak', 'pratinjau', 'edit', 'race', 'static', 'um', 'bum', 'kas', 'laci', 'lacib', 'ranapedit']


def run(h, db, setup=True, baseline=False, sections=None):
    if setup: x.setup(h)
    if h.angka("select count(*) from public.items where code='KT-JP'") == 0: catalog(h)
    want = [s for s in SECTIONS if sections is None or s in sections]
    fns = dict(pre=sec_pre, swap=sec_swap, obat=sec_obat, paket=sec_paket, b=sec_keadaan_b, ulang=sec_ulang, tolak=sec_tolak, pratinjau=sec_pratinjau, edit=sec_edit_biasa, static=sec_static,
               um=sec_uang_muka, bum=sec_b_uang_muka, kas=sec_kas, laci=sec_laci, lacib=sec_laci_b, ranapedit=sec_ranap_edit)
    for s in want:
        print('=== section', s, flush=True)
        try:
            if s == 'race': sec_balapan(h, db)
            else: fns[s](h)
        except Exception as e:
            check(f'SECTION {s} aborted', False, str(e).strip()[:500])


SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008',"
        "'740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;")
DATA_FIX_KEYS = ("koreksi_saldo_awal_fb", "ralat_saldo_awal", "sambung_jurnal_pengeluaran", "saldo_awal_kas_toko_ke_cabang")


def build_chain(db, exclude):
    """Rantai migrasi main (tanpa yang dikecualikan) dengan akun fiktif untuk 20261123084004 (sama dengan klaster dev)."""
    import tempfile
    hspec = importlib.util.spec_from_file_location('hris_kt', ROOT / 'scripts/test-hris-cabang-postgres.py'); hris = importlib.util.module_from_spec(hspec); hspec.loader.exec_module(hris)
    with tempfile.TemporaryDirectory(prefix='empty-mig-', dir='/opt/data') as d:
        (Path(d) / 'supabase/migrations').mkdir(parents=True)
        r.fixture.ROOT = Path(d)
        r.fixture.DisposablePostgres.bootstrap(db)
    for f in sorted(MIG.glob('*.sql')):
        if f.name in exclude: continue
        if f.name.startswith('0068'):
            db.sql("insert into coa_accounts(code,name,type,normal_balance) values('1101','Fictional test cash','ASET','D'),('1102','Fictional test bank','ASET','D') on conflict do nothing;")
        if f.name in hris.SEBELUM: db.sql(hris.SEBELUM[f.name])
        if 'kategori_pengeluaran_rinci' in f.name: db.sql(SEED)
        try: db.sql('begin;\n' + f.read_text() + '\ncommit;')
        except RuntimeError as e:
            if any(k in f.name for k in DATA_FIX_KEYS): continue
            raise AssertionError(f'{f.name}: {str(e)[:1200]}') from None
def apply_candidate(db, text): db.sql('begin;\n' + text + '\ncommit;')


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--json', type=Path, required=True); ap.add_argument('--pg-bin'); ap.add_argument('--attach')
    ap.add_argument('--baseline', action='store_true'); ap.add_argument('--sections'); ap.add_argument('--mutations', action='store_true'); ap.add_argument('--only')
    ap.add_argument('--candidate-file', help='teks kandidat lain (mis. versi sebelum review) untuk bukti RED'); a = ap.parse_args()
    if a.candidate_file: CAND_OVERRIDE[0] = a.candidate_file
    if a.pg_bin: r.BIN = a.pg_bin
    SEC = set(a.sections.split(',')) if a.sections else None
    extra = {}
    try:
        if a.attach:
            with okr.Attached(r.BIN, a.attach) as db:
                name = 'kt_dev_%d' % int(time.time()); db.sql(f'create database {name} template tpl_base;'); os.environ['PGDATABASE'] = name
                if not a.baseline: apply_candidate(db, cand_path().read_text())
                h = x.Harness(db); x.setup(h); run(h, db, setup=False, baseline=a.baseline, sections=SEC)
        elif a.mutations:
            from importlib.machinery import SourceFileLoader
            mut = SourceFileLoader('mut', str(ROOT / 'scripts/test-koreksi-tindakan-setelah-bayar-mutants.py')).load_module()
            with r.NativePostgres(r.BIN) as db:
                build_chain(db, {CANDIDATE}); h = x.Harness(db); x.setup(h); catalog(h)
                cand = cand_path().read_text(); plan = [('M0 control (unmodified candidate)', cand, None)]; extra['mutants'] = {}
                for name, secs, pairs in mut.MUTANTS:
                    text, ok = cand, True
                    for old, new, expected in pairs:
                        n = text.count(old)
                        if n != expected: check(name + ' anchor occurs %d time(s)' % expected, False, dict(count=n, anchor=old[:60])); ok = False; break
                        text = text.replace(old, new)
                    if not ok or (a.only and not any(o in name for o in a.only.split(','))): continue
                    plan.append((name, text, set(','.join(secs).split(','))))
                for i, (name, text, secs) in enumerate(plan):
                    os.environ.pop('PGDATABASE', None)
                    db.sql(f'create database v{i} template postgres'); os.environ['PGDATABASE'] = f'v{i}'
                    before = len(RESULTS); crash = None
                    try:
                        apply_candidate(db, text); run(h, db, setup=False, sections=secs)
                    except Exception as e:
                        crash = 'battery aborted: ' + str(e).strip().splitlines()[0][:200]
                    fails = [cc['case'] for cc in RESULTS[before:] if cc['status'] == 'FAIL']
                    del RESULTS[before:]; os.environ.pop('PGDATABASE', None)
                    if i == 0: check(name + ' has 0 FAIL', not fails and not crash, (fails + [crash or ''])[:3])
                    else:
                        extra['mutants'][name] = dict(killed=bool(fails), failing=fails[:4], crash=crash)
                        check(name + ' KILLED', bool(fails), fails[:3] or [crash]); print('   failing:', fails[:4], flush=True)
        else:
            with r.NativePostgres(r.BIN) as db:
                if a.candidate_file and not a.baseline:
                    build_chain(db, {CANDIDATE}); apply_candidate(db, cand_path().read_text())
                else:
                    build_chain(db, {CANDIDATE} if a.baseline else set())
                run(x.Harness(db), db, baseline=a.baseline, sections=SEC)
    except Exception as e:
        import traceback; traceback.print_exc(); check('HARNESS', False, str(e)[:800])
    totals = {s: sum(cc['status'] == s for cc in RESULTS) for s in ['PASS', 'FAIL']}
    a.json.write_text(json.dumps(dict(mode='mutations' if a.mutations else 'RED' if a.baseline else 'GREEN', cases=RESULTS, totals=totals, **extra), indent=2, default=str)); print(totals)
    return 0 if a.baseline else int(totals['FAIL'] > 0)


if __name__ == '__main__': sys.exit(main())
