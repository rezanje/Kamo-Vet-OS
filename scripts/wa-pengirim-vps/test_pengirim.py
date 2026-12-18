"""Uji pengirim VPS dengan OpenWA/database PALSU (tidak ada jaringan, tidak ada WhatsApp).
  python3 -I -m unittest scripts/wa-pengirim-vps/test_pengirim.py   (atau: python3 -I scripts/wa-pengirim-vps/test_pengirim.py)
"""
import importlib.util
import os
import unittest

spec = importlib.util.spec_from_file_location("pengirim", os.path.join(os.path.dirname(os.path.abspath(__file__)), "pengirim.py"))
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


class Palsu:
    """Meniru Http: jawaban per (metode, path-awal) dari antrian."""
    def __init__(self, jawab): self.jawab, self.panggilan = jawab, []
    def kirim(self, metode, path, body=None, tambahan=None, timeout=None):
        self.panggilan.append((metode, path, body, tambahan))
        return self.jawab(metode, path, body)


def db_palsu(antrian):
    sisa = list(antrian)
    def jawab(m, path, body):
        if path.endswith("wa_pengirim_lapor"): return 200, {"ok": True}
        if path.endswith("wa_antrian_ambil"): return 200, (sisa.pop(0) if sisa else {"kosong": True, "alasan": "TIDAK_ADA_YANG_JATUH_TEMPO"})
        if path.endswith("wa_antrian_selesai"): return 200, {"ok": True}
        return 404, {}
    return Palsu(jawab)


PESAN = {"kosong": False, "id": "11111111-aaaa", "session_id": "s-b1", "phone": "6281234567890", "message": "halo", "idempotency_key": "k1", "jalur": "retensi", "log_id": "l"}


class Uji(unittest.TestCase):
    def openwa(self, kirim_hasil, sesi=(200, [{"id": "s-b1", "status": "READY"}])):
        def jawab(m, path, body):
            return sesi if m == "GET" else kirim_hasil
        return Palsu(jawab)

    def selesai(self, db): return [c[2] for c in db.panggilan if c[1].endswith("wa_antrian_selesai")]

    def test_melapor_status_lalu_kirim_satu_dan_selesai(self):
        db, ow = db_palsu([PESAN]), self.openwa((201, {"messageId": "wamid-1"}))
        self.assertEqual(p.satu_putaran(db, ow, "w1", lambda s: None), 1)
        lapor = [c[2] for c in db.panggilan if c[1].endswith("wa_pengirim_lapor")]
        self.assertEqual(lapor, [{"p_session": "s-b1", "p_status": "ready", "p_error": None}])
        kirim = [c for c in ow.panggilan if c[0] == "POST"]
        self.assertEqual(len(kirim), 1)
        self.assertEqual(kirim[0][1], "/api/sessions/s-b1/messages/send-text")
        self.assertEqual(kirim[0][2], {"chatId": "6281234567890@c.us", "text": "halo"})
        self.assertEqual(kirim[0][3], {"Idempotency-Key": "k1"})
        self.assertEqual(self.selesai(db), [{"p_id": PESAN["id"], "p_ok": True, "p_pasti": True, "p_error": None, "p_message_id": "wamid-1"}])

    def test_antrian_kosong_tidak_mengirim(self):
        db, ow = db_palsu([]), self.openwa((201, {"messageId": "x"}))
        self.assertEqual(p.satu_putaran(db, ow, "w1", lambda s: None), 0)
        self.assertEqual([c for c in ow.panggilan if c[0] == "POST"], [])

    def test_sesi_tidak_terbaca_tidak_melapor_dan_tidak_mengirim(self):
        db, ow = db_palsu([PESAN]), self.openwa((201, {"messageId": "x"}), sesi=(500, {}))
        self.assertEqual(p.satu_putaran(db, ow, "w1", lambda s: None), 0)
        self.assertEqual([c for c in db.panggilan if c[1].endswith("wa_antrian_ambil")], [])

    def test_ditolak_openwa_pasti_gagal(self):
        db, ow = db_palsu([PESAN]), self.openwa((409, {"message": "sesi belum siap"}))
        p.satu_putaran(db, ow, "w1", lambda s: None)
        s = self.selesai(db)[0]
        self.assertFalse(s["p_ok"]); self.assertTrue(s["p_pasti"]); self.assertIn("409", s["p_error"])

    def test_waktu_habis_tidak_pasti_dan_tidak_dikirim_ulang(self):
        db, ow = db_palsu([PESAN, dict(PESAN, id="22222222-bbbb", idempotency_key="k2")]), self.openwa((None, {}))
        p.satu_putaran(db, ow, "w1", lambda s: None)
        s = self.selesai(db)
        self.assertEqual([x["p_pasti"] for x in s], [False, False])
        self.assertEqual(len([c for c in ow.panggilan if c[0] == "POST"]), 2)  # dua pesan berbeda, masing-masing SEKALI
        self.assertTrue(all(not x["p_ok"] and "belum pasti" in x["p_error"] for x in s))

    def test_jawaban_2xx_tanpa_id_pesan_tidak_pasti(self):
        db, ow = db_palsu([PESAN]), self.openwa((201, {}))
        p.satu_putaran(db, ow, "w1", lambda s: None)
        s = self.selesai(db)[0]
        self.assertFalse(s["p_ok"]); self.assertFalse(s["p_pasti"])

    def test_log_tidak_memuat_nomor_atau_isi_pesan(self):
        baris = []
        p.satu_putaran(db_palsu([PESAN]), self.openwa((201, {"messageId": "wamid-1"})), "w1", baris.append)
        self.assertTrue(baris); self.assertFalse(any("6281234567890" in b or "halo" in b for b in baris))

    def test_batas_pengaman_per_putaran(self):
        banyak = [dict(PESAN, id=f"id-{i}", idempotency_key=f"k{i}") for i in range(50)]
        db, ow = db_palsu(banyak), self.openwa((201, {"messageId": "m"}))
        self.assertEqual(p.satu_putaran(db, ow, "w1", lambda s: None), p.MAKS_PESAN_PER_PUTARAN)

    def test_tidak_ada_angka_jeda_atau_kuota_di_skrip(self):
        sumber = open(p.__file__, encoding="utf-8").read().lower()
        self.assertNotIn("kuota", sumber.split('"""', 2)[2])  # keputusan kuota/jeda hanya di database
        self.assertNotIn("sleep(random", sumber)


if __name__ == "__main__":
    unittest.main()
