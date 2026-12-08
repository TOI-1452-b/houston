import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["postgres", "nodemailer", "pdfjs-dist", "@napi-rs/canvas"],
  // Reading: pdf.js standard fonts are read from disk at runtime (page-1 covers).
  outputFileTracingIncludes: { "/**": ["./node_modules/pdfjs-dist/standard_fonts/**"] },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
