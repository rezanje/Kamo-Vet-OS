import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SecHeader } from "../SecHeader";

// Andri 9 Des 2026: pojok kanan kepala halaman menampilkan logo utama Kamo Group, bukan teks "KAM🐾 PET CARE".
describe("SecHeader: merek perusahaan = logo Kamo Group", () => {
  const html = renderToStaticMarkup(<SecHeader num="01" title="DAFTAR" desc="Keterangan" />);

  it("tanpa action: gambar /kamo-logo.png, alt 'Kamo Group', ukuran eksplisit, tanpa teks PET CARE", () => {
    expect(html).toContain('src="/kamo-logo.png"');
    expect(html).toContain('alt="Kamo Group"');
    expect(html).toMatch(/<img[^>]*width="\d+"[^>]*height="\d+"|<img[^>]*height="\d+"[^>]*width="\d+"/);
    expect(html).not.toMatch(/PET CARE/i);
    expect(html).not.toContain("ti-paw");
  });

  it("lebar tetap sekitar 100px, tinggi otomatis (tanpa geser tata letak)", () => {
    const m = html.match(/<img[^>]*>/)![0];
    const w = Number(m.match(/width="(\d+)"/)![1]);
    expect(w).toBeGreaterThanOrEqual(90); expect(w).toBeLessThanOrEqual(110);
    expect(m).toMatch(/height:auto/);
  });

  it("dengan action: tombol tampil menggantikan logo (perilaku slot tidak berubah)", () => {
    const h = renderToStaticMarkup(<SecHeader num="02" title="T" desc="D" action={<button>Tambah</button>} />);
    expect(h).toContain("<button>Tambah</button>");
    expect(h).not.toContain("kamo-logo.png");
  });

  it("judul, nomor, dan keterangan tetap tampil", () => {
    expect(html).toContain(">01<"); expect(html).toContain(">DAFTAR<"); expect(html).toContain(">Keterangan<");
  });
});
