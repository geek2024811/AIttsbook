import type {
  AdminStats,
  Book,
  ChapterDetailResponse,
  ChapterSummary,
  DramaScriptLine,
  SystemLog,
  TtsTask,
  VoiceProfile,
} from './types';

const TOKEN_KEY = 'mimo_novel_admin_token';

export function getAdminToken(): string {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setAdminToken(token: string): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function req<T>(url: string, options: RequestInit = {}, auth = false): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (auth) {
    const token = getAdminToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }
  if (!(options.body instanceof FormData) && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(url, { ...options, headers });
  if (!resp.ok) {
    let msg = `请求失败 (${resp.status})`;
    try {
      const data = (await resp.json()) as { error?: string };
      if (data.error) msg = data.error;
    } catch {
      // ignore
    }
    if (resp.status === 401 && auth) {
      setAdminToken('');
    }
    throw new Error(msg);
  }
  return (await resp.json()) as T;
}

export const publicApi = {
  getStatus: () => req<{ apiKeyConfigured: boolean; llmModel: string }>('/api/public/status'),
  getVoices: () => req<{ voices: VoiceProfile[] }>('/api/public/voices'),
  getBooks: (params?: { q?: string; category?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.category && params.category !== '全部') qs.set('category', params.category);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return req<{ books: Book[] }>(`/api/public/books${suffix}`);
  },
  getBookDetail: (bookId: number) =>
    req<{
      book: Book;
      chapters: ChapterSummary[];
      progress: {
        chapter_id: number;
        seg_index: number;
        voice_id?: number;
        progress_percent?: number;
        playback_mode?: string;
      } | null;
    }>(`/api/public/books/${bookId}`),
  getChapter: (chapterId: number, voiceId?: number) => {
    const qs = voiceId ? `?voiceId=${voiceId}` : '';
    return req<ChapterDetailResponse>(`/api/public/chapters/${chapterId}${qs}`);
  },
  preloadSegment: (chapterId: number, segIndex: number, voiceId: number, styleOverride = '') =>
    req<{ ok: boolean; cached?: boolean }>('/api/public/tts/preload', {
      method: 'POST',
      body: JSON.stringify({ chapterId, segIndex, voiceId, styleOverride }),
    }),
  preloadCustomLine: (chapterId: number, text: string, voiceId: number, emotion = '') =>
    req<{ ok: boolean; cached?: boolean }>('/api/public/tts/custom-preload', {
      method: 'POST',
      body: JSON.stringify({ chapterId, text, voiceId, emotion }),
    }),
  prefetchAhead: (
    bookId: number,
    chapterId: number,
    voiceId: number,
    lookahead = 3,
    mode: 'single' | 'dual' | 'drama' = 'single',
    dialogueVoiceId?: number
  ) =>
    req<{ ok: boolean; mode?: string; totalSegments?: number }>('/api/public/tts/prefetch-ahead', {
      method: 'POST',
      body: JSON.stringify({ bookId, chapterId, voiceId, dialogueVoiceId, mode, lookahead }),
    }),
  saveProgress: (
    bookId: number,
    chapterId: number,
    segIndex: number,
    voiceId?: number,
    progressPercent = 0,
    playbackMode = 'single'
  ) =>
    req<{ ok: boolean }>('/api/public/progress', {
      method: 'POST',
      body: JSON.stringify({ bookId, chapterId, segIndex, voiceId, progressPercent, playbackMode }),
    }),
  async fetchSegmentAudio(
    chapterId: number,
    segIndex: number,
    voiceId: number,
    styleOverride = ''
  ): Promise<{ blobUrl: string; cached: boolean }> {
    const qs = new URLSearchParams({
      chapterId: String(chapterId),
      segIndex: String(segIndex),
      voiceId: String(voiceId),
    });
    if (styleOverride) qs.set('styleOverride', styleOverride);
    const resp = await fetch(`/api/public/tts/segment?${qs.toString()}`);
    if (!resp.ok) {
      let msg = '语音合成失败';
      let code = '';
      try {
        const j = (await resp.json()) as { error?: string; code?: string };
        if (j.error) msg = j.error;
        if (j.code) code = j.code;
      } catch {
        // ignore
      }
      const err = new Error(msg) as Error & { code?: string };
      err.code = code;
      throw err;
    }
    const cached = resp.headers.get('X-TTS-Cache') === 'HIT';
    const blob = await resp.blob();
    return { blobUrl: URL.createObjectURL(blob), cached };
  },
  async fetchCustomLineAudio(
    chapterId: number,
    text: string,
    voiceId: number,
    emotion = ''
  ): Promise<{ blobUrl: string; cached: boolean }> {
    const resp = await fetch('/api/public/tts/custom-line', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chapterId, text, voiceId, emotion }),
    });
    if (!resp.ok) {
      let msg = '多角色语音合成失败';
      let code = '';
      try {
        const j = (await resp.json()) as { error?: string; code?: string };
        if (j.error) msg = j.error;
        if (j.code) code = j.code;
      } catch {
        // ignore
      }
      const err = new Error(msg) as Error & { code?: string };
      err.code = code;
      throw err;
    }
    const cached = resp.headers.get('X-TTS-Cache') === 'HIT';
    const blob = await resp.blob();
    return { blobUrl: URL.createObjectURL(blob), cached };
  },
  // Live AI Endpoints (Xiaomi MiMo LLM)
  generateMindmap: (
    bookId: number,
    range?: { startChapterIndex?: number; endChapterIndex?: number }
  ) =>
    req<{ mindmap: unknown; mindmapJson: string }>(`/api/public/ai/books/${bookId}/mindmap`, {
      method: 'POST',
      body: JSON.stringify(range || {}),
    }),
  generateScript: (chapterId: number) =>
    req<{ script: DramaScriptLine[]; scriptJson: string }>(
      `/api/public/ai/chapters/${chapterId}/script`,
      { method: 'POST' }
    ),
  generateScene: (
    chapterId: number,
    range?: { startChapterIndex?: number; endChapterIndex?: number }
  ) =>
    req<{ scenePrompt: string; sceneSvg: string; sceneImageUrl: string; rangeLabel?: string }>(
      `/api/public/ai/chapters/${chapterId}/scene`,
      {
        method: 'POST',
        body: JSON.stringify(range || {}),
      }
    ),
};

export const adminApi = {
  login: (password: string) =>
    req<{ token: string }>('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  checkAuth: () => req<{ ok: boolean }>('/api/admin/me', {}, true),
  getStats: () => req<AdminStats>('/api/admin/stats', {}, true),
  getBooks: () => req<{ books: Book[] }>('/api/admin/books', {}, true),
  createBook: (data: Partial<Book>) =>
    req<{ book: Book }>('/api/admin/books', { method: 'POST', body: JSON.stringify(data) }, true),
  updateBook: (id: number, data: Partial<Book>) =>
    req<{ book: Book }>(
      `/api/admin/books/${id}`,
      { method: 'PATCH', body: JSON.stringify(data) },
      true
    ),
  deleteBook: (id: number) =>
    req<{ ok: boolean }>(`/api/admin/books/${id}`, { method: 'DELETE' }, true),
  generateMindmap: (
    bookId: number,
    range?: { startChapterIndex?: number; endChapterIndex?: number }
  ) =>
    req<{ mindmap: unknown }>(
      `/api/admin/books/${bookId}/ai-mindmap`,
      { method: 'POST', body: JSON.stringify(range || {}) },
      true
    ),
  generateCover: (bookId: number, mode: 'auto' | 'ai' = 'ai') =>
    req<{ cover_url: string; source: string }>(
      `/api/admin/books/${bookId}/generate-cover`,
      { method: 'POST', body: JSON.stringify({ mode }) },
      true
    ),
  uploadCover: (bookId: number, file: File) => {
    const fd = new FormData();
    fd.append('cover', file);
    return req<{ cover_url: string }>(
      `/api/admin/books/${bookId}/cover`,
      { method: 'POST', body: fd },
      true
    );
  },
  importTxt: (formData: FormData) =>
    req<{ bookId: number; title: string; coverUrl?: string; chapterCount: number; totalWords: number }>(
      '/api/admin/books/import-txt',
      { method: 'POST', body: formData },
      true
    ),
  getChapters: (bookId: number) =>
    req<{ chapters: ChapterSummary[] }>(`/api/admin/books/${bookId}/chapters`, {}, true),
  createChapter: (bookId: number, title: string, content: string) =>
    req<{ id: number }>(
      `/api/admin/books/${bookId}/chapters`,
      { method: 'POST', body: JSON.stringify({ title, content }) },
      true
    ),
  updateChapter: (chapterId: number, title: string, content: string) =>
    req<{ ok: boolean }>(
      `/api/admin/chapters/${chapterId}`,
      { method: 'PATCH', body: JSON.stringify({ title, content }) },
      true
    ),
  deleteChapter: (chapterId: number) =>
    req<{ ok: boolean }>(`/api/admin/chapters/${chapterId}`, { method: 'DELETE' }, true),
  async downloadChapterMp3(chapterId: number, title: string): Promise<void> {
    const resp = await fetch(`/api/admin/chapters/${chapterId}/export-mp3`, {
      headers: { Authorization: `Bearer ${getAdminToken()}` },
    });
    if (!resp.ok) {
      let msg = '导出失败';
      try {
        const j = (await resp.json()) as { error?: string };
        if (j.error) msg = j.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title}.mp3`;
    a.click();
    URL.revokeObjectURL(url);
  },
  getVoices: () => req<{ voices: VoiceProfile[] }>('/api/admin/voices', {}, true),
  createVoice: (formData: FormData) =>
    req<{ voice: VoiceProfile }>('/api/admin/voices', { method: 'POST', body: formData }, true),
  updateVoice: (id: number, data: Partial<VoiceProfile>) =>
    req<{ voice: VoiceProfile }>(
      `/api/admin/voices/${id}`,
      { method: 'PATCH', body: JSON.stringify(data) },
      true
    ),
  deleteVoice: (id: number) =>
    req<{ ok: boolean }>(`/api/admin/voices/${id}`, { method: 'DELETE' }, true),
  async testVoice(id: number, text: string): Promise<string> {
    const resp = await fetch(`/api/admin/voices/${id}/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${getAdminToken()}`,
      },
      body: JSON.stringify({ text }),
    });
    if (!resp.ok) {
      let msg = '试听失败';
      try {
        const j = (await resp.json()) as { error?: string };
        if (j.error) msg = j.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const blob = await resp.blob();
    return URL.createObjectURL(blob);
  },
  getTasks: () => req<{ tasks: TtsTask[] }>('/api/admin/tasks', {}, true),
  createTask: (bookId: number, voiceId: number, startChapterIndex = 1, chapterLimit = 3) =>
    req<{ taskId: number }>(
      '/api/admin/tasks',
      { method: 'POST', body: JSON.stringify({ bookId, voiceId, startChapterIndex, chapterLimit }) },
      true
    ),
  controlTask: (taskId: number, action: 'pause' | 'resume' | 'cancel') =>
    req<{ ok: boolean }>(`/api/admin/tasks/${taskId}/${action}`, { method: 'POST' }, true),
  getSettings: () =>
    req<{
      mimo_base_url: string;
      mimo_api_key_masked: string;
      has_api_key: boolean;
      llm_model: string;
      llm_base_url: string;
      llm_api_key_masked: string;
      image_base_url: string;
      image_model: string;
      image_api_key_masked: string;
      max_concurrency: number;
      cache: { fileCount: number; totalBytes: number };
      lanUrls: string[];
    }>('/api/admin/settings', {}, true),
  saveSettings: (data: {
    mimo_base_url?: string;
    mimo_api_key?: string;
    llm_model?: string;
    llm_base_url?: string;
    llm_api_key?: string;
    image_base_url?: string;
    image_model?: string;
    image_api_key?: string;
    max_concurrency?: number;
    new_admin_password?: string;
  }) => req<{ ok: boolean }>('/api/admin/settings', { method: 'PUT', body: JSON.stringify(data) }, true),
  clearCache: () => req<{ ok: boolean }>('/api/admin/cache', { method: 'DELETE' }, true),
  getLogs: (params?: { category?: string; level?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.level && params.level !== 'all') qs.set('level', params.level);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return req<{ logs: SystemLog[]; errorCount: number }>(`/api/admin/logs${suffix}`, {}, true);
  },
  clearLogs: () => req<{ ok: boolean }>('/api/admin/logs', { method: 'DELETE' }, true),
};
