import tailwind from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/**
 * Adds a Content-Security-Policy to the built page: scripts only from this site, and network
 * requests only to this site and the API. (Styles allow inline because the charts set them.)
 */
function contentSecurityPolicy(apiOrigin: string): Plugin {
  return {
    name: 'payrolllite-csp',
    apply: 'build',
    transformIndexHtml(html) {
      const policy = [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self'",
        `connect-src 'self' ${apiOrigin}`,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; ');
      return html.replace('<!--csp-->', `<meta http-equiv="Content-Security-Policy" content="${policy}" />`);
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const apiUrl = (env.VITE_API_URL ?? '').trim().replace(/\/+$/, '');

  let apiOrigin = '';
  if (command === 'build') {
    // A deployed site must know where its API is. Without this check a build would quietly
    // fall back to an address that only exists on the developer's computer.
    if (!apiUrl) {
      throw new Error('VITE_API_URL is not set. Set it to the address of the PayrollLite API (for example https://your-api.onrender.com) and build again.');
    }
    try {
      apiOrigin = new URL(apiUrl).origin;
    } catch {
      throw new Error(`VITE_API_URL is not a valid address: "${apiUrl}". It must start with https:// (or http:// for a local API).`);
    }
  }

  return {
    plugins: [react(), tailwind(), contentSecurityPolicy(apiOrigin)],
    build: { target: 'es2022', chunkSizeWarningLimit: 800 },
    server: { port: 5340, strictPort: true },
    preview: { port: 5340, strictPort: true },
  };
});