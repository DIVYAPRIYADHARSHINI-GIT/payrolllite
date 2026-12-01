// The API documentation page at /docs.
//
// When the swagger-ui-dist package is installed the page is Swagger UI, where every route can be
// tried in the browser. If it is not, a plain page listing every route is served instead, so /docs
// always works. Both read the same OpenAPI document, which is generated from the route registry.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import express, { type Router } from 'express';
import { APP_NAME, VERSION } from '../context.ts';
import { ROLE_LABEL } from '../types.ts';
import type { RouteSpec } from './registry.ts';

/** The only files of the Swagger UI package that are ever served, with their content types. */
const SWAGGER_FILES: Record<string, string> = { 'swagger-ui.css': 'text/css', 'swagger-ui-bundle.js': 'application/javascript' };

type Asset = { name: string; type: string; body: Buffer };

/** The Swagger UI files, read once into memory, or null when the package is not installed. */
function swaggerAssets(): Asset[] | null {
  const resolver = createRequire(import.meta.url);
  for (const entry of ['swagger-ui-dist/package.json', 'swagger-ui-dist']) {
    try {
      const dir = path.dirname(resolver.resolve(entry));
      return Object.entries(SWAGGER_FILES).map(([name, type]) => ({ name, type, body: fs.readFileSync(path.join(dir, name)) }));
    } catch {
      // not installed, or this entry cannot be resolved: try the next one
    }
  }
  return null;
}

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);

const SWAGGER_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${APP_NAME} API documentation</title>
<link rel="stylesheet" href="/docs/assets/swagger-ui.css">
</head>
<body>
<div id="swagger-ui"></div>
<script src="/docs/assets/swagger-ui-bundle.js"></script>
<script src="/docs/init.js"></script>
</body>
</html>
`;

// Kept in its own file so the page needs no inline script.
const SWAGGER_INIT = `window.addEventListener('load', function () {
  window.ui = SwaggerUIBundle({
    url: '/api/openapi.json',
    dom_id: '#swagger-ui',
    deepLinking: true,
    presets: [SwaggerUIBundle.presets.apis],
    layout: 'BaseLayout',
    persistAuthorization: true,
    displayRequestDuration: true,
    docExpansion: 'list',
    defaultModelsExpandDepth: 0
  });
});
`;

const PLAIN_STYLE = `
:root { color-scheme: light dark; }
body { font: 15px/1.5 system-ui, -apple-system, 'Segoe UI', sans-serif; margin: 0 auto; max-width: 980px; padding: 28px 20px 60px; }
h1 { font-size: 24px; margin: 0 0 4px; }
h2 { font-size: 17px; margin: 30px 0 8px; }
p { margin: 6px 0; }
code { font: 13px ui-monospace, SFMono-Regular, Menlo, monospace; }
table { border-collapse: collapse; width: 100%; }
th, td { border-bottom: 1px solid rgba(128, 128, 128, 0.3); padding: 7px 8px; text-align: left; vertical-align: top; }
th { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; opacity: 0.7; }
.method { font: 600 12px ui-monospace, SFMono-Regular, Menlo, monospace; text-transform: uppercase; white-space: nowrap; }
.muted { opacity: 0.7; }
`;

function plainPage(routes: readonly RouteSpec[]): string {
  const tags = [...new Set(routes.map((route) => route.tag))];
  const sections = tags
    .map((tag) => {
      const rows = routes
        .filter((route) => route.tag === tag)
        .map((route) => {
          const roles = route.roles === 'public' ? 'Public' : route.roles.map((role) => ROLE_LABEL[role]).join(', ');
          return `<tr><td class="method">${route.method}</td><td><code>/api${escapeHtml(route.path)}</code></td><td>${escapeHtml(route.summary)}</td><td>${escapeHtml(roles)}</td></tr>`;
        })
        .join('\n');
      return `<h2>${escapeHtml(tag)}</h2>\n<table>\n<thead><tr><th>Method</th><th>Path</th><th>What it does</th><th>Who may call it</th></tr></thead>\n<tbody>\n${rows}\n</tbody>\n</table>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${APP_NAME} API documentation</title>
<link rel="stylesheet" href="/docs/plain.css">
</head>
<body>
<h1>${APP_NAME} API ${VERSION}</h1>
<p>Sign in with <code>POST /api/auth/login</code>, then send the token with every request as <code>Authorization: Bearer &lt;token&gt;</code>.</p>
<p>The full machine-readable description, with every parameter and request body, is the <a href="/api/openapi.json">OpenAPI document</a>.</p>
<p class="muted">This is the plain listing. The interactive Swagger UI is shown here when the swagger-ui-dist package is installed.</p>
${sections}
</body>
</html>
`;
}

/** Pages only: this policy replaces the "nothing may load" policy the JSON API is served with. */
const PAGE_POLICY = ["default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self' data:", "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join('; ');

export function docsRouter(routes: readonly RouteSpec[]): Router {
  const router = express.Router();
  const assets = swaggerAssets();
  const plain = assets ? null : plainPage(routes);

  router.use((_req, res, next) => {
    res.setHeader('Content-Security-Policy', PAGE_POLICY);
    next();
  });
  router.get('/', (_req, res) => {
    res.type('html').send(plain ?? SWAGGER_PAGE);
  });
  if (assets) {
    router.get('/init.js', (_req, res) => {
      res.type('application/javascript').send(SWAGGER_INIT);
    });
    for (const asset of assets) {
      router.get(`/assets/${asset.name}`, (_req, res) => {
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.type(asset.type).send(asset.body);
      });
    }
  } else {
    router.get('/plain.css', (_req, res) => {
      res.type('text/css').send(PLAIN_STYLE);
    });
  }
  return router;
}
