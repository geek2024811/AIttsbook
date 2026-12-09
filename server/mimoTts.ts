import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { AUDIO_CACHE_DIR, VOICES_DIR, db, getSetting } from './db.ts';
import { splitChapterIntoSegments } from './txtParser.ts';

export interface VoiceProfileRow {
  id: number;
  name: string;
  description: string;
  model: 'mimo-v2.5-tts' | 'mimo-v2.5-tts-voicedesign' | 'mimo-v2.5-tts-voiceclone';
  preset_voice: string;
  style_prompt: string;
  ref_audio_path: string;
  is_enabled: number;
}

const inflightSyntheses = new Map<string, Promise<{ filePath: string; cached: boolean }>>();

export function computeSegmentHash(
  text: string,
  voice: VoiceProfileRow,
  styleOverride = ''
): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        text: text.trim(),
        model: voice.model,
        preset_voice: voice.preset_voice || '',
        style_prompt: voice.style_prompt || '',
        style_override: styleOverride.trim(),
        ref_audio_path: voice.ref_audio_path || '',
      })
    )
    .digest('hex')
    .slice(0, 24);
}

export function getVoiceById(voiceId: number): VoiceProfileRow | undefined {
  return db.prepare('SELECT * FROM voice_profiles WHERE id = ?').get(voiceId) as
    | VoiceProfileRow
    | undefined;
}

export async function callMiMoTtsApi(
  text: string,
  voice: VoiceProfileRow,
  styleOverride = ''
): Promise<Buffer> {
  const apiKey = getSetting('mimo_api_key').trim();
  const baseUrl = (getSetting('mimo_base_url') || 'https://api.xiaomimimo.com/v1').replace(
    /\/+$/,
    ''
  );

  if (!apiKey) {
    throw new Error('NO_API_KEY:尚未配置小米 MiMo API Key，请先到管理后台「系统设置」中填写。');
  }

  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  const audio: Record<string, unknown> = { format: 'mp3' };

  const combinedStyle = [voice.style_prompt?.trim(), styleOverride.trim()]
    .filter(Boolean)
    .join('；');

  if (voice.model === 'mimo-v2.5-tts') {
    if (combinedStyle) {
      messages.push({ role: 'user', content: combinedStyle });
    }
    messages.push({ role: 'assistant', content: text });
    audio.voice = voice.preset_voice?.trim() || 'mimo_default';
  } else if (voice.model === 'mimo-v2.5-tts-voicedesign') {
    const desc = combinedStyle || '自然温暖、吐字清晰的中文有声书旁白音色';
    messages.push({ role: 'user', content: desc });
    messages.push({ role: 'assistant', content: text });
  } else if (voice.model === 'mimo-v2.5-tts-voiceclone') {
    if (!voice.ref_audio_path) {
      throw new Error('该声音复刻音色尚未上传参考音频样本（WAV/MP3）。');
    }
    const fullRefPath = path.join(VOICES_DIR, path.basename(voice.ref_audio_path));
    if (!fs.existsSync(fullRefPath)) {
      throw new Error('参考音频文件不存在，请重新上传。');
    }
    const refBuf = fs.readFileSync(fullRefPath);
    const ext = path.extname(fullRefPath).toLowerCase();
    const mime = ext === '.wav' ? 'audio/wav' : 'audio/mpeg';
    const dataUri = `data:${mime};base64,${refBuf.toString('base64')}`;
    if (combinedStyle) {
      messages.push({ role: 'user', content: combinedStyle });
    }
    messages.push({ role: 'assistant', content: text });
    audio.voice = dataUri;
  } else {
    throw new Error(`不支持的模型类型: ${voice.model}`);
  }

  const endpoint = `${baseUrl}/chat/completions`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'api-key': apiKey,
    },
    body: JSON.stringify({
      model: voice.model,
      messages,
      audio,
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`小米 MiMo API 调用失败 (${resp.status}): ${errText.slice(0, 300)}`);
  }

  const json = (await resp.json()) as {
    choices?: Array<{
      message?: {
        audio?: { data?: string };
      };
    }>;
    error?: { message?: string };
  };

  if (json.error?.message) {
    throw new Error(`小米 MiMo API 返回错误: ${json.error.message}`);
  }

  const base64Audio = json.choices?.[0]?.message?.audio?.data;
  if (!base64Audio) {
    throw new Error('小米 MiMo API 响应中未包含音频数据 (choices[0].message.audio.data 为空)');
  }

  const cleaned = base64Audio.includes(',') ? base64Audio.split(',').pop()! : base64Audio;
  return Buffer.from(cleaned, 'base64');
}

export async function getOrSynthesizeSegment(
  chapterId: number,
  segIndex: number,
  voiceId: number,
  styleOverride = ''
): Promise<{ filePath: string; cached: boolean }> {
  const chapter = db
    .prepare('SELECT id, book_id, content FROM chapters WHERE id = ?')
    .get(chapterId) as { id: number; book_id: number; content: string } | undefined;

  if (!chapter) throw new Error('章节不存在');

  const voice = getVoiceById(voiceId);
  if (!voice) throw new Error('音色配置不存在');

  const segments = splitChapterIntoSegments(chapter.content);
  const seg = segments[segIndex];
  if (!seg) throw new Error(`段落索引越界: ${segIndex}`);

  // If custom mood/style override is active, route through custom cache so standard cache stays pure
  if (styleOverride.trim()) {
    return getOrSynthesizeCustomLine(chapterId, seg.text, voiceId, styleOverride);
  }

  const textHash = computeSegmentHash(seg.text, voice);

  const existing = db
    .prepare(
      'SELECT file_path, text_hash FROM audio_segments WHERE chapter_id = ? AND voice_id = ? AND seg_index = ?'
    )
    .get(chapterId, voiceId, segIndex) as { file_path: string; text_hash: string } | undefined;

  if (existing && existing.text_hash === textHash) {
    const absPath = path.join(AUDIO_CACHE_DIR, existing.file_path);
    if (fs.existsSync(absPath) && fs.statSync(absPath).size > 0) {
      return { filePath: absPath, cached: true };
    }
  }

  const hashHit = db
    .prepare('SELECT file_path, file_size FROM audio_segments WHERE text_hash = ? LIMIT 1')
    .get(textHash) as { file_path: string; file_size: number } | undefined;

  if (hashHit) {
    const absPath = path.join(AUDIO_CACHE_DIR, hashHit.file_path);
    if (fs.existsSync(absPath) && fs.statSync(absPath).size > 0) {
      db.prepare(
        `INSERT INTO audio_segments (chapter_id, voice_id, seg_index, text_hash, file_path, file_size)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(chapter_id, voice_id, seg_index)
         DO UPDATE SET text_hash = excluded.text_hash, file_path = excluded.file_path, file_size = excluded.file_size`
      ).run(chapterId, voiceId, segIndex, textHash, hashHit.file_path, hashHit.file_size);
      return { filePath: absPath, cached: true };
    }
  }

  const lockKey = `seg:${chapterId}:${voiceId}:${segIndex}:${textHash}`;
  const inflight = inflightSyntheses.get(lockKey);
  if (inflight) return inflight;

  const promise = (async () => {
    try {
      const audioBuf = await callMiMoTtsApi(seg.text, voice);
      const relDir = path.join(`book_${chapter.book_id}`, `ch_${chapter.id}`);
      const absDir = path.join(AUDIO_CACHE_DIR, relDir);
      fs.mkdirSync(absDir, { recursive: true });

      const isWav = audioBuf.length >= 4 && audioBuf.subarray(0, 4).toString('ascii') === 'RIFF';
      const ext = isWav ? 'wav' : 'mp3';
      const relPath = path.join(relDir, `v${voiceId}_s${segIndex}_${textHash.slice(0, 8)}.${ext}`);
      const absPath = path.join(AUDIO_CACHE_DIR, relPath);

      fs.writeFileSync(absPath, audioBuf);

      db.prepare(
        `INSERT INTO audio_segments (chapter_id, voice_id, seg_index, text_hash, file_path, file_size)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(chapter_id, voice_id, seg_index)
         DO UPDATE SET text_hash = excluded.text_hash, file_path = excluded.file_path, file_size = excluded.file_size`
      ).run(chapterId, voiceId, segIndex, textHash, relPath, audioBuf.length);

      return { filePath: absPath, cached: false };
    } finally {
      inflightSyntheses.delete(lockKey);
    }
  })();

  inflightSyntheses.set(lockKey, promise);
  return promise;
}

/**
 * Synthesizes & caches any custom line (used by AI Multi-Role Drama mode, Dual-Role mode, and Mood Override)
 */
export async function getOrSynthesizeCustomLine(
  chapterId: number,
  text: string,
  voiceId: number,
  emotionOverride = ''
): Promise<{ filePath: string; cached: boolean }> {
  const voice = getVoiceById(voiceId);
  if (!voice) throw new Error('音色配置不存在');

  const cacheKey = computeSegmentHash(text, voice, emotionOverride);
  const existing = db
    .prepare('SELECT file_path FROM custom_audio_cache WHERE cache_key = ?')
    .get(cacheKey) as { file_path: string } | undefined;

  if (existing) {
    const absPath = path.join(AUDIO_CACHE_DIR, existing.file_path);
    if (fs.existsSync(absPath) && fs.statSync(absPath).size > 0) {
      return { filePath: absPath, cached: true };
    }
  }

  const lockKey = `custom:${cacheKey}`;
  const inflight = inflightSyntheses.get(lockKey);
  if (inflight) return inflight;

  const promise = (async () => {
    try {
      const audioBuf = await callMiMoTtsApi(text, voice, emotionOverride);
      const relDir = path.join('drama', `ch_${chapterId}`);
      const absDir = path.join(AUDIO_CACHE_DIR, relDir);
      fs.mkdirSync(absDir, { recursive: true });

      const isWav = audioBuf.length >= 4 && audioBuf.subarray(0, 4).toString('ascii') === 'RIFF';
      const ext = isWav ? 'wav' : 'mp3';
      const relPath = path.join(relDir, `v${voiceId}_${cacheKey}.${ext}`);
      const absPath = path.join(AUDIO_CACHE_DIR, relPath);
      fs.writeFileSync(absPath, audioBuf);

      db.prepare(
        `INSERT INTO custom_audio_cache (cache_key, chapter_id, file_path, file_size)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET file_path = excluded.file_path, file_size = excluded.file_size`
      ).run(cacheKey, chapterId, relPath, audioBuf.length);

      return { filePath: absPath, cached: false };
    } finally {
      inflightSyntheses.delete(lockKey);
    }
  })();

  inflightSyntheses.set(lockKey, promise);
  return promise;
}

export function exportChapterCachedMp3(chapterId: number, voiceId?: number): {
  buffer: Buffer;
  segmentCount: number;
  title: string;
} {
  const ch = db.prepare('SELECT id, title FROM chapters WHERE id = ?').get(chapterId) as
    | { id: number; title: string }
    | undefined;
  if (!ch) throw new Error('章节不存在');

  let rows: Array<{ file_path: string }>;
  if (voiceId) {
    rows = db
      .prepare(
        'SELECT file_path FROM audio_segments WHERE chapter_id = ? AND voice_id = ? ORDER BY seg_index ASC'
      )
      .all(chapterId, voiceId) as Array<{ file_path: string }>;
  } else {
    // Pick the voice with the most cached segments for this chapter
    const bestVoice = db
      .prepare(
        'SELECT voice_id, COUNT(*) as cnt FROM audio_segments WHERE chapter_id = ? GROUP BY voice_id ORDER BY cnt DESC LIMIT 1'
      )
      .get(chapterId) as { voice_id: number } | undefined;
    if (!bestVoice) {
      throw new Error('该章节尚无已缓存的音频片段，请先听一遍或在「整书预合成队列」中合成。');
    }
    rows = db
      .prepare(
        'SELECT file_path FROM audio_segments WHERE chapter_id = ? AND voice_id = ? ORDER BY seg_index ASC'
      )
      .all(chapterId, bestVoice.voice_id) as Array<{ file_path: string }>;
  }

  const buffers: Buffer[] = [];
  for (const r of rows) {
    const abs = path.join(AUDIO_CACHE_DIR, r.file_path);
    if (fs.existsSync(abs) && path.extname(abs).toLowerCase() === '.mp3') {
      buffers.push(fs.readFileSync(abs));
    }
  }
  if (buffers.length === 0) {
    throw new Error('未找到可合并的 MP3 缓存文件（请先合成该章节音频）');
  }
  return {
    buffer: Buffer.concat(buffers),
    segmentCount: buffers.length,
    title: ch.title,
  };
}

export function getAudioCacheStats(): { fileCount: number; totalBytes: number } {
  const r1 = db
    .prepare('SELECT COUNT(*) as cnt, COALESCE(SUM(file_size), 0) as total FROM audio_segments')
    .get() as { cnt: number; total: number };
  const r2 = db
    .prepare('SELECT COUNT(*) as cnt, COALESCE(SUM(file_size), 0) as total FROM custom_audio_cache')
    .get() as { cnt: number; total: number };
  return { fileCount: r1.cnt + r2.cnt, totalBytes: r1.total + r2.total };
}

export function clearAllAudioCache(): void {
  db.prepare('DELETE FROM audio_segments').run();
  db.prepare('DELETE FROM custom_audio_cache').run();
  if (fs.existsSync(AUDIO_CACHE_DIR)) {
    fs.rmSync(AUDIO_CACHE_DIR, { recursive: true, force: true });
    fs.mkdirSync(AUDIO_CACHE_DIR, { recursive: true });
  }
}
