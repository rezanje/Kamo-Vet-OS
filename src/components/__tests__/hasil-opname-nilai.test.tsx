import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
const s = vi.hoisted(() => ({ report: null as unknown, rpcError: false, throws: false, effective: null as unknown, tanpa: null as unknown, tanpaError: false, tanpaThrows: false, calls: [] as string[] }));
vi.mock('@/components/StockCorrectionPanel', () => ({ StockCorrectionPanel: () => null }));
vi.mock('@/app/(app)/pos/koreksi-stok/StockCorrectionPanel', () => ({ StockCorrectionPanel: () => null }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  rpc: async (name: string) => {
    s.calls.push(name);
    if (name === 'read_stock_document_effective') return { data: s.effective, error: null };
    if (name === 'read_opname_tanpa_harga') { if (s.tanpaThrows) throw Error('boom2'); return s.tanpaError ? { data: null, error: { code: '42501', message: 'denied' } } : { data: s.tanpa, error: null }; }
    if (s.throws) throw Error('boom');
    return s.rpcError ? { data: null, error: { message: 'denied' } } : { data: s.report, error: null };
  },
  from(table: string) {
    const q = { select: () => q, eq: () => q, order: () => q, limit: () => q, range: () => q, maybeSingle: () => q,
      then(resolve: (v: unknown) => unknown) {
        const data = table === 'opname_results' ? { id: 'res-1', no_hasil: 'OPR.1', tanggal: '2026-11-24', sales_invoices: null }
          : [{ id: 'r1', item_id: 'i1', qty_sistem: 10, qty_fisik: 13, selisih: 3, items: { code: 'A', name: 'Barang A', unit: 'PCS' } },
             { id: 'r2', item_id: 'i2', qty_sistem: 5, qty_fisik: 0, selisih: -5, items: { code: 'B', name: 'Barang B', unit: 'PCS' } }];
        return Promise.resolve({ data, count: Array.isArray(data) ? data.length : 1, error: null }).then(resolve);
      } };
    return q;
  },
}) }));
import { HasilView } from '@/app/(app)/pos/opname/[id]/HasilView';
const report = { version: 1, rows: [{ selisih: 3, nilai_selisih_modal: '300', name: 'Barang A' }, { selisih: -5, nilai_selisih_modal: '-500', name: 'Barang B' }] };
beforeEach(() => { s.report = report; s.rpcError = false; s.throws = false; s.effective = null; s.tanpa = null; s.tanpaError = false; s.tanpaThrows = false; s.calls = []; });
const tanpa = (over: Record<string, unknown> = {}) => ({ versi: 1, order_id: 'o1', no_hasil: 'OPR.1', gudang: 'WH PDRY', kurang: [{ item_id: 'i2', name: 'Happy Cat Minkas Can Drink Chicken 135ml', unit: 'PCS', qty: 5, gudang: 'WH PDRY' }, { item_id: 'i9', name: 'Woo Tasty Gourmet Salmon', unit: 'PCS', qty: 2.5, gudang: 'WH PDRY' }], lebih: [], ...over });
it('office view shows shortage, surplus and net value from the posting snapshot', async () => {
  const html = renderToStaticMarkup(await HasilView({ orderId: 'o1', allowCorrections: true }));
  expect(html).toContain('data-nilai-opname'); expect(html).toContain('kurang Rp 500'); expect(html).toContain('lebih Rp 300'); expect(html).toContain('neto kurang Rp 200');
});
it('cashier view (no allowCorrections) never reads or shows modal value', async () => {
  const html = renderToStaticMarkup(await HasilView({ orderId: 'o1' }));
  expect(html).not.toContain('data-nilai-opname'); expect(html).not.toContain('Rp 500');
});
it('a role without report permission (rpc refused or throwing) simply sees no banner', async () => {
  s.rpcError = true; let html = renderToStaticMarkup(await HasilView({ orderId: 'o1', allowCorrections: true }));
  expect(html).not.toContain('data-nilai-opname'); expect(html).toContain('Barang A');
  s.rpcError = false; s.throws = true; html = renderToStaticMarkup(await HasilView({ orderId: 'o1', allowCorrections: true }));
  expect(html).not.toContain('data-nilai-opname'); expect(html).toContain('Barang B');
});
it('legacy surplus rows valued at Rp 0 raise the unpriced warning', async () => {
  s.report = { version: 1, rows: [{ selisih: 17, nilai_selisih_modal: '0', name: 'ANC Can Adult 400g' }] };
  const html = renderToStaticMarkup(await HasilView({ orderId: 'o1', allowCorrections: true }));
  expect(html).toContain('belum punya harga sama sekali'); expect(html).toContain('ANC Can Adult 400g');
});
it('SO-KURANG-TANPA-HPP: amber banner stays on the result page for the cashier AND the office, listing item, qty and gudang from the posting record, without any money value', async () => {
  s.tanpa = tanpa();
  for (const props of [{ orderId: 'o1' }, { orderId: 'o1', allowCorrections: true }]) {
    const html = renderToStaticMarkup(await HasilView(props));
    expect(html).toContain('data-banner-tanpa-harga'); expect(html).toContain('Barang kurang tanpa harga modal (nilai Rp 0)');
    expect(html).toContain('Happy Cat Minkas Can Drink Chicken 135ml'); expect(html).toContain('kurang 5 PCS · gudang WH PDRY'); expect(html).toContain('Woo Tasty Gourmet Salmon'); expect(html).toContain('kurang 2,5 PCS');
    expect(html).toContain('2 barang diposting dengan HPP 0'); expect(html).toContain('#fffbeb');
  }
  expect(s.calls).toContain('read_opname_tanpa_harga');
  const kasir = renderToStaticMarkup(await HasilView({ orderId: 'o1' }));
  expect(kasir).not.toContain('data-nilai-opname'); expect(kasir).not.toMatch(/Rp\s?[1-9]/);
});
it('SO-KURANG-TANPA-HPP: the banner is also kept after a stock correction (it describes the original posting)', async () => {
  s.tanpa = tanpa(); s.effective = { 'res-1': { revision: 1, rows: [{ item_id: 'i1', qty: 14, selisih: 4 }] } };
  expect(renderToStaticMarkup(await HasilView({ orderId: 'o1', allowCorrections: true }))).toContain('data-banner-tanpa-harga');
});
it('SO-KURANG-TANPA-HPP: no banner when nothing was recorded, the function is missing/refused/throwing, or the answer is malformed (page still renders)', async () => {
  for (const mode of ['empty', 'null', 'bad', 'error', 'throws', 'surplus-only']) {
    s.tanpaError = mode === 'error'; s.tanpaThrows = mode === 'throws';
    s.tanpa = mode === 'empty' ? tanpa({ kurang: [] }) : mode === 'bad' ? { versi: 1, gudang: 'x', kurang: [{ name: '', qty: 1 }], lebih: [] } : mode === 'surplus-only' ? tanpa({ kurang: [], lebih: [{ item_id: 'z', name: 'Z', unit: 'PCS', qty: 1, gudang: 'x' }] }) : null;
    const html = renderToStaticMarkup(await HasilView({ orderId: 'o1' }));
    expect(html, mode).not.toContain('data-banner-tanpa-harga'); expect(html, mode).toContain('Barang B');
  }
});
it('SO-KURANG-TANPA-HPP: the office sentence from the price snapshot names the zero-cost shortages as well', async () => {
  s.report = { version: 1, rows: [{ selisih: -5, nilai_selisih_modal: '0', name: 'Happy Cat Minkas Can Drink Chicken 135ml', sumber_nilai_modal: 'Tanpa harga modal (HPP 0) - lolos sementara' }, { selisih: -2, nilai_selisih_modal: '-200', name: 'Barang berharga', sumber_nilai_modal: 'HPP FIFO keluar yang dijurnal' }] };
  const html = renderToStaticMarkup(await HasilView({ orderId: 'o1', allowCorrections: true }));
  expect(html).toContain('1 barang kurang tanpa harga modal'); expect(html).toContain('Happy Cat Minkas Can Drink Chicken 135ml (5)'); expect(html).not.toContain('Barang berharga (2)');
});
it('after a correction the banner is hidden (the snapshot is the original document)', async () => {
  s.effective = { 'res-1': { revision: 1, rows: [{ item_id: 'i1', qty: 14, selisih: 4 }] } };
  const html = renderToStaticMarkup(await HasilView({ orderId: 'o1', allowCorrections: true }));
  expect(html).not.toContain('data-nilai-opname'); expect(html).toContain('Hasil efektif setelah koreksi');
});
