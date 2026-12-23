import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    // Kalkylatorn flyttade in under Ekonomi 2026-08-22
    return [
      { source: "/kalkylator", destination: "/ekonomi/kalkyl", permanent: true },
      // Moms och bokföring sköts av redovisningsbyrån sedan december 2026
      { source: "/ekonomi/moms", destination: "/ekonomi", permanent: false },
      { source: "/ekonomi/kunskap", destination: "/ekonomi", permanent: false },
    ];
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "2mb",
    },
  },
};

export default nextConfig;
