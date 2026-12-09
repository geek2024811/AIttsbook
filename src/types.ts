export interface VoiceProfile {
  id: number;
  name: string;
  description: string;
  model: 'mimo-v2.5-tts' | 'mimo-v2.5-tts-voicedesign' | 'mimo-v2.5-tts-voiceclone';
  preset_voice: string;
  style_prompt: string;
  ref_audio_path?: string;
  is_enabled?: number;
}

export interface Book {
  id: number;
  title: string;
  author: string;
  cover_url: string;
  cover_gradient: string;
  description: string;
  category: string;
  status: 'draft' | 'published' | 'archived';
  default_voice_id: number;
  sort_order: number;
  ai_mindmap_json?: string;
  chapter_count?: number;
  total_words?: number;
  cached_segments?: number;
  progress_chapter_id?: number | null;
  progress_seg_index?: number | null;
  progress_percent?: number | null;
  progress_playback_mode?: string | null;
  progress_updated_at?: string | null;
  progress_chapter_title?: string | null;
  progress_chapter_index?: number | null;
  created_at?: string;
  updated_at?: string;
}

export interface ChapterSummary {
  id: number;
  book_id: number;
  chapter_index: number;
  title: string;
  word_count: number;
  cached_segments?: number;
  has_ai_script?: number;
  content?: string;
}

export interface TextSegment {
  segIndex: number;
  paraIndex: number;
  text: string;
  cached: boolean;
}

export interface DualRoleSegment {
  segIndex: number;
  paraIndex: number;
  role: '旁白' | '对话';
  text: string;
}

export interface DramaScriptLine {
  paraIndex: number;
  role: string;
  voiceId: number;
  voiceHint: string;
  emotion: string;
  line: string;
}

export interface ChapterDetailResponse {
  chapter: {
    id: number;
    book_id: number;
    book_title: string;
    chapter_index: number;
    title: string;
    word_count: number;
    default_voice_id: number;
    ai_script_json: string;
    ai_scene_prompt: string;
    ai_scene_svg: string;
    ai_scene_image_url: string;
    ai_mindmap_json: string;
  };
  paragraphs: string[];
  segments: TextSegment[];
  dualSegments: DualRoleSegment[];
  prevChapter: { id: number; title: string } | null;
  nextChapter: { id: number; title: string } | null;
}

export interface TtsTask {
  id: number;
  book_id: number;
  book_title: string;
  voice_id: number;
  voice_name: string;
  status: 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
  total_segments: number;
  completed_segments: number;
  cached_segments: number;
  failed_segments: number;
  last_error: string;
  created_at: string;
  updated_at: string;
}

export interface AdminStats {
  totalBooks: number;
  publishedBooks: number;
  totalChapters: number;
  totalVoices: number;
  cachedSegments: number;
  cacheBytes: number;
  apiKeyConfigured: boolean;
}

export interface SystemLog {
  id: number;
  level: 'info' | 'warn' | 'error';
  category: 'tts' | 'ai' | 'book' | 'admin' | 'system';
  message: string;
  detail: string;
  duration_ms: number;
  created_at: string;
}

export type PlaybackMode = 'single' | 'dual' | 'drama';
