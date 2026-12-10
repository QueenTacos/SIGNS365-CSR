import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",           // static site; all data comes from Supabase with RLS
  reactStrictMode: true,
  poweredByHeader: false,
};
export default nextConfig;
