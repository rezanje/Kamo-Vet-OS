import path from "node:path";
const WT = "/opt/data/kamo-wt-so-petugas";
export default {
  root: "/opt/data/cache/scratch/f2",
  resolve: {
    alias: {
      ...(process.env.F2_OLD ? { "@/components/PetugasPicker": "/opt/data/cache/scratch/f2/old/PetugasPicker.tsx" } : {}),
      "@": path.join(WT, "src"),
      react: path.join(WT, "node_modules/react"),
      "react-dom": path.join(WT, "node_modules/react-dom"),
    },
  },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: { outDir: process.env.F2_OLD ? "/opt/data/cache/scratch/f2/dist_old" : "/opt/data/cache/scratch/f2/dist_new", emptyOutDir: true, minify: false },
  esbuild: { jsx: "automatic" },
  oxc: { jsx: { runtime: "automatic" } },
};
