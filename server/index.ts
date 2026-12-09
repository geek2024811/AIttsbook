import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { COVERS_DIR, SCENES_DIR, VOICES_DIR, initDb } from './db.ts';
import { publicRouter } from './routes/public.ts';
import { adminRouter } from './routes/admin.ts';

initDb();

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Static assets (covers, voice samples & generated scenes)
app.use('/uploads/covers', express.static(COVERS_DIR));
app.use('/uploads/voices', express.static(VOICES_DIR));
app.use('/uploads/scenes', express.static(SCENES_DIR));

// API routes
app.use('/api/public', publicRouter);
app.use('/api/admin', adminRouter);

// Serve built frontend in production
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[声阅阁 API] 服务已启动: http://127.0.0.1:${PORT}`);
});
