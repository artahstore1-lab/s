import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { createApiApp } from './server/apiApp';
import { nodeSmtpAdapter } from './server/nodeSmtp';
import { MAX_API_BODY_BYTES, pageSecurityHeaders } from './server/security';

const PORT = Number(process.env.PORT) || 3000;

async function readNodeRequestBody(req: Request): Promise<Uint8Array | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') {
    return undefined;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    total += buffer.byteLength;
    if (total > MAX_API_BODY_BYTES) {
      throw new Error('request body too large');
    }
    chunks.push(buffer);
  }
  if (chunks.length === 0) return undefined;
  return new Uint8Array(Buffer.concat(chunks));
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    for (const [name, value] of Object.entries(pageSecurityHeaders())) {
      res.setHeader(name, value);
    }
    next();
  });
  const apiApp = createApiApp({ smtpAdapter: nodeSmtpAdapter, defaultPort: PORT });

  // Bridge all /api/* requests to the shared Web-Standard Hono router (identical logic to Cloudflare Workers)
  app.use('/api', async (req: Request, res: Response) => {
    try {
      const protocol = req.protocol || 'http';
      const host = req.get('host') || `localhost:${PORT}`;
      const url = `${protocol}://${host}${req.originalUrl}`;

      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          for (const item of value) headers.append(key, item);
        } else {
          headers.set(key, value);
        }
      }

      headers.set('x-ertah-client-ip', req.socket.remoteAddress || 'unknown');
      const bodyBytes = await readNodeRequestBody(req);
      const webRequest = new Request(url, {
        method: req.method,
        headers,
        body: bodyBytes ? (bodyBytes as unknown as BodyInit) : undefined,
      });

      const webResponse = await apiApp.fetch(webRequest, process.env);

      res.status(webResponse.status);
      webResponse.headers.forEach((value, key) => {
        if (key.toLowerCase() === 'transfer-encoding') return;
        res.setHeader(key, value);
      });

      const responseBuffer = Buffer.from(await webResponse.arrayBuffer());
      res.send(responseBuffer);
    } catch {
      res.status(500).json({
        error: 'حدث خطأ داخلي. حاول مرة أخرى لاحقاً.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ERTAH server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
