import { getBackendHealthMeta } from './_lib/firebaseAdmin.js';
import {
  sendJson,
  setSecurityHeaders,
  type ApiRequest,
  type ApiResponse,
} from './_lib/pinSecurity.js';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  setSecurityHeaders(res);

  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    return;
  }

  const meta = getBackendHealthMeta();
  sendJson(res, 200, {
    ok: true,
    service: 'alam-khan-building-api',
    mode: 'production',
    runtime: 'vercel-serverless',
    sseEnabled: false,
    timestamp: new Date().toISOString(),
    firebaseConfigured: meta.firebaseConfigured,
    credentialSource: meta.credentialSource,
    projectId: meta.projectId,
    databaseId: meta.databaseId,
    configErrorCode: meta.configErrorCode,
    endpoints: {
      health: '/api/health',
      sharedAdminLogin: '/api/auth/shared-admin-login',
      tenantPinLogin: '/api/auth/tenant-pin-login',
      database: '/api/database',
    },
  });
}
