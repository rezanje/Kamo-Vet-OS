"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { jagaEnterForm } from "@/lib/enter-tidak-simpan";
import { batalBom } from "./actions";

const kunciBaru = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}-batal`);

/** Batalkan dokumen (Owner). Alasan wajib; isi berubah = kunci baru, klik ulang dengan isi sama aman. */
export function BatalBom({ docId, noDok }: { docId: string; noDok: string }) {
  const router = useRouter();
  const [buka, setBuka] = useState(false);
  const [alasan, setAlasan] = useState("");
  const [galat, setGalat] = useState<string | null>(null);
  const [pending, mulai] = useTransition();
  const kunci = useRef(kunciBaru());
  if (!buka) return <button type="button" className="btn-def" style={{ padding: "2px 10px", fontSize: 10.5 }} onClick={() => setBuka(true)}>Batalkan</button>;
  return (
    <div onKeyDownCapture={jagaEnterForm} style={{ display: "grid", gap: 4, minWidth: 220 }}>
      <input className="fi" aria-label={`Alasan batal ${noDok}`} placeholder="Alasan (min. 5 huruf)" maxLength={300} value={alasan}
        onChange={e => { setAlasan(e.target.value); kunci.current = kunciBaru(); setGalat(null); }} />
      <div style={{ display: "flex", gap: 6 }}>
        <button type="button" className="btn-acc" style={{ padding: "2px 10px", fontSize: 10.5 }} disabled={pending || alasan.trim().length < 5}
          onClick={() => mulai(async () => {
            const res = await batalBom({ doc_id: docId, alasan, request_key: kunci.current });
            if (res.ok) router.refresh(); else setGalat(res.error);
          })}>{pending ? "Memproses…" : "Ya, batalkan"}</button>
        <button type="button" className="btn-def" style={{ padding: "2px 10px", fontSize: 10.5 }} onClick={() => { setBuka(false); setAlasan(""); setGalat(null); }}>Tutup</button>
      </div>
      {galat && <span role="alert" style={{ fontSize: 10.5, color: "#b91c1c" }}>{galat}</span>}
    </div>
  );
}
