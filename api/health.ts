import { isFirebaseAdminConfigured } from './_lib/firebaseAdmin.js';

export default function handler(_req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    ok: true,
    mode: 'production',
    runtime: 'vercel-serverless',
    sseEnabled: false,
    firebaseConfigured: isFirebaseAdminConfigured(),
  });
}
