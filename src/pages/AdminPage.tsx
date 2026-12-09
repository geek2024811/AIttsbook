import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileUp,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Loader2,
  LogOut,
  Mic,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ScrollText,
  Settings,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { adminApi, getAdminToken, setAdminToken } from '../api';
import type { AdminStats, Book, ChapterSummary, SystemLog, TtsTask, VoiceProfile } from '../types';

interface Props {
  onBackToFront: () => void;
}

const PRESET_VOICES = [
  'mimo_default',
  '白桦',
  '冰糖',
  '茉莉',
  '苏打',
  'Mia',
  'Chloe',
  'Milo',
  'Dean',
];

const LLM_MODEL_PRESETS = ['mimo-v2.6-flash', 'mimo-v2.6-pro', 'mimo-v2.6-pro-ultraspeed'];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AdminPage({ onBackToFront }: Props) {
  const [authed, setAuthed] = useState(Boolean(getAdminToken()));
  const [password, setPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const [tab, setTab] = useState<'books' | 'voices' | 'tasks' | 'logs' | 'settings'>('books');
  const [toast, setToast] = useState('');

  const [stats, setStats] = useState<AdminStats | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [voices, setVoices] = useState<VoiceProfile[]>([]);
  const [tasks, setTasks] = useState<TtsTask[]>([]);
  const [logs, setLogs] = useState<SystemLog[]>([]);
  const [logErrorCount, setLogErrorCount] = useState(0);
  const [logCategory, setLogCategory] = useState('all');
  const [logOnlyError, setLogOnlyError] = useState(false);
  const [logAutoRefresh, setLogAutoRefresh] = useState(true);
  const [editingVoiceId, setEditingVoiceId] = useState<number | null>(null);
  const [editVoiceName, setEditVoiceName] = useState('');
  const [editVoiceStyle, setEditVoiceStyle] = useState('');

  // TXT Import Modal
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importText, setImportText] = useState('');
  const [importTitle, setImportTitle] = useState('');
  const [importAuthor, setImportAuthor] = useState('');
  const [importCategory, setImportCategory] = useState('奇幻悬疑');
  const [importDesc, setImportDesc] = useState('');
  const [importPublishNow, setImportPublishNow] = useState(true);
  const [importing, setImporting] = useState(false);

  // Chapter Editor Modal
  const [editingBook, setEditingBook] = useState<Book | null>(null);
  const [bookChapters, setBookChapters] = useState<ChapterSummary[]>([]);
  const [editingChapter, setEditingChapter] = useState<ChapterSummary | null>(null);
  const [editChTitle, setEditChTitle] = useState('');
  const [editChContent, setEditChContent] = useState('');
  const [newChTitle, setNewChTitle] = useState('');
  const [newChContent, setNewChContent] = useState('');
  const [genMindmapBookId, setGenMindmapBookId] = useState<number | null>(null);
  const [genCoverBookId, setGenCoverBookId] = useState<number | null>(null);

  // Voice Creation Form
  const [vName, setVName] = useState('');
  const [vDesc, setVDesc] = useState('');
  const [vModel, setVModel] = useState<VoiceProfile['model']>('mimo-v2.5-tts');
  const [vPreset, setVPreset] = useState('冰糖');
  const [vStyle, setVStyle] = useState('');
  const [vRefFile, setVRefFile] = useState<File | null>(null);
  const [creatingVoice, setCreatingVoice] = useState(false);

  // Voice Test
  const [testText, setTestText] = useState(
    '十月的雾港总是比地图上冷三分，海风裹着雨丝，细细密密地拍打在老钟表铺的玻璃橱窗上。'
  );
  const [testingVoiceId, setTestingVoiceId] = useState<number | null>(null);
  const testAudioRef = useRef<HTMLAudioElement | null>(null);

  // Batch Task Creation (defaults to 3 chapters ahead to save time & storage!)
  const [taskBookId, setTaskBookId] = useState<number>(0);
  const [taskVoiceId, setTaskVoiceId] = useState<number>(0);
  const [taskStartChapter, setTaskStartChapter] = useState<number>(1);
  const [taskChapterLimit, setTaskChapterLimit] = useState<number>(3);

  // Settings
  const [baseUrl, setBaseUrl] = useState('https://api.xiaomimimo.com/v1');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [apiKeyMasked, setApiKeyMasked] = useState('');
  const [llmModel, setLlmModel] = useState('mimo-v2.6-flash');
  const [llmBaseUrl, setLlmBaseUrl] = useState('');
  const [llmApiKeyInput, setLlmApiKeyInput] = useState('');
  const [llmApiKeyMasked, setLlmApiKeyMasked] = useState('');
  const [imgBaseUrl, setImgBaseUrl] = useState('');
  const [imgModel, setImgModel] = useState('');
  const [imgApiKeyInput, setImgApiKeyInput] = useState('');
  const [imgApiKeyMasked, setImgApiKeyMasked] = useState('');
  const [maxConcurrency, setMaxConcurrency] = useState(2);
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [cacheInfo, setCacheInfo] = useState({ fileCount: 0, totalBytes: 0 });
  const [lanUrls, setLanUrls] = useState<string[]>([]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3400);
  };

  const fetchLogs = async (cat = logCategory, onlyErr = logOnlyError) => {
    try {
      const res = await adminApi.getLogs({
        category: cat,
        level: onlyErr ? 'error' : 'all',
        limit: 120,
      });
      setLogs(res.logs);
      setLogErrorCount(res.errorCount);
    } catch {
      // ignore
    }
  };

  const refreshAll = async () => {
    try {
      const [s, b, v, t, cfg, lg] = await Promise.all([
        adminApi.getStats(),
        adminApi.getBooks(),
        adminApi.getVoices(),
        adminApi.getTasks(),
        adminApi.getSettings(),
        adminApi.getLogs({ category: logCategory, level: logOnlyError ? 'error' : 'all', limit: 120 }),
      ]);
      setStats(s);
      setBooks(b.books);
      setVoices(v.voices);
      setTasks(t.tasks);
      setLogs(lg.logs);
      setLogErrorCount(lg.errorCount);
      setBaseUrl(cfg.mimo_base_url);
      setApiKeyMasked(cfg.mimo_api_key_masked);
      setLlmModel(cfg.llm_model || 'mimo-v2.6-flash');
      setLlmBaseUrl(cfg.llm_base_url || '');
      setLlmApiKeyMasked(cfg.llm_api_key_masked || '');
      setImgBaseUrl(cfg.image_base_url || '');
      setImgModel(cfg.image_model || '');
      setImgApiKeyMasked(cfg.image_api_key_masked || '');
      setMaxConcurrency(cfg.max_concurrency);
      setCacheInfo(cfg.cache);
      setLanUrls(cfg.lanUrls || []);

      if (!taskBookId && b.books[0]) setTaskBookId(b.books[0].id);
      if (!taskVoiceId && v.voices[0]) setTaskVoiceId(v.voices[0].id);
    } catch (err) {
      if (err instanceof Error && err.message.includes('未授权')) {
        setAuthed(false);
      }
    }
  };

  useEffect(() => {
    if (!authed) return;
    adminApi
      .checkAuth()
      .then(() => refreshAll())
      .catch(() => setAuthed(false));
  }, [authed]);

  useEffect(() => {
    if (!authed) return;
    const hasRunning = tasks.some((t) => t.status === 'running' || t.status === 'queued');
    if (!hasRunning && tab !== 'tasks') return;
    const timer = setInterval(() => {
      adminApi
        .getTasks()
        .then((r) => setTasks(r.tasks))
        .catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [authed, tab, tasks]);

  useEffect(() => {
    if (!authed || tab !== 'logs') return;
    void fetchLogs(logCategory, logOnlyError);
    if (!logAutoRefresh) return;
    const timer = setInterval(() => {
      void fetchLogs(logCategory, logOnlyError);
    }, 5000);
    return () => clearInterval(timer);
  }, [authed, tab, logCategory, logOnlyError, logAutoRefresh]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError('');
    try {
      const res = await adminApi.login(password);
      setAdminToken(res.token);
      setAuthed(true);
      setPassword('');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : '登录失败');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleTogglePublish = async (book: Book) => {
    const nextStatus = book.status === 'published' ? 'archived' : 'published';
    await adminApi.updateBook(book.id, { status: nextStatus });
    showToast(nextStatus === 'published' ? `《${book.title}》已上架到前台书城` : `《${book.title}》已下架`);
    await refreshAll();
  };

  const handleDeleteBook = async (book: Book) => {
    if (!window.confirm(`确定删除《${book.title}》及其所有章节吗？`)) return;
    await adminApi.deleteBook(book.id);
    showToast(`已删除《${book.title}》`);
    await refreshAll();
  };

  const handleAdminGenMindmap = async (book: Book) => {
    setGenMindmapBookId(book.id);
    try {
      await adminApi.generateMindmap(book.id, { startChapterIndex: 1, endChapterIndex: 3 });
      showToast(`《${book.title}》前 3 节的 AI 剧情思维导图已生成！`);
      await refreshAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '生成思维导图失败');
    } finally {
      setGenMindmapBookId(null);
    }
  };

  const handleGenerateCover = async (book: Book, mode: 'auto' | 'ai' = 'ai') => {
    setGenCoverBookId(book.id);
    try {
      const res = await adminApi.generateCover(book.id, mode);
      showToast(
        res.source === 'ai-image'
          ? `《${book.title}》AI 高清封面已生成！`
          : res.source === 'ai-svg'
            ? `《${book.title}》AI 定制意境封面已生成！`
            : `《${book.title}》国风矢量封面已自动生成！`
      );
      await refreshAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '生成封面失败');
    } finally {
      setGenCoverBookId(null);
    }
  };

  const handleUploadCover = async (book: Book, file: File) => {
    setGenCoverBookId(book.id);
    try {
      await adminApi.uploadCover(book.id, file);
      showToast(`《${book.title}》自定义封面已上传！`);
      await refreshAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '上传封面失败');
    } finally {
      setGenCoverBookId(null);
    }
  };

  const handleImportTxt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile && !importText.trim()) {
      showToast('请选择 TXT 文件或直接粘贴小说文本');
      return;
    }
    setImporting(true);
    try {
      const fd = new FormData();
      if (importFile) fd.append('file', importFile);
      if (importText.trim()) fd.append('text', importText);
      if (importTitle.trim()) fd.append('title', importTitle.trim());
      fd.append('author', importAuthor.trim() || '佚名');
      fd.append('category', importCategory);
      fd.append('description', importDesc.trim());
      fd.append('publishNow', String(importPublishNow));
      if (voices[0]) fd.append('default_voice_id', String(voices[0].id));

      const res = await adminApi.importTxt(fd);
      showToast(`导入成功：《${res.title}》，已自动拆分 ${res.chapterCount} 章并生成专属封面！`);
      setImportOpen(false);
      setImportFile(null);
      setImportText('');
      setImportTitle('');
      setImportAuthor('');
      setImportDesc('');
      await refreshAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入失败');
    } finally {
      setImporting(false);
    }
  };

  const openChapterModal = async (book: Book) => {
    setEditingBook(book);
    setEditingChapter(null);
    const res = await adminApi.getChapters(book.id);
    setBookChapters(res.chapters);
  };

  const handleAddChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBook || !newChTitle.trim() || !newChContent.trim()) return;
    await adminApi.createChapter(editingBook.id, newChTitle, newChContent);
    setNewChTitle('');
    setNewChContent('');
    const res = await adminApi.getChapters(editingBook.id);
    setBookChapters(res.chapters);
    showToast('章节已添加');
    await refreshAll();
  };

  const handleSaveChapterEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBook || !editingChapter) return;
    await adminApi.updateChapter(editingChapter.id, editChTitle, editChContent);
    setEditingChapter(null);
    const res = await adminApi.getChapters(editingBook.id);
    setBookChapters(res.chapters);
    showToast('章节内容已保存');
    await refreshAll();
  };

  const handleDeleteChapter = async (chId: number) => {
    if (!editingBook) return;
    await adminApi.deleteChapter(chId);
    const res = await adminApi.getChapters(editingBook.id);
    setBookChapters(res.chapters);
    showToast('章节已删除');
    await refreshAll();
  };

  const handleCreateVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vName.trim()) return;
    setCreatingVoice(true);
    try {
      const fd = new FormData();
      fd.append('name', vName.trim());
      fd.append('description', vDesc.trim());
      fd.append('model', vModel);
      fd.append('preset_voice', vModel === 'mimo-v2.5-tts' ? vPreset : '');
      fd.append('style_prompt', vStyle.trim());
      if (vModel === 'mimo-v2.5-tts-voiceclone' && vRefFile) {
        fd.append('ref_audio', vRefFile);
      }
      await adminApi.createVoice(fd);
      setVName('');
      setVDesc('');
      setVStyle('');
      setVRefFile(null);
      showToast('新音色方案已创建');
      await refreshAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '创建失败');
    } finally {
      setCreatingVoice(false);
    }
  };

  const handleTestVoice = async (voiceId: number) => {
    setTestingVoiceId(voiceId);
    try {
      const url = await adminApi.testVoice(voiceId, testText);
      if (testAudioRef.current) testAudioRef.current.pause();
      const audio = new Audio(url);
      testAudioRef.current = audio;
      await audio.play();
      showToast('小米 MiMo-V2.5-TTS 合成试听成功！');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '试听失败');
    } finally {
      setTestingVoiceId(null);
    }
  };

  const handleStartBatchTask = async () => {
    if (!taskBookId || !taskVoiceId) return;
    try {
      await adminApi.createTask(taskBookId, taskVoiceId, taskStartChapter, taskChapterLimit);
      showToast(
        taskChapterLimit > 0
          ? `已启动后台合成任务（从第 ${taskStartChapter} 章起共 ${taskChapterLimit} 章）！`
          : '已启动全本后台合成任务！'
      );
      await refreshAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '启动任务失败');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await adminApi.saveSettings({
      mimo_base_url: baseUrl,
      mimo_api_key: apiKeyInput || undefined,
      llm_model: llmModel,
      llm_base_url: llmBaseUrl,
      llm_api_key: llmApiKeyInput || undefined,
      image_base_url: imgBaseUrl,
      image_model: imgModel,
      image_api_key: imgApiKeyInput || undefined,
      max_concurrency: maxConcurrency,
      new_admin_password: newAdminPassword || undefined,
    });
    setApiKeyInput('');
    setLlmApiKeyInput('');
    setImgApiKeyInput('');
    setNewAdminPassword('');
    showToast('小米 API 与 AI 模型设置已保存！');
    await refreshAll();
  };

  if (!authed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-100 px-4">
        <div className="w-full max-w-sm rounded-2xl border border-stone-200 bg-white p-7 shadow-lg">
          <div className="mb-6 flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-700 text-white">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-stone-900">声阅阁 · 管理后台</h1>
              <p className="text-xs text-stone-500">小说上下架与小米 MiMo 控制中心</p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-stone-700">管理员密码</label>
              <div className="relative">
                <input
                  type={showLoginPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="默认初始密码：admin123"
                  className="w-full rounded-xl border border-stone-300 py-2.5 pr-10 pl-3.5 text-sm outline-none focus:border-amber-600 focus:ring-2 focus:ring-amber-600/20"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword((v) => !v)}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                  title={showLoginPassword ? '隐藏密码' : '显示密码'}
                >
                  {showLoginPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {loginError && <p className="text-xs text-red-600">{loginError}</p>}

            <button
              type="submit"
              disabled={loggingIn}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-700 py-2.5 text-sm font-semibold text-white transition hover:bg-amber-800 disabled:opacity-50"
            >
              {loggingIn && <Loader2 className="h-4 w-4 animate-spin" />}
              登录后台
            </button>
          </form>

          <button
            onClick={onBackToFront}
            className="mt-4 flex w-full items-center justify-center gap-1.5 text-xs text-stone-500 hover:text-stone-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回前台书城
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-stone-100 text-stone-900">
      {toast && (
        <div className="fixed top-4 right-4 z-50 rounded-xl bg-stone-900 px-4 py-2.5 text-xs font-medium text-white shadow-xl">
          {toast}
        </div>
      )}

      <div className="flex min-h-screen flex-col md:flex-row">
        {/* Sidebar */}
        <aside className="flex w-full flex-col border-b border-stone-200 bg-white md:w-60 md:border-r md:border-b-0">
          <div className="border-b border-stone-200 px-5 py-4">
            <h1 className="text-sm font-bold text-stone-900">声阅阁 · 管理后台</h1>
            <p className="text-[11px] text-stone-500">MiMo TTS & AI 伴读控制台</p>
          </div>

          <nav className="flex flex-1 gap-1 overflow-x-auto p-3 md:flex-col">
            {[
              { id: 'books', label: '小说上下架', icon: BookOpen },
              { id: 'voices', label: '小米音色实验室', icon: Mic },
              { id: 'tasks', label: '整书预合成队列', icon: Layers },
              { id: 'logs', label: '运行日志', icon: ScrollText, badge: logErrorCount },
              { id: 'settings', label: 'API 与 AI 模型设置', icon: Settings },
            ].map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id as typeof tab)}
                  className={`flex shrink-0 items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs font-medium transition ${
                    active
                      ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                      : 'text-stone-600 hover:bg-stone-100'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  {'badge' in item && item.badge ? (
                    <span className="rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 border-t border-stone-200 p-3">
            <button
              onClick={onBackToFront}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-stone-200 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              前台书城
            </button>
            <button
              onClick={() => {
                setAdminToken('');
                setAuthed(false);
              }}
              className="rounded-xl border border-stone-200 p-2 text-stone-500 hover:bg-red-50 hover:text-red-600"
              title="退出登录"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex-1 p-4 sm:p-7">
          {stats && (
            <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-2xl border border-stone-200 bg-white p-4">
                <div className="text-xs text-stone-500">已上架 / 总书籍</div>
                <div className="mt-1 text-2xl font-bold text-stone-900">
                  {stats.publishedBooks}
                  <span className="text-sm font-normal text-stone-400"> / {stats.totalBooks}</span>
                </div>
              </div>
              <div className="rounded-2xl border border-stone-200 bg-white p-4">
                <div className="text-xs text-stone-500">总章节 / 音色数</div>
                <div className="mt-1 text-2xl font-bold text-stone-900">
                  {stats.totalChapters}
                  <span className="text-sm font-normal text-stone-400"> / {stats.totalVoices}</span>
                </div>
              </div>
              <div className="rounded-2xl border border-stone-200 bg-white p-4">
                <div className="text-xs text-stone-500">已永久缓存音频</div>
                <div className="mt-1 text-2xl font-bold text-emerald-700">
                  {stats.cachedSegments}
                  <span className="ml-1 text-xs font-normal text-stone-400">
                    段 ({formatBytes(stats.cacheBytes)})
                  </span>
                </div>
              </div>
              <div className="rounded-2xl border border-stone-200 bg-white p-4">
                <div className="text-xs text-stone-500">小米 MiMo API 状态</div>
                <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold">
                  {stats.apiKeyConfigured ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700">
                      <CheckCircle2 className="h-4 w-4" />
                      已配置 ({llmModel})
                    </span>
                  ) : (
                    <button
                      onClick={() => setTab('settings')}
                      className="text-amber-700 underline"
                    >
                      未配置 · 点此填写 →
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 1: BOOKS */}
          {tab === 'books' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">小说上下架与内容管理</h2>
                  <p className="text-xs text-stone-500">
                    一键上下架、TXT 自动分章导入、在线编辑章节、导出单章 MP3 及 AI 思维导图生成
                  </p>
                </div>
                <button
                  onClick={() => setImportOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-amber-800"
                >
                  <FileUp className="h-4 w-4" />
                  导入 TXT / 新建小说
                </button>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-stone-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-stone-200 bg-stone-50 text-stone-500">
                    <tr>
                      <th className="px-4 py-3 font-medium">书名 / 作者</th>
                      <th className="px-4 py-3 font-medium">分类</th>
                      <th className="px-4 py-3 font-medium">章节 / 字数</th>
                      <th className="px-4 py-3 font-medium">缓存音频</th>
                      <th className="px-4 py-3 font-medium">状态</th>
                      <th className="px-4 py-3 text-right font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {books.map((book) => {
                      const published = book.status === 'published';
                      return (
                        <tr key={book.id} className="hover:bg-stone-50/70">
                          <td className="px-4 py-3.5">
                            <div className="flex items-center gap-3">
                              <div
                                className={`h-12 w-9 shrink-0 overflow-hidden rounded-md bg-gradient-to-br ${book.cover_gradient} shadow-xs ring-1 ring-stone-200`}
                              >
                                {book.cover_url ? (
                                  <img
                                    src={book.cover_url}
                                    alt={book.title}
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="flex h-full w-full items-center justify-center px-0.5 text-center text-[8px] font-bold text-white/90">
                                    {book.title.slice(0, 4)}
                                  </div>
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="font-semibold text-stone-900">{book.title}</div>
                                <div className="text-[11px] text-stone-400">{book.author}</div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3.5 text-stone-600">{book.category}</td>
                          <td className="px-4 py-3.5 text-stone-600">
                            {book.chapter_count || 0} 章 · {book.total_words || 0} 字
                          </td>
                          <td className="px-4 py-3.5">
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">
                              {book.cached_segments || 0} 段
                            </span>
                          </td>
                          <td className="px-4 py-3.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium ${
                                published
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-stone-200 text-stone-600'
                              }`}
                            >
                              {published ? '已上架' : '已下架/草稿'}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                onClick={() => handleTogglePublish(book)}
                                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium transition ${
                                  published
                                    ? 'border border-stone-300 text-stone-700 hover:bg-stone-100'
                                    : 'bg-emerald-600 text-white hover:bg-emerald-700'
                                }`}
                              >
                                {published ? (
                                  <>
                                    <EyeOff className="h-3.5 w-3.5" /> 下架
                                  </>
                                ) : (
                                  <>
                                    <Eye className="h-3.5 w-3.5" /> 一键上架
                                  </>
                                )}
                              </button>
                              <button
                                onClick={() => handleGenerateCover(book, 'ai')}
                                disabled={genCoverBookId === book.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
                                title="自动 / AI 重新生成小说封面"
                              >
                                {genCoverBookId === book.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ImageIcon className="h-3.5 w-3.5" />
                                )}
                                AI 封面
                              </button>
                              <label
                                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-stone-200 px-2 py-1.5 text-stone-600 hover:bg-stone-100"
                                title="上传自定义封面图片"
                              >
                                <Upload className="h-3.5 w-3.5" />
                                传图
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (f) void handleUploadCover(book, f);
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                              <button
                                onClick={() => handleAdminGenMindmap(book)}
                                disabled={genMindmapBookId === book.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                                title="调用小米 MiMo 自动生成全书剧情思维导图"
                              >
                                {genMindmapBookId === book.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Sparkles className="h-3.5 w-3.5" />
                                )}
                                AI 导图
                              </button>
                              <button
                                onClick={() => openChapterModal(book)}
                                className="rounded-lg border border-stone-200 px-2.5 py-1.5 text-stone-700 hover:bg-stone-100"
                              >
                                章节管理
                              </button>
                              <button
                                onClick={() => handleDeleteBook(book)}
                                className="rounded-lg p-1.5 text-stone-400 hover:bg-red-50 hover:text-red-600"
                                title="删除"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: VOICE LAB */}
          {tab === 'voices' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="space-y-4 lg:col-span-2">
                <div className="rounded-2xl border border-stone-200 bg-white p-4">
                  <label className="mb-1.5 block text-xs font-semibold text-stone-700">
                    在线试听测试台词（点下方任意音色「试听」将实时调用小米 MiMo TTS API）
                  </label>
                  <textarea
                    rows={2}
                    value={testText}
                    onChange={(e) => setTestText(e.target.value)}
                    className="w-full rounded-xl border border-stone-200 p-2.5 text-xs outline-none focus:border-amber-600"
                  />
                </div>

                <div className="space-y-3">
                  {voices.map((v) => {
                    const isEditing = editingVoiceId === v.id;
                    return (
                      <div
                        key={v.id}
                        className="rounded-2xl border border-stone-200 bg-white p-4"
                      >
                        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-stone-900">{v.name}</span>
                              <span className="rounded-md bg-amber-100 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-800">
                                {v.model}
                              </span>
                              {v.preset_voice && (
                                <span className="rounded-md bg-stone-100 px-2 py-0.5 text-[10px] text-stone-600">
                                  音色：{v.preset_voice}
                                </span>
                              )}
                              {v.ref_audio_path && (
                                <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] text-indigo-700">
                                  已绑定复刻样本
                                </span>
                              )}
                            </div>
                            {v.style_prompt && !isEditing && (
                              <p className="mt-1.5 text-xs leading-relaxed text-stone-600">
                                真人演播提示词：{v.style_prompt}
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              onClick={() => {
                                if (isEditing) {
                                  setEditingVoiceId(null);
                                } else {
                                  setEditingVoiceId(v.id);
                                  setEditVoiceName(v.name);
                                  setEditVoiceStyle(v.style_prompt || '');
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-xl border border-stone-200 px-2.5 py-1.5 text-xs text-stone-600 hover:bg-stone-100"
                              title="微调真人感提示词"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              调教
                            </button>
                            <button
                              onClick={() => handleTestVoice(v.id)}
                              disabled={testingVoiceId === v.id}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-800 disabled:opacity-50"
                            >
                              {testingVoiceId === v.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Volume2 className="h-3.5 w-3.5" />
                              )}
                              试听
                            </button>
                            <button
                              onClick={async () => {
                                await adminApi.deleteVoice(v.id);
                                showToast('音色已删除');
                                await refreshAll();
                              }}
                              className="rounded-xl border border-stone-200 p-1.5 text-stone-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>

                        {isEditing && (
                          <div className="mt-3 space-y-2 border-t border-stone-100 pt-3 text-xs">
                            <input
                              value={editVoiceName}
                              onChange={(e) => setEditVoiceName(e.target.value)}
                              className="w-full rounded-xl border border-stone-200 px-3 py-1.5 font-medium outline-none focus:border-amber-600"
                              placeholder="音色名称"
                            />
                            <textarea
                              rows={3}
                              value={editVoiceStyle}
                              onChange={(e) => setEditVoiceStyle(e.target.value)}
                              className="w-full rounded-xl border border-stone-200 p-2.5 leading-relaxed outline-none focus:border-amber-600"
                              placeholder="描述真实呼吸感、年龄、语速、松弛度与情绪起伏..."
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingVoiceId(null)}
                                className="rounded-lg border border-stone-200 px-3 py-1.5 text-stone-600"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await adminApi.updateVoice(v.id, {
                                    name: editVoiceName.trim() || v.name,
                                    style_prompt: editVoiceStyle.trim(),
                                  });
                                  setEditingVoiceId(null);
                                  showToast('音色演播提示词已保存，点「试听」立即感受效果！');
                                  await refreshAll();
                                }}
                                className="rounded-lg bg-amber-700 px-3.5 py-1.5 font-medium text-white hover:bg-amber-800"
                              >
                                保存提示词
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <form
                onSubmit={handleCreateVoice}
                className="h-fit space-y-3.5 rounded-2xl border border-stone-200 bg-white p-5"
              >
                <h3 className="flex items-center gap-1.5 text-sm font-bold">
                  <Plus className="h-4 w-4 text-amber-700" />
                  新增小米 MiMo 音色方案
                </h3>

                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">
                    模型选择（三模全支持）
                  </label>
                  <select
                    value={vModel}
                    onChange={(e) => setVModel(e.target.value as VoiceProfile['model'])}
                    className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs outline-none focus:border-amber-600"
                  >
                    <option value="mimo-v2.5-tts">mimo-v2.5-tts（预置精品音色）</option>
                    <option value="mimo-v2.5-tts-voicedesign">
                      mimo-v2.5-tts-voicedesign（文字捏声）
                    </option>
                    <option value="mimo-v2.5-tts-voiceclone">
                      mimo-v2.5-tts-voiceclone（上传音频复刻）
                    </option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">音色展示名</label>
                  <input
                    required
                    value={vName}
                    onChange={(e) => setVName(e.target.value)}
                    placeholder="如：我的专属复刻声 / 古风侠客"
                    className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs outline-none focus:border-amber-600"
                  />
                </div>

                {vModel === 'mimo-v2.5-tts' && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-600">预置音色</label>
                    <select
                      value={vPreset}
                      onChange={(e) => setVPreset(e.target.value)}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs outline-none focus:border-amber-600"
                    >
                      {PRESET_VOICES.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {vModel === 'mimo-v2.5-tts-voiceclone' && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-600">
                      上传参考音频（WAV/MP3，推荐 5–15 秒清晰单人声）
                    </label>
                    <input
                      type="file"
                      accept=".wav,.mp3,audio/*"
                      onChange={(e) => setVRefFile(e.target.files?.[0] || null)}
                      className="w-full text-xs text-stone-600 file:mr-2 file:rounded-lg file:border-0 file:bg-amber-50 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-amber-800"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">
                    {vModel === 'mimo-v2.5-tts-voicedesign'
                      ? '音色捏声描述（必填）'
                      : '风格/语气导演指令（可选）'}
                  </label>
                  <textarea
                    rows={3}
                    required={vModel === 'mimo-v2.5-tts-voicedesign'}
                    value={vStyle}
                    onChange={(e) => setVStyle(e.target.value)}
                    placeholder={
                      vModel === 'mimo-v2.5-tts-voicedesign'
                        ? '例：声音低沉微哑的中年悬疑说书人，语速略慢，富有画面感'
                        : '例：用温柔舒缓的叙事语气朗读，对话处适当增加情绪起伏'
                    }
                    className="w-full rounded-xl border border-stone-200 p-2.5 text-xs outline-none focus:border-amber-600"
                  />
                </div>

                <button
                  type="submit"
                  disabled={creatingVoice}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-stone-900 py-2.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
                >
                  {creatingVoice && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  保存音色方案
                </button>
              </form>
            </div>
          )}

          {/* TAB 3: BATCH TASKS */}
          {tab === 'tasks' && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-stone-200 bg-white p-5">
                <h2 className="text-base font-bold">按范围预合成队列（默认往后 3 章，前台看书时也会自动预取后 3 章）</h2>
                <p className="mt-1 text-xs text-stone-500">
                  无需一次性合成整本书！前台听书时系统已自动为你把<strong>当前章 + 后 3 章</strong>提前缓存；你也可以在这里手动指定任意起始章与章数。
                </p>

                <div className="mt-4 flex flex-wrap items-end gap-3">
                  <div className="min-w-[180px] flex-1">
                    <label className="mb-1 block text-xs font-medium text-stone-600">选择小说</label>
                    <select
                      value={taskBookId}
                      onChange={(e) => setTaskBookId(Number(e.target.value))}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs"
                    >
                      {books.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.title}（{b.chapter_count || 0}章）
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-[180px] flex-1">
                    <label className="mb-1 block text-xs font-medium text-stone-600">选择音色</label>
                    <select
                      value={taskVoiceId}
                      onChange={(e) => setTaskVoiceId(Number(e.target.value))}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs"
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name} ({v.model})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="w-24">
                    <label className="mb-1 block text-xs font-medium text-stone-600">起始章</label>
                    <input
                      type="number"
                      min={1}
                      value={taskStartChapter}
                      onChange={(e) => setTaskStartChapter(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="w-32">
                    <label className="mb-1 block text-xs font-medium text-stone-600">合成范围</label>
                    <select
                      value={taskChapterLimit}
                      onChange={(e) => setTaskChapterLimit(Number(e.target.value))}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs"
                    >
                      <option value={3}>后 3 章（推荐）</option>
                      <option value={5}>后 5 章</option>
                      <option value={10}>后 10 章</option>
                      <option value={0}>整本书全部</option>
                    </select>
                  </div>
                  <button
                    onClick={handleStartBatchTask}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-5 py-2 text-xs font-semibold text-white hover:bg-amber-800"
                  >
                    <Play className="h-3.5 w-3.5" />
                    启动合成
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {tasks.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-stone-300 bg-white py-12 text-center text-xs text-stone-500">
                    暂无批量合成记录
                  </div>
                ) : (
                  tasks.map((task) => {
                    const pct =
                      task.total_segments > 0
                        ? Math.round((task.completed_segments / task.total_segments) * 100)
                        : 0;
                    return (
                      <div key={task.id} className="rounded-2xl border border-stone-200 bg-white p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="text-sm font-bold">{task.book_title}</span>
                            <span className="ml-2 text-xs text-stone-500">
                              音色：{task.voice_name}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-xs">
                            <span className="rounded-full bg-stone-100 px-2.5 py-0.5 font-medium">
                              {task.status}
                            </span>
                            {task.status === 'running' && (
                              <button
                                onClick={() => adminApi.controlTask(task.id, 'pause').then(refreshAll)}
                                className="rounded-lg border border-stone-200 p-1 hover:bg-stone-100"
                              >
                                <Pause className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {task.status === 'paused' && (
                              <button
                                onClick={() => adminApi.controlTask(task.id, 'resume').then(refreshAll)}
                                className="rounded-lg border border-stone-200 p-1 hover:bg-stone-100"
                              >
                                <Play className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {(task.status === 'running' || task.status === 'paused') && (
                              <button
                                onClick={() => adminApi.controlTask(task.id, 'cancel').then(refreshAll)}
                                className="rounded-lg border border-stone-200 p-1 text-red-600 hover:bg-red-50"
                              >
                                <Square className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-stone-100">
                          <div
                            className="h-full rounded-full bg-amber-600 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>

                        <div className="mt-2 flex flex-wrap items-center justify-between text-[11px] text-stone-500">
                          <span>
                            进度：{task.completed_segments} / {task.total_segments} 段（{pct}%） ·
                            复用缓存 {task.cached_segments} 段 · 失败 {task.failed_segments} 段
                          </span>
                          {task.last_error && (
                            <span className="text-red-600">错误：{task.last_error}</span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* TAB 4: SYSTEM LOGS */}
          {tab === 'logs' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">云端运行日志（TTS / AI / 系统监控）</h2>
                  <p className="text-xs text-stone-500">
                    自动保留最近 300 条关键调用记录，实时查看小米 TTS 耗时、多角色剧本拆解与 API 报错详情
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-stone-700">
                    <input
                      type="checkbox"
                      checked={logAutoRefresh}
                      onChange={(e) => setLogAutoRefresh(e.target.checked)}
                      className="accent-amber-700"
                    />
                    5秒自动刷新
                  </label>
                  <button
                    onClick={() => void fetchLogs(logCategory, logOnlyError)}
                    className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-3 py-1.5 font-medium text-stone-700 hover:bg-stone-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    立即刷新
                  </button>
                  <button
                    onClick={async () => {
                      if (!window.confirm('确定清空全部运行日志吗？')) return;
                      await adminApi.clearLogs();
                      showToast('运行日志已清空');
                      await fetchLogs(logCategory, logOnlyError);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 font-medium text-red-700 hover:bg-red-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    清空
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {[
                  { id: 'all', label: '全部类型' },
                  { id: 'tts', label: 'TTS 语音' },
                  { id: 'ai', label: 'AI 伴读' },
                  { id: 'book', label: '书籍管理' },
                  { id: 'admin', label: '后台操作' },
                ].map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setLogCategory(cat.id)}
                    className={`rounded-full px-3 py-1 font-medium transition ${
                      logCategory === cat.id
                        ? 'bg-stone-900 text-white'
                        : 'bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-stone-50'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
                <button
                  onClick={() => setLogOnlyError((v) => !v)}
                  className={`rounded-full px-3 py-1 font-medium transition ${
                    logOnlyError
                      ? 'bg-red-600 text-white'
                      : 'bg-white text-red-700 ring-1 ring-red-200 hover:bg-red-50'
                  }`}
                >
                  仅看报错 ({logErrorCount})
                </button>
              </div>

              <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white">
                {logs.length === 0 ? (
                  <div className="px-6 py-12 text-center text-xs text-stone-400">
                    暂无符合条件的运行日志
                  </div>
                ) : (
                  <div className="divide-y divide-stone-100">
                    {logs.map((lg) => {
                      const levelCls =
                        lg.level === 'error'
                          ? 'bg-red-100 text-red-700'
                          : lg.level === 'warn'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-50 text-emerald-700';
                      const catLabel: Record<string, string> = {
                        tts: 'TTS',
                        ai: 'AI',
                        book: '书籍',
                        admin: '后台',
                        system: '系统',
                      };
                      const localTime = lg.created_at
                        ? new Date(lg.created_at.replace(' ', 'T') + 'Z').toLocaleString('zh-CN', {
                            hour12: false,
                          })
                        : '';
                      return (
                        <div key={lg.id} className="px-4 py-3 text-xs hover:bg-stone-50/70">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${levelCls}`}>
                                {lg.level}
                              </span>
                              <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-600">
                                {catLabel[lg.category] || lg.category}
                              </span>
                              <span className="font-medium text-stone-900">{lg.message}</span>
                            </div>
                            <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-stone-400">
                              {lg.duration_ms > 0 && (
                                <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800">
                                  {lg.duration_ms >= 1000
                                    ? `${(lg.duration_ms / 1000).toFixed(2)}s`
                                    : `${lg.duration_ms}ms`}
                                </span>
                              )}
                              <span>{localTime}</span>
                            </div>
                          </div>
                          {lg.detail && (
                            <p className="mt-1.5 break-all rounded-lg bg-stone-50 px-2.5 py-1.5 font-mono text-[11px] text-stone-600">
                              {lg.detail}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: SETTINGS (TTS + LLM + IMAGE + LAN ACCESS) */}
          {tab === 'settings' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <form
                onSubmit={handleSaveSettings}
                className="space-y-4 rounded-2xl border border-stone-200 bg-white p-6"
              >
                <h2 className="text-base font-bold">小米 MiMo API 与 AI 模型配置</h2>

                <div className="space-y-3 rounded-xl bg-amber-50/70 p-4 ring-1 ring-amber-200/70">
                  <div className="text-xs font-bold text-amber-900">1. 核心小米 MiMo 接口（同时驱动 TTS 与 AI 伴读）</div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-700">
                      小米 MiMo Base URL
                    </label>
                    <input
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="https://api.xiaomimimo.com/v1"
                      className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 font-mono text-xs outline-none focus:border-amber-600"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-700">
                      小米 MiMo API Key
                    </label>
                    <div className="relative">
                      <input
                        type={showApiKey ? 'text' : 'password'}
                        value={apiKeyInput}
                        onChange={(e) => setApiKeyInput(e.target.value)}
                        placeholder={
                          apiKeyMasked
                            ? `已保存：${apiKeyMasked}（留空保持不变）`
                            : '请输入你的 MiMo API Key'
                        }
                        className="w-full rounded-xl border border-stone-200 bg-white py-2 pr-9 pl-3 font-mono text-xs outline-none focus:border-amber-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey((v) => !v)}
                        className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                        title={showApiKey ? '隐藏密钥' : '显示密钥'}
                      >
                        {showApiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 rounded-xl bg-stone-50 p-4 ring-1 ring-stone-200/80">
                  <div className="text-xs font-bold text-stone-800">
                    2. AI 思维导图 / 多角色剧本 / 意境配图模型
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-700">
                      文本大模型 ID（默认直接复用上方小米 Key）
                    </label>
                    <div className="flex flex-wrap gap-1.5 pb-2">
                      {LLM_MODEL_PRESETS.map((m) => (
                        <button
                          type="button"
                          key={m}
                          onClick={() => setLlmModel(m)}
                          className={`rounded-md px-2 py-0.5 font-mono text-[11px] transition ${
                            llmModel === m
                              ? 'bg-amber-700 text-white'
                              : 'bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-stone-100'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                    <input
                      value={llmModel}
                      onChange={(e) => setLlmModel(e.target.value)}
                      placeholder="mimo-v2-flash"
                      className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 font-mono text-xs outline-none focus:border-amber-600"
                    />
                  </div>

                  <details className="text-xs text-stone-500">
                    <summary className="cursor-pointer font-medium text-stone-700">
                      高级：单独配置第三方大模型或外部生图 API（可选）
                    </summary>
                    <div className="mt-3 space-y-2.5">
                      <input
                        value={llmBaseUrl}
                        onChange={(e) => setLlmBaseUrl(e.target.value)}
                        placeholder="独立文本 LLM Base URL（留空则复用小米地址）"
                        className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 font-mono text-xs"
                      />
                      <input
                        type="password"
                        value={llmApiKeyInput}
                        onChange={(e) => setLlmApiKeyInput(e.target.value)}
                        placeholder={
                          llmApiKeyMasked
                            ? `独立 LLM Key 已保存：${llmApiKeyMasked}`
                            : '独立文本 LLM Key（留空则复用小米 Key）'
                        }
                        className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 font-mono text-xs"
                      />
                      <div className="border-t border-stone-200 pt-2 font-medium text-stone-700">
                        可选：OpenAI 兼容生图接口（配置后章节配图将生成高清位图）
                      </div>
                      <input
                        value={imgBaseUrl}
                        onChange={(e) => setImgBaseUrl(e.target.value)}
                        placeholder="生图 API Base URL（如 https://api.xxx.com/v1）"
                        className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 font-mono text-xs"
                      />
                      <input
                        value={imgModel}
                        onChange={(e) => setImgModel(e.target.value)}
                        placeholder="生图模型名（如 flux-schnell / dall-e-3）"
                        className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 font-mono text-xs"
                      />
                      <input
                        type="password"
                        value={imgApiKeyInput}
                        onChange={(e) => setImgApiKeyInput(e.target.value)}
                        placeholder={
                          imgApiKeyMasked
                            ? `生图 Key 已保存：${imgApiKeyMasked}`
                            : '生图 API Key（可选）'
                        }
                        className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 font-mono text-xs"
                      />
                    </div>
                  </details>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-700">
                    批量预合成并发数（{maxConcurrency} 路并发）
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={5}
                    value={maxConcurrency}
                    onChange={(e) => setMaxConcurrency(Number(e.target.value))}
                    className="w-full accent-amber-700"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-700">
                    修改管理后台密码（可选）
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      value={newAdminPassword}
                      onChange={(e) => setNewAdminPassword(e.target.value)}
                      placeholder="留空保持当前密码（初始 admin123）"
                      className="w-full rounded-xl border border-stone-200 py-2 pr-9 pl-3 text-xs outline-none focus:border-amber-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((v) => !v)}
                      className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                      title={showNewPassword ? '隐藏新密码' : '显示新密码'}
                    >
                      {showNewPassword ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  className="rounded-xl bg-amber-700 px-5 py-2.5 text-xs font-semibold text-white hover:bg-amber-800"
                >
                  保存全部配置
                </button>
              </form>

              <div className="space-y-5">
                {/* Mobile LAN Direct Access Card */}
                <div className="space-y-3 rounded-2xl border border-stone-200 bg-white p-6">
                  <div className="flex items-center gap-2">
                    <Smartphone className="h-5 w-5 text-amber-700" />
                    <h2 className="text-base font-bold">手机同一 Wi-Fi 直连听书</h2>
                  </div>
                  <p className="text-xs leading-relaxed text-stone-500">
                    电脑开着服务时，确保手机和这台电脑连在同一个 Wi-Fi，在手机浏览器里打开下面地址即可直接躺着看书、听书（支持锁屏暂停与切段）：
                  </p>
                  {lanUrls.length > 0 ? (
                    <div className="space-y-2">
                      {lanUrls.map((url) => (
                        <div
                          key={url}
                          className="flex items-center justify-between rounded-xl bg-stone-50 px-3.5 py-2.5 font-mono text-xs text-stone-800 ring-1 ring-stone-200"
                        >
                          <span>{url}</span>
                          <button
                            onClick={() => {
                              void navigator.clipboard.writeText(url);
                              showToast(`已复制手机访问地址：${url}`);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 font-sans text-[11px] font-medium text-amber-700 shadow-xs ring-1 ring-stone-200 hover:bg-amber-50"
                          >
                            <Copy className="h-3 w-3" />
                            复制
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-xs text-stone-400">未检测到局域网 IPv4 地址</div>
                  )}
                </div>

                {/* Cache & Migration Card */}
                <div className="space-y-4 rounded-2xl border border-stone-200 bg-white p-6">
                  <div className="flex items-center gap-2">
                    <HardDrive className="h-5 w-5 text-amber-700" />
                    <h2 className="text-base font-bold">本地音频缓存与云服务器迁移</h2>
                  </div>
                  <div className="rounded-xl bg-stone-50 p-4 text-xs leading-relaxed text-stone-600">
                    <p>
                      当前已缓存音频段数：<strong>{cacheInfo.fileCount}</strong> 段
                    </p>
                    <p className="mt-1">
                      占用本地磁盘空间：<strong>{formatBytes(cacheInfo.totalBytes)}</strong>
                    </p>
                    <p className="mt-2 text-stone-500">
                      所有数据全部位于 <code>data/</code> 目录（单文件 SQLite 数据库 + MP3 缓存 + 克隆样本 + AI 配图），搬到服务器只需把整个文件夹拷过去运行。
                    </p>
                  </div>

                  <button
                    onClick={async () => {
                      if (!window.confirm('确定清空所有本地已合成的 MP3 音频缓存吗？')) return;
                      await adminApi.clearCache();
                      showToast('音频缓存已清空');
                      await refreshAll();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-medium text-red-700 hover:bg-red-100"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    清空全部音频缓存
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* TXT IMPORT MODAL */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={handleImportTxt}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold">导入 TXT 小说（自动分章）</h3>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              <div>
                <label className="mb-1 block font-medium text-stone-700">
                  方式一：上传本地 .txt 文件（自动兼容 UTF-8 / GBK 编码）
                </label>
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-stone-300 bg-stone-50 p-4 transition hover:border-amber-500">
                  <Upload className="mb-1.5 h-6 w-6 text-stone-400" />
                  <span className="font-medium text-stone-700">
                    {importFile ? importFile.name : '点击选择 TXT 小说文件'}
                  </span>
                  <input
                    type="file"
                    accept=".txt"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      setImportFile(f);
                      if (f && !importTitle) {
                        setImportTitle(f.name.replace(/\.txt$/i, ''));
                      }
                    }}
                  />
                </label>
              </div>

              <div>
                <label className="mb-1 block font-medium text-stone-700">
                  方式二：或直接粘贴小说正文（含“第一章 ...”会自动拆分）
                </label>
                <textarea
                  rows={4}
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder={'第一章 初入江湖\n正文内容...\n\n第二章 风起云涌\n正文内容...'}
                  className="w-full rounded-xl border border-stone-200 p-2.5 outline-none focus:border-amber-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-stone-700">书名</label>
                  <input
                    value={importTitle}
                    onChange={(e) => setImportTitle(e.target.value)}
                    placeholder="留空则取文件名"
                    className="w-full rounded-xl border border-stone-200 px-3 py-2 outline-none focus:border-amber-600"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-stone-700">作者</label>
                  <input
                    value={importAuthor}
                    onChange={(e) => setImportAuthor(e.target.value)}
                    placeholder="佚名"
                    className="w-full rounded-xl border border-stone-200 px-3 py-2 outline-none focus:border-amber-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-stone-700">分类</label>
                  <select
                    value={importCategory}
                    onChange={(e) => setImportCategory(e.target.value)}
                    className="w-full rounded-xl border border-stone-200 px-3 py-2"
                  >
                    <option>奇幻悬疑</option>
                    <option>仙侠武侠</option>
                    <option>玄幻奇幻</option>
                    <option>现代言情</option>
                    <option>历史科幻</option>
                  </select>
                </div>
                <div className="flex items-end pb-2">
                  <label className="flex cursor-pointer items-center gap-2 font-medium text-stone-700">
                    <input
                      type="checkbox"
                      checked={importPublishNow}
                      onChange={(e) => setImportPublishNow(e.target.checked)}
                      className="h-4 w-4 accent-amber-700"
                    />
                    导入后立即上架到前台
                  </label>
                </div>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
                导入完成后会自动根据书名、作者与分类生成一张专属典藏封面；你也可以随时在书籍列表中点「AI 封面」由小米 MiMo 重绘，或点「传图」上传本地封面。
              </div>

              <div>
                <label className="mb-1 block font-medium text-stone-700">简介</label>
                <textarea
                  rows={2}
                  value={importDesc}
                  onChange={(e) => setImportDesc(e.target.value)}
                  placeholder="简要介绍故事看点..."
                  className="w-full rounded-xl border border-stone-200 p-2.5 outline-none focus:border-amber-600"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-xl border border-stone-200 px-4 py-2 text-xs text-stone-600 hover:bg-stone-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={importing}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-5 py-2 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
              >
                {importing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                开始解析导入
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CHAPTER MANAGER MODAL (With Inline Edit + MP3 Export) */}
      {editingBook && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-stone-200 px-6 py-4">
              <div>
                <h3 className="text-base font-bold">《{editingBook.title}》章节管理</h3>
                <p className="text-xs text-stone-500">
                  共 {bookChapters.length} 章 · 支持在线校对正文与导出单章 MP3
                </p>
              </div>
              <button
                onClick={() => setEditingBook(null)}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-6">
              {editingChapter ? (
                <form onSubmit={handleSaveChapterEdit} className="space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-stone-800">编辑章节正文</span>
                    <button
                      type="button"
                      onClick={() => setEditingChapter(null)}
                      className="text-stone-500 hover:text-stone-800"
                    >
                      返回列表
                    </button>
                  </div>
                  <input
                    required
                    value={editChTitle}
                    onChange={(e) => setEditChTitle(e.target.value)}
                    className="w-full rounded-xl border border-stone-200 px-3 py-2 outline-none focus:border-amber-600"
                  />
                  <textarea
                    required
                    rows={12}
                    value={editChContent}
                    onChange={(e) => setEditChContent(e.target.value)}
                    className="w-full rounded-xl border border-stone-200 p-3 leading-relaxed outline-none focus:border-amber-600"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingChapter(null)}
                      className="rounded-lg border border-stone-200 px-4 py-2 text-stone-600"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      className="rounded-lg bg-amber-700 px-5 py-2 font-semibold text-white hover:bg-amber-800"
                    >
                      保存修改
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="space-y-2">
                    {bookChapters.map((ch) => (
                      <div
                        key={ch.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-stone-800">{ch.title}</span>
                          <span className="ml-2 text-stone-400">
                            {ch.word_count} 字
                            {(ch.cached_segments || 0) > 0 && ` · 已缓存 ${ch.cached_segments} 段`}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => {
                              setEditingChapter(ch);
                              setEditChTitle(ch.title);
                              setEditChContent(ch.content || '');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 text-stone-600 hover:bg-stone-100"
                            title="编辑章节正文"
                          >
                            <Edit3 className="h-3.5 w-3.5" /> 编辑
                          </button>
                          {(ch.cached_segments || 0) > 0 && (
                            <button
                              onClick={async () => {
                                try {
                                  await adminApi.downloadChapterMp3(ch.id, ch.title);
                                  showToast(`已导出《${ch.title}.mp3》`);
                                } catch (err) {
                                  showToast(err instanceof Error ? err.message : '导出失败');
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-emerald-700 hover:bg-emerald-100"
                              title="合并已缓存分段并下载为单章 MP3"
                            >
                              <Download className="h-3.5 w-3.5" /> 导出MP3
                            </button>
                          )}
                          <button
                            onClick={() => handleDeleteChapter(ch.id)}
                            className="rounded-lg p-1 text-stone-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <form
                    onSubmit={handleAddChapter}
                    className="space-y-2.5 rounded-xl border border-stone-200 bg-stone-50 p-4 text-xs"
                  >
                    <div className="font-semibold text-stone-800">新增一章</div>
                    <input
                      required
                      value={newChTitle}
                      onChange={(e) => setNewChTitle(e.target.value)}
                      placeholder="章节标题，例如：第四章 雾散天明"
                      className="w-full rounded-lg border border-stone-200 bg-white px-3 py-2 outline-none focus:border-amber-600"
                    />
                    <textarea
                      required
                      rows={4}
                      value={newChContent}
                      onChange={(e) => setNewChContent(e.target.value)}
                      placeholder="输入章节正文（自然段之间用回车分隔）..."
                      className="w-full rounded-lg border border-stone-200 bg-white p-2.5 outline-none focus:border-amber-600"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-stone-900 px-4 py-2 font-medium text-white hover:bg-stone-800"
                    >
                      添加章节
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
