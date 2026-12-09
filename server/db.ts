import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const AUDIO_CACHE_DIR = path.join(DATA_DIR, 'audio_cache');
export const COVERS_DIR = path.join(DATA_DIR, 'covers');
export const VOICES_DIR = path.join(DATA_DIR, 'voices');
export const SCENES_DIR = path.join(DATA_DIR, 'scenes');
export const DB_PATH = path.join(DATA_DIR, 'novel.db');

for (const dir of [DATA_DIR, AUDIO_CACHE_DIR, COVERS_DIR, VOICES_DIR, SCENES_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, key] = stored.split(':');
  if (!salt || !key) return false;
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(key, 'hex'));
}

export function getSetting(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  db.prepare(
    'INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initDb(): void {
  db.exec(`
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
      default_voice_id INTEGER,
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
  `);

  // Safe migrations for existing databases
  ensureColumn('chapters', 'ai_scene_svg', "TEXT DEFAULT ''");
  ensureColumn('chapters', 'ai_scene_image_url', "TEXT DEFAULT ''");
  ensureColumn('reading_progress', 'progress_percent', 'INTEGER DEFAULT 0');
  ensureColumn('reading_progress', 'playback_mode', "TEXT DEFAULT 'single'");

  // Ensure default settings exist
  if (!getSetting('mimo_base_url')) {
    setSetting('mimo_base_url', 'https://api.xiaomimimo.com/v1');
  }
  if (!getSetting('mimo_api_key')) {
    setSetting('mimo_api_key', '');
  }
  if (!getSetting('llm_model')) {
    setSetting('llm_model', 'mimo-v2-flash');
  }
  if (!getSetting('llm_base_url')) {
    setSetting('llm_base_url', '');
  }
  if (!getSetting('llm_api_key')) {
    setSetting('llm_api_key', '');
  }
  if (!getSetting('image_base_url')) {
    setSetting('image_base_url', '');
  }
  if (!getSetting('image_api_key')) {
    setSetting('image_api_key', '');
  }
  if (!getSetting('image_model')) {
    setSetting('image_model', '');
  }
  if (!getSetting('max_concurrency')) {
    setSetting('max_concurrency', '2');
  }
  if (!getSetting('admin_password_hash')) {
    setSetting('admin_password_hash', hashPassword('admin123'));
  }
  if (!getSetting('jwt_secret')) {
    setSetting('jwt_secret', crypto.randomBytes(32).toString('hex'));
  }

  seedInitialData();
}

function seedInitialData(): void {
  const voiceCount = (
    db.prepare('SELECT COUNT(*) as c FROM voice_profiles').get() as { c: number }
  ).c;

  let defaultVoiceId = 1;

  if (voiceCount === 0) {
    const insertVoice = db.prepare(`
      INSERT INTO voice_profiles (name, description, model, preset_voice, style_prompt, is_enabled)
      VALUES (?, ?, ?, ?, ?, 1)
    `);
    const v1 = insertVoice.run(
      '白桦 · 悬疑说书人',
      'MiMo 预置精品男声，低沉稳重，适合悬疑、科幻、历史题材',
      'mimo-v2.5-tts',
      '白桦',
      '用沉稳克制、富有画面感的悬疑说书人语气朗读，在关键转折处略作停顿'
    );
    defaultVoiceId = Number(v1.lastInsertRowid);

    insertVoice.run(
      '冰糖 · 灵动清甜',
      'MiMo 预置精品女声，自然灵动，适合现代言情、治愈轻小说',
      'mimo-v2.5-tts',
      '冰糖',
      '用自然清甜、带一点温柔叙事感的语气朗读，节奏舒缓好听'
    );

    insertVoice.run(
      '苏打 · 少年热血',
      'MiMo 预置活力声线，适合玄幻、冒险、爽文节奏',
      'mimo-v2.5-tts',
      '苏打',
      '用轻快有朝气、充满张力和节奏感的语气朗读'
    );

    insertVoice.run(
      '评书老先生（文字捏声）',
      '使用 mimo-v2.5-tts-voicedesign 通过文字描述实时捏出的沧桑说书人',
      'mimo-v2.5-tts-voicedesign',
      '',
      '声音低沉微哑的中年男性说书人，字正腔圆，略带江湖评书的沧桑韵味和节奏起伏'
    );

    insertVoice.run(
      '江南温婉女播（文字捏声）',
      '使用 mimo-v2.5-tts-voicedesign 定制的柔和古风叙事声线',
      'mimo-v2.5-tts-voicedesign',
      '',
      '温婉清润的年轻女性声音，吐字清晰柔和，如江南细雨般娓娓道来'
    );
  }

  const bookCount = (db.prepare('SELECT COUNT(*) as c FROM books').get() as { c: number }).c;
  if (bookCount > 0) return;

  const sampleMindmap = JSON.stringify({
    root: '《雾港钟楼》核心脉络',
    summary: '钟表修复师林砚凭借一枚倒走的黄铜怀表，揭开二十年前海鸥号失踪与午夜十三声钟响的港口秘闻。',
    branches: [
      {
        title: '核心人物',
        color: 'amber',
        nodes: [
          '林砚（钟表修复师，发现时间裂隙的钥匙）',
          '苏晚（港口档案员，保管着二十年前失踪船日志）',
          '老周（灯塔守望人，唯一听见过“第十三声钟响”的人）',
        ],
      },
      {
        title: '核心悬念',
        color: 'indigo',
        nodes: [
          '为何雾港钟楼每逢大雾夜会敲响第十三声？',
          '“海鸥号”沉船上的怀表为何仍在倒着走？',
          '钟楼齿轮背面刻着的坐标指向哪座海底遗迹？',
        ],
      },
      {
        title: '章节走向',
        color: 'emerald',
        nodes: [
          '第一章：雨夜来访与停摆的黄铜怀表',
          '第二章：档案室里的雾港旧影',
          '第三章：十三声钟响与海面浮光',
        ],
      },
    ],
  });

  const sampleScriptCh1 = JSON.stringify([
    {
      paraIndex: 0,
      role: '旁白',
      voiceId: 1,
      voiceHint: '白桦 · 悬疑说书人',
      emotion: '低沉、缓慢、营造雨夜氛围',
      line: '十月的雾港总是比地图上冷三分。海风裹着咸湿的雨丝，细细密密地拍打在老钟表铺的玻璃橱窗上。',
    },
    {
      paraIndex: 4,
      role: '苏晚',
      voiceId: 2,
      voiceHint: '冰糖 · 灵动清甜',
      emotion: '声音轻柔但带着一丝难以掩饰的紧绷',
      line: '林师傅，听说全雾港只有你能修百年前的船用怀表。这块表，每天凌晨三点都会自己倒着走十三分钟。',
    },
    {
      paraIndex: 7,
      role: '林砚',
      voiceId: 3,
      voiceHint: '苏打 · 少年热血',
      emotion: '平静低声自语，带着几分惊讶与笃定',
      line: '这可不是发条坏了，有人在主夹板下面，藏了一套完全相反的擒纵机构。更奇怪的是，这套齿轮的铜质，和港口钟楼顶上那口大钟一模一样。',
    },
  ]);

  const b1 = db
    .prepare(
      `INSERT INTO books (title, author, cover_gradient, description, category, status, default_voice_id, sort_order, ai_mindmap_json)
       VALUES (?, ?, ?, ?, ?, 'published', ?, 10, ?)`
    )
    .run(
      '雾港钟楼',
      '陈栖迟',
      'from-slate-800 via-indigo-950 to-stone-950',
      '每逢秋末大雾，雾港百年钟楼便会在午夜敲响第十三声。年轻的钟表修复师林砚收到一块会倒着走的黄铜怀表，顺着发条里暗藏的微雕坐标，揭开了一段尘封二十年的港口秘闻。',
      '奇幻悬疑',
      defaultVoiceId,
      sampleMindmap
    );

  const book1Id = Number(b1.lastInsertRowid);

  const ch1Content = `十月的雾港总是比地图上冷三分。海风裹着咸湿的雨丝，细细密密地拍打在老钟表铺的玻璃橱窗上。

柜台后的台灯散发着昏黄的光晕，林砚正低头用镊子拨弄一枚细如尘埃的游丝。墙上几十座老挂钟此起彼伏地滴答作响，像是某种沉稳而古老的呼吸。

门上的铜铃忽然清脆地晃了两下，带进一阵海雾的凉意。

来人是个穿着深蓝雨衣的年轻姑娘，伞尖还在往下滴水。她径直走到柜台前，从帆布包里小心翼翼地掏出一个绒布盒子，轻轻推到台灯的光圈里。

“林师傅，听说全雾港只有你能修百年前的船用怀表。”她声音很轻，却带着一丝难以掩饰的紧绷，“这块表，每天凌晨三点都会自己倒着走十三分钟。”

林砚停下手中的镊子，抬眼看了她一下，又垂眸打开绒布盒。

盒子里躺着一枚斑驳的黄铜怀表，表盖上浮雕着一座被海浪托起的钟楼。他戴上目镜，轻轻旋开后盖——就在机芯裸露的一瞬，他微微屏住了呼吸。

“这可不是发条坏了，”林砚低声自语，“有人在主夹板下面，藏了一套完全相反的擒纵机构。更奇怪的是，这套齿轮的铜质，和港口钟楼顶上那口大钟一模一样。”

姑娘深吸了一口气，指尖轻触冰凉的柜台：“我叫苏晚，在港口档案室工作。这块表，是从二十年前失踪的‘海鸥号’打捞箱里翻出来的。而今晚，雾港气象台刚发布了二十年来最大的一场平流雾预警。”`;

  const ch2Content = `港口档案室藏在一栋爬满常春藤的红砖楼里。推开沉重的铁门，旧纸张和松节油混合的气息扑面而来。

苏晚拉亮了长桌上的绿罩台灯，把一叠泛黄的航海日志摊开在林砚面前。窗外的雾气已经浓得像牛奶，远处的灯塔光柱在白茫茫的夜色里艰难地扫过，只剩下一团模糊的淡黄晕影。

“你看这一页，”苏晚的手指停在一行用钢笔仓促写下的小字上，“二十年前的十月十七日，海鸥号返航经过雾港外海，船长在最后一条记录里写着：‘迷雾中听见钟楼鸣响十三声，罗盘失灵，水面浮现青铜阶梯。’”

林砚拿起放大镜凑近纸页，发现字迹旁还画着一个极小的草图——三枚互相咬合的偏心齿轮，圆心处标着一组经纬度数字。

“和怀表夹板背面的刻痕分毫不差。”林砚皱起眉头，“可钟楼的设计图纸我当年在师傅那儿见过，报时锤最多只能连敲十二下，第十三声从哪儿来？”

话音未落，窗外忽然传来一声低沉而悠远的金属震颤。

不是雾笛，也不是船钟。那声音像从极深的海底荡上来，穿过层层厚雾，震得桌上的玻璃水杯泛起细密的涟漪。

林砚下意识地低头看表——墙上的挂钟指着十一点四十七分，而桌上那枚黄铜怀表的秒针，正发出清脆的“咔哒”声，一格一格地逆时针倒转起来。`;

  const ch3Content = `通往雾港钟楼的石阶湿滑陡峭，海风卷着白雾在塔身周围打着旋儿。林砚提着一盏防风马灯走在前面，苏晚紧跟在后，两人的脚步声在空旷的螺旋楼梯里回荡。

推开钟室那扇包铁橡木门时，巨大的黄铜机芯赫然展现在眼前。一人多高的主齿轮正缓慢转动，在马灯晃动的光影里投下交错如蛛网的剪影。

灯塔守望人老周早已站在栏杆边，叼着一只没点燃的烟斗，静静望着浓雾笼罩的海面。

“我就知道，带这枚怀表回来的人，迟早会登上这截楼梯。”老周没有回头，声音沙哑得像砂纸磨过浮木，“二十年前，你师傅也在同样的大雾夜里上来过。”

林砚快步走到主轴旁，果然在阴影处发现了一个拳头大小的凹槽，轮廓与那枚黄铜怀表严丝合缝。

“当年海鸥号并不是沉了，”老周缓缓转过身，浑浊的眼睛在灯光下泛着微光，“钟楼是雾港的潮汐灯标，只有在特定大雾与大潮重合的子夜，嵌入钥匙，才会敲响第十三声。那是给迷航的船留的最后一道回家的门。”

指针悄然滑向午夜十二点。十二声浑厚庄严的钟鸣接连震荡夜空，在最后一声余韵将散未散之际，林砚深吸一口气，将手中的黄铜怀表轻轻按进了主轴凹槽。

咔哒一声轻响，齿轮骤然咬合。紧接着，第十三声清越空灵的钟鸣破雾而出，远方的海面上，一排幽蓝色的浮标灯光如星河般次第亮起，在白雾深处铺出了一条笔直归航的光路。`;

  const insertChapter = db.prepare(`
    INSERT INTO chapters (book_id, chapter_index, title, content, word_count, ai_script_json, ai_scene_prompt)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  insertChapter.run(
    book1Id,
    1,
    '第一章 雨夜来访与倒走的怀表',
    ch1Content,
    ch1Content.replace(/\s+/g, '').length,
    sampleScriptCh1,
    '昏黄台灯下的海港老钟表铺，雨丝拍打玻璃窗，绒布盒中一枚浮雕钟楼的黄铜怀表正逆时针走动，新海诚与复古蒸汽朋克结合的电影光影。'
  );
  insertChapter.run(
    book1Id,
    2,
    '第二章 档案室里的雾港旧影',
    ch2Content,
    ch2Content.replace(/\s+/g, '').length,
    '',
    '爬满常春藤的红砖档案室，绿罩台灯照亮泛黄航海日志，窗外大雾弥漫，远处灯塔光柱穿透白雾。'
  );
  insertChapter.run(
    book1Id,
    3,
    '第三章 第十三声钟响与海面浮光',
    ch3Content,
    ch3Content.replace(/\s+/g, '').length,
    '',
    '百年钟楼巨大的黄铜齿轮机芯内部，午夜大雾散开一线，海面上幽蓝色归航浮标如星河次第亮起。'
  );

  const b2 = db
    .prepare(
      `INSERT INTO books (title, author, cover_gradient, description, category, status, default_voice_id, sort_order)
       VALUES (?, ?, ?, ?, ?, 'draft', ?, 5)`
    )
    .run(
      '青云剑录（待上架示例）',
      '南山客',
      'from-emerald-900 via-teal-950 to-stone-950',
      '这是一本默认处于“已下架/草稿”状态的示例小说。你可以进入管理后台，点击「一键上架」让它立即出现在前台书城，也可以体验导入自己的 TXT 小说。',
      '仙侠武侠',
      defaultVoiceId
    );
  const book2Id = Number(b2.lastInsertRowid);
  const b2Ch1 = `晨雾未散，青云山巅的古松挂满露珠。少年陆昭负手立于断崖边，腰间那柄生锈的铁剑忽然轻轻嗡鸣了一声。

“师父说过，铁剑无锋，唯有心定之人方能听见剑意。”陆昭低声一笑，抬手拔剑出鞘，一缕清冽剑气划破晨雾，惊起林间宿鸟无数。`;

  insertChapter.run(
    book2Id,
    1,
    '第一章 青云试剑',
    b2Ch1,
    b2Ch1.replace(/\s+/g, '').length,
    '',
    '云雾缭绕的青云山巅断崖，青衣少年拔出古朴铁剑，剑气划开晨雾，水墨国风意境。'
  );
}
