export interface ParsedChapter {
  title: string;
  content: string;
  word_count: number;
}

export interface TextSegment {
  segIndex: number;
  paraIndex: number;
  text: string;
}

export interface DualRoleSegment {
  segIndex: number;
  paraIndex: number;
  role: '旁白' | '对话';
  text: string;
}

export function decodeTxtBytes(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

const CLEAN_EDGE_RE = /^[\s\u3000\u00A0\u200B-\u200D\uFEFF]+|[\s\u3000\u00A0\u200B-\u200D\uFEFF]+$/g;

export function cleanParagraphLine(line: string): string {
  return line.replace(CLEAN_EDGE_RE, '');
}

const CHAPTER_HEADING_RE =
  /^\s*(第[零一二三四五六七八九十百千万两0-9]{1,9}[章节回卷集部话]\s*[^\n]{0,40}|Chapter\s+\d+[^\n]{0,40}|楔子[^\n]{0,20}|序章[^\n]{0,20}|尾声[^\n]{0,20})$/i;

export function parseTxtToChapters(rawText: string, fallbackTitle = '正文'): ParsedChapter[] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  const chapters: ParsedChapter[] = [];
  let currentTitle = '';
  let currentLines: string[] = [];

  const flush = () => {
    const content = currentLines
      .map((l) => cleanParagraphLine(l))
      .filter((l) => l.length > 0)
      .join('\n');
    if (content.length > 0) {
      chapters.push({
        title: currentTitle || `第${chapters.length + 1}章 ${fallbackTitle}`,
        content,
        word_count: content.replace(/\s+/g, '').length,
      });
    }
    currentLines = [];
  };

  for (const line of lines) {
    const trimmed = cleanParagraphLine(line);
    if (!trimmed) continue;
    if (CHAPTER_HEADING_RE.test(trimmed) && trimmed.length <= 50) {
      flush();
      currentTitle = trimmed;
    } else {
      currentLines.push(trimmed);
    }
  }
  flush();

  if (chapters.length === 1 && chapters[0].word_count > 4500) {
    const paragraphs = chapters[0].content.split(/\n+/);
    const autoChapters: ParsedChapter[] = [];
    let buf: string[] = [];
    let len = 0;
    for (const p of paragraphs) {
      buf.push(p);
      len += p.length;
      if (len >= 3000) {
        const text = buf.join('\n\n');
        autoChapters.push({
          title: `第${autoChapters.length + 1}章`,
          content: text,
          word_count: text.replace(/\s+/g, '').length,
        });
        buf = [];
        len = 0;
      }
    }
    if (buf.length > 0) {
      const text = buf.join('\n\n');
      autoChapters.push({
        title: `第${autoChapters.length + 1}章`,
        content: text,
        word_count: text.replace(/\s+/g, '').length,
      });
    }
    return autoChapters;
  }

  return chapters;
}

export function splitChapterIntoSegments(content: string, maxChars = 280): TextSegment[] {
  const paragraphs = content
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const segments: TextSegment[] = [];
  let segIndex = 0;

  paragraphs.forEach((para, paraIndex) => {
    if (para.length <= maxChars) {
      segments.push({ segIndex: segIndex++, paraIndex, text: para });
      return;
    }
    const sentences = para.match(/[^。！？!?…]+[。！？!?…]*[”’」』]?/g) || [para];
    let current = '';
    for (const sentence of sentences) {
      if (current.length + sentence.length > maxChars && current.length > 0) {
        segments.push({ segIndex: segIndex++, paraIndex, text: current.trim() });
        current = sentence;
      } else {
        current += sentence;
      }
    }
    if (current.trim()) {
      segments.push({ segIndex: segIndex++, paraIndex, text: current.trim() });
    }
  });

  return segments;
}

export function splitChapterIntoDualRole(content: string): DualRoleSegment[] {
  const paragraphs = content
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const results: DualRoleSegment[] = [];
  let segIndex = 0;
  const quoteRegex = /(“[^”]+”|「[^」]+」)/g;

  paragraphs.forEach((para, paraIndex) => {
    const parts = para.split(quoteRegex).filter((s) => s && s.trim().length > 0);
    for (const part of parts) {
      const trimmed = part.trim();
      const isQuote =
        (trimmed.startsWith('“') && trimmed.endsWith('”')) ||
        (trimmed.startsWith('「') && trimmed.endsWith('」'));
      const cleaned = isQuote ? trimmed.slice(1, -1).trim() : trimmed;
      if (!cleaned) continue;
      results.push({
        segIndex: segIndex++,
        paraIndex,
        role: isQuote ? '对话' : '旁白',
        text: cleaned,
      });
    }
  });

  return results;
}
