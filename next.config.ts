import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Only tests set this, so their synthetic build never replaces .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  logging: {
    // Development-only: Next.js otherwise prints each Server Function call
    // with its arguments, which include applicant contact and medical data.
    serverFunctions: false,
  },
};

export default nextConfig;
