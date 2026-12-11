import type { ExecutionContext } from 'hono';
import { createApiApp } from './server/apiApp';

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
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return apiApp.fetch(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },
};
