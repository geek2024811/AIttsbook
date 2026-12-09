import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { db, getSetting } from '../db.ts';
import { getOrSynthesizeCustomLine, getOrSynthesizeSegment } from '../mimoTts.ts';
import { scheduleRollingPrefetch } from '../taskQueue.ts';
import { splitChapterIntoDualRole, splitChapterIntoSegments } from '../txtParser.ts';
import {
  generateBookMindmap,
  generateChapterScene,
  generateChapterScript,
} from '../aiEngine.ts';

export const publicRouter = Router();

function streamAudioFile(
  req: Parameters<Parameters<typeof publicRouter.get>[1]>[0],
  res: Parameters<Parameters<typeof publicRouter.get>[1]>[1],
  filePath: string,
  cached: boolean
) {
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = ext === '.wav' ? 'audio/wav' : 'audio/mpeg';

  res.setHeader('X-TTS-Cache', cached ? 'HIT' : 'MISS');
  res.setHeader('Accept-Ranges', 'bytes');

  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Content-Length': chunkSize,
      'Content-Type': contentType,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': contentType,
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

publicRouter.get('/status', (_req, res) => {
  const apiKeyConfigured = Boolean(getSetting('mimo_api_key').trim());
  const llmModel = getSetting('llm_model', 'mimo-v2-flash');
  res.json({ apiKeyConfigured, llmModel });
});

publicRouter.get('/voices', (_req, res) => {
  const voices = db
    .prepare(
      'SELECT id, name, description, model, preset_voice, style_prompt FROM voice_profiles WHERE is_enabled = 1 ORDER BY id ASC'
    )
    .all();
  res.json({ voices });
});

publicRouter.get('/books', (req, res) => {
  const q = String(req.query.q || '').trim();
  const category = String(req.query.category || '').trim();

  let sql = `
    SELECT b.*,
      (SELECT COUNT(*) FROM chapters c WHERE c.book_id = b.id) AS chapter_count,
      (SELECT COALESCE(SUM(c.word_count), 0) FROM chapters c WHERE c.book_id = b.id) AS total_words,
      (SELECT COUNT(*) FROM audio_segments a
         JOIN chapters c ON c.id = a.chapter_id
         WHERE c.book_id = b.id) AS cached_segments,
      rp.chapter_id AS progress_chapter_id,
      rp.seg_index AS progress_seg_index,
      rp.progress_percent AS progress_percent,
      rp.playback_mode AS progress_playback_mode,
      rp.updated_at AS progress_updated_at,
      pc.title AS progress_chapter_title,
      pc.chapter_index AS progress_chapter_index
    FROM books b
    LEFT JOIN reading_progress rp ON rp.book_id = b.id
    LEFT JOIN chapters pc ON pc.id = rp.chapter_id
    WHERE b.status = 'published'
  `;
  const params: Array<string | number> = [];

  if (category && category !== '全部') {
    sql += ' AND b.category = ?';
    params.push(category);
  }
  if (q) {
    sql += ' AND (b.title LIKE ? OR b.author LIKE ? OR b.description LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ' ORDER BY b.sort_order DESC, b.updated_at DESC';

  const books = db.prepare(sql).all(...params);
  res.json({ books });
});

publicRouter.get('/books/:id', (req, res) => {
  const bookId = Number(req.params.id);
  const book = db
    .prepare("SELECT * FROM books WHERE id = ? AND status = 'published'")
    .get(bookId) as Record<string, unknown> | undefined;

  if (!book) {
    res.status(404).json({ error: '书籍不存在或已下架' });
    return;
  }

  const chapters = db
    .prepare(
      `SELECT id, book_id, chapter_index, title, word_count,
        (SELECT COUNT(*) FROM audio_segments a WHERE a.chapter_id = chapters.id) AS cached_segments,
        CASE WHEN ai_script_json != '' THEN 1 ELSE 0 END AS has_ai_script
       FROM chapters
       WHERE book_id = ?
       ORDER BY chapter_index ASC`
    )
    .all(bookId);

  const progress = db
    .prepare(
      'SELECT chapter_id, seg_index, voice_id, progress_percent, playback_mode, updated_at FROM reading_progress WHERE book_id = ?'
    )
    .get(bookId);

  res.json({ book, chapters, progress: progress || null });
});

publicRouter.get('/chapters/:id', (req, res) => {
  const chapterId = Number(req.params.id);
  const voiceId = Number(req.query.voiceId || 0);

  const chapter = db
    .prepare(
      `SELECT c.*, b.title AS book_title, b.default_voice_id, b.status AS book_status, b.ai_mindmap_json
       FROM chapters c
       JOIN books b ON b.id = c.book_id
       WHERE c.id = ? AND b.status = 'published'`
    )
    .get(chapterId) as
    | {
        id: number;
        book_id: number;
        chapter_index: number;
        title: string;
        content: string;
        word_count: number;
        ai_script_json: string;
        ai_scene_prompt: string;
        ai_scene_svg: string;
        ai_scene_image_url: string;
        book_title: string;
        default_voice_id: number;
        ai_mindmap_json: string;
      }
    | undefined;

  if (!chapter) {
    res.status(404).json({ error: '章节不存在或所属书籍已下架' });
    return;
  }

  const paragraphs = chapter.content
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const segments = splitChapterIntoSegments(chapter.content);
  const dualSegments = splitChapterIntoDualRole(chapter.content);

  const effectiveVoiceId = voiceId || chapter.default_voice_id || 1;
  const cachedRows = db
    .prepare('SELECT seg_index FROM audio_segments WHERE chapter_id = ? AND voice_id = ?')
    .all(chapterId, effectiveVoiceId) as Array<{ seg_index: number }>;
  const cachedSet = new Set(cachedRows.map((r) => r.seg_index));

  const prevChapter = db
    .prepare(
      'SELECT id, title FROM chapters WHERE book_id = ? AND chapter_index < ? ORDER BY chapter_index DESC LIMIT 1'
    )
    .get(chapter.book_id, chapter.chapter_index);

  const nextChapter = db
    .prepare(
      'SELECT id, title FROM chapters WHERE book_id = ? AND chapter_index > ? ORDER BY chapter_index ASC LIMIT 1'
    )
    .get(chapter.book_id, chapter.chapter_index);

  res.json({
    chapter: {
      id: chapter.id,
      book_id: chapter.book_id,
      book_title: chapter.book_title,
      chapter_index: chapter.chapter_index,
      title: chapter.title,
      word_count: chapter.word_count,
      default_voice_id: chapter.default_voice_id,
      ai_script_json: chapter.ai_script_json,
      ai_scene_prompt: chapter.ai_scene_prompt,
      ai_scene_svg: chapter.ai_scene_svg || '',
      ai_scene_image_url: chapter.ai_scene_image_url || '',
      ai_mindmap_json: chapter.ai_mindmap_json,
    },
    paragraphs,
    segments: segments.map((s) => ({
      ...s,
      cached: cachedSet.has(s.segIndex),
    })),
    dualSegments,
    prevChapter: prevChapter || null,
    nextChapter: nextChapter || null,
  });
});

// Standard single-voice TTS segment stream (supports optional quick mood styleOverride)
publicRouter.get('/tts/segment', async (req, res) => {
  try {
    const chapterId = Number(req.query.chapterId);
    const segIndex = Number(req.query.segIndex);
    const voiceId = Number(req.query.voiceId);
    const styleOverride = String(req.query.styleOverride || '').trim();

    if (!chapterId || Number.isNaN(segIndex) || !voiceId) {
      res.status(400).json({ error: '缺少必要参数 chapterId / segIndex / voiceId' });
      return;
    }

    const { filePath, cached } = await getOrSynthesizeSegment(
      chapterId,
      segIndex,
      voiceId,
      styleOverride
    );
    streamAudioFile(req, res, filePath, cached);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isNoKey = msg.startsWith('NO_API_KEY:');
    res.status(isNoKey ? 400 : 500).json({
      code: isNoKey ? 'NO_API_KEY' : 'TTS_ERROR',
      error: msg.replace('NO_API_KEY:', ''),
    });
  }
});

// Multi-role / Dual-role custom line synthesis & stream
publicRouter.post('/tts/custom-line', async (req, res) => {
  try {
    const { chapterId, text, voiceId, emotion } = req.body as {
      chapterId: number;
      text: string;
      voiceId: number;
      emotion?: string;
    };
    if (!chapterId || !text?.trim() || !voiceId) {
      res.status(400).json({ error: '缺少必要参数' });
      return;
    }
    const { filePath, cached } = await getOrSynthesizeCustomLine(
      Number(chapterId),
      text.trim(),
      Number(voiceId),
      String(emotion || '')
    );
    streamAudioFile(req, res, filePath, cached);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isNoKey = msg.startsWith('NO_API_KEY:');
    res.status(isNoKey ? 400 : 500).json({
      code: isNoKey ? 'NO_API_KEY' : 'TTS_ERROR',
      error: msg.replace('NO_API_KEY:', ''),
    });
  }
});

publicRouter.post('/tts/custom-preload', async (req, res) => {
  try {
    const { chapterId, text, voiceId, emotion } = req.body as {
      chapterId: number;
      text: string;
      voiceId: number;
      emotion?: string;
    };
    const result = await getOrSynthesizeCustomLine(
      Number(chapterId),
      String(text || '').trim(),
      Number(voiceId),
      String(emotion || '')
    );
    res.json({ ok: true, cached: result.cached });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ ok: false, error: msg.replace('NO_API_KEY:', '') });
  }
});

publicRouter.post('/tts/preload', async (req, res) => {
  try {
    const { chapterId, segIndex, voiceId, styleOverride } = req.body as {
      chapterId: number;
      segIndex: number;
      voiceId: number;
      styleOverride?: string;
    };
    const result = await getOrSynthesizeSegment(
      Number(chapterId),
      Number(segIndex),
      Number(voiceId),
      String(styleOverride || '')
    );
    res.json({ ok: true, cached: result.cached });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ ok: false, error: msg.replace('NO_API_KEY:', '') });
  }
});

// Rolling lookahead: prefetch current chapter + next 3 chapters silently in background
publicRouter.post('/tts/prefetch-ahead', (req, res) => {
  const { bookId, chapterId, voiceId, lookahead } = req.body as {
    bookId: number;
    chapterId: number;
    voiceId: number;
    lookahead?: number;
  };
  if (!bookId || !chapterId || !voiceId) {
    res.status(400).json({ error: '缺少参数' });
    return;
  }
  const info = scheduleRollingPrefetch(
    Number(bookId),
    Number(chapterId),
    Number(voiceId),
    Number(lookahead ?? 3)
  );
  res.json({ ok: true, ...info });
});

// Save detailed reading/listening progress
publicRouter.post('/progress', (req, res) => {
  const { bookId, chapterId, segIndex, voiceId, progressPercent, playbackMode } = req.body as {
    bookId: number;
    chapterId: number;
    segIndex: number;
    voiceId?: number;
    progressPercent?: number;
    playbackMode?: string;
  };
  if (!bookId || !chapterId) {
    res.status(400).json({ error: '参数不完整' });
    return;
  }
  const pct = Math.max(0, Math.min(100, Math.round(Number(progressPercent || 0))));
  db.prepare(
    `INSERT INTO reading_progress (book_id, chapter_id, seg_index, voice_id, progress_percent, playback_mode, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(book_id) DO UPDATE SET
       chapter_id = excluded.chapter_id,
       seg_index = excluded.seg_index,
       voice_id = COALESCE(excluded.voice_id, reading_progress.voice_id),
       progress_percent = excluded.progress_percent,
       playback_mode = COALESCE(excluded.playback_mode, reading_progress.playback_mode),
       updated_at = CURRENT_TIMESTAMP`
  ).run(
    Number(bookId),
    Number(chapterId),
    Number(segIndex || 0),
    voiceId ? Number(voiceId) : null,
    pct,
    playbackMode || 'single'
  );

  res.json({ ok: true });
});

// Live AI generation routes powered by Xiaomi MiMo LLM
publicRouter.post('/ai/books/:id/mindmap', async (req, res) => {
  try {
    const mindmap = await generateBookMindmap(Number(req.params.id));
    res.json({ mindmap, mindmapJson: JSON.stringify(mindmap) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '思维导图生成失败' });
  }
});

publicRouter.post('/ai/chapters/:id/script', async (req, res) => {
  try {
    const script = await generateChapterScript(Number(req.params.id));
    res.json({ script, scriptJson: JSON.stringify(script) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '多角色剧本分析失败' });
  }
});

publicRouter.post('/ai/chapters/:id/scene', async (req, res) => {
  try {
    const scene = await generateChapterScene(Number(req.params.id));
    res.json(scene);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '章节配图生成失败' });
  }
});
