#!/usr/bin/env python3
"""Antrian Kirim WA (PR-2): antrian, jadwal jeda/kuota/jam dari pengaturan, kunci darurat, audit, fungsi pengirim VPS (bertumpu pada migrasi PR-1). Native PostgreSQL, fiktif.
  python3 -I scripts/test-wa-antrian-postgres.py [PG_BIN] [--baseline]
Suite SQL: scripts/wa-antrian-suite.sql (RED = tanpa migrasi).
"""
import importlib.util
import os
import sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
spec = importlib.util.spec_from_file_location("chain", ROOT / "scripts/test-klinik-metode-tanpa-bawaan-postgres.py")
chain = importlib.util.module_from_spec(spec)
args = [a for a in sys.argv[1:] if a != "--baseline"]
BASELINE = "--baseline" in sys.argv[1:]
sys.argv = [sys.argv[0]]  # modul rantai membaca argv sendiri; kandidatnya diganti di bawah
spec.loader.exec_module(chain)
from native_postgres import NativePostgres  # noqa: E402

CAND = sorted((ROOT / "supabase/migrations").glob("*_wa_antrian_kirim.sql"))[0].name
chain.CAND = CAND
chain.BASELINE = BASELINE
BIN = Path(args[0] if args else os.environ.get("PG_BIN", "/usr/lib/postgresql/16/bin"))

SUITE = (ROOT / "scripts/wa-antrian-suite.sql").read_text()
DONE = "WA ANTRIAN PASS"


def main():
    os.makedirs("/opt/data", exist_ok=True)
    with NativePostgres(BIN) as db:
        chain.build_chain(db)
        try:
            out = db.sql(SUITE)
            ok, detail = out.splitlines()[-1] == DONE, out.splitlines()[-1]
        except RuntimeError as error:
            ok, detail = False, " | ".join(str(error).strip().splitlines()[:4])[:700]
    if BASELINE:
        print(("PASS RED (tanpa migrasi, suite gagal seperti seharusnya): " if not ok else "FAIL RED: lulus tanpa migrasi: ") + detail)
        return 0 if not ok else 1
    print(("PASS " if ok else "FAIL ") + detail)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
