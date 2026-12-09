import fs from 'node:fs';
import path from 'node:path';
import { SCENES_DIR, db, getSetting } from './db.ts';
import type { VoiceProfileRow } from './mimoTts.ts';

export interface MindMapResult {
  root: string;
  summary?: string;
  branches: Array<{
    title: string;
    color: string;
    nodes: string[];
  }>;
}

export interface DramaScriptLine {
  paraIndex: number;
  role: string;
  voiceId: number;
  voiceHint: string;
  emotion: string;
  line: string;
}

function getLlmConfig() {
  const apiKey = (getSetting('llm_api_key') || getSetting('mimo_api_key')).trim();
  const baseUrl = (
    getSetting('llm_base_url') ||
    getSetting('mimo_base_url') ||
    'https://api.xiaomimimo.com/v1'
  ).replace(/\/+$/, '');
  const model = (getSetting('llm_model') || 'mimo-v2.6-flash').trim();
  return { apiKey, baseUrl, model };
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) return fenceMatch[1].trim();
  const firstBrace = trimmed.search(/[\[{]/);
  const lastBrace = Math.max(trimmed.lastIndexOf('}'), trimmed.lastIndexOf(']'));
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

async function callLlmJson<T>(systemPrompt: string, userPrompt: string): Promise<T> {
  const { apiKey, baseUrl, model } = getLlmConfig();
  if (!apiKey) {
    throw new Error('尚未配置小米 MiMo API Key，请先在后台「API 与系统设置」中填写。');
  }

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
    throw new Error(`大模型 API (${model}) 调用失败 (${resp.status}): ${errText.slice(0, 300)}`);
  }

  const json = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };

  if (json.error?.message) {
    throw new Error(`大模型返回错误: ${json.error.message}`);
  }

  const content = json.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('大模型未返回有效内容');
  }

  const jsonStr = extractJsonText(content);
  try {
    return JSON.parse(jsonStr) as T;
  } catch {
    throw new Error(`模型返回的 JSON 格式解析失败，请重试。原始片段: ${content.slice(0, 160)}`);
  }
}

export async function generateBookMindmap(bookId: number): Promise<MindMapResult> {
  const book = db
    .prepare('SELECT id, title, author, category, description FROM books WHERE id = ?')
    .get(bookId) as
    | { id: number; title: string; author: string; category: string; description: string }
    | undefined;
  if (!book) throw new Error('书籍不存在');

  const chapters = db
    .prepare('SELECT chapter_index, title, content FROM chapters WHERE book_id = ? ORDER BY chapter_index ASC')
    .all(bookId) as Array<{ chapter_index: number; title: string; content: string }>;

  if (chapters.length === 0) throw new Error('该书暂无章节，无法生成思维导图');

  // Token-saving excerpt: strictly cap around ~2,400 chars across up to 4 chapters
  let excerpt = '';
  const sampleChapters = chapters.slice(0, 4);
  const perChapterLimit = Math.max(350, Math.floor(2400 / sampleChapters.length));
  for (const ch of sampleChapters) {
    excerpt += `\n### ${ch.title}\n${ch.content.slice(0, perChapterLimit)}\n`;
    if (excerpt.length > 2600) break;
  }

  const systemPrompt = `你是一位资深小说文学编辑与可视化架构师。请根据提供的小说内容，提炼一份结构清晰、信息高密度的中文思维导图 JSON。
严格只输出纯 JSON，不要包含任何多余解释。JSON 结构必须为：
{
  "root": "《书名》核心脉络",
  "summary": "60字以内的全书核心故事线概括",
  "branches": [
    { "title": "核心人物与关系", "color": "amber", "nodes": ["人物名（身份与核心作用）", "..."] },
    { "title": "核心悬念与冲突", "color": "indigo", "nodes": ["...", "..."] },
    { "title": "关键设定与意象", "color": "emerald", "nodes": ["...", "..."] },
    { "title": "章节剧情推进", "color": "rose", "nodes": ["第一章：...", "..."] }
  ]
}`;

  const userPrompt = `书名：《${book.title}》\n作者：${book.author}\n分类：${book.category}\n简介：${book.description}\n\n章节节选：\n${excerpt}`;

  const result = await callLlmJson<MindMapResult>(systemPrompt, userPrompt);
  if (!result.root || !Array.isArray(result.branches)) {
    throw new Error('思维导图数据结构异常，请重试');
  }

  db.prepare('UPDATE books SET ai_mindmap_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
    JSON.stringify(result),
    bookId
  );

  return result;
}

export async function generateChapterScript(chapterId: number): Promise<DramaScriptLine[]> {
  const chapter = db
    .prepare(
      `SELECT c.id, c.title, c.content, b.title AS book_title, b.default_voice_id
       FROM chapters c JOIN books b ON b.id = c.book_id
       WHERE c.id = ?`
    )
    .get(chapterId) as
    | { id: number; title: string; content: string; book_title: string; default_voice_id: number }
    | undefined;

  if (!chapter) throw new Error('章节不存在');

  const voices = db
    .prepare('SELECT id, name, description, model, preset_voice, style_prompt FROM voice_profiles WHERE is_enabled = 1 ORDER BY id ASC')
    .all() as unknown as VoiceProfileRow[];

  if (voices.length === 0) throw new Error('请先至少配置一个可用音色');

  const paragraphs = chapter.content
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  // Token-saving cap: limit single LLM analysis to ~2,600 chars so long chapters never burn excessive tokens
  let usedChars = 0;
  const limitedParas: string[] = [];
  for (let i = 0; i < paragraphs.length; i++) {
    if (usedChars + paragraphs[i].length > 2600 && limitedParas.length > 0) break;
    limitedParas.push(`[P${i}] ${paragraphs[i]}`);
    usedChars += paragraphs[i].length;
  }
  const numberedParas = limitedParas.join('\n');
  const voiceCatalog = voices
    .map((v) => `- voiceId=${v.id} | 名称="${v.name}" | 简介="${v.description || v.style_prompt}"`)
    .join('\n');

  const systemPrompt = `你是专业有声广播剧配音导演。请将用户提供的小说章节逐段拆分为「多角色演播剧本」JSON 数组，以便直接驱动小米 MiMo-V2.5-TTS 分角色合成！
要求：
1. 完整覆盖原文每一段（不要遗漏、不要随意删改原文情节），将“旁白”和“各个角色对话”拆成独立条目；
2. 每个条目必须保留对应的原文段落编号 paraIndex（从 0 开始，对应 [P0]、[P1]...）；
3. 根据角色性别、年龄、性格，从给定的可用音色列表中挑选最贴合的 voiceId 和 voiceHint，并给出 10-20 字的中文情绪语气导演指令 emotion（如“低沉缓慢、略带紧张”、“清脆轻快、带一丝调侃”）；
4. 角色对话文本 line 去掉外层中文引号，保留纯粹需要念出来的台词；单条 line 长度控制在 260 字以内；
5. 严格只输出 JSON 数组，不要有任何多余文字：
[
  { "paraIndex": 0, "role": "旁白", "voiceId": 1, "voiceHint": "音色名", "emotion": "语气指令", "line": "待朗读文本" }
]`;

  const userPrompt = `小说：《${chapter.book_title}》 - ${chapter.title}\n\n可用音色库：\n${voiceCatalog}\n\n章节正文（带段落编号）：\n${numberedParas}`;

  const rawLines = await callLlmJson<DramaScriptLine[]>(systemPrompt, userPrompt);
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    throw new Error('多角色剧本生成为空，请重试');
  }

  const voiceMap = new Map(voices.map((v) => [v.id, v]));
  const fallbackVoice = voiceMap.get(chapter.default_voice_id) || voices[0];

  const normalized: DramaScriptLine[] = rawLines
    .filter((item) => item && typeof item.line === 'string' && item.line.trim().length > 0)
    .map((item) => {
      const matchedVoice = voiceMap.get(Number(item.voiceId)) || fallbackVoice;
      const safePara = Math.max(0, Math.min(paragraphs.length - 1, Number(item.paraIndex) || 0));
      return {
        paraIndex: safePara,
        role: String(item.role || '旁白').trim(),
        voiceId: matchedVoice.id,
        voiceHint: matchedVoice.name,
        emotion: String(item.emotion || '自然叙事语气').trim(),
        line: item.line.trim(),
      };
    });

  db.prepare('UPDATE chapters SET ai_script_json = ? WHERE id = ?').run(
    JSON.stringify(normalized),
    chapterId
  );

  return normalized;
}

function sanitizeSvg(svg: string): string {
  if (!svg || !svg.includes('<svg')) return '';
  return svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+="[^"]*"/gi, '')
    .replace(/\son\w+='[^']*'/gi, '')
    .trim();
}

export async function generateChapterScene(chapterId: number): Promise<{
  scenePrompt: string;
  sceneSvg: string;
  sceneImageUrl: string;
}> {
  const chapter = db
    .prepare(
      `SELECT c.id, c.title, c.content, b.title AS book_title, b.category
       FROM chapters c JOIN books b ON b.id = c.book_id
       WHERE c.id = ?`
    )
    .get(chapterId) as
    | { id: number; title: string; content: string; book_title: string; category: string }
    | undefined;

  if (!chapter) throw new Error('章节不存在');

  const systemPrompt = `你是电影美术指导兼矢量插画设计师。请阅读小说章节，提取最具画面感的核心场景，返回纯 JSON：
{
  "scenePrompt": "80-120字中文电影感场景描述（构图、光影、人物剪影、氛围色调），适合直接用于生图模型",
  "englishPrompt": "Concise English image generation prompt for cinematic book illustration, no text",
  "svg": "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 640 360'>...</svg>"
}
SVG 绘制要求：
1. 必须是完整、美观的扁平/剪影氛围插画（viewBox='0 0 640 360'），大量使用 linearGradient / radialGradient、柔光圆形光晕、远近山峦/建筑/海浪/钟楼/灯塔/古松等剪影 path、星星或雨丝装饰，营造极具书卷电影感的氛围；
2. 严禁包含 <script> 或外链图片，不要在 SVG 中写太多文字（最多一处极小意境题字或不写字）。`;

  const userPrompt = `小说：《${chapter.book_title}》（${chapter.category}）\n章节：${chapter.title}\n\n正文节选：\n${chapter.content.slice(0, 1500)}`;

  const res = await callLlmJson<{
    scenePrompt: string;
    englishPrompt?: string;
    svg?: string;
  }>(systemPrompt, userPrompt);

  const scenePrompt = (res.scenePrompt || '').trim();
  const sceneSvg = sanitizeSvg(res.svg || '');
  let sceneImageUrl = '';

  // Optional: if user configured an external OpenAI-compatible Image API, generate real PNG too!
  const imgBaseUrl = getSetting('image_base_url').trim().replace(/\/+$/, '');
  const imgApiKey = getSetting('image_api_key').trim();
  const imgModel = getSetting('image_model').trim();

  if (imgBaseUrl && imgApiKey && imgModel) {
    try {
      const imgResp = await fetch(`${imgBaseUrl}/images/generations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${imgApiKey}`,
        },
        body: JSON.stringify({
          model: imgModel,
          prompt: res.englishPrompt || scenePrompt,
          size: '1024x1024',
          response_format: 'b64_json',
        }),
      });
      if (imgResp.ok) {
        const imgJson = (await imgResp.json()) as {
          data?: Array<{ b64_json?: string; url?: string }>;
        };
        const first = imgJson.data?.[0];
        if (first?.b64_json) {
          const filename = `scene_ch${chapterId}_${Date.now()}.png`;
          fs.writeFileSync(path.join(SCENES_DIR, filename), Buffer.from(first.b64_json, 'base64'));
          sceneImageUrl = `/uploads/scenes/${filename}`;
        } else if (first?.url) {
          sceneImageUrl = first.url;
        }
      }
    } catch {
      // Fallback gracefully to SVG scene artwork
    }
  }

  db.prepare(
    'UPDATE chapters SET ai_scene_prompt = ?, ai_scene_svg = ?, ai_scene_image_url = ? WHERE id = ?'
  ).run(scenePrompt, sceneSvg, sceneImageUrl, chapterId);

  return { scenePrompt, sceneSvg, sceneImageUrl };
}
