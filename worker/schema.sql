-- Cloudflare D1 Schema for 声阅阁 (MiMo Novel Reader)
CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS voice_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  model TEXT NOT NULL,
  preset_voice TEXT DEFAULT 'mimo_default',
  style_prompt TEXT DEFAULT '',
  ref_audio_path TEXT DEFAULT '',
  is_enabled INTEGER DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  author TEXT DEFAULT '佚名',
  cover_url TEXT DEFAULT '',
  cover_gradient TEXT DEFAULT 'from-amber-800 via-orange-900 to-stone-950',
  description TEXT DEFAULT '',
  category TEXT DEFAULT '奇幻悬疑',
  status TEXT DEFAULT 'draft',
  default_voice_id INTEGER DEFAULT 1,
  sort_order INTEGER DEFAULT 0,
  ai_mindmap_json TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  chapter_index INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  word_count INTEGER DEFAULT 0,
  ai_script_json TEXT DEFAULT '',
  ai_scene_prompt TEXT DEFAULT '',
  ai_scene_svg TEXT DEFAULT '',
  ai_scene_image_url TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audio_segments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  voice_id INTEGER NOT NULL REFERENCES voice_profiles(id) ON DELETE CASCADE,
  seg_index INTEGER NOT NULL,
  text_hash TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_size INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(chapter_id, voice_id, seg_index)
);

CREATE TABLE IF NOT EXISTS custom_audio_cache (
  cache_key TEXT PRIMARY KEY,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  file_size INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tts_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  voice_id INTEGER NOT NULL REFERENCES voice_profiles(id) ON DELETE CASCADE,
  status TEXT DEFAULT 'queued',
  total_segments INTEGER DEFAULT 0,
  completed_segments INTEGER DEFAULT 0,
  cached_segments INTEGER DEFAULT 0,
  failed_segments INTEGER DEFAULT 0,
  last_error TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS reading_progress (
  book_id INTEGER PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  chapter_id INTEGER NOT NULL,
  seg_index INTEGER DEFAULT 0,
  voice_id INTEGER,
  progress_percent INTEGER DEFAULT 0,
  playback_mode TEXT DEFAULT 'single',
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Default settings (admin password defaults to 'admin123' via Worker fallback until changed in UI)
INSERT OR IGNORE INTO system_settings (key, value) VALUES
  ('mimo_base_url', 'https://api.xiaomimimo.com/v1'),
  ('mimo_api_key', ''),
  ('llm_model', 'mimo-v2.6-flash'),
  ('llm_base_url', ''),
  ('llm_api_key', ''),
  ('image_base_url', ''),
  ('image_api_key', ''),
  ('image_model', ''),
  ('max_concurrency', '2');

-- Seed 5 Xiaomi MiMo v2.5 TTS voices
INSERT OR IGNORE INTO voice_profiles (id, name, description, model, preset_voice, style_prompt, is_enabled) VALUES
  (1, '白桦 · 悬疑说书人', 'MiMo 预置精品男声，低沉稳重，适合悬疑、科幻、历史题材', 'mimo-v2.5-tts', '白桦', '用沉稳克制、富有画面感的悬疑说书人语气朗读，在关键转折处略作停顿', 1),
  (2, '冰糖 · 灵动清甜', 'MiMo 预置精品女声，自然灵动，适合现代言情、治愈轻小说', 'mimo-v2.5-tts', '冰糖', '用自然清甜、带一点温柔叙事感的语气朗读，节奏舒缓好听', 1),
  (3, '苏打 · 少年热血', 'MiMo 预置活力声线，适合玄幻、冒险、爽文节奏', 'mimo-v2.5-tts', '苏打', '用轻快有朝气、充满张力和节奏感的语气朗读', 1),
  (4, '评书老先生（文字捏声）', '使用 mimo-v2.5-tts-voicedesign 通过文字描述实时捏出的沧桑说书人', 'mimo-v2.5-tts-voicedesign', '', '声音低沉微哑的中年男性说书人，字正腔圆，略带江湖评书的沧桑韵味和节奏起伏', 1),
  (5, '江南温婉女播（文字捏声）', '使用 mimo-v2.5-tts-voicedesign 定制的柔和古风叙事声线', 'mimo-v2.5-tts-voicedesign', '', '温婉清润的年轻女性声音，吐字清晰柔和，如江南细雨般娓娓道来', 1);

-- Seed 1 sample published book so the storefront looks great immediately after deploy
INSERT OR IGNORE INTO books (id, title, author, cover_gradient, description, category, status, default_voice_id, sort_order) VALUES
  (1, '雾港钟楼', '陈栖迟', 'from-slate-800 via-indigo-950 to-stone-950', '每逢秋末大雾，雾港百年钟楼便会在午夜敲响第十三声。年轻的钟表修复师林砚收到一块会倒着走的黄铜怀表，揭开了一段尘封二十年的港口秘闻。', '奇幻悬疑', 'published', 1, 10);

INSERT OR IGNORE INTO chapters (id, book_id, chapter_index, title, content, word_count) VALUES
  (1, 1, 1, '第一章 雨夜来访与倒走的怀表', '十月的雾港总是比地图上冷三分。海风裹着咸湿的雨丝，细细密密地拍打在老钟表铺的玻璃橱窗上。

柜台后的台灯散发着昏黄的光晕，林砚正低头用镊子拨弄一枚细如尘埃的游丝。墙上几十座老挂钟此起彼伏地滴答作响，像是某种沉稳而古老的呼吸。

“林师傅，听说全雾港只有你能修百年前的船用怀表。”她声音很轻，却带着一丝难以掩饰的紧绷，“这块表，每天凌晨三点都会自己倒着走十三分钟。”

林砚停下手中的镊子，打开绒布盒，轻声自语：“这可不是发条坏了，有人在主夹板下面，藏了一套完全相反的擒纵机构。”', 240);
