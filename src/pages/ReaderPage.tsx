import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Headphones,
  List,
  Loader2,
  Moon,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sparkles,
  Sun,
  Type,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { publicApi } from '../api';
import { AiCompanionDrawer } from '../components/AiCompanionDrawer';
import type {
  Book,
  ChapterDetailResponse,
  ChapterSummary,
  DramaScriptLine,
  PlaybackMode,
  VoiceProfile,
} from '../types';

interface Props {
  book: Book;
  onBack: () => void;
  onOpenAdmin: () => void;
}

type ThemeKey = 'paper' | 'light' | 'green' | 'dark';
type FontKey = 'serif' | 'sans' | 'kai' | 'fangsong' | 'round';
type WidthKey = 'narrow' | 'standard' | 'wide';

interface ReaderPrefs {
  theme: ThemeKey;
  font: FontKey;
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  paraGap: number;
  indent: boolean;
  width: WidthKey;
}

const PREFS_KEY = 'mimo_reader_prefs_v6';

function loadPrefs(): ReaderPrefs {
  const defaultFontSize = typeof window !== 'undefined' && window.innerWidth < 640 ? 17 : 18;
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      return {
        theme: 'paper',
        font: 'sans',
        fontSize: defaultFontSize,
        fontWeight: 500,
        lineHeight: 1.6,
        paraGap: 4,
        indent: true,
        width: 'standard',
        ...(JSON.parse(raw) as Partial<ReaderPrefs>),
      };
    }
  } catch {
    // ignore
  }
  return {
    theme: 'paper',
    font: 'sans',
    fontSize: defaultFontSize,
    fontWeight: 500,
    lineHeight: 1.6,
    paraGap: 4,
    indent: true,
    width: 'standard',
  };
}

const THEMES: Record<
  ThemeKey,
  {
    label: string;
    bg: string;
    card: string;
    surface: string;
    text: string;
    muted: string;
    activeBg: string;
  }
> = {
  paper: {
    label: '暖米',
    bg: 'bg-[#FBF9F4] sm:bg-[#EAE5DA]',
    card: 'sm:bg-[#FBF9F4] sm:border sm:border-[#E2DCD0] sm:shadow-xs',
    surface: 'bg-[#FCFBF7]/95 border-[#E6DFD1]',
    text: 'text-[#1F1F1F]',
    muted: 'text-[#7A7162]',
    activeBg: 'bg-amber-200/55 ring-1 ring-amber-400/70',
  },
  light: {
    label: '纯白',
    bg: 'bg-white sm:bg-stone-100',
    card: 'sm:bg-white sm:border sm:border-stone-200 sm:shadow-xs',
    surface: 'bg-white/95 border-stone-200',
    text: 'text-stone-900',
    muted: 'text-stone-500',
    activeBg: 'bg-amber-100/80 ring-1 ring-amber-300',
  },
  green: {
    label: '护眼',
    bg: 'bg-[#EAF2DA] sm:bg-[#D6E4BE]',
    card: 'sm:bg-[#EAF2DA] sm:border sm:border-[#C2D6A4] sm:shadow-xs',
    surface: 'bg-[#EEF5DF]/95 border-[#C9DCB0]',
    text: 'text-[#23311F]',
    muted: 'text-[#5A7052]',
    activeBg: 'bg-emerald-200/70 ring-1 ring-emerald-500/40',
  },
  dark: {
    label: '深夜',
    bg: 'bg-[#16171B] sm:bg-[#0E0F12]',
    card: 'sm:bg-[#18191D] sm:border sm:border-zinc-800',
    surface: 'bg-[#1D1E22]/95 border-zinc-800',
    text: 'text-zinc-200',
    muted: 'text-zinc-400',
    activeBg: 'bg-amber-900/40 ring-1 ring-amber-600/50',
  },
};

const FONTS: Record<FontKey, { label: string; className: string }> = {
  serif: { label: '优雅宋体', className: 'font-reader-serif' },
  sans: { label: '微软雅黑', className: 'font-reader-sans' },
  kai: { label: '书卷楷体', className: 'font-reader-kai' },
  fangsong: { label: '经典仿宋', className: 'font-reader-fangsong' },
  round: { label: '柔和圆体', className: 'font-reader-round' },
};

const WIDTHS: Record<WidthKey, { label: string; className: string }> = {
  narrow: { label: '窄栏', className: 'max-w-2xl' },
  standard: { label: '标准', className: 'max-w-4xl' },
  wide: { label: '宽屏', className: 'max-w-5xl' },
};

const MOOD_PRESETS = [
  { label: '真人自然叙事', prompt: '' },
  {
    label: '近麦深夜轻柔',
    prompt: '近距离录音棚低声轻柔演播，带真实呼吸气口和温柔安抚感，语速略慢自然松弛',
  },
  {
    label: '悬疑冷峻压迫',
    prompt: '压低声线冷静克制、暗藏悬疑张力，关键停顿处留白呼吸，电影旁白质感',
  },
  {
    label: '江湖评书说书',
    prompt: '像经验丰富的真人说书先生般抑扬顿挫、气口自然，对话生动鲜活有画面感',
  },
  {
    label: '清冷仙侠质感',
    prompt: '声线沉静清冷、不疾不徐，带古风仙侠的克制与沧桑感，真实自然毫无播音腔',
  },
];

interface QueueItem {
  index: number;
  paraIndex: number;
  text: string;
  voiceId: number;
  roleLabel: string;
  emotion: string;
  isStandardSingle: boolean;
  standardSegIndex?: number;
}

export function ReaderPage({ book, onBack, onOpenAdmin }: Props) {
  const [chapters, setChapters] = useState<ChapterSummary[]>([]);
  const [voices, setVoices] = useState<VoiceProfile[]>([]);
  const [selectedVoiceId, setSelectedVoiceId] = useState<number>(book.default_voice_id || 1);
  const [dialogueVoiceId, setDialogueVoiceId] = useState<number>(2);
  const [chapterData, setChapterData] = useState<ChapterDetailResponse | null>(null);
  const [loadingChapter, setLoadingChapter] = useState(true);

  // Typography & Appearance Preferences (persisted)
  const [prefs, setPrefs] = useState<ReaderPrefs>(loadPrefs);
  const [typographyOpen, setTypographyOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [playerExpanded, setPlayerExpanded] = useState(false);

  // Playback state
  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>('single');
  const [moodPrompt, setMoodPrompt] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [analyzingDrama, setAnalyzingDrama] = useState(false);
  const [activeQueueIndex, setActiveQueueIndex] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [sleepMinutes, setSleepMinutes] = useState<number>(0);
  const [useBrowserFallback, setUseBrowserFallback] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string>('');
  const [lastCacheHit, setLastCacheHit] = useState<boolean | null>(null);
  const [chapterProgressPct, setChapterProgressPct] = useState(0);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCacheRef = useRef<Map<string, { blobUrl: string; cached: boolean }>>(new Map());
  const inFlightRef = useRef<Map<string, Promise<{ blobUrl: string; cached: boolean }>>>(new Map());
  const prefetchMilestonesRef = useRef<Set<string>>(new Set());
  const playSessionRef = useRef(0);
  const sleepEndTimeRef = useRef<number | null>(null);
  const paraRefs = useRef<Record<number, HTMLParagraphElement | null>>({});

  // Revoke all cached audio blob URLs only when leaving ReaderPage
  useEffect(() => {
    return () => {
      for (const entry of audioCacheRef.current.values()) {
        URL.revokeObjectURL(entry.blobUrl);
      }
      audioCacheRef.current.clear();
      inFlightRef.current.clear();
    };
  }, []);

  const makeAudioKey = (chapterId: number, item: QueueItem): string =>
    item.isStandardSingle
      ? `s:${chapterId}:${item.standardSegIndex ?? item.index}:${item.voiceId}:${item.emotion}`
      : `c:${chapterId}:${item.voiceId}:${item.emotion}:${item.text}`;

  const fetchOrGetAudio = (
    chapterId: number,
    item: QueueItem
  ): Promise<{ blobUrl: string; cached: boolean }> => {
    const key = makeAudioKey(chapterId, item);
    const hit = audioCacheRef.current.get(key);
    if (hit) {
      return Promise.resolve({ blobUrl: hit.blobUrl, cached: true });
    }
    const existing = inFlightRef.current.get(key);
    if (existing) {
      return existing;
    }

    const promise = (
      item.isStandardSingle
        ? publicApi.fetchSegmentAudio(
            chapterId,
            item.standardSegIndex ?? item.index,
            item.voiceId,
            item.emotion
          )
        : publicApi.fetchCustomLineAudio(chapterId, item.text, item.voiceId, item.emotion)
    )
      .then((res) => {
        audioCacheRef.current.set(key, res);
        // Keep browser RAM bounded (LRU max 18 items)
        if (audioCacheRef.current.size > 18) {
          const oldestKey = audioCacheRef.current.keys().next().value;
          if (oldestKey && oldestKey !== key) {
            const old = audioCacheRef.current.get(oldestKey);
            if (old) URL.revokeObjectURL(old.blobUrl);
            audioCacheRef.current.delete(oldestKey);
          }
        }
        return res;
      })
      .finally(() => {
        inFlightRef.current.delete(key);
      });

    inFlightRef.current.set(key, promise);
    return promise;
  };

  // Pipelined browser-RAM prefetch (next 3 items, max 2 concurrent) for true gapless playback
  const schedulePrefetch = (activeQueue: QueueItem[], currentIdx: number, chapterId: number) => {
    const targets = [1, 2, 3]
      .map((off) => activeQueue[currentIdx + off])
      .filter((x): x is QueueItem => Boolean(x));
    if (targets.length === 0) return;

    let cursor = 0;
    const worker = async () => {
      while (cursor < targets.length) {
        const nextItem = targets[cursor++];
        const key = makeAudioKey(chapterId, nextItem);
        if (audioCacheRef.current.has(key) || inFlightRef.current.has(key)) continue;
        try {
          await fetchOrGetAudio(chapterId, nextItem);
        } catch {
          // Stop prefetching silently on rate limit / network error
          return;
        }
      }
    };
    const concurrency = Math.min(2, targets.length);
    for (let i = 0; i < concurrency; i++) {
      void worker();
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // ignore
    }
  }, [prefs]);

  // Parse AI script lines from chapterData
  const dramaLines = useMemo<DramaScriptLine[]>(() => {
    if (!chapterData?.chapter.ai_script_json) return [];
    try {
      const parsed = JSON.parse(chapterData.chapter.ai_script_json) as DramaScriptLine[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [chapterData?.chapter.ai_script_json]);

  const resolveVoiceIdForLine = (line: DramaScriptLine): number => {
    if (line.voiceId && voices.some((v) => v.id === line.voiceId)) {
      return line.voiceId;
    }
    if (line.voiceHint) {
      const exact = voices.find(
        (v) => v.name === line.voiceHint || v.name.includes(line.voiceHint) || line.voiceHint.includes(v.name)
      );
      if (exact) return exact.id;
    }
    if (line.role !== '旁白' && voices.length > 1) {
      return voices[1].id;
    }
    return selectedVoiceId;
  };

  const buildQueueForMode = (
    data: ChapterDetailResponse,
    mode: PlaybackMode,
    overrideDramaLines?: DramaScriptLine[]
  ): QueueItem[] => {
    const activeDrama = overrideDramaLines || dramaLines;
    if (mode === 'drama' && activeDrama.length > 0) {
      return activeDrama.map((line, idx) => {
        const vid = resolveVoiceIdForLine(line);
        const matchedVoice = voices.find((v) => v.id === vid);
        return {
          index: idx,
          paraIndex: typeof line.paraIndex === 'number' ? line.paraIndex : Math.min(idx, Math.max(0, data.paragraphs.length - 1)),
          text: line.line,
          voiceId: vid,
          roleLabel: `${line.role} · ${matchedVoice?.name || line.voiceHint || '角色'}`,
          emotion: line.emotion || '',
          isStandardSingle: false,
        };
      });
    }

    if (mode === 'dual' && data.dualSegments?.length > 0) {
      const altVoice = voices.find((v) => v.id === dialogueVoiceId) || voices[1] || voices[0];
      const mainVoice = voices.find((v) => v.id === selectedVoiceId) || voices[0];
      return data.dualSegments.map((seg, idx) => ({
        index: idx,
        paraIndex: seg.paraIndex,
        text: seg.text,
        voiceId: seg.role === '对话' ? altVoice?.id || selectedVoiceId : selectedVoiceId,
        roleLabel:
          seg.role === '对话'
            ? `对话 · ${altVoice?.name || '角色'}`
            : `旁白 · ${mainVoice?.name || '旁白'}`,
        emotion: seg.role === '对话' ? '自然生动的角色对话语气' : '',
        isStandardSingle: false,
      }));
    }

    return data.segments.map((seg, idx) => ({
      index: idx,
      paraIndex: seg.paraIndex,
      text: seg.text,
      voiceId: selectedVoiceId,
      roleLabel: voices.find((v) => v.id === selectedVoiceId)?.name || '单人朗读',
      emotion: moodPrompt,
      isStandardSingle: true,
      standardSegIndex: seg.segIndex,
    }));
  };

  // Unified playback queue across all 3 modes (Single / Dual / AI Multi-Role Drama)
  const queue = useMemo<QueueItem[]>(() => {
    if (!chapterData) return [];
    return buildQueueForMode(chapterData, playbackMode);
  }, [chapterData, playbackMode, dramaLines, selectedVoiceId, dialogueVoiceId, voices, moodPrompt]);

  // Initial load
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [detail, voicesRes, statusRes] = await Promise.all([
          publicApi.getBookDetail(book.id),
          publicApi.getVoices(),
          publicApi.getStatus(),
        ]);
        if (cancelled) return;
        setChapters(detail.chapters);
        setVoices(voicesRes.voices);

        const initVoice =
          detail.progress?.voice_id ||
          detail.book.default_voice_id ||
          voicesRes.voices[0]?.id ||
          1;
        setSelectedVoiceId(initVoice);

        const secondVoice = voicesRes.voices.find((v) => v.id !== initVoice) || voicesRes.voices[0];
        if (secondVoice) setDialogueVoiceId(secondVoice.id);

        if (!statusRes.apiKeyConfigured) {
          setStatusNotice(
            '尚未配置小米 MiMo API Key：可先点播放器里的「浏览器试听」体验，或去后台填 Key 解锁完整功能。'
          );
        }

        const initChapterId = detail.progress?.chapter_id || detail.chapters[0]?.id;
        if (initChapterId) {
          await loadChapter(initChapterId, initVoice, detail.progress?.seg_index || 0, false);
        }
      } catch (err) {
        if (!cancelled) {
          setStatusNotice(err instanceof Error ? err.message : '加载书籍失败');
        }
      }
    })();

    return () => {
      cancelled = true;
      stopPlayback();
    };
  }, [book.id]);

  // Track silent reading scroll progress (debounced)
  useEffect(() => {
    if (!chapterData || isPlaying) return;
    let timer: number | undefined;
    const onScroll = () => {
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      const pct = docHeight > 0 ? Math.min(100, Math.max(0, Math.round((window.scrollY / docHeight) * 100))) : 0;
      setChapterProgressPct(pct);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const approxSeg = Math.floor((pct / 100) * Math.max(0, chapterData.segments.length - 1));
        void publicApi.saveProgress(
          book.id,
          chapterData.chapter.id,
          approxSeg,
          selectedVoiceId,
          pct,
          playbackMode
        );
      }, 1200);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.clearTimeout(timer);
    };
  }, [chapterData, isPlaying, book.id, selectedVoiceId, playbackMode]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    if (sleepMinutes > 0) {
      sleepEndTimeRef.current = Date.now() + sleepMinutes * 60 * 1000;
    } else {
      sleepEndTimeRef.current = null;
    }
  }, [sleepMinutes]);

  // Media Session API for phone lock-screen & headphone controls
  useEffect(() => {
    if (!('mediaSession' in navigator) || !chapterData) return;
    const curItem = queue[activeQueueIndex];
    navigator.mediaSession.metadata = new MediaMetadata({
      title: chapterData.chapter.title,
      artist: `${book.title} · ${curItem?.roleLabel || '小米 MiMo 演播'}`,
      album: '声阅阁有声小说',
    });
    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    navigator.mediaSession.setActionHandler('play', () => togglePlay());
    navigator.mediaSession.setActionHandler('pause', () => togglePlay());
    navigator.mediaSession.setActionHandler('previoustrack', () => {
      if (activeQueueIndex > 0) void playQueueItem(queue, activeQueueIndex - 1);
    });
    navigator.mediaSession.setActionHandler('nexttrack', () => {
      if (activeQueueIndex + 1 < queue.length) void playQueueItem(queue, activeQueueIndex + 1);
    });
  }, [chapterData, activeQueueIndex, isPlaying, queue]);

  const cleanupAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.src = '';
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  };

  const stopPlayback = () => {
    playSessionRef.current += 1;
    cleanupAudio();
    setIsPlaying(false);
    setIsBuffering(false);
  };

  const loadChapter = async (
    chapterId: number,
    voiceId = selectedVoiceId,
    startSeg = 0,
    autoPlay = false,
    keepMode?: PlaybackMode
  ) => {
    stopPlayback();
    setLoadingChapter(true);
    try {
      const data = await publicApi.getChapter(chapterId, voiceId);
      setChapterData(data);
      const safeSeg = Math.min(startSeg, Math.max(0, data.segments.length - 1));
      setActiveQueueIndex(safeSeg);
      const pct =
        data.segments.length > 0 ? Math.round(((safeSeg + 1) / data.segments.length) * 100) : 0;
      setChapterProgressPct(pct);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      const targetMode = keepMode || playbackMode;
      void publicApi.saveProgress(book.id, chapterId, safeSeg, voiceId, pct, targetMode);

      if (autoPlay && data.segments.length > 0) {
        if (targetMode === 'drama' && data.chapter.ai_script_json) {
          try {
            const parsed = JSON.parse(data.chapter.ai_script_json) as DramaScriptLine[];
            if (Array.isArray(parsed) && parsed.length > 0) {
              setPlaybackMode('drama');
              const dramaQueue = buildQueueForMode(data, 'drama', parsed);
              void playQueueItem(dramaQueue, 0, data);
              return;
            }
          } catch {
            // fallback to dual/single
          }
        }
        const effectiveMode: PlaybackMode = targetMode === 'dual' ? 'dual' : 'single';
        setPlaybackMode(effectiveMode);
        const nextQueue = buildQueueForMode(data, effectiveMode);
        void playQueueItem(nextQueue, safeSeg, data);
      }
    } finally {
      setLoadingChapter(false);
    }
  };

  const scrollToParagraph = (paraIndex: number) => {
    const el = paraRefs.current[paraIndex];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const advanceNext = (
    activeQueue: QueueItem[],
    finishedIdx: number,
    data: ChapterDetailResponse
  ) => {
    if (sleepEndTimeRef.current && Date.now() >= sleepEndTimeRef.current) {
      stopPlayback();
      setSleepMinutes(0);
      setStatusNotice('定时关闭已触发，已为你暂停播放。');
      return;
    }

    const nextIdx = finishedIdx + 1;
    if (nextIdx < activeQueue.length) {
      void playQueueItem(activeQueue, nextIdx, data);
      return;
    }

    if (sleepMinutes === -1) {
      stopPlayback();
      setSleepMinutes(0);
      setStatusNotice('本章已播完，按定时设置自动暂停。');
      return;
    }

    if (data.nextChapter) {
      void loadChapter(data.nextChapter.id, selectedVoiceId, 0, true, playbackMode);
    } else {
      stopPlayback();
      setStatusNotice('全书已播完！');
    }
  };

  const playQueueItem = async (
    activeQueue: QueueItem[],
    idx: number,
    dataOverride?: ChapterDetailResponse
  ) => {
    const data = dataOverride || chapterData;
    const item = activeQueue[idx];
    if (!data || !item) return;

    const mySession = ++playSessionRef.current;
    cleanupAudio();
    setActiveQueueIndex(idx);
    setIsPlaying(true);
    scrollToParagraph(item.paraIndex);

    const pct = Math.min(100, Math.round(((idx + 1) / activeQueue.length) * 100));
    setChapterProgressPct(pct);
    void publicApi.saveProgress(
      book.id,
      data.chapter.id,
      idx,
      item.voiceId,
      pct,
      playbackMode
    );

    if (useBrowserFallback) {
      if (!('speechSynthesis' in window)) {
        setStatusNotice('当前浏览器不支持原生朗读，请填写小米 MiMo API Key。');
        setIsPlaying(false);
        return;
      }
      setIsBuffering(false);
      setLastCacheHit(null);
      const utter = new SpeechSynthesisUtterance(item.text);
      utter.lang = 'zh-CN';
      utter.rate = playbackRate;
      utter.onend = () => {
        if (playSessionRef.current !== mySession) return;
        advanceNext(activeQueue, idx, data);
      };
      utter.onerror = () => {
        if (playSessionRef.current !== mySession) return;
        setIsPlaying(false);
      };
      window.speechSynthesis.speak(utter);
      return;
    }

    setIsBuffering(true);
    setStatusNotice('');
    // Start pipelined prefetch of next 3 lines into browser RAM for zero-gap playback
    schedulePrefetch(activeQueue, idx, data.chapter.id);

    // Quota-safe mode-aware 3-chapter background lookahead (only while actively playing, 3 gentle steps per chapter)
    const activeMode: PlaybackMode = item.isStandardSingle
      ? 'single'
      : playbackMode === 'drama'
        ? 'drama'
        : 'dual';
    const milestone = pct < 35 ? 0 : pct < 70 ? 1 : 2;
    const mKey = `${data.chapter.id}:${activeMode}:${selectedVoiceId}:${dialogueVoiceId}:${milestone}`;
    if (!prefetchMilestonesRef.current.has(mKey)) {
      prefetchMilestonesRef.current.add(mKey);
      void publicApi
        .prefetchAhead(book.id, data.chapter.id, selectedVoiceId, 3, activeMode, dialogueVoiceId)
        .catch(() => {});
    }

    try {
      const { blobUrl, cached } = await fetchOrGetAudio(data.chapter.id, item);

      if (playSessionRef.current !== mySession) {
        return;
      }

      setLastCacheHit(cached);
      if (item.isStandardSingle && !item.emotion) {
        setChapterData((prev) =>
          prev
            ? {
                ...prev,
                segments: prev.segments.map((s) =>
                  s.segIndex === (item.standardSegIndex ?? idx) ? { ...s, cached: true } : s
                ),
              }
            : prev
        );
      }

      const audio = audioRef.current || new Audio();
      audioRef.current = audio;
      audio.src = blobUrl;
      audio.playbackRate = playbackRate;
      audio.onended = () => {
        if (playSessionRef.current !== mySession) return;
        advanceNext(activeQueue, idx, data);
      };
      audio.onerror = () => {
        if (playSessionRef.current !== mySession) return;
        setIsPlaying(false);
        setIsBuffering(false);
        setStatusNotice('音频播放出错，请重试或切换音色。');
      };

      await audio.play();
      setIsBuffering(false);
    } catch (err) {
      if (playSessionRef.current !== mySession) return;
      setIsBuffering(false);
      setIsPlaying(false);
      const e = err as Error & { code?: string };
      if (e.code === 'NO_API_KEY') {
        setStatusNotice(
          '尚未配置小米 MiMo API Key：请去后台设置页填写，或开启下方「浏览器试听」先体验交互。'
        );
      } else {
        setStatusNotice(e.message || '语音合成失败');
      }
    }
  };

  const togglePlay = () => {
    if (!chapterData || queue.length === 0) return;
    if (isPlaying) {
      if (useBrowserFallback) {
        stopPlayback();
      } else if (audioRef.current) {
        audioRef.current.pause();
        setIsPlaying(false);
      } else {
        stopPlayback();
      }
      return;
    }

    if (!useBrowserFallback && audioRef.current && audioRef.current.src && audioRef.current.paused) {
      void audioRef.current.play();
      setIsPlaying(true);
      return;
    }

    const safeIdx = Math.min(activeQueueIndex, queue.length - 1);
    void playQueueItem(queue, safeIdx);
  };

  const handleParagraphClick = (paraIndex: number) => {
    const foundIdx = queue.findIndex((q) => q.paraIndex === paraIndex);
    if (foundIdx === -1) return;
    void playQueueItem(queue, foundIdx);
  };

  const switchMode = async (nextMode: PlaybackMode) => {
    if (!chapterData) return;
    stopPlayback();

    if (nextMode === 'drama' && dramaLines.length === 0) {
      setAnalyzingDrama(true);
      let secs = 0;
      setStatusNotice('正在调用小米 MiMo 拆解本章多角色剧本（拆解完成后将永久缓存并自动开播）...');
      const timer = window.setInterval(() => {
        secs += 1;
        setStatusNotice(
          `正在调用小米 MiMo 拆解本章多角色剧本... 已用 ${secs}s（拆解后永久缓存，下次切换秒开）`
        );
      }, 1000);
      try {
        const res = await publicApi.generateScript(chapterData.chapter.id);
        const updatedChapterData: ChapterDetailResponse = {
          ...chapterData,
          chapter: { ...chapterData.chapter, ai_script_json: res.scriptJson },
        };
        setChapterData(updatedChapterData);
        setPlaybackMode('drama');
        setActiveQueueIndex(0);
        setStatusNotice(`AI 已拆解出 ${res.script.length} 句多角色台词，正在缓冲开播！`);
        const nextQueue = buildQueueForMode(updatedChapterData, 'drama', res.script);
        if (nextQueue.length > 0) {
          void playQueueItem(nextQueue, 0, updatedChapterData);
        }
      } catch (err) {
        setStatusNotice(err instanceof Error ? err.message : '多角色剧本分析失败');
      } finally {
        window.clearInterval(timer);
        setAnalyzingDrama(false);
      }
      return;
    }

    setPlaybackMode(nextMode);
    setActiveQueueIndex(0);
    const nextQueue = buildQueueForMode(chapterData, nextMode);
    if (nextQueue.length > 0) {
      void playQueueItem(nextQueue, 0, chapterData);
    }
  };

  const handlePlayDramaFromDrawer = (lines: DramaScriptLine[]) => {
    if (!chapterData || lines.length === 0) return;
    setPlaybackMode('drama');
    const nextQueue: QueueItem[] = lines.map((line, idx) => ({
      index: idx,
      paraIndex: line.paraIndex,
      text: line.line,
      voiceId: line.voiceId || selectedVoiceId,
      roleLabel: `${line.role} · ${line.voiceHint}`,
      emotion: line.emotion || '',
      isStandardSingle: false,
    }));
    void playQueueItem(nextQueue, 0);
  };

  const activeParaIndex = queue[activeQueueIndex]?.paraIndex ?? -1;
  const currentItem = queue[activeQueueIndex];
  const t = THEMES[prefs.theme];
  const f = FONTS[prefs.font];
  const w = WIDTHS[prefs.width];

  return (
    <div className={`min-h-screen pb-36 transition-colors duration-200 ${t.bg} ${t.text}`}>
      {/* Top Progress Hairline */}
      <div className="fixed top-0 inset-x-0 z-50 h-[3px] bg-black/5">
        <div
          className="h-full bg-amber-600 transition-all duration-300"
          style={{ width: `${chapterProgressPct}%` }}
        />
      </div>

      {/* Top Reader Header */}
      <header className={`sticky top-0 z-30 border-b backdrop-blur-md ${t.surface}`}>
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4 sm:py-3">
          <div className="flex min-w-0 items-center gap-2">
            <button
              onClick={() => {
                stopPlayback();
                onBack();
              }}
              className="rounded-lg p-1.5 opacity-75 transition hover:bg-black/5 hover:opacity-100"
              title="返回书城"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="truncate text-sm font-bold">{book.title}</div>
              <div className={`truncate text-[11px] ${t.muted}`}>
                {chapterData?.chapter.title || '加载中...'} · {chapterProgressPct}%
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <button
              onClick={() => setAiOpen(true)}
              className="inline-flex items-center gap-1 rounded-full bg-amber-600/15 px-2.5 py-1.5 text-xs font-medium text-amber-700 transition hover:bg-amber-600/25 dark:text-amber-400"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">AI 导图/剧本/配图</span>
              <span className="sm:hidden">AI</span>
            </button>

            <button
              onClick={() => setTypographyOpen((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                typographyOpen ? 'bg-amber-700 text-white' : 'opacity-80 hover:bg-black/5'
              }`}
              title="字体与排版设置"
            >
              <Type className="h-4 w-4" />
              <span className="hidden sm:inline">排版</span>
            </button>

            <button
              onClick={() => setTocOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium opacity-80 hover:bg-black/5 hover:opacity-100"
              title="目录"
            >
              <List className="h-4 w-4" />
              <span className="hidden sm:inline">目录</span>
            </button>

            <button
              onClick={() =>
                setPrefs((p) => ({ ...p, theme: p.theme === 'dark' ? 'paper' : 'dark' }))
              }
              className="rounded-lg p-1.5 opacity-80 hover:bg-black/5 hover:opacity-100"
              title="日间 / 夜间"
            >
              {prefs.theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Collapsible Typography & Theme Panel */}
        {typographyOpen && (
          <div className="border-t border-current/10 px-4 py-4 text-xs">
            <div className="mx-auto max-w-3xl space-y-3.5">
              {/* Themes */}
              <div className="flex flex-wrap items-center gap-2">
                <span className={`w-12 shrink-0 ${t.muted}`}>主题</span>
                {(Object.keys(THEMES) as ThemeKey[]).map((k) => (
                  <button
                    key={k}
                    onClick={() => setPrefs((p) => ({ ...p, theme: k }))}
                    className={`rounded-full px-3 py-1 transition ${
                      prefs.theme === k
                        ? 'bg-amber-700 text-white'
                        : 'border border-current/20 opacity-75 hover:opacity-100'
                    }`}
                  >
                    {THEMES[k].label}
                  </button>
                ))}
              </div>

              {/* Fonts */}
              <div className="flex flex-wrap items-center gap-2">
                <span className={`w-12 shrink-0 ${t.muted}`}>字体</span>
                {(Object.keys(FONTS) as FontKey[]).map((k) => (
                  <button
                    key={k}
                    onClick={() => setPrefs((p) => ({ ...p, font: k }))}
                    className={`rounded-full px-3 py-1 transition ${FONTS[k].className} ${
                      prefs.font === k
                        ? 'bg-amber-700 text-white'
                        : 'border border-current/20 opacity-75 hover:opacity-100'
                    }`}
                  >
                    {FONTS[k].label}
                  </button>
                ))}
              </div>

              {/* Size + Line Height + Page Width */}
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5">
                <div className="flex items-center gap-2">
                  <span className={`w-12 shrink-0 ${t.muted}`}>字号</span>
                  <button
                    onClick={() =>
                      setPrefs((p) => ({ ...p, fontSize: Math.max(15, p.fontSize - 1) }))
                    }
                    className="rounded-lg border border-current/20 px-2.5 py-1 hover:bg-black/5"
                  >
                    A-
                  </button>
                  <span className="w-7 text-center font-medium">{prefs.fontSize}</span>
                  <button
                    onClick={() =>
                      setPrefs((p) => ({ ...p, fontSize: Math.min(26, p.fontSize + 1) }))
                    }
                    className="rounded-lg border border-current/20 px-2.5 py-1 hover:bg-black/5"
                  >
                    A+
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className={t.muted}>字重</span>
                  {[
                    { label: '常规', val: 400 },
                    { label: '适中(推荐)', val: 500 },
                    { label: '加粗', val: 600 },
                  ].map((fw) => (
                    <button
                      key={fw.val}
                      onClick={() => setPrefs((p) => ({ ...p, fontWeight: fw.val }))}
                      className={`rounded-lg px-2.5 py-1 ${
                        prefs.fontWeight === fw.val
                          ? 'bg-amber-700 text-white'
                          : 'border border-current/20 opacity-75'
                      }`}
                    >
                      {fw.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <span className={t.muted}>行距</span>
                  {[
                    { label: '紧凑', val: 1.45 },
                    { label: '舒适', val: 1.6 },
                    { label: '宽松', val: 1.8 },
                  ].map((lh) => (
                    <button
                      key={lh.val}
                      onClick={() => setPrefs((p) => ({ ...p, lineHeight: lh.val }))}
                      className={`rounded-lg px-2.5 py-1 ${
                        prefs.lineHeight === lh.val
                          ? 'bg-amber-700 text-white'
                          : 'border border-current/20 opacity-75'
                      }`}
                    >
                      {lh.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <span className={t.muted}>段距</span>
                  {[
                    { label: '无空行', val: 0 },
                    { label: '紧凑', val: 4 },
                    { label: '适中', val: 10 },
                  ].map((pg) => (
                    <button
                      key={pg.val}
                      onClick={() => setPrefs((p) => ({ ...p, paraGap: pg.val }))}
                      className={`rounded-lg px-2.5 py-1 ${
                        prefs.paraGap === pg.val
                          ? 'bg-amber-700 text-white'
                          : 'border border-current/20 opacity-75'
                      }`}
                    >
                      {pg.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <span className={t.muted}>缩进</span>
                  <button
                    onClick={() => setPrefs((p) => ({ ...p, indent: !p.indent }))}
                    className={`rounded-lg px-2.5 py-1 ${
                      prefs.indent
                        ? 'bg-amber-700 text-white'
                        : 'border border-current/20 opacity-75'
                    }`}
                  >
                    {prefs.indent ? '首行空两格' : '顶格齐平'}
                  </button>
                </div>

                <div className="hidden items-center gap-1.5 sm:flex">
                  <span className={t.muted}>页宽</span>
                  {(Object.keys(WIDTHS) as WidthKey[]).map((wk) => (
                    <button
                      key={wk}
                      onClick={() => setPrefs((p) => ({ ...p, width: wk }))}
                      className={`rounded-lg px-2.5 py-1 ${
                        prefs.width === wk
                          ? 'bg-amber-700 text-white'
                          : 'border border-current/20 opacity-75'
                      }`}
                    >
                      {WIDTHS[wk].label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Status Notice */}
      {statusNotice && (
        <div className={`mx-auto mt-4 px-4 ${w.className}`}>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/50 bg-amber-500/10 px-3.5 py-2.5 text-xs">
            <span className="flex items-center gap-1.5">
              {analyzingDrama && <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-700" />}
              {statusNotice}
            </span>
            {!analyzingDrama && statusNotice.includes('API Key') && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setUseBrowserFallback(true);
                    setStatusNotice('已切换为「浏览器临时朗读」模式，点击任意段落即可体验。');
                  }}
                  className="rounded-lg bg-stone-800 px-2.5 py-1 text-white"
                >
                  浏览器试听
                </button>
                <button
                  onClick={() => {
                    stopPlayback();
                    onOpenAdmin();
                  }}
                  className="rounded-lg bg-amber-700 px-2.5 py-1 text-white"
                >
                  去填 Key
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Novel Reading Area (Classic Paper Card on Desktop, Clean Full-Width on Mobile) */}
      <div className="sm:px-4 sm:py-5">
        <article
          className={`mx-auto px-3.5 py-4 sm:rounded-xl sm:px-11 sm:py-8 ${w.className} ${t.card}`}
        >
          {loadingChapter || !chapterData ? (
            <div className="flex items-center justify-center py-24 opacity-60">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              正在加载章节...
            </div>
          ) : (
            <>
              <div className="mb-4 border-b border-current/10 pb-3 text-center">
                <h1 className={`${f.className} text-lg font-bold leading-snug sm:text-2xl`}>
                  {chapterData.chapter.title}
                </h1>
                <div
                  className={`mt-1.5 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5 text-[11px] ${t.muted}`}
                >
                  <span>{book.title}</span>
                  <span>·</span>
                  <span>共 {chapterData.chapter.word_count} 字</span>
                  <span>·</span>
                  <span>点击任意段落从此处开听</span>
                </div>
              </div>

              <div
                className={`${f.className} tracking-[0.015em]`}
                style={{
                  fontSize: `${prefs.fontSize}px`,
                  fontWeight: prefs.fontWeight,
                  lineHeight: prefs.lineHeight,
                }}
              >
                {chapterData.paragraphs.map((para, pIdx) => {
                  const cleanPara = para.replace(/^[\s\u3000\u00A0\u200B-\u200D\uFEFF]+|[\s\u3000\u00A0\u200B-\u200D\uFEFF]+$/g, '');
                  if (!cleanPara) return null;
                  const isCurrent = pIdx === activeParaIndex && (isPlaying || isBuffering);

                  return (
                    <p
                      key={pIdx}
                      ref={(el) => {
                        paraRefs.current[pIdx] = el;
                      }}
                      onClick={() => handleParagraphClick(pIdx)}
                      style={{ marginBottom: `${prefs.paraGap}px` }}
                      className={`group relative cursor-pointer rounded px-1 py-0 transition-colors sm:px-1.5 ${
                        prefs.indent ? 'indent-[2em]' : ''
                      } ${isCurrent ? t.activeBg : 'hover:bg-black/[0.025]'}`}
                    >
                      {isCurrent && (
                        <span
                          className="absolute top-1.5 left-0 flex h-3.5 items-end gap-0.5"
                          title="正在朗读"
                        >
                          <span className="animate-eq-1 w-0.5 rounded-full bg-amber-600" />
                          <span className="animate-eq-2 w-0.5 rounded-full bg-amber-600" />
                          <span className="animate-eq-3 w-0.5 rounded-full bg-amber-600" />
                        </span>
                      )}
                      {cleanPara}
                    </p>
                  );
                })}
              </div>

              {/* Prev / Next Chapter */}
              <div className="mt-8 flex items-center justify-between gap-3 border-t border-current/10 pt-5">
                <button
                  disabled={!chapterData.prevChapter}
                  onClick={() =>
                    chapterData.prevChapter && void loadChapter(chapterData.prevChapter.id)
                  }
                  className="inline-flex items-center gap-1 rounded-xl border border-current/15 px-3.5 py-2 text-xs font-medium transition hover:bg-black/5 disabled:opacity-35 sm:text-sm"
                >
                  <ChevronLeft className="h-4 w-4" />
                  上一章
                </button>

                <button
                  onClick={() => setTocOpen(true)}
                  className="rounded-xl border border-current/15 px-3.5 py-2 text-xs opacity-80 hover:bg-black/5 sm:text-sm"
                >
                  目录
                </button>

                <button
                  disabled={!chapterData.nextChapter}
                  onClick={() =>
                    chapterData.nextChapter && void loadChapter(chapterData.nextChapter.id)
                  }
                  className="inline-flex items-center gap-1 rounded-xl bg-amber-700 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-amber-800 disabled:opacity-35 sm:text-sm"
                >
                  下一章
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </>
          )}
        </article>
      </div>

      {/* Mobile-First Collapsible Floating Audio Player */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-stone-200/90 bg-white/96 text-stone-900 shadow-[0_-6px_28px_rgba(0,0,0,0.09)] backdrop-blur-md">
        <div className="mx-auto max-w-4xl px-3 py-2.5 sm:px-4 sm:py-3">
          {/* Compact Primary Bar (Always single-row & clean on Mobile + Desktop) */}
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <div className="flex shrink-0 items-center gap-1">
                <button
                  onClick={() => {
                    if (activeQueueIndex > 0) void playQueueItem(queue, activeQueueIndex - 1);
                  }}
                  className="rounded-full p-1.5 text-stone-600 hover:bg-stone-100"
                  title="上一句"
                >
                  <SkipBack className="h-4 w-4" />
                </button>

                <button
                  onClick={togglePlay}
                  disabled={analyzingDrama}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-700 text-white shadow-md transition hover:bg-amber-800 active:scale-95 disabled:opacity-50"
                  title={isPlaying ? '暂停' : '开始听书'}
                >
                  {isBuffering || analyzingDrama ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : isPlaying ? (
                    <Pause className="h-5 w-5" />
                  ) : (
                    <Play className="ml-0.5 h-5 w-5" />
                  )}
                </button>

                <button
                  onClick={() => {
                    if (activeQueueIndex + 1 < queue.length)
                      void playQueueItem(queue, activeQueueIndex + 1);
                  }}
                  className="rounded-full p-1.5 text-stone-600 hover:bg-stone-100"
                  title="下一句"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                  <span className="truncate">
                    {playbackMode === 'drama'
                      ? `🎭 ${currentItem?.roleLabel || 'AI 多角色剧'}`
                      : playbackMode === 'dual'
                        ? `🎙️ ${currentItem?.roleLabel || '旁白+对话'}`
                        : `第 ${activeQueueIndex + 1}/${queue.length || 0} 段`}
                  </span>
                  {lastCacheHit !== null && !useBrowserFallback && (
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                        lastCacheHit
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {lastCacheHit ? '秒播' : '新合成'}
                    </span>
                  )}
                </div>
                <p className="truncate text-[11px] text-stone-500">
                  {currentItem?.text || '点击播放或点击任意段落开始听书'}
                </p>
              </div>
            </div>

            {/* Quick Mode Pill on Desktop + Expand Controls Toggle */}
            <div className="flex shrink-0 items-center gap-1.5">
              <div className="hidden items-center rounded-lg bg-stone-100 p-0.5 text-[11px] md:flex">
                {(
                  [
                    { id: 'single', label: '单人' },
                    { id: 'dual', label: '旁白+对话' },
                    { id: 'drama', label: 'AI多角色' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => void switchMode(m.id)}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      playbackMode === m.id
                        ? 'bg-white text-amber-800 shadow-xs'
                        : 'text-stone-500 hover:text-stone-800'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <button
                onClick={() => setPlayerExpanded((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                  playerExpanded
                    ? 'border-amber-600 bg-amber-50 text-amber-800'
                    : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
                }`}
              >
                <Headphones className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">音色与设置</span>
                {playerExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronUp className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Expandable Full Controls Sheet (Clean on both Mobile & Desktop!) */}
          {playerExpanded && (
            <div className="mt-3 space-y-3 border-t border-stone-200 pt-3 text-xs">
              {/* Mode Switcher (especially handy on mobile) */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-1 text-stone-500">
                  <Users className="h-3.5 w-3.5" />
                  演播模式
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'single', label: '单人朗读' },
                      { id: 'dual', label: '旁白+对话（双音色）' },
                      { id: 'drama', label: 'AI 多角色广播剧' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      onClick={() => void switchMode(m.id)}
                      className={`rounded-full px-3 py-1 font-medium transition ${
                        playbackMode === m.id
                          ? 'bg-amber-700 text-white'
                          : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Voices + Mood + Speed + Sleep */}
              <div className="flex flex-wrap items-center gap-2">
                {playbackMode !== 'drama' && (
                  <div className="flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5">
                    <Volume2 className="h-3.5 w-3.5 text-amber-700" />
                    <span className="text-stone-400">
                      {playbackMode === 'dual' ? '旁白:' : '音色:'}
                    </span>
                    <select
                      value={selectedVoiceId}
                      onChange={(e) => {
                        const nextId = Number(e.target.value);
                        setSelectedVoiceId(nextId);
                        stopPlayback();
                      }}
                      className="max-w-[140px] bg-transparent font-medium text-stone-800 outline-none"
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {playbackMode === 'dual' && (
                  <div className="flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5">
                    <span className="text-stone-400">对话:</span>
                    <select
                      value={dialogueVoiceId}
                      onChange={(e) => {
                        setDialogueVoiceId(Number(e.target.value));
                        stopPlayback();
                      }}
                      className="max-w-[140px] bg-transparent font-medium text-stone-800 outline-none"
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {playbackMode === 'single' && (
                  <select
                    value={moodPrompt}
                    onChange={(e) => {
                      setMoodPrompt(e.target.value);
                      stopPlayback();
                    }}
                    className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-stone-700 outline-none"
                    title="临时语气风格"
                  >
                    {MOOD_PRESETS.map((m) => (
                      <option key={m.label} value={m.prompt}>
                        语气：{m.label}
                      </option>
                    ))}
                  </select>
                )}

                <select
                  value={playbackRate}
                  onChange={(e) => setPlaybackRate(Number(e.target.value))}
                  className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 font-medium text-stone-700 outline-none"
                >
                  {[0.75, 1.0, 1.25, 1.5, 1.75, 2.0].map((r) => (
                    <option key={r} value={r}>
                      语速 {r}x
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5">
                  <Clock className="h-3.5 w-3.5 text-stone-500" />
                  <select
                    value={sleepMinutes}
                    onChange={(e) => setSleepMinutes(Number(e.target.value))}
                    className="bg-transparent text-stone-700 outline-none"
                  >
                    <option value={0}>不定时</option>
                    <option value={-1}>播完本章</option>
                    <option value={15}>15 分钟</option>
                    <option value={30}>30 分钟</option>
                    <option value={60}>60 分钟</option>
                  </select>
                </div>

                <button
                  onClick={() => {
                    stopPlayback();
                    setUseBrowserFallback((v) => !v);
                  }}
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                    useBrowserFallback
                      ? 'border-stone-800 bg-stone-800 text-white'
                      : 'border-stone-200 text-stone-500 hover:bg-stone-100'
                  }`}
                >
                  {useBrowserFallback ? '切回小米 TTS' : '浏览器临时试听'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Chapter TOC Drawer */}
      {tocOpen && (
        <div className="fixed inset-0 z-50 flex bg-black/40 backdrop-blur-[2px]">
          <div className="flex h-full w-full max-w-sm flex-col bg-white text-stone-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
              <div>
                <h3 className="text-sm font-bold">{book.title} · 目录</h3>
                <p className="text-xs text-stone-500">共 {chapters.length} 章</p>
              </div>
              <button
                onClick={() => setTocOpen(false)}
                className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              {chapters.map((ch) => {
                const isCur = ch.id === chapterData?.chapter.id;
                return (
                  <button
                    key={ch.id}
                    onClick={() => {
                      setTocOpen(false);
                      void loadChapter(ch.id);
                    }}
                    className={`mb-1 flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-sm transition ${
                      isCur
                        ? 'bg-amber-50 font-semibold text-amber-800 ring-1 ring-amber-200'
                        : 'text-stone-700 hover:bg-stone-100'
                    }`}
                  >
                    <span className="truncate">{ch.title}</span>
                    <span className="ml-2 flex shrink-0 items-center gap-1.5 text-[11px] text-stone-400">
                      {ch.has_ai_script ? <span title="已有AI多角色剧本">🎭</span> : null}
                      {(ch.cached_segments || 0) > 0 ? (
                        <span
                          className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700"
                          title={`本章已缓存 ${ch.cached_segments} 段有声音频`}
                        >
                          ⚡已缓存
                        </span>
                      ) : (
                        <span>{ch.word_count}字</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex-1" onClick={() => setTocOpen(false)} />
        </div>
      )}

      {/* AI Companion Studio Drawer */}
      {chapterData && (
        <AiCompanionDrawer
          open={aiOpen}
          onClose={() => setAiOpen(false)}
          bookId={book.id}
          chapterId={chapterData.chapter.id}
          currentChapterIndex={chapterData.chapter.chapter_index}
          chapters={chapters}
          bookTitle={book.title}
          chapterTitle={chapterData.chapter.title}
          mindmapJson={chapterData.chapter.ai_mindmap_json}
          scriptJson={chapterData.chapter.ai_script_json}
          scenePrompt={chapterData.chapter.ai_scene_prompt}
          sceneSvg={chapterData.chapter.ai_scene_svg}
          sceneImageUrl={chapterData.chapter.ai_scene_image_url}
          onAiDataUpdated={(patch) => {
            setChapterData((prev) =>
              prev ? { ...prev, chapter: { ...prev.chapter, ...patch } } : prev
            );
          }}
          onChaptersRefresh={() => {
            publicApi
              .getBookDetail(book.id)
              .then((res) => setChapters(res.chapters))
              .catch(() => {});
          }}
          onPlayDramaMode={handlePlayDramaFromDrawer}
        />
      )}
    </div>
  );
}
