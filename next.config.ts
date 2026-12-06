import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The browser tests run their own dev server next to yours; a separate build folder keeps the two apart.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Parsing/export libraries run only on the server and must not be bundled.
  serverExternalPackages: ['@prisma/client', 'unpdf', 'mammoth', 'docx', 'pdf-lib', 'jszip'],
  // Uploaded files live in ./storage (outside ./public) and are never served statically.
  poweredByHeader: false,
  // No floating dev badge over the page.
  devIndicators: false,
  // Lets the dev server be opened through a VS Code forwarded port.
  allowedDevOrigins: ['*.devtunnels.ms'],
};

export default nextConfig;
