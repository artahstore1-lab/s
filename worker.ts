import type { ExecutionContext } from 'hono';
import { createApiApp } from './server/apiApp';
import { pageSecurityHeaders } from './server/security';

export interface AssetsBinding {
  fetch(input: Request | string | URL, init?: RequestInit): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS: AssetsBinding;
  [key: string]: unknown;
}

const apiApp = createApiApp();

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/') || url.pathname === '/sitemap.xml' || url.pathname === '/feed.xml') {
      return apiApp.fetch(request, env, ctx);
    }
    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(pageSecurityHeaders())) {
      headers.set(name, value);
    }
    if (url.protocol === 'https:') {
      headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
