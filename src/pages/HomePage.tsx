import { useEffect, useState } from 'react';
import {
  BookOpen,
  Headphones,
  Play,
  Search,
  Settings,
  Sparkles,
  Volume2,
  AlertCircle,
  Clock,
} from 'lucide-react';
import { publicApi } from '../api';
import type { Book } from '../types';

interface Props {
  onOpenBook: (book: Book) => void;
  onOpenAdmin: () => void;
}

const CATEGORIES = ['全部', '奇幻悬疑', '仙侠武侠', '玄幻奇幻', '现代言情', '历史科幻'];

export function HomePage({ onOpenBook, onOpenAdmin }: Props) {
  const [books, setBooks] = useState<Book[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('全部');
  const [apiKeyConfigured, setApiKeyConfigured] = useState(true);

  const loadData = async (q = search, cat = category) => {
    setLoading(true);
    try {
      const [booksRes, statusRes] = await Promise.all([
        publicApi.getBooks({ q, category: cat }),
        publicApi.getStatus(),
      ]);
      setBooks(booksRes.books);
      setApiKeyConfigured(statusRes.apiKeyConfigured);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData('', '全部');
  }, []);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void loadData(search, category);
  };

  // Find most recently read/listened book for the "Continue Listening" hero banner
  const recentBook = [...books]
    .filter((b) => Boolean(b.progress_chapter_id))
    .sort((a, b) =>
      String(b.progress_updated_at || '').localeCompare(String(a.progress_updated_at || ''))
    )[0];

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-stone-900">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-[#FAF8F4]/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-700 text-white shadow-sm">
              <Headphones className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-stone-900">声阅阁</h1>
              <p className="text-[11px] text-stone-500">小米 MiMo 有声阅读 & AI 伴读</p>
            </div>
          </div>

          <form onSubmit={handleSearch} className="hidden max-w-sm flex-1 sm:block">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索书名、作者或简介..."
                className="w-full rounded-full border border-stone-200 bg-white py-2 pr-4 pl-9 text-sm outline-none transition focus:border-amber-600 focus:ring-2 focus:ring-amber-600/15"
              />
            </div>
          </form>

          <button
            onClick={onOpenAdmin}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-stone-300 bg-white px-3.5 py-1.5 text-xs font-medium text-stone-700 shadow-xs transition hover:border-amber-600 hover:text-amber-700"
          >
            <Settings className="h-3.5 w-3.5" />
            管理后台
          </button>
        </div>

        {/* Mobile Search Bar */}
        <form onSubmit={handleSearch} className="px-4 pb-3 sm:hidden">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索书名或作者..."
              className="w-full rounded-full border border-stone-200 bg-white py-2 pr-4 pl-9 text-xs outline-none focus:border-amber-600"
            />
          </div>
        </form>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-7">
        {/* Notice Banner when MiMo API Key not yet configured */}
        {!apiKeyConfigured && (
          <div className="mb-6 flex flex-col items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 text-sm text-amber-950 sm:flex-row sm:items-center">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="text-xs leading-relaxed">
                <strong>尚未填入小米 MiMo API Key：</strong>
                前往「管理后台 → API 与系统设置」填入你的小米 Key 后，即可同时启用{' '}
                <code>mimo-v2.5-tts</code> 免费语音合成 + <strong>AI 思维导图 / 多角色广播剧 / 章节配图</strong>！
              </div>
            </div>
            <button
              onClick={onOpenAdmin}
              className="shrink-0 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-amber-800"
            >
              去配置 API Key
            </button>
          </div>
        )}

        {/* Recent / Continue Listening Hero Card */}
        {recentBook && category === '全部' && !search && (
          <div
            onClick={() => onOpenBook(recentBook)}
            className="mb-7 flex cursor-pointer flex-col justify-between gap-4 rounded-2xl border border-amber-200/80 bg-gradient-to-r from-amber-50 via-white to-stone-50 p-4 shadow-xs transition hover:border-amber-400 hover:shadow-md sm:flex-row sm:items-center sm:p-5"
          >
            <div className="flex items-center gap-4">
              <div
                className={`flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br ${recentBook.cover_gradient} text-white shadow-sm`}
              >
                {recentBook.cover_url ? (
                  <img
                    src={recentBook.cover_url}
                    alt={recentBook.title}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Headphones className="h-5 w-5 opacity-90" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[11px] font-medium text-amber-700">
                  <Clock className="h-3.5 w-3.5" />
                  最近听读 · 自动进度跟踪
                </div>
                <h3 className="mt-0.5 truncate text-base font-bold text-stone-900">
                  《{recentBook.title}》
                </h3>
                <p className="truncate text-xs text-stone-500">
                  读至：{recentBook.progress_chapter_title || '第一章'} · 本章进度{' '}
                  {recentBook.progress_percent ?? 0}%
                </p>
                <div className="mt-2 h-1.5 w-48 max-w-full overflow-hidden rounded-full bg-stone-200">
                  <div
                    className="h-full rounded-full bg-amber-600 transition-all"
                    style={{ width: `${Math.max(4, recentBook.progress_percent ?? 0)}%` }}
                  />
                </div>
              </div>
            </div>

            <button className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-amber-700 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-amber-800">
              <Play className="h-3.5 w-3.5" />
              继续听读
            </button>
          </div>
        )}

        {/* Filter Header */}
        <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <div className="mb-1 inline-flex items-center gap-1.5 rounded-full bg-amber-100/80 px-2.5 py-0.5 text-[11px] font-medium text-amber-800">
              <Sparkles className="h-3 w-3" />
              AI 思维导图 · 多角色广播剧 · 本地永久缓存
            </div>
            <h2 className="text-xl font-bold tracking-tight text-stone-900 sm:text-2xl">
              精选上架书城
            </h2>
          </div>

          <div className="flex gap-2 overflow-x-auto pb-1">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                onClick={() => {
                  setCategory(cat);
                  void loadData(search, cat);
                }}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                  category === cat
                    ? 'bg-stone-900 text-white shadow-xs'
                    : 'bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-stone-100'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Book Grid */}
        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-48 animate-pulse rounded-2xl border border-stone-200 bg-white p-5"
              />
            ))}
          </div>
        ) : books.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-16 text-center">
            <BookOpen className="mx-auto mb-3 h-10 w-10 text-stone-300" />
            <p className="text-sm font-medium text-stone-700">当前分类暂无已上架小说</p>
            <p className="mt-1 text-xs text-stone-500">
              你可以前往「管理后台」导入 TXT 小说或将草稿书籍一键上架。
            </p>
            <button
              onClick={onOpenAdmin}
              className="mt-4 rounded-xl bg-amber-700 px-4 py-2 text-xs font-medium text-white hover:bg-amber-800"
            >
              进入管理后台上架小说
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {books.map((book) => {
              const hasProgress = Boolean(book.progress_chapter_id);
              const pct = book.progress_percent ?? 0;

              return (
                <div
                  key={book.id}
                  onClick={() => onOpenBook(book)}
                  className="group flex cursor-pointer gap-3.5 rounded-2xl border border-stone-200/90 bg-white p-4 shadow-xs transition hover:-translate-y-0.5 hover:border-amber-300 hover:shadow-md"
                >
                  {/* Book Cover (5:7 exact book aspect ratio) */}
                  <div className="relative aspect-[5/7] w-24 shrink-0 overflow-hidden rounded-xl shadow-sm sm:w-28">
                    {book.cover_url ? (
                      <img
                        src={book.cover_url}
                        alt={book.title}
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div
                        className={`flex h-full w-full flex-col justify-between bg-gradient-to-br ${book.cover_gradient} p-2.5 text-white`}
                      >
                        <span className="text-[10px] tracking-widest text-white/70">
                          {book.category}
                        </span>
                        <div>
                          <div className="novel-serif line-clamp-3 text-xs font-bold leading-snug sm:text-sm">
                            {book.title}
                          </div>
                          <div className="mt-1 truncate text-[10px] text-white/75">
                            {book.author}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Book Info */}
                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      <h3 className="truncate text-base font-bold text-stone-900 group-hover:text-amber-800">
                        {book.title}
                      </h3>
                      <p className="mt-0.5 text-xs text-stone-500">
                        {book.author} · {book.chapter_count || 0} 章 ·{' '}
                        {((book.total_words || 0) / 1000).toFixed(1)}千字
                      </p>
                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-stone-600">
                        {book.description || '暂无简介'}
                      </p>
                    </div>

                    <div className="mt-2.5 space-y-2 border-t border-stone-100 pt-2">
                      {hasProgress && (
                        <div>
                          <div className="mb-1 flex items-center justify-between text-[10px] text-stone-500">
                            <span className="truncate">
                              {book.progress_chapter_title || `第${book.progress_chapter_index || 1}章`}
                            </span>
                            <span className="ml-1 shrink-0 font-medium text-amber-700">
                              {pct}%
                            </span>
                          </div>
                          <div className="h-1 w-full overflow-hidden rounded-full bg-stone-100">
                            <div
                              className="h-full rounded-full bg-amber-600"
                              style={{ width: `${Math.max(4, pct)}%` }}
                            />
                          </div>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2">
                        {(book.cached_segments || 0) > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                            <Volume2 className="h-3 w-3" />
                            已缓存 {book.cached_segments} 段
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] text-stone-500">
                            <Headphones className="h-3 w-3" />
                            即时合成
                          </span>
                        )}
                        <span className="text-xs font-semibold text-amber-700 group-hover:underline">
                          {hasProgress ? '继续听读 →' : '开始听读 →'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
