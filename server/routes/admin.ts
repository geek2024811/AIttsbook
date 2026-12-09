import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import { Router } from 'express';
import {
  COVERS_DIR,
  VOICES_DIR,
  db,
  getSetting,
  hashPassword,
  setSetting,
  verifyPassword,
} from '../db.ts';
import { requireAdmin, signAdminToken } from '../auth.ts';
import { decodeTxtBuffer, parseTxtToChapters } from '../txtParser.ts';
import {
  callMiMoTtsApi,
  clearAllAudioCache,
  exportChapterCachedMp3,
  getAudioCacheStats,
  getVoiceById,
} from '../mimoTts.ts';
import { controlBatchTask, createBatchTtsTask } from '../taskQueue.ts';
import { generateBookMindmap } from '../aiEngine.ts';

export const adminRouter = Router();

const memoryUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

const voiceUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, VOICES_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname) || '.wav';
      cb(null, `ref_${Date.now()}${ext.toLowerCase()}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const coverUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, COVERS_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname) || '.png';
      cb(null, `cover_${Date.now()}${ext.toLowerCase()}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
});

function getLanUrls(port: number): string[] {
  const nets = os.networkInterfaces();
  const urls: string[] = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

function maskKey(raw: string): string {
  if (!raw) return '';
  return raw.length > 8 ? `${raw.slice(0, 4)}****${raw.slice(-4)}` : '****';
}

// Admin Login
adminRouter.post('/login', (req, res) => {
  const { password } = req.body as { password?: string };
  const storedHash = getSetting('admin_password_hash');
  if (!password || !verifyPassword(password, storedHash)) {
    res.status(401).json({ error: '管理员密码错误（默认密码为 admin123）' });
    return;
  }
  res.json({ token: signAdminToken() });
});

adminRouter.use(requireAdmin);

adminRouter.get('/me', (_req, res) => {
  res.json({ ok: true });
});

adminRouter.get('/stats', (_req, res) => {
  const books = db
    .prepare(
      "SELECT COUNT(*) as total, SUM(CASE WHEN status='published' THEN 1 ELSE 0 END) as published FROM books"
    )
    .get() as { total: number; published: number };
  const chapters = (db.prepare('SELECT COUNT(*) as total FROM chapters').get() as { total: number })
    .total;
  const voices = (
    db.prepare('SELECT COUNT(*) as total FROM voice_profiles').get() as { total: number }
  ).total;
  const cache = getAudioCacheStats();
  res.json({
    totalBooks: books.total || 0,
    publishedBooks: books.published || 0,
    totalChapters: chapters || 0,
    totalVoices: voices || 0,
    cachedSegments: cache.fileCount,
    cacheBytes: cache.totalBytes,
    apiKeyConfigured: Boolean(getSetting('mimo_api_key').trim()),
  });
});

adminRouter.get('/books', (_req, res) => {
  const books = db
    .prepare(
      `SELECT b.*,
        (SELECT COUNT(*) FROM chapters c WHERE c.book_id = b.id) AS chapter_count,
        (SELECT COALESCE(SUM(c.word_count), 0) FROM chapters c WHERE c.book_id = b.id) AS total_words,
        (SELECT COUNT(*) FROM audio_segments a JOIN chapters c ON c.id = a.chapter_id WHERE c.book_id = b.id) AS cached_segments
       FROM books b
       ORDER BY b.sort_order DESC, b.id DESC`
    )
    .all();
  res.json({ books });
});

adminRouter.post('/books', (req, res) => {
  const { title, author, description, category, status, default_voice_id, cover_gradient, cover_url } =
    req.body as Record<string, string | number | undefined>;
  if (!title || !String(title).trim()) {
    res.status(400).json({ error: '书名不能为空' });
    return;
  }
  const result = db
    .prepare(
      `INSERT INTO books (title, author, description, category, status, default_voice_id, cover_gradient, cover_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(title).trim(),
      String(author || '佚名').trim(),
      String(description || '').trim(),
      String(category || '奇幻悬疑').trim(),
      status === 'published' ? 'published' : 'draft',
      default_voice_id ? Number(default_voice_id) : 1,
      String(cover_gradient || 'from-amber-800 via-orange-900 to-stone-950'),
      String(cover_url || '')
    );

  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(result.lastInsertRowid);
  res.json({ book });
});

adminRouter.post('/books/:id/cover', coverUpload.single('cover'), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: '请上传图片文件' });
    return;
  }
  const coverUrl = `/uploads/covers/${req.file.filename}`;
  db.prepare('UPDATE books SET cover_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
    coverUrl,
    Number(req.params.id)
  );
  res.json({ cover_url: coverUrl });
});

adminRouter.post('/books/:id/ai-mindmap', async (req, res) => {
  try {
    const mindmap = await generateBookMindmap(Number(req.params.id));
    res.json({ mindmap });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '生成失败' });
  }
});

adminRouter.patch('/books/:id', (req, res) => {
  const bookId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: '书籍不存在' });
    return;
  }

  const fields = [
    'title',
    'author',
    'description',
    'category',
    'status',
    'default_voice_id',
    'sort_order',
    'cover_gradient',
    'cover_url',
  ] as const;

  const updates: string[] = [];
  const values: Array<string | number | null> = [];
  for (const field of fields) {
    if (req.body[field] !== undefined) {
      updates.push(`${field} = ?`);
      values.push(req.body[field]);
    }
  }
  if (updates.length > 0) {
    updates.push('updated_at = CURRENT_TIMESTAMP');
    db.prepare(`UPDATE books SET ${updates.join(', ')} WHERE id = ?`).run(...values, bookId);
  }
  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId);
  res.json({ book });
});

adminRouter.delete('/books/:id', (req, res) => {
  db.prepare('DELETE FROM books WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

adminRouter.post('/books/import-txt', memoryUpload.single('file'), (req, res) => {
  try {
    let rawText = '';
    let defaultTitle = '未命名小说';

    if (req.file) {
      rawText = decodeTxtBuffer(req.file.buffer);
      defaultTitle = path.basename(req.file.originalname, path.extname(req.file.originalname));
    } else if (typeof req.body.text === 'string' && req.body.text.trim()) {
      rawText = req.body.text;
    } else {
      res.status(400).json({ error: '请上传 TXT 文件或粘贴小说文本' });
      return;
    }

    const title = String(req.body.title || defaultTitle).trim();
    const author = String(req.body.author || '佚名').trim();
    const category = String(req.body.category || '玄幻奇幻').trim();
    const description = String(
      req.body.description || `由 TXT 自动导入解析的小说《${title}》`
    ).trim();
    const publishNow = req.body.publishNow === 'true' || req.body.publishNow === true;
    const defaultVoiceId = Number(req.body.default_voice_id || 1);

    const parsedChapters = parseTxtToChapters(rawText, title);
    if (parsedChapters.length === 0) {
      res.status(400).json({ error: '未能从文本中提取到有效正文内容' });
      return;
    }

    const gradients = [
      'from-amber-800 via-orange-900 to-stone-950',
      'from-indigo-900 via-slate-900 to-zinc-950',
      'from-emerald-900 via-teal-950 to-stone-950',
      'from-rose-900 via-stone-900 to-neutral-950',
    ];
    const gradient = gradients[Math.floor(Math.random() * gradients.length)];

    const bookRes = db
      .prepare(
        `INSERT INTO books (title, author, description, category, status, default_voice_id, cover_gradient)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        title,
        author,
        description,
        category,
        publishNow ? 'published' : 'draft',
        defaultVoiceId,
        gradient
      );

    const bookId = Number(bookRes.lastInsertRowid);
    const insertCh = db.prepare(
      'INSERT INTO chapters (book_id, chapter_index, title, content, word_count) VALUES (?, ?, ?, ?, ?)'
    );

    parsedChapters.forEach((ch, idx) => {
      insertCh.run(bookId, idx + 1, ch.title, ch.content, ch.word_count);
    });

    res.json({
      bookId,
      title,
      chapterCount: parsedChapters.length,
      totalWords: parsedChapters.reduce((acc, c) => acc + c.word_count, 0),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '导入失败' });
  }
});

adminRouter.get('/books/:id/chapters', (req, res) => {
  const chapters = db
    .prepare(
      `SELECT id, book_id, chapter_index, title, content, word_count,
        (SELECT COUNT(*) FROM audio_segments a WHERE a.chapter_id = chapters.id) AS cached_segments
       FROM chapters WHERE book_id = ? ORDER BY chapter_index ASC`
    )
    .all(Number(req.params.id));
  res.json({ chapters });
});

adminRouter.post('/books/:id/chapters', (req, res) => {
  const bookId = Number(req.params.id);
  const { title, content } = req.body as { title?: string; content?: string };
  if (!title?.trim() || !content?.trim()) {
    res.status(400).json({ error: '章节标题和正文不能为空' });
    return;
  }
  const maxRow = db
    .prepare('SELECT COALESCE(MAX(chapter_index), 0) as m FROM chapters WHERE book_id = ?')
    .get(bookId) as { m: number };
  const wordCount = content.replace(/\s+/g, '').length;
  const r = db
    .prepare(
      'INSERT INTO chapters (book_id, chapter_index, title, content, word_count) VALUES (?, ?, ?, ?, ?)'
    )
    .run(bookId, maxRow.m + 1, title.trim(), content.trim(), wordCount);
  res.json({ id: Number(r.lastInsertRowid) });
});

adminRouter.patch('/chapters/:id', (req, res) => {
  const chId = Number(req.params.id);
  const { title, content } = req.body as { title?: string; content?: string };
  const existing = db.prepare('SELECT * FROM chapters WHERE id = ?').get(chId) as
    | { title: string; content: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: '章节不存在' });
    return;
  }
  const nextTitle = title !== undefined ? title.trim() : existing.title;
  const nextContent = content !== undefined ? content.trim() : existing.content;
  const wordCount = nextContent.replace(/\s+/g, '').length;
  db.prepare('UPDATE chapters SET title = ?, content = ?, word_count = ? WHERE id = ?').run(
    nextTitle,
    nextContent,
    wordCount,
    chId
  );
  res.json({ ok: true });
});

adminRouter.delete('/chapters/:id', (req, res) => {
  db.prepare('DELETE FROM chapters WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// Export cached chapter MP3 (concatenates all cached MP3 segments for offline listening!)
adminRouter.get('/chapters/:id/export-mp3', (req, res) => {
  try {
    const chId = Number(req.params.id);
    const voiceId = req.query.voiceId ? Number(req.query.voiceId) : undefined;
    const { buffer, title } = exportChapterCachedMp3(chId, voiceId);
    const safeName = encodeURIComponent(`${title}.mp3`);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${safeName}`);
    res.send(buffer);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '导出失败' });
  }
});

// Voices CRUD + Test
adminRouter.get('/voices', (_req, res) => {
  const voices = db.prepare('SELECT * FROM voice_profiles ORDER BY id ASC').all();
  res.json({ voices });
});

adminRouter.post('/voices', voiceUpload.single('ref_audio'), (req, res) => {
  const { name, description, model, preset_voice, style_prompt, is_enabled } = req.body as Record<
    string,
    string | undefined
  >;
  if (!name?.trim() || !model?.trim()) {
    res.status(400).json({ error: '音色名称和模型不能为空' });
    return;
  }
  const refAudioPath = req.file ? req.file.filename : '';
  if (model === 'mimo-v2.5-tts-voiceclone' && !refAudioPath) {
    res.status(400).json({ error: '声音复刻模型必须上传 5-15 秒清晰人声样本（WAV/MP3）' });
    return;
  }
  const r = db
    .prepare(
      `INSERT INTO voice_profiles (name, description, model, preset_voice, style_prompt, ref_audio_path, is_enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      name.trim(),
      (description || '').trim(),
      model.trim(),
      (preset_voice || '').trim(),
      (style_prompt || '').trim(),
      refAudioPath,
      is_enabled === '0' ? 0 : 1
    );
  const voice = db.prepare('SELECT * FROM voice_profiles WHERE id = ?').get(r.lastInsertRowid);
  res.json({ voice });
});

adminRouter.patch('/voices/:id', (req, res) => {
  const id = Number(req.params.id);
  const fields = ['name', 'description', 'model', 'preset_voice', 'style_prompt', 'is_enabled'] as const;
  const updates: string[] = [];
  const vals: Array<string | number> = [];
  for (const f of fields) {
    if (req.body[f] !== undefined) {
      updates.push(`${f} = ?`);
      vals.push(req.body[f]);
    }
  }
  if (updates.length > 0) {
    db.prepare(`UPDATE voice_profiles SET ${updates.join(', ')} WHERE id = ?`).run(...vals, id);
  }
  res.json({ voice: db.prepare('SELECT * FROM voice_profiles WHERE id = ?').get(id) });
});

adminRouter.delete('/voices/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = getVoiceById(id);
  if (existing?.ref_audio_path) {
    const p = path.join(VOICES_DIR, path.basename(existing.ref_audio_path));
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  db.prepare('DELETE FROM voice_profiles WHERE id = ?').run(id);
  res.json({ ok: true });
});

adminRouter.post('/voices/:id/test', async (req, res) => {
  try {
    const voice = getVoiceById(Number(req.params.id));
    if (!voice) {
      res.status(404).json({ error: '音色不存在' });
      return;
    }
    const text =
      String(req.body.text || '').trim() ||
      '十月的雾港总是比地图上冷三分，海风裹着雨丝拍打在老钟表铺的玻璃窗上。';
    const buf = await callMiMoTtsApi(text, voice);
    const isWav = buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'RIFF';
    res.setHeader('Content-Type', isWav ? 'audio/wav' : 'audio/mpeg');
    res.send(buf);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: msg.replace('NO_API_KEY:', '') });
  }
});

// Batch TTS Tasks
adminRouter.get('/tasks', (_req, res) => {
  const tasks = db
    .prepare(
      `SELECT t.*, b.title AS book_title, v.name AS voice_name
       FROM tts_tasks t
       JOIN books b ON b.id = t.book_id
       JOIN voice_profiles v ON v.id = t.voice_id
       ORDER BY t.id DESC
       LIMIT 30`
    )
    .all();
  res.json({ tasks });
});

adminRouter.post('/tasks', (req, res) => {
  try {
    const { bookId, voiceId, startChapterIndex, chapterLimit } = req.body as {
      bookId: number;
      voiceId: number;
      startChapterIndex?: number;
      chapterLimit?: number;
    };
    const taskId = createBatchTtsTask(
      Number(bookId),
      Number(voiceId),
      Number(startChapterIndex || 1),
      chapterLimit !== undefined ? Number(chapterLimit) : 3
    );
    res.json({ taskId });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '创建任务失败' });
  }
});

adminRouter.post('/tasks/:id/:action', (req, res) => {
  const action = req.params.action;
  if (action !== 'pause' && action !== 'resume' && action !== 'cancel') {
    res.status(400).json({ error: '无效操作' });
    return;
  }
  controlBatchTask(Number(req.params.id), action);
  res.json({ ok: true });
});

// Settings + LLM / Image API + LAN URLs for mobile access
adminRouter.get('/settings', (_req, res) => {
  const rawKey = getSetting('mimo_api_key');
  const rawLlmKey = getSetting('llm_api_key');
  const rawImgKey = getSetting('image_api_key');
  const cache = getAudioCacheStats();
  const port = Number(process.env.PORT || 3001);

  res.json({
    mimo_base_url: getSetting('mimo_base_url', 'https://api.xiaomimimo.com/v1'),
    mimo_api_key_masked: maskKey(rawKey),
    has_api_key: Boolean(rawKey.trim()),
    llm_model: getSetting('llm_model', 'mimo-v2-flash'),
    llm_base_url: getSetting('llm_base_url', ''),
    llm_api_key_masked: maskKey(rawLlmKey),
    image_base_url: getSetting('image_base_url', ''),
    image_model: getSetting('image_model', ''),
    image_api_key_masked: maskKey(rawImgKey),
    max_concurrency: Number(getSetting('max_concurrency', '2')),
    cache,
    lanUrls: getLanUrls(port),
  });
});

adminRouter.put('/settings', (req, res) => {
  const {
    mimo_base_url,
    mimo_api_key,
    llm_model,
    llm_base_url,
    llm_api_key,
    image_base_url,
    image_model,
    image_api_key,
    max_concurrency,
    new_admin_password,
  } = req.body as Record<string, string | number | undefined>;

  if (typeof mimo_base_url === 'string' && mimo_base_url.trim()) {
    setSetting('mimo_base_url', mimo_base_url.trim());
  }
  if (typeof mimo_api_key === 'string' && mimo_api_key.trim()) {
    setSetting('mimo_api_key', mimo_api_key.trim());
  }
  if (typeof llm_model === 'string' && llm_model.trim()) {
    setSetting('llm_model', llm_model.trim());
  }
  if (typeof llm_base_url === 'string') {
    setSetting('llm_base_url', llm_base_url.trim());
  }
  if (typeof llm_api_key === 'string' && llm_api_key.trim()) {
    setSetting('llm_api_key', llm_api_key.trim());
  }
  if (typeof image_base_url === 'string') {
    setSetting('image_base_url', image_base_url.trim());
  }
  if (typeof image_model === 'string') {
    setSetting('image_model', image_model.trim());
  }
  if (typeof image_api_key === 'string' && image_api_key.trim()) {
    setSetting('image_api_key', image_api_key.trim());
  }
  if (max_concurrency !== undefined) {
    const c = Math.max(1, Math.min(5, Number(max_concurrency) || 2));
    setSetting('max_concurrency', String(c));
  }
  if (typeof new_admin_password === 'string' && new_admin_password.trim().length >= 4) {
    setSetting('admin_password_hash', hashPassword(new_admin_password.trim()));
  }
  res.json({ ok: true });
});

adminRouter.delete('/cache', (_req, res) => {
  clearAllAudioCache();
  res.json({ ok: true });
});
