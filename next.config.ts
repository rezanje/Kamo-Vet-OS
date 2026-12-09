import type { NextConfig } from "next";

// Di Vercel, lint dan typecheck dilewati saat build: keduanya sudah diwajibkan
// lewat "Technical checks" (lint, test, tsc, build) pada setiap PR ke main oleh
// ruleset repo. Mengulanginya di Vercel hanya menambah menit build berbayar dan
// memori build (build pernah gagal OOM 12 Nov 2026). Lokal & CI tetap memeriksa.
const diVercel = process.env.VERCEL === "1";

const nextConfig: NextConfig = {
  // Dev server sering dibuka lewat 127.0.0.1 (bukan localhost) saat pengujian
  // browser. Tanpa ini Next 15 menandainya sebagai cross-origin ke /_next/*.
  // Hanya berlaku di `next dev`, tidak memengaruhi produksi.
  allowedDevOrigins: ["127.0.0.1"],
  eslint: { ignoreDuringBuilds: diVercel },
  typescript: { ignoreBuildErrors: diVercel },
  experimental: {
    // Export Accurate bisa lebih besar dari batas bawaan Server Action (1 MB).
    // Validasi action membatasi barang 15 MB + kategori 1 MB.
    serverActions: { bodySizeLimit: "32mb" },
  },
};

export default nextConfig;
