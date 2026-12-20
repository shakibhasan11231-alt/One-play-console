import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const UPLOAD_DIR = path.resolve(__dirname, 'uploads', 'apks');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function isZipHeader(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

async function startServer() {
  const app = express();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post(
    '/api/apks',
    express.raw({ type: 'application/octet-stream', limit: '150mb' }),
    (req, res) => {
      try {
        const body = req.body;
        if (!Buffer.isBuffer(body) || body.length < 64) {
          res.status(400).json({ error: 'Empty or invalid APK binary payload.' });
          return;
        }
        if (!isZipHeader(body)) {
          res.status(400).json({ error: 'Uploaded file is not a valid Android APK archive.' });
          return;
        }

        const sha256 = crypto.createHash('sha256').update(body).digest('hex');
        const randomPart = crypto.randomBytes(6).toString('hex');
        const apkFileId = `apk_${Date.now()}_${randomPart}`;
        const destPath = path.join(UPLOAD_DIR, `${apkFileId}.apk`);

        fs.writeFileSync(destPath, body);

        res.status(201).json({
          apkFileId,
          sizeBytes: body.length,
          sha256,
        });
      } catch (err) {
        console.error('APK upload failed:', err);
        res.status(500).json({ error: 'Failed to store APK binary on server.' });
      }
    }
  );

  app.get('/api/apks/:apkFileId/download', (req, res) => {
    const { apkFileId } = req.params;
    if (!SAFE_ID_REGEX.test(apkFileId)) {
      res.status(400).json({ error: 'Invalid APK identifier.' });
      return;
    }

    const filePath = path.join(UPLOAD_DIR, `${apkFileId}.apk`);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'APK binary not found on server.' });
      return;
    }

    const requestedName = typeof req.query.filename === 'string' ? req.query.filename : `${apkFileId}.apk`;
    const safeFilename = requestedName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const finalName = safeFilename.toLowerCase().endsWith('.apk') ? safeFilename : `${safeFilename}.apk`;

    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${finalName}"`);
    res.sendFile(filePath);
  });

  app.delete('/api/apks/:apkFileId', (req, res) => {
    const { apkFileId } = req.params;
    if (!SAFE_ID_REGEX.test(apkFileId)) {
      res.status(400).json({ error: 'Invalid APK identifier.' });
      return;
    }
    const filePath = path.join(UPLOAD_DIR, `${apkFileId}.apk`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    res.json({ deleted: true });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OpenPlay server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup error:', err);
  process.exit(1);
});
