import { Hono } from 'hono';
import {
  decodeTxtBytes,
  parseTxtToChapters,
  splitChapterIntoDualRole,
  splitChapterIntoSegments,
} from './textUtils';
import { generateArtisticCoverSvg } from './coverGenerator';

interface Env {
  DB: D1Database;
  AUDIO_BUCKET: R2Bucket;
  ASSETS?: Fetcher;
  ADMIN_PASSWORD?: string;
}

interface VoiceProfile {
  id: number;
  name: string;
  description: string;
  model: 'mimo-v2.5-tts' | 'mimo-v2.5-tts-voicedesign' | 'mimo-v2.5-tts-voiceclone';
  preset_voice: string;
  style_prompt: string;
  ref_audio_path: string;
  is_enabled: number;
}

const app = new Hono<{ Bindings: Env }>();

// --- Web Crypto & Binary Helpers ---

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(buf));
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.includes(',') ? b64.split(',').pop()! : b64;
  const bin = atob(cleaned);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64UrlEncode(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  return bytesToBase64(bytes).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function b64UrlDecode(input: string): string {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  const bytes = base64ToBytes(input.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return new TextDecoder().decode(bytes);
}

async function getSetting(db: D1Database, key: string, fallback = ''): Promise<string> {
  const row = await db
    .prepare('SELECT value FROM system_settings WHERE key = ?')
    .bind(key)
    .first<{ value: string }>();
  return row ? row.value : fallback;
}

async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare(
      'INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    )
    .bind(key, value)
    .run();
}

async function getJwtSecret(db: D1Database): Promise<string> {
  let secret = await getSetting(db, 'jwt_secret');
  if (!secret) {
    const rand = new Uint8Array(32);
    crypto.getRandomValues(rand);
    secret = bytesToHex(rand);
    await setSetting(db, 'jwt_secret', secret);
  }
  return secret;
}

async function signToken(db: D1Database): Promise<string> {
  const secret = await getJwtSecret(db);
  const payload = b64UrlEncode(
    JSON.stringify({ role: 'admin', exp: Date.now() + 7 * 24 * 60 * 60 * 1000 })
  );
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return `${payload}.${b64UrlEncode(new Uint8Array(sig))}`;
}

async function verifyToken(db: D1Database, token: string): Promise<boolean> {
  try {
    const [payload, sig] = token.split('.');
    if (!payload || !sig) return false;
    const secret = await getJwtSecret(db);
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const expectedSig = b64UrlEncode(
      new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)))
    );
    if (sig !== expectedSig) return false;
    const parsed = JSON.parse(b64UrlDecode(payload)) as { role?: string; exp?: number };
    return parsed.role === 'admin' && (parsed.exp || 0) > Date.now();
  } catch {
    return false;
  }
}

async function verifyAdminPassword(env: Env, password: string): Promise<boolean> {
  const stored = await getSetting(env.DB, 'admin_password_sha256');
  if (stored) {
    const [salt, hash] = stored.split(':');
    if (salt && hash) {
      const check = await sha256Hex(`${salt}:${password}`);
      return check === hash;
    }
  }
  const fallback = env.ADMIN_PASSWORD || 'admin123';
  return password === fallback;
}

async function saveAdminPassword(db: D1Database, password: string): Promise<void> {
  const saltBytes = new Uint8Array(12);
  crypto.getRandomValues(saltBytes);
  const salt = bytesToHex(saltBytes);
  const hash = await sha256Hex(`${salt}:${password}`);
  await setSetting(db, 'admin_password_sha256', `${salt}:${hash}`);
}

function maskKey(raw: string): string {
  if (!raw) return '';
  return raw.length > 8 ? `${raw.slice(0, 4)}****${raw.slice(-4)}` : '****';
}

// --- Lightweight Self-Pruning System Logs (max 300 rows in D1) ---

type LogLevel = 'info' | 'warn' | 'error';
type LogCategory = 'tts' | 'ai' | 'book' | 'admin' | 'system';

async function writeLog(
  db: D1Database,
  level: LogLevel,
  category: LogCategory,
  message: string,
  detail = '',
  durationMs = 0
): Promise<void> {
  try {
    await db
      .prepare(
        'INSERT INTO system_logs (level, category, message, detail, duration_ms) VALUES (?, ?, ?, ?, ?)'
      )
      .bind(level, category, message.slice(0, 240), detail.slice(0, 1200), Math.max(0, Math.round(durationMs)))
      .run();
    // Keep only latest 300 logs to prevent D1 bloat
    if (Math.random() < 0.15) {
      await db
        .prepare(
          'DELETE FROM system_logs WHERE id <= (SELECT id FROM system_logs ORDER BY id DESC LIMIT 1 OFFSET 300)'
        )
        .run();
    }
  } catch {
    // Logging must never break primary request flow
  }
}

function normalizeTtsText(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u3000+/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/([。！？…])\1{2,}/g, '$1$1')
    .trim();
}

const HUMAN_DELIVERY_HINT =
  '采用真实自然的有声书真人演播方式，带有自然呼吸气口、真实语调起伏与松弛感，避免机械播音腔';

// --- Xiaomi MiMo-V2.5-TTS + R2 Permanent Cache ---

async function callMiMoTts(
  env: Env,
  text: string,
  voice: VoiceProfile,
  styleOverride = ''
): Promise<{ bytes: Uint8Array; ext: 'mp3' | 'wav' }> {
  const startedAt = Date.now();
  const cleanText = normalizeTtsText(text);
  const apiKey = (await getSetting(env.DB, 'mimo_api_key')).trim();
  const baseUrl = (
    (await getSetting(env.DB, 'mimo_base_url')) || 'https://api.xiaomimimo.com/v1'
  ).replace(/\/+$/, '');

  if (!apiKey) {
    throw new Error('NO_API_KEY:尚未配置小米 MiMo API Key，请先到管理后台「API 与 AI 模型设置」中填写。');
  }

  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  const audio: Record<string, unknown> = { format: 'mp3' };
  const baseStyle = voice.style_prompt?.trim() || '';
  const override = styleOverride.trim();
  const rawCombined = [baseStyle, override].filter(Boolean).join('；');
  const combinedStyle =
    rawCombined && rawCombined.length >= 28
      ? rawCombined
      : [rawCombined, HUMAN_DELIVERY_HINT].filter(Boolean).join('；');

  if (voice.model === 'mimo-v2.5-tts') {
    if (combinedStyle) messages.push({ role: 'user', content: combinedStyle });
    messages.push({ role: 'assistant', content: cleanText });
    audio.voice = voice.preset_voice?.trim() || 'mimo_default';
  } else if (voice.model === 'mimo-v2.5-tts-voicedesign') {
    messages.push({
      role: 'user',
      content: combinedStyle || '自然温暖、带真实呼吸感与语调起伏的中文真人有声书旁白',
    });
    messages.push({ role: 'assistant', content: cleanText });
  } else if (voice.model === 'mimo-v2.5-tts-voiceclone') {
    if (!voice.ref_audio_path) throw new Error('声音复刻音色尚未上传参考音频样本');
    const obj = await env.AUDIO_BUCKET.get(`voices/${voice.ref_audio_path}`);
    if (!obj) throw new Error('R2 中未找到参考音频样本，请重新上传');
    const refBytes = new Uint8Array(await obj.arrayBuffer());
    const mime = voice.ref_audio_path.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg';
    if (combinedStyle) messages.push({ role: 'user', content: combinedStyle });
    messages.push({ role: 'assistant', content: cleanText });
    audio.voice = `data:${mime};base64,${bytesToBase64(refBytes)}`;
  }

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'api-key': apiKey,
    },
    body: JSON.stringify({ model: voice.model, messages, audio }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    const errMsg = `小米 MiMo API 调用失败 (${resp.status}): ${errText.slice(0, 300)}`;
    await writeLog(env.DB, 'error', 'tts', `TTS 合成失败 [${voice.name}]`, errMsg, Date.now() - startedAt);
    throw new Error(errMsg);
  }

  const json = (await resp.json()) as {
    choices?: Array<{ message?: { audio?: { data?: string } } }>;
    error?: { message?: string };
  };
  if (json.error?.message) {
    await writeLog(env.DB, 'error', 'tts', `TTS 返回错误 [${voice.name}]`, json.error.message, Date.now() - startedAt);
    throw new Error(`小米 MiMo API 错误: ${json.error.message}`);
  }
  const b64 = json.choices?.[0]?.message?.audio?.data;
  if (!b64) {
    await writeLog(env.DB, 'error', 'tts', `TTS 未返回音频 [${voice.name}]`, cleanText.slice(0, 80), Date.now() - startedAt);
    throw new Error('小米 MiMo API 未返回音频数据');
  }

  const bytes = base64ToBytes(b64);
  const isWav =
    bytes.length >= 4 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46;
  await writeLog(
    env.DB,
    'info',
    'tts',
    `TTS 合成成功 [${voice.name}] ${cleanText.length}字 (${Math.round(bytes.length / 1024)}KB)`,
    `模型: ${voice.model}${override ? ` | 情绪: ${override}` : ''}`,
    Date.now() - startedAt
  );
  return { bytes, ext: isWav ? 'wav' : 'mp3' };
}

async function getOrSynthesizeSegment(
  env: Env,
  chapterId: number,
  segIndex: number,
  voiceId: number,
  styleOverride = ''
): Promise<{ r2Key: string; cached: boolean; contentType: string }> {
  const chapter = await env.DB.prepare('SELECT id, book_id, content FROM chapters WHERE id = ?')
    .bind(chapterId)
    .first<{ id: number; book_id: number; content: string }>();
  if (!chapter) throw new Error('章节不存在');

  const voice = await env.DB.prepare('SELECT * FROM voice_profiles WHERE id = ?')
    .bind(voiceId)
    .first<VoiceProfile>();
  if (!voice) throw new Error('音色不存在');

  const segments = splitChapterIntoSegments(chapter.content);
  const seg = segments[segIndex];
  if (!seg) throw new Error(`段落索引越界: ${segIndex}`);

  if (styleOverride.trim()) {
    return getOrSynthesizeCustomLine(env, chapterId, seg.text, voiceId, styleOverride);
  }

  const textHash = (
    await sha256Hex(
      JSON.stringify({
        text: seg.text.trim(),
        model: voice.model,
        preset_voice: voice.preset_voice || '',
        style_prompt: voice.style_prompt || '',
        ref_audio_path: voice.ref_audio_path || '',
      })
    )
  ).slice(0, 24);

  const existing = await env.DB.prepare(
    'SELECT file_path, text_hash FROM audio_segments WHERE chapter_id = ? AND voice_id = ? AND seg_index = ?'
  )
    .bind(chapterId, voiceId, segIndex)
    .first<{ file_path: string; text_hash: string }>();

  if (existing && existing.text_hash === textHash) {
    const head = await env.AUDIO_BUCKET.head(existing.file_path);
    if (head) {
      return {
        r2Key: existing.file_path,
        cached: true,
        contentType: existing.file_path.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg',
      };
    }
  }

  const { bytes, ext } = await callMiMoTts(env, seg.text, voice);
  const r2Key = `audio/book_${chapter.book_id}/ch_${chapter.id}/v${voiceId}_s${segIndex}_${textHash.slice(0, 8)}.${ext}`;
  const contentType = ext === 'wav' ? 'audio/wav' : 'audio/mpeg';

  await env.AUDIO_BUCKET.put(r2Key, bytes, { httpMetadata: { contentType } });
  await env.DB.prepare(
    `INSERT INTO audio_segments (chapter_id, voice_id, seg_index, text_hash, file_path, file_size)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(chapter_id, voice_id, seg_index)
     DO UPDATE SET text_hash = excluded.text_hash, file_path = excluded.file_path, file_size = excluded.file_size`
  )
    .bind(chapterId, voiceId, segIndex, textHash, r2Key, bytes.length)
    .run();

  return { r2Key, cached: false, contentType };
}

async function getOrSynthesizeCustomLine(
  env: Env,
  chapterId: number,
  text: string,
  voiceId: number,
  emotion = ''
): Promise<{ r2Key: string; cached: boolean; contentType: string }> {
  const voice = await env.DB.prepare('SELECT * FROM voice_profiles WHERE id = ?')
    .bind(voiceId)
    .first<VoiceProfile>();
  if (!voice) throw new Error('音色不存在');

  const cacheKey = (
    await sha256Hex(
      JSON.stringify({
        text: text.trim(),
        model: voice.model,
        preset_voice: voice.preset_voice || '',
        style_prompt: voice.style_prompt || '',
        emotion: emotion.trim(),
        ref_audio_path: voice.ref_audio_path || '',
      })
    )
  ).slice(0, 24);

  const existing = await env.DB.prepare('SELECT file_path FROM custom_audio_cache WHERE cache_key = ?')
    .bind(cacheKey)
    .first<{ file_path: string }>();

  if (existing) {
    const head = await env.AUDIO_BUCKET.head(existing.file_path);
    if (head) {
      return {
        r2Key: existing.file_path,
        cached: true,
        contentType: existing.file_path.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg',
      };
    }
  }

  const { bytes, ext } = await callMiMoTts(env, text, voice, emotion);
  const r2Key = `audio/drama/ch_${chapterId}/v${voiceId}_${cacheKey}.${ext}`;
  const contentType = ext === 'wav' ? 'audio/wav' : 'audio/mpeg';

  await env.AUDIO_BUCKET.put(r2Key, bytes, { httpMetadata: { contentType } });
  await env.DB.prepare(
    `INSERT INTO custom_audio_cache (cache_key, chapter_id, file_path, file_size)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET file_path = excluded.file_path, file_size = excluded.file_size`
  )
    .bind(cacheKey, chapterId, r2Key, bytes.length)
    .run();

  return { r2Key, cached: false, contentType };
}

// --- Xiaomi MiMo LLM Helper (MindMap / Multi-Role Script / Scene SVG) ---

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) return fence[1].trim();
  const first = trimmed.search(/[\[{]/);
  const last = Math.max(trimmed.lastIndexOf('}'), trimmed.lastIndexOf(']'));
  if (first !== -1 && last > first) return trimmed.slice(first, last + 1);
  return trimmed;
}

async function callLlmJson<T>(env: Env, systemPrompt: string, userPrompt: string): Promise<T> {
  const apiKey = (
    (await getSetting(env.DB, 'llm_api_key')) || (await getSetting(env.DB, 'mimo_api_key'))
  ).trim();
  const baseUrl = (
    (await getSetting(env.DB, 'llm_base_url')) ||
    (await getSetting(env.DB, 'mimo_base_url')) ||
    'https://api.xiaomimimo.com/v1'
  ).replace(/\/+$/, '');
  const model = ((await getSetting(env.DB, 'llm_model')) || 'mimo-v2.6-flash').trim();

  if (!apiKey) throw new Error('尚未配置小米 MiMo API Key，请先到后台「API 与 AI 模型设置」填写。');

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'api-key': apiKey,
    },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`大模型 (${model}) 调用失败 (${resp.status}): ${errText.slice(0, 260)}`);
  }

  const json = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };
  if (json.error?.message) throw new Error(json.error.message);
  const content = json.choices?.[0]?.message?.content;
  if (!content) throw new Error('大模型未返回内容');
  return JSON.parse(extractJsonText(content)) as T;
}

interface RangeOptions {
  startChapterIndex?: number;
  endChapterIndex?: number;
}

function buildRangeExcerpt(
  chapters: Array<{ chapter_index: number; title: string; content: string }>,
  maxTotalChars: number
): string {
  if (chapters.length === 0) return '';
  const perLimit = Math.max(320, Math.floor(maxTotalChars / chapters.length));
  const parts: string[] = [];
  let total = 0;
  for (const ch of chapters) {
    const clean = (ch.content || '').trim();
    let snippet = clean;
    if (clean.length > perLimit) {
      const headLen = Math.floor(perLimit * 0.68);
      const tailLen = Math.max(100, perLimit - headLen - 12);
      snippet = `${clean.slice(0, headLen)}\n……\n${clean.slice(clean.length - tailLen)}`;
    }
    const block = `### [第${ch.chapter_index}节] ${ch.title}\n${snippet}`;
    if (total + block.length > maxTotalChars + 1200 && parts.length > 0) break;
    parts.push(block);
    total += block.length;
  }
  return parts.join('\n\n');
}

function formatRangeLabel(
  chapters: Array<{ chapter_index: number; title: string; word_count?: number }>
): string {
  if (chapters.length === 0) return '';
  const first = chapters[0];
  const last = chapters[chapters.length - 1];
  const words = chapters.reduce((s, c) => s + (c.word_count || 0), 0);
  if (chapters.length === 1) {
    return `${first.title}（1 节 · 约 ${words} 字）`;
  }
  return `第 ${first.chapter_index} 节 ~ 第 ${last.chapter_index} 节（共 ${chapters.length} 节 · 约 ${words} 字）`;
}

async function saveCoverSvgToR2(
  env: Env,
  bookId: number,
  svgContent: string
): Promise<string> {
  const filename = `book_${bookId}_${Date.now()}.svg`;
  const r2Key = `covers/${filename}`;
  await env.AUDIO_BUCKET.put(r2Key, new TextEncoder().encode(svgContent), {
    httpMetadata: { contentType: 'image/svg+xml; charset=utf-8' },
  });
  const coverUrl = `/uploads/${r2Key}`;
  await env.DB.prepare('UPDATE books SET cover_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .bind(coverUrl, bookId)
    .run();
  return coverUrl;
}

async function generateBookCover(
  env: Env,
  bookId: number,
  mode: 'auto' | 'ai' = 'auto'
): Promise<{ cover_url: string; source: 'ai-image' | 'ai-svg' | 'auto-svg' }> {
  const book = await env.DB.prepare(
    'SELECT id, title, author, category, description FROM books WHERE id = ?'
  )
    .bind(bookId)
    .first<{ id: number; title: string; author: string; category: string; description: string }>();
  if (!book) throw new Error('书籍不存在');

  if (mode === 'ai') {
    const firstCh = await env.DB.prepare(
      'SELECT title, content FROM chapters WHERE book_id = ? ORDER BY chapter_index ASC LIMIT 1'
    )
      .bind(bookId)
      .first<{ title: string; content: string }>();

    const imgBaseUrl = (await getSetting(env.DB, 'image_base_url')).trim().replace(/\/+$/, '');
    const imgApiKey = (await getSetting(env.DB, 'image_api_key')).trim();
    const imgModel = (await getSetting(env.DB, 'image_model')).trim();

    if (imgBaseUrl && imgApiKey && imgModel) {
      try {
        const prompt = `Book cover illustration for Chinese ${book.category} novel "${book.title}" by ${book.author}. ${book.description || ''}. Atmospheric cinematic digital painting, vertical 3:4 composition, refined lighting, no watermark.`;
        const r = await fetch(`${imgBaseUrl}/images/generations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${imgApiKey}` },
          body: JSON.stringify({
            model: imgModel,
            prompt,
            size: '1024x1024',
            response_format: 'b64_json',
          }),
        });
        if (r.ok) {
          const j = (await r.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
          const first = j.data?.[0];
          if (first?.b64_json) {
            const filename = `book_${bookId}_${Date.now()}.png`;
            await env.AUDIO_BUCKET.put(`covers/${filename}`, base64ToBytes(first.b64_json), {
              httpMetadata: { contentType: 'image/png' },
            });
            const coverUrl = `/uploads/covers/${filename}`;
            await env.DB.prepare(
              'UPDATE books SET cover_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
            )
              .bind(coverUrl, bookId)
              .run();
            return { cover_url: coverUrl, source: 'ai-image' };
          }
          if (first?.url) {
            await env.DB.prepare(
              'UPDATE books SET cover_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
            )
              .bind(first.url, bookId)
              .run();
            return { cover_url: first.url, source: 'ai-image' };
          }
        }
      } catch {
        // fall through to MiMo AI SVG
      }
    }

    const apiKey = (
      (await getSetting(env.DB, 'llm_api_key')) || (await getSetting(env.DB, 'mimo_api_key'))
    ).trim();
    if (apiKey) {
      try {
        const aiRes = await callLlmJson<{ svg?: string }>(
          env,
          `你是顶级中文小说装帧设计师。请严格返回纯 JSON：{"svg":"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 560' width='400' height='560'>...</svg>"}。设计一张极具东方意境与高级质感的竖版小说封面，必须清晰展示书名与作者名，使用多层渐变光影、意象剪影和典雅线框，严禁包含 script 或外链图片。`,
          `书名：《${book.title}》\n作者：${book.author}\n分类：${book.category}\n简介：${book.description}\n开篇节选：${(firstCh?.content || '').slice(0, 900)}`
        );
        const cleanSvg = (aiRes.svg || '')
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/\son\w+="[^"]*"/gi, '')
          .trim();
        if (cleanSvg.startsWith('<svg') && cleanSvg.includes('</svg>')) {
          const coverUrl = await saveCoverSvgToR2(env, bookId, cleanSvg);
          return { cover_url: coverUrl, source: 'ai-svg' };
        }
      } catch {
        // fallback cleanly to deterministic artistic SVG
      }
    }
  }

  const fallbackSvg = generateArtisticCoverSvg({
    title: book.title,
    author: book.author,
    category: book.category,
    description: book.description,
  });
  const coverUrl = await saveCoverSvgToR2(env, bookId, fallbackSvg);
  return { cover_url: coverUrl, source: 'auto-svg' };
}

async function generateBookMindmap(env: Env, bookId: number, opts?: RangeOptions) {
  const startedAt = Date.now();
  const book = await env.DB.prepare(
    'SELECT id, title, author, category, description FROM books WHERE id = ?'
  )
    .bind(bookId)
    .first<{ id: number; title: string; author: string; category: string; description: string }>();
  if (!book) throw new Error('书籍不存在');

  const startIdx = Math.max(1, Math.floor(Number(opts?.startChapterIndex || 1)));
  const rawEnd = opts?.endChapterIndex ? Math.floor(Number(opts.endChapterIndex)) : startIdx + 2;
  const endIdx = Math.max(startIdx, Math.min(startIdx + 59, rawEnd));

  const chRes = await env.DB.prepare(
    'SELECT chapter_index, title, content, word_count FROM chapters WHERE book_id = ? AND chapter_index >= ? AND chapter_index <= ? ORDER BY chapter_index ASC LIMIT 60'
  )
    .bind(bookId, startIdx, endIdx)
    .all<{ chapter_index: number; title: string; content: string; word_count: number }>();
  const chapters = chRes.results || [];
  if (chapters.length === 0) throw new Error('所选范围内暂无章节，请重新选择起始和结束章节');

  const excerpt = buildRangeExcerpt(chapters, 10000);
  const rangeLabel = formatRangeLabel(chapters);

  const result = await callLlmJson<{
    root: string;
    summary?: string;
    rangeLabel?: string;
    startChapterIndex?: number;
    endChapterIndex?: number;
    chapterCount?: number;
    branches: unknown[];
  }>(
    env,
    `你是资深小说文学编辑。请基于用户指定的章节范围，提炼详实、贴合剧情的思维导图，严格只输出纯 JSON：{"root":"《书名》阶段剧情脉络","summary":"80-140字核心剧情概括","branches":[{"title":"核心人物与关系变化","color":"amber","nodes":["具体细节1","具体细节2","具体细节3"]},{"title":"关键事件与情节推进","color":"indigo","nodes":["事件1","事件2","事件3"]},{"title":"核心冲突、悬念与伏笔","color":"rose","nodes":["悬念1","悬念2"]},{"title":"世界观/势力/关键设定","color":"emerald","nodes":["设定1","设定2"]}]}`,
    `书名：《${book.title}》 作者：${book.author} 分类：${book.category}\n简介：${book.description}\n本次分析范围：${rangeLabel}\n\n正文内容：\n${excerpt}`
  );

  const enriched = {
    ...result,
    rangeLabel,
    startChapterIndex: chapters[0].chapter_index,
    endChapterIndex: chapters[chapters.length - 1].chapter_index,
    chapterCount: chapters.length,
  };

  const mindmapJson = JSON.stringify(enriched);
  await env.DB.prepare(
    'UPDATE books SET ai_mindmap_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
  )
    .bind(mindmapJson, bookId)
    .run();
  await writeLog(
    env.DB,
    'info',
    'ai',
    `生成思维导图《${book.title}》`,
    rangeLabel,
    Date.now() - startedAt
  );
  return { mindmap: enriched, mindmapJson };
}

async function generateChapterScript(env: Env, chapterId: number) {
  const startedAt = Date.now();
  const chapter = await env.DB.prepare(
    `SELECT c.id, c.title, c.content, b.title AS book_title, b.default_voice_id
     FROM chapters c JOIN books b ON b.id = c.book_id WHERE c.id = ?`
  )
    .bind(chapterId)
    .first<{
      id: number;
      title: string;
      content: string;
      book_title: string;
      default_voice_id: number;
    }>();
  if (!chapter) throw new Error('章节不存在');

  const voicesRes = await env.DB.prepare(
    'SELECT * FROM voice_profiles WHERE is_enabled = 1 ORDER BY id ASC'
  ).all<VoiceProfile>();
  const voices = voicesRes.results || [];
  if (voices.length === 0) throw new Error('没有可用音色');

  const paragraphs = chapter.content
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  let used = 0;
  const numbered: string[] = [];
  for (let i = 0; i < paragraphs.length; i++) {
    if (used + paragraphs[i].length > 7500 && numbered.length > 0) break;
    numbered.push(`[P${i}] ${paragraphs[i]}`);
    used += paragraphs[i].length;
  }

  const catalog = voices
    .map((v) => `- voiceId=${v.id} | 名称="${v.name}" | 简介="${v.description || v.style_prompt}"`)
    .join('\n');

  const rawLines = await callLlmJson<
    Array<{
      paraIndex: number;
      role: string;
      voiceId: number;
      voiceHint: string;
      emotion: string;
      line: string;
    }>
  >(
    env,
    `你是精品有声广播剧导演。请将小说章节拆分为流畅自然的多角色剧本 JSON 数组（严禁输出多余文字）：
[{"paraIndex":0,"role":"旁白","voiceId":1,"voiceHint":"音色名","emotion":"简短真实表演情绪","line":"台词"}]
关键要求（极大提升播放流畅度）：
1. 连续的纯旁白短段请适当合并为 50~150 字的自然叙事句（paraIndex 取该组起始段编号），避免拆成过多十几字碎片句。
2. 人物对话必须独立成句，去掉外层引号，根据角色性别与性格精准分配不同 voiceId。
3. emotion 用 6~14 字真实口语表演提示（如“压低声音冷笑带压迫感”“松弛自然娓娓道来”），增强真人感。`,
    `小说：《${chapter.book_title}》 - ${chapter.title}\n可用音色：\n${catalog}\n\n正文：\n${numbered.join('\n')}`
  );

  const voiceMap = new Map(voices.map((v) => [v.id, v]));
  const fallback = voiceMap.get(chapter.default_voice_id) || voices[0];
  const script = rawLines
    .filter((i) => i && typeof i.line === 'string' && i.line.trim())
    .map((i) => {
      const matched = voiceMap.get(Number(i.voiceId)) || fallback;
      return {
        paraIndex: Math.max(0, Math.min(paragraphs.length - 1, Number(i.paraIndex) || 0)),
        role: String(i.role || '旁白').trim(),
        voiceId: matched.id,
        voiceHint: matched.name,
        emotion: String(i.emotion || '松弛自然真人叙事').trim(),
        line: i.line.trim(),
      };
    });

  const scriptJson = JSON.stringify(script);
  await env.DB.prepare('UPDATE chapters SET ai_script_json = ? WHERE id = ?')
    .bind(scriptJson, chapterId)
    .run();
  await writeLog(
    env.DB,
    'info',
    'ai',
    `多角色剧本拆解完成《${chapter.title}》(${script.length} 句)`,
    `原段落 ${paragraphs.length} 段，已合并优化为 ${script.length} 句广播剧台词`,
    Date.now() - startedAt
  );
  return { script, scriptJson };
}

async function generateChapterScene(env: Env, chapterId: number, opts?: RangeOptions) {
  const startedAt = Date.now();
  const chapter = await env.DB.prepare(
    `SELECT c.id, c.book_id, c.chapter_index, c.title, c.content, c.word_count, b.title AS book_title, b.category
     FROM chapters c JOIN books b ON b.id = c.book_id WHERE c.id = ?`
  )
    .bind(chapterId)
    .first<{
      id: number;
      book_id: number;
      chapter_index: number;
      title: string;
      content: string;
      word_count: number;
      book_title: string;
      category: string;
    }>();
  if (!chapter) throw new Error('章节不存在');

  let targetChapters: Array<{ chapter_index: number; title: string; content: string; word_count: number }> = [
    {
      chapter_index: chapter.chapter_index,
      title: chapter.title,
      content: chapter.content,
      word_count: chapter.word_count,
    },
  ];

  if (opts?.startChapterIndex || opts?.endChapterIndex) {
    const startIdx = Math.max(1, Math.floor(Number(opts.startChapterIndex || chapter.chapter_index)));
    const endIdx = Math.max(
      startIdx,
      Math.min(startIdx + 29, Math.floor(Number(opts.endChapterIndex || startIdx + 2)))
    );
    const chRes = await env.DB.prepare(
      'SELECT chapter_index, title, content, word_count FROM chapters WHERE book_id = ? AND chapter_index >= ? AND chapter_index <= ? ORDER BY chapter_index ASC LIMIT 30'
    )
      .bind(chapter.book_id, startIdx, endIdx)
      .all<{ chapter_index: number; title: string; content: string; word_count: number }>();
    if ((chRes.results || []).length > 0) {
      targetChapters = chRes.results!;
    }
  }

  const rangeLabel = formatRangeLabel(targetChapters);
  const excerpt = buildRangeExcerpt(targetChapters, 7500);

  const res = await callLlmJson<{ scenePrompt: string; englishPrompt?: string; svg?: string }>(
    env,
    `你是电影美术指导兼矢量插画设计师。请捕捉所选章节中最具画面感与戏剧张力的名场面，严格返回纯 JSON：{"scenePrompt":"90-140字中文电影感场景描述","englishPrompt":"English cinematic prompt","svg":"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 640 360'>...</svg>"}。SVG 使用精美渐变光影与层次剪影，严禁包含 script。`,
    `小说：《${chapter.book_title}》（${chapter.category}）\n分析范围：${rangeLabel}\n内容节选：\n${excerpt}`
  );

  const rawPrompt = (res.scenePrompt || '').trim();
  const scenePrompt = targetChapters.length > 1 ? `【${rangeLabel}】\n${rawPrompt}` : rawPrompt;
  const sceneSvg = (res.svg || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+="[^"]*"/gi, '')
    .trim();
  let sceneImageUrl = '';

  const imgBaseUrl = (await getSetting(env.DB, 'image_base_url')).trim().replace(/\/+$/, '');
  const imgApiKey = (await getSetting(env.DB, 'image_api_key')).trim();
  const imgModel = (await getSetting(env.DB, 'image_model')).trim();

  if (imgBaseUrl && imgApiKey && imgModel) {
    try {
      const r = await fetch(`${imgBaseUrl}/images/generations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${imgApiKey}` },
        body: JSON.stringify({
          model: imgModel,
          prompt: res.englishPrompt || rawPrompt,
          size: '1024x1024',
          response_format: 'b64_json',
        }),
      });
      if (r.ok) {
        const j = (await r.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
        const first = j.data?.[0];
        if (first?.b64_json) {
          const filename = `scene_ch${chapterId}_${Date.now()}.png`;
          await env.AUDIO_BUCKET.put(`scenes/${filename}`, base64ToBytes(first.b64_json), {
            httpMetadata: { contentType: 'image/png' },
          });
          sceneImageUrl = `/uploads/scenes/${filename}`;
        } else if (first?.url) {
          sceneImageUrl = first.url;
        }
      }
    } catch {
      // keep SVG fallback
    }
  }

  await env.DB.prepare(
    'UPDATE chapters SET ai_scene_prompt = ?, ai_scene_svg = ?, ai_scene_image_url = ? WHERE id = ?'
  )
    .bind(scenePrompt, sceneSvg, sceneImageUrl, chapterId)
    .run();

  await writeLog(
    env.DB,
    'info',
    'ai',
    `生成章节配图《${chapter.title}》`,
    rangeLabel,
    Date.now() - startedAt
  );

  return { scenePrompt, sceneSvg, sceneImageUrl, rangeLabel };
}

// ============================================================================
// PUBLIC API ROUTES
// ============================================================================

app.get('/api/public/status', async (c) => {
  const apiKey = (await getSetting(c.env.DB, 'mimo_api_key')).trim();
  const llmModel = await getSetting(c.env.DB, 'llm_model', 'mimo-v2.6-flash');
  return c.json({ apiKeyConfigured: Boolean(apiKey), llmModel });
});

app.get('/api/public/voices', async (c) => {
  const res = await c.env.DB.prepare(
    'SELECT id, name, description, model, preset_voice, style_prompt FROM voice_profiles WHERE is_enabled = 1 ORDER BY id ASC'
  ).all();
  return c.json({ voices: res.results || [] });
});

app.get('/api/public/books', async (c) => {
  const q = (c.req.query('q') || '').trim();
  const category = (c.req.query('category') || '').trim();

  let sql = `
    SELECT b.*,
      (SELECT COUNT(*) FROM chapters c WHERE c.book_id = b.id) AS chapter_count,
      (SELECT COALESCE(SUM(c.word_count), 0) FROM chapters c WHERE c.book_id = b.id) AS total_words,
      (SELECT COUNT(*) FROM audio_segments a JOIN chapters c ON c.id = a.chapter_id WHERE c.book_id = b.id) AS cached_segments,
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

  const res = await c.env.DB.prepare(sql).bind(...params).all<Record<string, unknown>>();
  const books = res.results || [];
  // Auto-backfill bespoke SVG covers for any existing book imported before auto-cover support
  for (const b of books) {
    if (!b.cover_url && b.id) {
      try {
        const svg = generateArtisticCoverSvg({
          title: String(b.title || '未命名小说'),
          author: String(b.author || '佚名'),
          category: String(b.category || '精品小说'),
          description: String(b.description || ''),
        });
        b.cover_url = await saveCoverSvgToR2(c.env, Number(b.id), svg);
      } catch {
        // non-fatal
      }
    }
  }
  return c.json({ books });
});

app.get('/api/public/books/:id', async (c) => {
  const bookId = Number(c.req.param('id'));
  const book = await c.env.DB.prepare("SELECT * FROM books WHERE id = ? AND status = 'published'")
    .bind(bookId)
    .first();
  if (!book) return c.json({ error: '书籍不存在或已下架' }, 404);

  const chRes = await c.env.DB.prepare(
    `SELECT id, book_id, chapter_index, title, word_count,
      (SELECT COUNT(*) FROM audio_segments a WHERE a.chapter_id = chapters.id) AS cached_segments,
      CASE WHEN ai_script_json != '' THEN 1 ELSE 0 END AS has_ai_script
     FROM chapters WHERE book_id = ? ORDER BY chapter_index ASC`
  )
    .bind(bookId)
    .all();

  const progress = await c.env.DB.prepare(
    'SELECT chapter_id, seg_index, voice_id, progress_percent, playback_mode, updated_at FROM reading_progress WHERE book_id = ?'
  )
    .bind(bookId)
    .first();

  return c.json({ book, chapters: chRes.results || [], progress: progress || null });
});

app.get('/api/public/chapters/:id', async (c) => {
  const chapterId = Number(c.req.param('id'));
  const voiceId = Number(c.req.query('voiceId') || 0);

  const chapter = await c.env.DB.prepare(
    `SELECT c.*, b.title AS book_title, b.default_voice_id, b.ai_mindmap_json
     FROM chapters c JOIN books b ON b.id = c.book_id
     WHERE c.id = ? AND b.status = 'published'`
  )
    .bind(chapterId)
    .first<{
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
    }>();

  if (!chapter) return c.json({ error: '章节不存在或所属书籍已下架' }, 404);

  const paragraphs = chapter.content
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const segments = splitChapterIntoSegments(chapter.content);
  const dualSegments = splitChapterIntoDualRole(chapter.content);

  const effectiveVoiceId = voiceId || chapter.default_voice_id || 1;
  const cachedRes = await c.env.DB.prepare(
    'SELECT seg_index FROM audio_segments WHERE chapter_id = ? AND voice_id = ?'
  )
    .bind(chapterId, effectiveVoiceId)
    .all<{ seg_index: number }>();
  const cachedSet = new Set((cachedRes.results || []).map((r) => r.seg_index));

  const prevChapter = await c.env.DB.prepare(
    'SELECT id, title FROM chapters WHERE book_id = ? AND chapter_index < ? ORDER BY chapter_index DESC LIMIT 1'
  )
    .bind(chapter.book_id, chapter.chapter_index)
    .first();

  const nextChapter = await c.env.DB.prepare(
    'SELECT id, title FROM chapters WHERE book_id = ? AND chapter_index > ? ORDER BY chapter_index ASC LIMIT 1'
  )
    .bind(chapter.book_id, chapter.chapter_index)
    .first();

  return c.json({
    chapter: {
      id: chapter.id,
      book_id: chapter.book_id,
      book_title: chapter.book_title,
      chapter_index: chapter.chapter_index,
      title: chapter.title,
      word_count: chapter.word_count,
      default_voice_id: chapter.default_voice_id,
      ai_script_json: chapter.ai_script_json || '',
      ai_scene_prompt: chapter.ai_scene_prompt || '',
      ai_scene_svg: chapter.ai_scene_svg || '',
      ai_scene_image_url: chapter.ai_scene_image_url || '',
      ai_mindmap_json: chapter.ai_mindmap_json || '',
    },
    paragraphs,
    segments: segments.map((s) => ({ ...s, cached: cachedSet.has(s.segIndex) })),
    dualSegments,
    prevChapter: prevChapter || null,
    nextChapter: nextChapter || null,
  });
});

app.get('/api/public/tts/segment', async (c) => {
  try {
    const chapterId = Number(c.req.query('chapterId'));
    const segIndex = Number(c.req.query('segIndex'));
    const voiceId = Number(c.req.query('voiceId'));
    const styleOverride = (c.req.query('styleOverride') || '').trim();
    const { r2Key, cached, contentType } = await getOrSynthesizeSegment(
      c.env,
      chapterId,
      segIndex,
      voiceId,
      styleOverride
    );
    const obj = await c.env.AUDIO_BUCKET.get(r2Key);
    if (!obj) return c.json({ error: '音频缓存读取失败' }, 500);
    return new Response(obj.body, {
      headers: {
        'Content-Type': contentType,
        'X-TTS-Cache': cached ? 'HIT' : 'MISS',
        'Cache-Control': 'public, max-age=31536000',
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isNoKey = msg.startsWith('NO_API_KEY:');
    return c.json(
      { code: isNoKey ? 'NO_API_KEY' : 'TTS_ERROR', error: msg.replace('NO_API_KEY:', '') },
      isNoKey ? 400 : 500
    );
  }
});

app.post('/api/public/tts/custom-line', async (c) => {
  try {
    const body = (await c.req.json()) as {
      chapterId: number;
      text: string;
      voiceId: number;
      emotion?: string;
    };
    const { r2Key, cached, contentType } = await getOrSynthesizeCustomLine(
      c.env,
      Number(body.chapterId),
      String(body.text || '').trim(),
      Number(body.voiceId),
      String(body.emotion || '')
    );
    const obj = await c.env.AUDIO_BUCKET.get(r2Key);
    if (!obj) return c.json({ error: '音频读取失败' }, 500);
    return new Response(obj.body, {
      headers: { 'Content-Type': contentType, 'X-TTS-Cache': cached ? 'HIT' : 'MISS' },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isNoKey = msg.startsWith('NO_API_KEY:');
    return c.json(
      { code: isNoKey ? 'NO_API_KEY' : 'TTS_ERROR', error: msg.replace('NO_API_KEY:', '') },
      isNoKey ? 400 : 500
    );
  }
});

app.post('/api/public/tts/preload', async (c) => {
  try {
    const body = (await c.req.json()) as {
      chapterId: number;
      segIndex: number;
      voiceId: number;
      styleOverride?: string;
    };
    const r = await getOrSynthesizeSegment(
      c.env,
      Number(body.chapterId),
      Number(body.segIndex),
      Number(body.voiceId),
      String(body.styleOverride || '')
    );
    return c.json({ ok: true, cached: r.cached });
  } catch (err) {
    return c.json({ ok: false, error: err instanceof Error ? err.message : '预加载失败' }, 400);
  }
});

app.post('/api/public/tts/custom-preload', async (c) => {
  try {
    const body = (await c.req.json()) as {
      chapterId: number;
      text: string;
      voiceId: number;
      emotion?: string;
    };
    const r = await getOrSynthesizeCustomLine(
      c.env,
      Number(body.chapterId),
      String(body.text || '').trim(),
      Number(body.voiceId),
      String(body.emotion || '')
    );
    return c.json({ ok: true, cached: r.cached });
  } catch (err) {
    return c.json({ ok: false, error: err instanceof Error ? err.message : '预加载失败' }, 400);
  }
});

// Quota-safe mode-aware 3-chapter lookahead via Cloudflare waitUntil
// Strictly capped to <= 6 external MiMo API calls per Worker invocation (far below CF Free 50-subrequest limit)
app.post('/api/public/tts/prefetch-ahead', async (c) => {
  const body = (await c.req.json()) as {
    bookId: number;
    chapterId: number;
    voiceId: number;
    dialogueVoiceId?: number;
    mode?: 'single' | 'dual' | 'drama';
    lookahead?: number;
  };
  const apiKey = (await getSetting(c.env.DB, 'mimo_api_key')).trim();
  if (!apiKey) return c.json({ ok: true, mode: body.mode || 'single', chapters: [], totalSegments: 0 });

  const mode = body.mode === 'drama' || body.mode === 'dual' ? body.mode : 'single';
  const cur = await c.env.DB.prepare('SELECT chapter_index FROM chapters WHERE id = ? AND book_id = ?')
    .bind(Number(body.chapterId), Number(body.bookId))
    .first<{ chapter_index: number }>();
  if (!cur) return c.json({ ok: true, mode, chapters: [], totalSegments: 0 });

  const limit = Math.max(1, Math.min(3, Number(body.lookahead ?? 3))) + 1;
  const chRes = await c.env.DB.prepare(
    'SELECT id, title, content, ai_script_json FROM chapters WHERE book_id = ? AND chapter_index >= ? ORDER BY chapter_index ASC LIMIT ?'
  )
    .bind(Number(body.bookId), cur.chapter_index, limit)
    .all<{ id: number; title: string; content: string; ai_script_json: string }>();

  const targetChapters = chRes.results || [];
  const mainVoiceId = Number(body.voiceId || 1);
  const altVoiceId = Number(body.dialogueVoiceId || 2);

  c.executionCtx.waitUntil(
    (async () => {
      const MAX_EXTERNAL_CALLS = 6;
      let externalCalls = 0;
      let scriptsBuilt = 0;
      let audioBuilt = 0;

      if (mode === 'single') {
        for (const ch of targetChapters) {
          if (externalCalls >= MAX_EXTERNAL_CALLS) break;
          // Batch-check cached segment indices in 1 D1 query (avoids R2 head() subrequests on already-cached items!)
          const cachedRows = await c.env.DB.prepare(
            'SELECT seg_index FROM audio_segments WHERE chapter_id = ? AND voice_id = ?'
          )
            .bind(ch.id, mainVoiceId)
            .all<{ seg_index: number }>();
          const cachedSet = new Set((cachedRows.results || []).map((r) => r.seg_index));

          const segs = splitChapterIntoSegments(ch.content);
          for (const seg of segs) {
            if (externalCalls >= MAX_EXTERNAL_CALLS) break;
            if (cachedSet.has(seg.segIndex)) continue;
            try {
              const r = await getOrSynthesizeSegment(c.env, ch.id, seg.segIndex, mainVoiceId);
              if (!r.cached) {
                externalCalls++;
                audioBuilt++;
              }
            } catch {
              return;
            }
          }
        }
      } else if (mode === 'dual') {
        const voicesRes = await c.env.DB.prepare('SELECT * FROM voice_profiles WHERE id IN (?, ?)')
          .bind(mainVoiceId, altVoiceId)
          .all<VoiceProfile>();
        const voiceMap = new Map((voicesRes.results || []).map((v) => [v.id, v]));

        for (const ch of targetChapters) {
          if (externalCalls >= MAX_EXTERNAL_CALLS) break;
          const cachedRows = await c.env.DB.prepare(
            'SELECT cache_key FROM custom_audio_cache WHERE chapter_id = ?'
          )
            .bind(ch.id)
            .all<{ cache_key: string }>();
          const cachedKeys = new Set((cachedRows.results || []).map((r) => r.cache_key));

          const dualSegs = splitChapterIntoDualRole(ch.content);
          for (const seg of dualSegs) {
            if (externalCalls >= MAX_EXTERNAL_CALLS) break;
            const vid = seg.role === '对话' ? altVoiceId : mainVoiceId;
            const emotion = seg.role === '对话' ? '自然生动的角色对话语气' : '';
            const voice = voiceMap.get(vid);
            if (!voice) continue;
            const key = (
              await sha256Hex(
                JSON.stringify({
                  text: seg.text.trim(),
                  model: voice.model,
                  preset_voice: voice.preset_voice || '',
                  style_prompt: voice.style_prompt || '',
                  emotion,
                  ref_audio_path: voice.ref_audio_path || '',
                })
              )
            ).slice(0, 24);
            if (cachedKeys.has(key)) continue;
            try {
              const r = await getOrSynthesizeCustomLine(c.env, ch.id, seg.text, vid, emotion);
              if (!r.cached) {
                externalCalls++;
                audioBuilt++;
              }
            } catch {
              return;
            }
          }
        }
      } else if (mode === 'drama') {
        const voicesRes = await c.env.DB.prepare(
          'SELECT * FROM voice_profiles WHERE is_enabled = 1 ORDER BY id ASC'
        ).all<VoiceProfile>();
        const voices = voicesRes.results || [];
        const voiceMap = new Map(voices.map((v) => [v.id, v]));

        for (const ch of targetChapters) {
          if (externalCalls >= MAX_EXTERNAL_CALLS) break;
          let scriptLines: Array<{
            role: string;
            voiceId: number;
            emotion: string;
            line: string;
          }> = [];

          if (ch.ai_script_json) {
            try {
              scriptLines = JSON.parse(ch.ai_script_json);
            } catch {
              scriptLines = [];
            }
          }

          // Generate at most 1 missing chapter drama script per Worker invocation to stay fast & quota-safe
          if (scriptLines.length === 0 && scriptsBuilt === 0 && externalCalls < MAX_EXTERNAL_CALLS) {
            try {
              const res = await generateChapterScript(c.env, ch.id);
              scriptLines = res.script;
              scriptsBuilt++;
              externalCalls++;
            } catch {
              continue;
            }
          }

          if (scriptLines.length === 0) continue;

          const cachedRows = await c.env.DB.prepare(
            'SELECT cache_key FROM custom_audio_cache WHERE chapter_id = ?'
          )
            .bind(ch.id)
            .all<{ cache_key: string }>();
          const cachedKeys = new Set((cachedRows.results || []).map((r) => r.cache_key));

          for (const item of scriptLines) {
            if (externalCalls >= MAX_EXTERNAL_CALLS) break;
            const voice = voiceMap.get(Number(item.voiceId)) || voices[0];
            if (!voice || !item.line?.trim()) continue;
            const emotion = (item.emotion || '').trim();
            const key = (
              await sha256Hex(
                JSON.stringify({
                  text: item.line.trim(),
                  model: voice.model,
                  preset_voice: voice.preset_voice || '',
                  style_prompt: voice.style_prompt || '',
                  emotion,
                  ref_audio_path: voice.ref_audio_path || '',
                })
              )
            ).slice(0, 24);
            if (cachedKeys.has(key)) continue;
            try {
              const r = await getOrSynthesizeCustomLine(c.env, ch.id, item.line, voice.id, emotion);
              if (!r.cached) {
                externalCalls++;
                audioBuilt++;
              }
            } catch {
              return;
            }
          }
        }
      }

      if (scriptsBuilt > 0 || audioBuilt > 0) {
        await writeLog(
          c.env.DB,
          'info',
          'tts',
          `后台按「${mode === 'drama' ? 'AI多角色' : mode === 'dual' ? '旁白+对话' : '单人朗读'}」模式预缓存后3章`,
          `本次推进：新拆剧本 ${scriptsBuilt} 章，新合成语音 ${audioBuilt} 句（单次限流 <= 6 次外部调用）`,
          0
        );
      }
    })()
  );

  return c.json({
    ok: true,
    mode,
    chapters: targetChapters.map((x) => ({ id: x.id, title: x.title })),
    totalSegments: targetChapters.reduce(
      (sum, x) => sum + splitChapterIntoSegments(x.content).length,
      0
    ),
  });
});

app.post('/api/public/progress', async (c) => {
  const body = (await c.req.json()) as {
    bookId: number;
    chapterId: number;
    segIndex: number;
    voiceId?: number;
    progressPercent?: number;
    playbackMode?: string;
  };
  const pct = Math.max(0, Math.min(100, Math.round(Number(body.progressPercent || 0))));
  await c.env.DB.prepare(
    `INSERT INTO reading_progress (book_id, chapter_id, seg_index, voice_id, progress_percent, playback_mode, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(book_id) DO UPDATE SET
       chapter_id = excluded.chapter_id,
       seg_index = excluded.seg_index,
       voice_id = COALESCE(excluded.voice_id, reading_progress.voice_id),
       progress_percent = excluded.progress_percent,
       playback_mode = COALESCE(excluded.playback_mode, reading_progress.playback_mode),
       updated_at = CURRENT_TIMESTAMP`
  )
    .bind(
      Number(body.bookId),
      Number(body.chapterId),
      Number(body.segIndex || 0),
      body.voiceId ? Number(body.voiceId) : null,
      pct,
      body.playbackMode || 'single'
    )
    .run();
  return c.json({ ok: true });
});

app.post('/api/public/ai/books/:id/mindmap', async (c) => {
  try {
    let body: RangeOptions = {};
    try {
      body = (await c.req.json()) as RangeOptions;
    } catch {
      body = {};
    }
    return c.json(await generateBookMindmap(c.env, Number(c.req.param('id')), body));
  } catch (err) {
    const msg = err instanceof Error ? err.message : '生成失败';
    await writeLog(c.env.DB, 'error', 'ai', '思维导图生成失败', msg, 0);
    return c.json({ error: msg }, 400);
  }
});

app.post('/api/public/ai/chapters/:id/script', async (c) => {
  try {
    return c.json(await generateChapterScript(c.env, Number(c.req.param('id'))));
  } catch (err) {
    const msg = err instanceof Error ? err.message : '剧本分析失败';
    await writeLog(c.env.DB, 'error', 'ai', '多角色剧本拆解失败', msg, 0);
    return c.json({ error: msg }, 400);
  }
});

app.post('/api/public/ai/chapters/:id/scene', async (c) => {
  try {
    let body: RangeOptions = {};
    try {
      body = (await c.req.json()) as RangeOptions;
    } catch {
      body = {};
    }
    return c.json(await generateChapterScene(c.env, Number(c.req.param('id')), body));
  } catch (err) {
    const msg = err instanceof Error ? err.message : '配图生成失败';
    await writeLog(c.env.DB, 'error', 'ai', '章节配图生成失败', msg, 0);
    return c.json({ error: msg }, 400);
  }
});

// ============================================================================
// ADMIN API ROUTES
// ============================================================================

app.post('/api/admin/login', async (c) => {
  const { password } = (await c.req.json()) as { password?: string };
  if (!password || !(await verifyAdminPassword(c.env, password))) {
    await writeLog(c.env.DB, 'warn', 'admin', '管理后台登录失败（密码错误）', '', 0);
    return c.json({ error: '管理员密码错误（默认密码为 admin123）' }, 401);
  }
  await writeLog(c.env.DB, 'info', 'admin', '管理员登录后台成功', '', 0);
  return c.json({ token: await signToken(c.env.DB) });
});

app.use('/api/admin/*', async (c, next) => {
  if (c.req.path === '/api/admin/login') return next();
  if (c.req.path === '/api/admin/web-asset') {
    const deployToken = (c.req.header('X-Deploy-Token') || '').trim();
    if (deployToken) {
      const storedHash = (await getSetting(c.env.DB, 'deploy_token_sha256')).trim();
      if (storedHash && (await sha256Hex(deployToken)) === storedHash) {
        return next();
      }
      return c.json({ error: '无效的部署令牌' }, 401);
    }
  }
  const auth = c.req.header('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token || !(await verifyToken(c.env.DB, token))) {
    return c.json({ error: '未授权，请先登录管理后台' }, 401);
  }
  return next();
});

app.get('/api/admin/me', (c) => c.json({ ok: true }));

app.get('/api/admin/stats', async (c) => {
  const books = await c.env.DB.prepare(
    "SELECT COUNT(*) as total, SUM(CASE WHEN status='published' THEN 1 ELSE 0 END) as published FROM books"
  ).first<{ total: number; published: number }>();
  const chapters = await c.env.DB.prepare('SELECT COUNT(*) as total FROM chapters').first<{
    total: number;
  }>();
  const voices = await c.env.DB.prepare('SELECT COUNT(*) as total FROM voice_profiles').first<{
    total: number;
  }>();
  const r1 = await c.env.DB.prepare(
    'SELECT COUNT(*) as cnt, COALESCE(SUM(file_size), 0) as total FROM audio_segments'
  ).first<{ cnt: number; total: number }>();
  const r2 = await c.env.DB.prepare(
    'SELECT COUNT(*) as cnt, COALESCE(SUM(file_size), 0) as total FROM custom_audio_cache'
  ).first<{ cnt: number; total: number }>();

  return c.json({
    totalBooks: books?.total || 0,
    publishedBooks: books?.published || 0,
    totalChapters: chapters?.total || 0,
    totalVoices: voices?.total || 0,
    cachedSegments: (r1?.cnt || 0) + (r2?.cnt || 0),
    cacheBytes: (r1?.total || 0) + (r2?.total || 0),
    apiKeyConfigured: Boolean((await getSetting(c.env.DB, 'mimo_api_key')).trim()),
  });
});

app.get('/api/admin/books', async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT b.*,
      (SELECT COUNT(*) FROM chapters c WHERE c.book_id = b.id) AS chapter_count,
      (SELECT COALESCE(SUM(c.word_count), 0) FROM chapters c WHERE c.book_id = b.id) AS total_words,
      (SELECT COUNT(*) FROM audio_segments a JOIN chapters c ON c.id = a.chapter_id WHERE c.book_id = b.id) AS cached_segments
     FROM books b ORDER BY b.sort_order DESC, b.id DESC`
  ).all();
  return c.json({ books: res.results || [] });
});

app.patch('/api/admin/books/:id', async (c) => {
  const bookId = Number(c.req.param('id'));
  const body = (await c.req.json()) as Record<string, string | number | null>;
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
  ];
  const updates: string[] = [];
  const vals: Array<string | number | null> = [];
  for (const f of fields) {
    if (body[f] !== undefined) {
      updates.push(`${f} = ?`);
      vals.push(body[f]);
    }
  }
  if (updates.length > 0) {
    updates.push('updated_at = CURRENT_TIMESTAMP');
    await c.env.DB.prepare(`UPDATE books SET ${updates.join(', ')} WHERE id = ?`)
      .bind(...vals, bookId)
      .run();
  }
  const book = await c.env.DB.prepare('SELECT * FROM books WHERE id = ?').bind(bookId).first();
  return c.json({ book });
});

app.delete('/api/admin/books/:id', async (c) => {
  await c.env.DB.prepare('DELETE FROM books WHERE id = ?').bind(Number(c.req.param('id'))).run();
  return c.json({ ok: true });
});

app.post('/api/admin/books/:id/ai-mindmap', async (c) => {
  try {
    let body: RangeOptions = {};
    try {
      body = (await c.req.json()) as RangeOptions;
    } catch {
      body = {};
    }
    return c.json(await generateBookMindmap(c.env, Number(c.req.param('id')), body));
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : '生成失败' }, 400);
  }
});

app.post('/api/admin/books/:id/generate-cover', async (c) => {
  try {
    let mode: 'auto' | 'ai' = 'ai';
    try {
      const body = (await c.req.json()) as { mode?: 'auto' | 'ai' };
      if (body.mode === 'auto' || body.mode === 'ai') mode = body.mode;
    } catch {
      // default ai
    }
    const res = await generateBookCover(c.env, Number(c.req.param('id')), mode);
    return c.json(res);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : '封面生成失败' }, 400);
  }
});

app.post('/api/admin/books/:id/cover', async (c) => {
  const bookId = Number(c.req.param('id'));
  const form = await c.req.formData();
  const file = form.get('cover');
  if (!file || typeof file === 'string') {
    return c.json({ error: '请选择要上传的封面图片' }, 400);
  }
  const f = file as unknown as File;
  const lower = f.name.toLowerCase();
  const ext = lower.endsWith('.png')
    ? '.png'
    : lower.endsWith('.webp')
      ? '.webp'
      : lower.endsWith('.svg')
        ? '.svg'
        : '.jpg';
  const contentType =
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
        ? 'image/webp'
        : ext === '.svg'
          ? 'image/svg+xml; charset=utf-8'
          : 'image/jpeg';
  const filename = `book_${bookId}_${Date.now()}${ext}`;
  const r2Key = `covers/${filename}`;
  await c.env.AUDIO_BUCKET.put(r2Key, new Uint8Array(await f.arrayBuffer()), {
    httpMetadata: { contentType },
  });
  const coverUrl = `/uploads/${r2Key}`;
  await c.env.DB.prepare('UPDATE books SET cover_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .bind(coverUrl, bookId)
    .run();
  return c.json({ cover_url: coverUrl });
});

app.post('/api/admin/books/import-txt', async (c) => {
  const form = await c.req.formData();
  const file = form.get('file');
  const pasted = form.get('text');

  let rawText = '';
  let defaultTitle = '未命名小说';
  if (file && typeof file !== 'string') {
    const f = file as unknown as File;
    rawText = decodeTxtBytes(new Uint8Array(await f.arrayBuffer()));
    defaultTitle = f.name.replace(/\.txt$/i, '');
  } else if (typeof pasted === 'string' && pasted.trim()) {
    rawText = pasted;
  } else {
    return c.json({ error: '请上传 TXT 文件或粘贴小说文本' }, 400);
  }

  const title = String(form.get('title') || defaultTitle).trim();
  const author = String(form.get('author') || '佚名').trim();
  const category = String(form.get('category') || '玄幻奇幻').trim();
  const description = String(
    form.get('description') || `由 TXT 自动导入解析的小说《${title}》`
  ).trim();
  const publishNow = String(form.get('publishNow')) === 'true';
  const defaultVoiceId = Number(form.get('default_voice_id') || 1);

  const parsed = parseTxtToChapters(rawText, title);
  if (parsed.length === 0) return c.json({ error: '未能解析出有效正文内容' }, 400);

  const gradients = [
    'from-amber-800 via-orange-900 to-stone-950',
    'from-indigo-900 via-slate-900 to-zinc-950',
    'from-emerald-900 via-teal-950 to-stone-950',
  ];
  const gradient = gradients[Math.floor(Math.random() * gradients.length)];

  const bookRes = await c.env.DB.prepare(
    `INSERT INTO books (title, author, description, category, status, default_voice_id, cover_gradient)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      title,
      author,
      description,
      category,
      publishNow ? 'published' : 'draft',
      defaultVoiceId,
      gradient
    )
    .run();

  const bookId = Number(bookRes.meta.last_row_id);
  const stmts = parsed.map((ch, idx) =>
    c.env.DB.prepare(
      'INSERT INTO chapters (book_id, chapter_index, title, content, word_count) VALUES (?, ?, ?, ?, ?)'
    ).bind(bookId, idx + 1, ch.title, ch.content, ch.word_count)
  );

  // Batch insert in chunks of 50 for D1 efficiency
  for (let i = 0; i < stmts.length; i += 50) {
    await c.env.DB.batch(stmts.slice(i, i + 50));
  }

  // Automatically generate a bespoke artistic SVG book cover on import
  let coverUrl = '';
  try {
    const coverSvg = generateArtisticCoverSvg({ title, author, category, description });
    coverUrl = await saveCoverSvgToR2(c.env, bookId, coverSvg);
  } catch {
    // non-fatal; book still has gradient fallback
  }

  const totalWords = parsed.reduce((acc, x) => acc + x.word_count, 0);
  await writeLog(
    c.env.DB,
    'info',
    'book',
    `导入小说《${title}》（${parsed.length} 章 · ${totalWords} 字）`,
    `作者: ${author} | 分类: ${category} | 自动封面: ${coverUrl ? '已生成' : '默认渐变'}`,
    0
  );

  return c.json({
    bookId,
    title,
    coverUrl,
    chapterCount: parsed.length,
    totalWords,
  });
});

app.get('/api/admin/books/:id/chapters', async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT id, book_id, chapter_index, title, content, word_count,
      (SELECT COUNT(*) FROM audio_segments a WHERE a.chapter_id = chapters.id) AS cached_segments
     FROM chapters WHERE book_id = ? ORDER BY chapter_index ASC`
  )
    .bind(Number(c.req.param('id')))
    .all();
  return c.json({ chapters: res.results || [] });
});

app.post('/api/admin/books/:id/chapters', async (c) => {
  const bookId = Number(c.req.param('id'));
  const { title, content } = (await c.req.json()) as { title?: string; content?: string };
  if (!title?.trim() || !content?.trim()) return c.json({ error: '标题和正文不能为空' }, 400);
  const maxRow = await c.env.DB.prepare(
    'SELECT COALESCE(MAX(chapter_index), 0) as m FROM chapters WHERE book_id = ?'
  )
    .bind(bookId)
    .first<{ m: number }>();
  const r = await c.env.DB.prepare(
    'INSERT INTO chapters (book_id, chapter_index, title, content, word_count) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(bookId, (maxRow?.m || 0) + 1, title.trim(), content.trim(), content.replace(/\s+/g, '').length)
    .run();
  return c.json({ id: Number(r.meta.last_row_id) });
});

app.patch('/api/admin/chapters/:id', async (c) => {
  const chId = Number(c.req.param('id'));
  const { title, content } = (await c.req.json()) as { title?: string; content?: string };
  const existing = await c.env.DB.prepare('SELECT title, content FROM chapters WHERE id = ?')
    .bind(chId)
    .first<{ title: string; content: string }>();
  if (!existing) return c.json({ error: '章节不存在' }, 404);
  const t = title !== undefined ? title.trim() : existing.title;
  const body = content !== undefined ? content.trim() : existing.content;
  await c.env.DB.prepare('UPDATE chapters SET title = ?, content = ?, word_count = ? WHERE id = ?')
    .bind(t, body, body.replace(/\s+/g, '').length, chId)
    .run();
  return c.json({ ok: true });
});

app.delete('/api/admin/chapters/:id', async (c) => {
  await c.env.DB.prepare('DELETE FROM chapters WHERE id = ?').bind(Number(c.req.param('id'))).run();
  return c.json({ ok: true });
});

app.get('/api/admin/chapters/:id/export-mp3', async (c) => {
  const chId = Number(c.req.param('id'));
  const ch = await c.env.DB.prepare('SELECT title FROM chapters WHERE id = ?')
    .bind(chId)
    .first<{ title: string }>();
  if (!ch) return c.json({ error: '章节不存在' }, 404);

  const best = await c.env.DB.prepare(
    'SELECT voice_id FROM audio_segments WHERE chapter_id = ? GROUP BY voice_id ORDER BY COUNT(*) DESC LIMIT 1'
  )
    .bind(chId)
    .first<{ voice_id: number }>();
  if (!best) return c.json({ error: '该章节尚无已缓存音频' }, 400);

  const segs = await c.env.DB.prepare(
    'SELECT file_path FROM audio_segments WHERE chapter_id = ? AND voice_id = ? ORDER BY seg_index ASC'
  )
    .bind(chId, best.voice_id)
    .all<{ file_path: string }>();

  const chunks: Uint8Array[] = [];
  let totalLen = 0;
  for (const row of segs.results || []) {
    const obj = await c.env.AUDIO_BUCKET.get(row.file_path);
    if (obj && row.file_path.endsWith('.mp3')) {
      const b = new Uint8Array(await obj.arrayBuffer());
      chunks.push(b);
      totalLen += b.length;
    }
  }
  if (chunks.length === 0) return c.json({ error: '未找到可合并的 MP3 片段' }, 400);

  const merged = new Uint8Array(totalLen);
  let offset = 0;
  for (const b of chunks) {
    merged.set(b, offset);
    offset += b.length;
  }

  return new Response(merged, {
    headers: {
      'Content-Type': 'audio/mpeg',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${ch.title}.mp3`)}`,
    },
  });
});

// Voices CRUD + R2 Reference Upload + Live Test
app.get('/api/admin/voices', async (c) => {
  const res = await c.env.DB.prepare('SELECT * FROM voice_profiles ORDER BY id ASC').all();
  return c.json({ voices: res.results || [] });
});

app.post('/api/admin/voices', async (c) => {
  const form = await c.req.formData();
  const name = String(form.get('name') || '').trim();
  const model = String(form.get('model') || '').trim();
  if (!name || !model) return c.json({ error: '音色名称和模型不能为空' }, 400);

  let refAudioPath = '';
  const refFile = form.get('ref_audio');
  if (refFile && typeof refFile !== 'string') {
    const f = refFile as unknown as File;
    if (f.size > 0) {
      const ext = f.name.toLowerCase().endsWith('.wav') ? '.wav' : '.mp3';
      refAudioPath = `ref_${Date.now()}${ext}`;
      await c.env.AUDIO_BUCKET.put(
        `voices/${refAudioPath}`,
        new Uint8Array(await f.arrayBuffer()),
        { httpMetadata: { contentType: ext === '.wav' ? 'audio/wav' : 'audio/mpeg' } }
      );
    }
  }
  if (model === 'mimo-v2.5-tts-voiceclone' && !refAudioPath) {
    return c.json({ error: '声音复刻必须上传参考音频（WAV/MP3）' }, 400);
  }

  const r = await c.env.DB.prepare(
    `INSERT INTO voice_profiles (name, description, model, preset_voice, style_prompt, ref_audio_path, is_enabled)
     VALUES (?, ?, ?, ?, ?, ?, 1)`
  )
    .bind(
      name,
      String(form.get('description') || '').trim(),
      model,
      String(form.get('preset_voice') || '').trim(),
      String(form.get('style_prompt') || '').trim(),
      refAudioPath
    )
    .run();

  const voice = await c.env.DB.prepare('SELECT * FROM voice_profiles WHERE id = ?')
    .bind(r.meta.last_row_id)
    .first();
  await writeLog(c.env.DB, 'info', 'admin', `新增音色方案「${name}」`, `模型: ${model}`, 0);
  return c.json({ voice });
});

app.patch('/api/admin/voices/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = (await c.req.json()) as Record<string, string | number | undefined>;
  const fields = ['name', 'description', 'preset_voice', 'style_prompt', 'is_enabled'];
  const updates: string[] = [];
  const vals: Array<string | number> = [];
  for (const f of fields) {
    if (body[f] !== undefined) {
      updates.push(`${f} = ?`);
      vals.push(body[f]!);
    }
  }
  if (updates.length > 0) {
    await c.env.DB.prepare(`UPDATE voice_profiles SET ${updates.join(', ')} WHERE id = ?`)
      .bind(...vals, id)
      .run();
  }
  const voice = await c.env.DB.prepare('SELECT * FROM voice_profiles WHERE id = ?')
    .bind(id)
    .first();
  await writeLog(c.env.DB, 'info', 'admin', `更新音色配置 #${id}`, String(body.style_prompt || '').slice(0, 120), 0);
  return c.json({ voice });
});

app.delete('/api/admin/voices/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const v = await c.env.DB.prepare('SELECT ref_audio_path FROM voice_profiles WHERE id = ?')
    .bind(id)
    .first<{ ref_audio_path: string }>();
  if (v?.ref_audio_path) {
    await c.env.AUDIO_BUCKET.delete(`voices/${v.ref_audio_path}`);
  }
  await c.env.DB.prepare('DELETE FROM voice_profiles WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

app.post('/api/admin/voices/:id/test', async (c) => {
  try {
    const voice = await c.env.DB.prepare('SELECT * FROM voice_profiles WHERE id = ?')
      .bind(Number(c.req.param('id')))
      .first<VoiceProfile>();
    if (!voice) return c.json({ error: '音色不存在' }, 404);
    const body = (await c.req.json()) as { text?: string };
    const text =
      (body.text || '').trim() ||
      '十月的雾港总是比地图上冷三分，海风裹着雨丝拍打在老钟表铺的玻璃窗上。';
    const { bytes, ext } = await callMiMoTts(c.env, text, voice);
    return new Response(bytes, {
      headers: { 'Content-Type': ext === 'wav' ? 'audio/wav' : 'audio/mpeg' },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg.replace('NO_API_KEY:', '') }, 400);
  }
});

// Batch Tasks (Range-based via waitUntil)
app.get('/api/admin/tasks', async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT t.*, b.title AS book_title, v.name AS voice_name
     FROM tts_tasks t JOIN books b ON b.id = t.book_id JOIN voice_profiles v ON v.id = t.voice_id
     ORDER BY t.id DESC LIMIT 20`
  ).all();
  return c.json({ tasks: res.results || [] });
});

app.post('/api/admin/tasks', async (c) => {
  const body = (await c.req.json()) as {
    bookId: number;
    voiceId: number;
    startChapterIndex?: number;
    chapterLimit?: number;
  };
  const limit = body.chapterLimit !== undefined && body.chapterLimit > 0 ? Number(body.chapterLimit) : 3;
  const chRes = await c.env.DB.prepare(
    'SELECT id, content FROM chapters WHERE book_id = ? AND chapter_index >= ? ORDER BY chapter_index ASC LIMIT ?'
  )
    .bind(Number(body.bookId), Math.max(1, Number(body.startChapterIndex || 1)), limit)
    .all<{ id: number; content: string }>();

  const chapters = chRes.results || [];
  if (chapters.length === 0) return c.json({ error: '没有可合成的章节' }, 400);

  const items: Array<{ chapterId: number; segIndex: number }> = [];
  for (const ch of chapters) {
    for (const seg of splitChapterIntoSegments(ch.content)) {
      items.push({ chapterId: ch.id, segIndex: seg.segIndex });
    }
  }

  const r = await c.env.DB.prepare(
    "INSERT INTO tts_tasks (book_id, voice_id, status, total_segments) VALUES (?, ?, 'running', ?)"
  )
    .bind(Number(body.bookId), Number(body.voiceId), items.length)
    .run();
  const taskId = Number(r.meta.last_row_id);

  c.executionCtx.waitUntil(
    (async () => {
      let completed = 0;
      let cached = 0;
      let failed = 0;
      let lastError = '';
      for (const item of items) {
        try {
          const res = await getOrSynthesizeSegment(
            c.env,
            item.chapterId,
            item.segIndex,
            Number(body.voiceId)
          );
          completed++;
          if (res.cached) cached++;
        } catch (err) {
          failed++;
          lastError = err instanceof Error ? err.message : String(err);
        }
        await c.env.DB.prepare(
          'UPDATE tts_tasks SET completed_segments = ?, cached_segments = ?, failed_segments = ?, last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
        )
          .bind(completed, cached, failed, lastError, taskId)
          .run();
      }
      await c.env.DB.prepare(
        "UPDATE tts_tasks SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      )
        .bind(failed > 0 && completed === 0 ? 'failed' : 'completed', taskId)
        .run();
    })()
  );

  return c.json({ taskId });
});

app.post('/api/admin/tasks/:id/:action', async (c) => {
  const action = c.req.param('action');
  await c.env.DB.prepare('UPDATE tts_tasks SET status = ? WHERE id = ?')
    .bind(action === 'cancel' ? 'cancelled' : action, Number(c.req.param('id')))
    .run();
  return c.json({ ok: true });
});

// Settings
app.get('/api/admin/settings', async (c) => {
  const rawKey = await getSetting(c.env.DB, 'mimo_api_key');
  const rawLlmKey = await getSetting(c.env.DB, 'llm_api_key');
  const rawImgKey = await getSetting(c.env.DB, 'image_api_key');
  const r1 = await c.env.DB.prepare(
    'SELECT COUNT(*) as cnt, COALESCE(SUM(file_size), 0) as total FROM audio_segments'
  ).first<{ cnt: number; total: number }>();
  const r2 = await c.env.DB.prepare(
    'SELECT COUNT(*) as cnt, COALESCE(SUM(file_size), 0) as total FROM custom_audio_cache'
  ).first<{ cnt: number; total: number }>();

  return c.json({
    mimo_base_url: await getSetting(c.env.DB, 'mimo_base_url', 'https://api.xiaomimimo.com/v1'),
    mimo_api_key_masked: maskKey(rawKey),
    has_api_key: Boolean(rawKey.trim()),
    llm_model: await getSetting(c.env.DB, 'llm_model', 'mimo-v2.6-flash'),
    llm_base_url: await getSetting(c.env.DB, 'llm_base_url', ''),
    llm_api_key_masked: maskKey(rawLlmKey),
    image_base_url: await getSetting(c.env.DB, 'image_base_url', ''),
    image_model: await getSetting(c.env.DB, 'image_model', ''),
    image_api_key_masked: maskKey(rawImgKey),
    max_concurrency: Number(await getSetting(c.env.DB, 'max_concurrency', '2')),
    cache: {
      fileCount: (r1?.cnt || 0) + (r2?.cnt || 0),
      totalBytes: (r1?.total || 0) + (r2?.total || 0),
    },
    lanUrls: [],
  });
});

app.put('/api/admin/settings', async (c) => {
  const body = (await c.req.json()) as Record<string, string | number | undefined>;
  const strKeys = ['mimo_base_url', 'llm_model', 'llm_base_url', 'image_base_url', 'image_model'];
  for (const k of strKeys) {
    if (typeof body[k] === 'string') await setSetting(c.env.DB, k, String(body[k]).trim());
  }
  const secretKeys = ['mimo_api_key', 'llm_api_key', 'image_api_key'];
  for (const k of secretKeys) {
    if (typeof body[k] === 'string' && String(body[k]).trim()) {
      await setSetting(c.env.DB, k, String(body[k]).trim());
    }
  }
  if (body.max_concurrency !== undefined) {
    await setSetting(
      c.env.DB,
      'max_concurrency',
      String(Math.max(1, Math.min(5, Number(body.max_concurrency) || 2)))
    );
  }
  if (typeof body.new_admin_password === 'string' && body.new_admin_password.trim().length >= 4) {
    await saveAdminPassword(c.env.DB, body.new_admin_password.trim());
    await writeLog(c.env.DB, 'info', 'admin', '管理员密码已修改', '', 0);
  }
  await writeLog(c.env.DB, 'info', 'admin', '系统 API 与 AI 模型设置已更新', `模型: ${body.llm_model || '未变'}`, 0);
  return c.json({ ok: true });
});

app.get('/api/admin/logs', async (c) => {
  const category = (c.req.query('category') || '').trim();
  const level = (c.req.query('level') || '').trim();
  const limit = Math.max(10, Math.min(200, Number(c.req.query('limit') || 100)));
  let sql = 'SELECT id, level, category, message, detail, duration_ms, created_at FROM system_logs WHERE 1=1';
  const params: Array<string | number> = [];
  if (category && category !== 'all') {
    sql += ' AND category = ?';
    params.push(category);
  }
  if (level && level !== 'all') {
    sql += ' AND level = ?';
    params.push(level);
  }
  sql += ' ORDER BY id DESC LIMIT ?';
  params.push(limit);

  try {
    const res = await c.env.DB.prepare(sql).bind(...params).all();
    const errCnt = await c.env.DB.prepare("SELECT COUNT(*) as cnt FROM system_logs WHERE level = 'error'").first<{ cnt: number }>();
    return c.json({ logs: res.results || [], errorCount: errCnt?.cnt || 0 });
  } catch {
    return c.json({ logs: [], errorCount: 0 });
  }
});

app.delete('/api/admin/logs', async (c) => {
  await c.env.DB.prepare('DELETE FROM system_logs').run();
  await writeLog(c.env.DB, 'info', 'admin', '已清空系统运行日志', '', 0);
  return c.json({ ok: true });
});

app.delete('/api/admin/cache', async (c) => {
  const s1 = await c.env.DB.prepare('SELECT file_path FROM audio_segments').all<{
    file_path: string;
  }>();
  const s2 = await c.env.DB.prepare('SELECT file_path FROM custom_audio_cache').all<{
    file_path: string;
  }>();
  const keys = [...(s1.results || []), ...(s2.results || [])].map((x) => x.file_path);
  for (let i = 0; i < keys.length; i += 500) {
    await c.env.AUDIO_BUCKET.delete(keys.slice(i, i + 500));
  }
  await c.env.DB.prepare('DELETE FROM audio_segments').run();
  await c.env.DB.prepare('DELETE FROM custom_audio_cache').run();
  return c.json({ ok: true });
});

// Admin upload/delete static frontend build files into R2 web/ prefix (supports X-Deploy-Token)
app.put('/api/admin/web-asset', async (c) => {
  const rawPath = (c.req.query('path') || '').replace(/^\/+/, '');
  if (!rawPath || rawPath.includes('..')) {
    return c.json({ error: '无效路径' }, 400);
  }
  const contentType = c.req.header('Content-Type') || 'application/octet-stream';
  const body = await c.req.arrayBuffer();
  await c.env.AUDIO_BUCKET.put(`web/${rawPath}`, body, {
    httpMetadata: { contentType },
  });
  return c.json({ ok: true, key: `web/${rawPath}`, bytes: body.byteLength });
});

app.delete('/api/admin/web-asset', async (c) => {
  const rawPath = (c.req.query('path') || '').replace(/^\/+/, '');
  if (!rawPath || rawPath.includes('..')) {
    return c.json({ error: '无效路径' }, 400);
  }
  await c.env.AUDIO_BUCKET.delete(`web/${rawPath}`);
  return c.json({ ok: true, deleted: `web/${rawPath}` });
});

// Serve R2 uploaded covers / scenes
app.get('/uploads/*', async (c) => {
  const key = c.req.path.replace(/^\/uploads\//, '');
  const obj = await c.env.AUDIO_BUCKET.get(key);
  if (!obj) return c.notFound();
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream',
      'Cache-Control': 'public, max-age=86400',
    },
  });
});

// Serve built React frontend via Cloudflare Workers Static Assets OR R2 web/ fallback
app.all('*', async (c) => {
  const url = new URL(c.req.url);
  if (url.pathname.startsWith('/_deploy/')) {
    return c.notFound();
  }
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  let key = url.pathname === '/' ? 'web/index.html' : `web${url.pathname}`;
  let obj = await c.env.AUDIO_BUCKET.get(key);
  if (!obj) {
    obj = await c.env.AUDIO_BUCKET.get('web/index.html');
    key = 'web/index.html';
  }
  if (!obj) return c.text('Frontend assets not uploaded yet', 404);

  const contentType = key.endsWith('.html')
    ? 'text/html; charset=utf-8'
    : key.endsWith('.js')
      ? 'application/javascript; charset=utf-8'
      : key.endsWith('.css')
        ? 'text/css; charset=utf-8'
        : obj.httpMetadata?.contentType || 'application/octet-stream';

  return new Response(obj.body, {
    headers: {
      'Content-Type': contentType,
      'Cache-Control': key.startsWith('web/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=60',
    },
  });
});

export default app;
