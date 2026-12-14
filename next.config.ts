import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Dev logs print server-action arguments; those include API keys and passwords typed into
  // settings (Hermes API_SERVER_KEY, Anthropic key, SMTP password). VITA-154: keys are never logged.
  logging: { serverFunctions: false },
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
