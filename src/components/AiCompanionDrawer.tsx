import { useEffect, useMemo, useState } from 'react';
import {
  Sparkles,
  X,
  Network,
  Users,
  Image as ImageIcon,
  Loader2,
  Play,
  Wand2,
  Copy,
  Check,
  SlidersHorizontal,
  Minus,
  Plus,
} from 'lucide-react';
import { publicApi } from '../api';
import type { ChapterSummary, DramaScriptLine } from '../types';

interface MindMapData {
  root: string;
  summary?: string;
  rangeLabel?: string;
  startChapterIndex?: number;
  endChapterIndex?: number;
  chapterCount?: number;
  branches: Array<{
    title: string;
    color: string;
    nodes: string[];
  }>;
}

interface MajorGroup {
  label: string;
  startIndex: number;
  endIndex: number;
  count: number;
}

interface Props {
  open: boolean;
  onClose: () => void;
  bookId: number;
  chapterId: number;
  currentChapterIndex: number;
  chapters: ChapterSummary[];
  bookTitle: string;
  chapterTitle: string;
  mindmapJson?: string;
  scriptJson?: string;
  scenePrompt?: string;
  sceneSvg?: string;
  sceneImageUrl?: string;
  onAiDataUpdated: (patch: {
    ai_mindmap_json?: string;
    ai_script_json?: string;
    ai_scene_prompt?: string;
    ai_scene_svg?: string;
    ai_scene_image_url?: string;
  }) => void;
  onChaptersRefresh?: () => void;
  onPlayDramaMode: (lines: DramaScriptLine[]) => void;
}

const BRANCH_COLORS: Record<string, string> = {
  amber: 'bg-amber-600',
  indigo: 'bg-indigo-600',
  emerald: 'bg-emerald-600',
  rose: 'bg-rose-600',
};

/**
 * Extract major chapter / volume prefix when titles follow patterns like
 * "第一章 第一节 ...", "第一卷 第一章 ...", "卷一 xxx", etc.
 */
function extractMajorKey(title: string): string | null {
  const t = title.trim();
  // Pattern 1: "第X章 第Y节" -> group by "第X章"
  const chSec = t.match(/^(第[一二三四五六七八九十百千万零两\d]+章)\s*(?:第[一二三四五六七八九十百千万零两\d]+[节回幕]|[\(（]\d+[\)）]|\d+)/);
  if (chSec) return chSec[1];
  // Pattern 2: "第X卷 第Y章" -> group by "第X卷"
  const volCh = t.match(/^(第[一二三四五六七八九十百千万零两\d]+[卷部篇])/);
  if (volCh) return volCh[1];
  // Pattern 3: "第X章" repeated across contiguous split parts (e.g. "第一章 上 / 第一章 下")
  const chOnly = t.match(/^(第[一二三四五六七八九十百千万零两\d]+章)/);
  if (chOnly) return chOnly[1];
  return null;
}

function detectMajorGroups(chapters: ChapterSummary[]): MajorGroup[] {
  const groups: MajorGroup[] = [];
  for (const ch of chapters) {
    const key = extractMajorKey(ch.title);
    if (!key) continue;
    const prev = groups[groups.length - 1];
    if (prev && prev.label === key) {
      prev.endIndex = ch.chapter_index;
      prev.count += 1;
    } else {
      groups.push({
        label: key,
        startIndex: ch.chapter_index,
        endIndex: ch.chapter_index,
        count: 1,
      });
    }
  }
  // Only treat as true multi-section major chapters if at least one group spans > 1 section
  const hasMultiSection = groups.some((g) => g.count > 1);
  return hasMultiSection ? groups : [];
}

export function AiCompanionDrawer({
  open,
  onClose,
  bookId,
  chapterId,
  currentChapterIndex,
  chapters,
  bookTitle,
  chapterTitle,
  mindmapJson,
  scriptJson,
  scenePrompt,
  sceneSvg,
  sceneImageUrl,
  onAiDataUpdated,
  onChaptersRefresh,
  onPlayDramaMode,
}: Props) {
  const [tab, setTab] = useState<'mindmap' | 'script' | 'scene'>('mindmap');
  const [loadingTask, setLoadingTask] = useState<string>('');
  const [progressText, setProgressText] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState('');
  const [copied, setCopied] = useState(false);

  const sortedChapters = useMemo(
    () => [...chapters].sort((a, b) => a.chapter_index - b.chapter_index),
    [chapters]
  );

  const minIdx = sortedChapters[0]?.chapter_index ?? currentChapterIndex ?? 1;
  const maxIdx =
    sortedChapters[sortedChapters.length - 1]?.chapter_index ?? currentChapterIndex ?? 1;

  // Default to 3 consecutive sections starting at current chapter
  const [startIdx, setStartIdx] = useState<number>(currentChapterIndex || 1);
  const [endIdx, setEndIdx] = useState<number>(Math.min(maxIdx, (currentChapterIndex || 1) + 2));

  useEffect(() => {
    if (!open) return;
    const cur = currentChapterIndex || minIdx;
    setStartIdx(cur);
    setEndIdx(Math.min(maxIdx, cur + 2));
    setErrorMsg('');
    setProgressText('');
  }, [open, currentChapterIndex, minIdx, maxIdx]);

  const majorGroups = useMemo(() => detectMajorGroups(sortedChapters), [sortedChapters]);

  const selectedChapters = useMemo(
    () => sortedChapters.filter((c) => c.chapter_index >= startIdx && c.chapter_index <= endIdx),
    [sortedChapters, startIdx, endIdx]
  );

  const selectedWordCount = useMemo(
    () => selectedChapters.reduce((sum, c) => sum + (c.word_count || 0), 0),
    [selectedChapters]
  );

  const selectedCount = selectedChapters.length;

  const selectSectionCount = (count: number) => {
    const base = Math.max(minIdx, Math.min(maxIdx, startIdx));
    const targetEnd = Math.min(maxIdx, base + Math.max(1, count) - 1);
    setStartIdx(base);
    setEndIdx(targetEnd);
  };

  const selectMajorChapters = (majorCount: number) => {
    if (majorGroups.length > 0) {
      let gIdx = majorGroups.findIndex(
        (g) => startIdx >= g.startIndex && startIdx <= g.endIndex
      );
      if (gIdx === -1) {
        gIdx = majorGroups.findIndex((g) => g.startIndex >= startIdx);
      }
      if (gIdx === -1) gIdx = 0;
      const firstGroup = majorGroups[gIdx];
      const lastGroup = majorGroups[Math.min(majorGroups.length - 1, gIdx + majorCount - 1)];
      setStartIdx(firstGroup.startIndex);
      setEndIdx(lastGroup.endIndex);
      return;
    }
    // Fallback when book has flat chapters without sub-sections: 1 major arc = 5 chapters
    const fallbackPerMajor = 5;
    selectSectionCount(majorCount * fallbackPerMajor);
  };

  if (!open) return null;

  let mindmap: MindMapData | null = null;
  let script: DramaScriptLine[] = [];
  try {
    if (mindmapJson) mindmap = JSON.parse(mindmapJson) as MindMapData;
  } catch {
    mindmap = null;
  }
  try {
    if (scriptJson) script = JSON.parse(scriptJson) as DramaScriptLine[];
  } catch {
    script = [];
  }

  const handleGenerateMindmap = async () => {
    setLoadingTask('mindmap');
    setErrorMsg('');
    setProgressText(`正在分析第 ${startIdx} ~ ${endIdx} 节（共 ${selectedCount} 节）...`);
    try {
      const res = await publicApi.generateMindmap(bookId, {
        startChapterIndex: startIdx,
        endChapterIndex: endIdx,
      });
      onAiDataUpdated({ ai_mindmap_json: res.mindmapJson });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成思维导图失败');
    } finally {
      setLoadingTask('');
      setProgressText('');
    }
  };

  const handleGenerateScript = async () => {
    if (selectedChapters.length === 0) {
      setErrorMsg('请先选择有效的章节范围');
      return;
    }
    if (selectedChapters.length > 12) {
      const ok = window.confirm(
        `当前选中了 ${selectedChapters.length} 节，多角色剧本会逐节调用 AI 拆解台词与角色音色，耗时和 Token 较多。是否继续？建议单次选 1~5 节。`
      );
      if (!ok) return;
    }
    setLoadingTask('script');
    setErrorMsg('');
    try {
      let currentChapterScriptJson: string | null = null;
      for (let i = 0; i < selectedChapters.length; i++) {
        const ch = selectedChapters[i];
        setProgressText(`正在逐节拆解剧本 (${i + 1}/${selectedChapters.length})：${ch.title}`);
        const res = await publicApi.generateScript(ch.id);
        if (ch.id === chapterId) {
          currentChapterScriptJson = res.scriptJson;
          onAiDataUpdated({ ai_script_json: res.scriptJson });
        }
      }
      if (!currentChapterScriptJson && selectedChapters.length > 0) {
        setProgressText(`已完成所选 ${selectedChapters.length} 节剧本拆解，切换到对应章节即可播放广播剧`);
      }
      onChaptersRefresh?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '多角色剧本分析失败');
    } finally {
      setLoadingTask('');
      setTimeout(() => setProgressText(''), 2600);
    }
  };

  const handleGenerateScene = async () => {
    setLoadingTask('scene');
    setErrorMsg('');
    setProgressText(`正在提炼第 ${startIdx} ~ ${endIdx} 节名场面并绘制配图...`);
    try {
      const res = await publicApi.generateScene(chapterId, {
        startChapterIndex: startIdx,
        endChapterIndex: endIdx,
      });
      onAiDataUpdated({
        ai_scene_prompt: res.scenePrompt,
        ai_scene_svg: res.sceneSvg,
        ai_scene_image_url: res.sceneImageUrl,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成章节配图失败');
    } finally {
      setLoadingTask('');
      setProgressText('');
    }
  };

  const tokenTip =
    selectedWordCount <= 12000
      ? { text: '全量精读', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' }
      : selectedWordCount <= 40000
        ? { text: '智能抽样省 Token', cls: 'bg-amber-50 text-amber-800 ring-amber-200' }
        : { text: '范围偏大，建议分批', cls: 'bg-rose-50 text-rose-700 ring-rose-200' };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[2px]">
      <div className="flex-1" onClick={onClose} />
      <div className="flex h-full w-full max-w-lg flex-col bg-white text-stone-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-amber-600" />
            <div>
              <h3 className="text-sm font-bold">AI 伴读工作室（小米 MiMo 驱动）</h3>
              <p className="text-xs text-stone-500">
                《{bookTitle}》 · 当前：{chapterTitle}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-stone-200 px-4 pt-1">
          {[
            { id: 'mindmap', label: '剧情思维导图', icon: Network },
            { id: 'script', label: 'AI 多角色剧本', icon: Users },
            { id: 'scene', label: 'AI 章节配图', icon: ImageIcon },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setTab(item.id as typeof tab);
                  setErrorMsg('');
                }}
                className={`flex flex-1 items-center justify-center gap-1.5 border-b-2 py-2.5 text-xs font-medium transition ${
                  active
                    ? 'border-amber-600 text-amber-700'
                    : 'border-transparent text-stone-500 hover:text-stone-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Unified Chapter/Section Range Selector */}
        {sortedChapters.length > 0 && (
          <div className="border-b border-stone-200 bg-stone-50/90 px-4 py-3 text-xs">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-stone-800">
                <SlidersHorizontal className="h-3.5 w-3.5 text-amber-700" />
                自定义分析范围（默认连续 3 小节）
              </span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${tokenTip.cls}`}>
                {tokenTip.text}
              </span>
            </div>

            {/* Quick Presets: Sections + Major Chapters */}
            <div className="mb-2.5 flex flex-wrap gap-1.5">
              {[
                { label: '当前1节', fn: () => { setStartIdx(currentChapterIndex); setEndIdx(currentChapterIndex); }, active: startIdx === currentChapterIndex && endIdx === currentChapterIndex },
                { label: '连续3节(默认)', fn: () => { setStartIdx(currentChapterIndex); setEndIdx(Math.min(maxIdx, currentChapterIndex + 2)); }, active: startIdx === currentChapterIndex && endIdx === Math.min(maxIdx, currentChapterIndex + 2) && selectedCount >= 2 },
                { label: '连续5节', fn: () => { setStartIdx(currentChapterIndex); setEndIdx(Math.min(maxIdx, currentChapterIndex + 4)); }, active: startIdx === currentChapterIndex && endIdx === Math.min(maxIdx, currentChapterIndex + 4) && selectedCount >= 4 },
                { label: majorGroups.length > 0 ? '1大章' : '1大段(5节)', fn: () => selectMajorChapters(1), active: false },
                { label: majorGroups.length > 0 ? '2大章' : '2大段(10节)', fn: () => selectMajorChapters(2), active: false },
                { label: majorGroups.length > 0 ? '3大章' : '3大段(15节)', fn: () => selectMajorChapters(3), active: false },
              ].map((btn) => (
                <button
                  key={btn.label}
                  type="button"
                  onClick={btn.fn}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    btn.active
                      ? 'bg-amber-700 text-white shadow-xs'
                      : 'border border-stone-200 bg-white text-stone-700 hover:border-amber-400 hover:text-amber-800'
                  }`}
                >
                  {btn.label}
                </button>
              ))}
            </div>

            {/* Fine-grained Start / End Dropdowns + Section Count Stepper */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex items-center gap-1.5">
                <span className="shrink-0 text-[11px] text-stone-500">起始</span>
                <select
                  value={startIdx}
                  onChange={(e) => {
                    const nextStart = Number(e.target.value);
                    setStartIdx(nextStart);
                    if (endIdx < nextStart) setEndIdx(nextStart);
                  }}
                  className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] text-stone-800 outline-none focus:border-amber-600"
                >
                  {sortedChapters.map((c) => (
                    <option key={c.id} value={c.chapter_index}>
                      #{c.chapter_index} {c.title} ({c.word_count}字)
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-1.5">
                <span className="shrink-0 text-[11px] text-stone-500">结束</span>
                <select
                  value={endIdx}
                  onChange={(e) => {
                    const nextEnd = Number(e.target.value);
                    setEndIdx(nextEnd);
                    if (startIdx > nextEnd) setStartIdx(nextEnd);
                  }}
                  className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] text-stone-800 outline-none focus:border-amber-600"
                >
                  {sortedChapters.map((c) => (
                    <option
                      key={c.id}
                      value={c.chapter_index}
                      disabled={c.chapter_index < startIdx}
                    >
                      #{c.chapter_index} {c.title} ({c.word_count}字)
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Summary Row + Stepper */}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-600">
              <span>
                已选：<strong>第 {startIdx} 节 ~ 第 {endIdx} 节</strong>（共{' '}
                <strong className="text-amber-800">{selectedCount}</strong> 节 · 约{' '}
                <strong>{selectedWordCount.toLocaleString()}</strong> 字）
              </span>
              <div className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-1 py-0.5">
                <button
                  type="button"
                  onClick={() => selectSectionCount(Math.max(1, selectedCount - 1))}
                  disabled={selectedCount <= 1}
                  className="rounded p-0.5 text-stone-600 hover:bg-stone-100 disabled:opacity-35"
                  title="减少 1 节"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="px-1.5 font-semibold text-stone-800">{selectedCount} 节</span>
                <button
                  type="button"
                  onClick={() => selectSectionCount(Math.min(30, selectedCount + 1))}
                  disabled={endIdx >= maxIdx}
                  className="rounded p-0.5 text-stone-600 hover:bg-stone-100 disabled:opacity-35"
                  title="增加 1 节"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        )}

        {progressText && (
          <div className="mx-5 mt-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
            {loadingTask && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-700" />}
            <span>{progressText}</span>
          </div>
        )}

        {errorMsg && (
          <div className="mx-5 mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
            {errorMsg}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5">
          {/* TAB 1: MINDMAP */}
          {tab === 'mindmap' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-stone-500">
                  按上方所选范围提炼人物关系、核心转折与伏笔脑图
                </span>
                <button
                  onClick={handleGenerateMindmap}
                  disabled={loadingTask === 'mindmap'}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-amber-800 disabled:opacity-50"
                >
                  {loadingTask === 'mindmap' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" />
                  )}
                  生成这 {selectedCount} 节导图
                </button>
              </div>

              {mindmap ? (
                <>
                  <div className="rounded-xl bg-amber-50 px-4 py-3 text-center ring-1 ring-amber-200">
                    {mindmap.rangeLabel && (
                      <div className="mb-1 inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-medium text-amber-800">
                        分析范围：{mindmap.rangeLabel}
                      </div>
                    )}
                    <div className="font-bold text-amber-950">{mindmap.root}</div>
                    {mindmap.summary && (
                      <p className="mt-1 text-xs leading-relaxed text-amber-900/80">
                        {mindmap.summary}
                      </p>
                    )}
                  </div>
                  <div className="space-y-3 border-l-2 border-stone-200 pl-4">
                    {mindmap.branches.map((branch, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5"
                      >
                        <div className="mb-2 flex items-center gap-2 text-xs font-bold text-stone-800">
                          <span
                            className={`h-2.5 w-2.5 rounded-full ${
                              BRANCH_COLORS[branch.color] || 'bg-amber-600'
                            }`}
                          />
                          {branch.title}
                        </div>
                        <ul className="space-y-1.5 text-xs leading-relaxed text-stone-700">
                          {branch.nodes.map((node, nIdx) => (
                            <li
                              key={nIdx}
                              className="rounded-lg bg-white px-3 py-2 shadow-xs ring-1 ring-stone-100"
                            >
                              {node}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="rounded-2xl border border-dashed border-stone-300 px-6 py-12 text-center">
                  <Network className="mx-auto mb-2 h-8 w-8 text-stone-300" />
                  <p className="text-xs text-stone-500">
                    先在上方确认想分析的章节范围（默认连续 3 节，可自由选几大章/几小节），再点击「生成这 {selectedCount} 节导图」。
                  </p>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: MULTI-ROLE DRAMA SCRIPT */}
          {tab === 'script' && (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-950">
                <span>
                  将对所选 <strong>{selectedCount}</strong> 节逐节拆出旁白与角色对话，可直接广播剧朗读！
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleGenerateScript}
                    disabled={loadingTask === 'script'}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-700 px-3 py-1.5 font-medium text-white hover:bg-indigo-800 disabled:opacity-50"
                  >
                    {loadingTask === 'script' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="h-3.5 w-3.5" />
                    )}
                    {selectedCount > 1 ? `AI 拆解这 ${selectedCount} 节剧本` : 'AI 拆分本章剧本'}
                  </button>
                  {script.length > 0 && (
                    <button
                      onClick={() => {
                        onPlayDramaMode(script);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-700 px-3 py-1.5 font-medium text-white hover:bg-amber-800"
                    >
                      <Play className="h-3.5 w-3.5" />
                      播广播剧
                    </button>
                  )}
                </div>
              </div>

              {script.length > 0 ? (
                <div className="space-y-2.5">
                  {script.map((item, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-stone-200 bg-white p-3.5 shadow-xs"
                    >
                      <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span
                          className={`rounded-md px-2 py-0.5 font-semibold text-white ${
                            item.role === '旁白' ? 'bg-stone-800' : 'bg-amber-700'
                          }`}
                        >
                          {item.role}
                        </span>
                        <span className="rounded-md bg-amber-50 px-2 py-0.5 text-amber-800 ring-1 ring-amber-200/70">
                          {item.voiceHint}
                        </span>
                        <span className="text-stone-400">语气：{item.emotion}</span>
                      </div>
                      <p className="text-xs leading-relaxed text-stone-700">{item.line}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-stone-300 px-6 py-12 text-center">
                  <Users className="mx-auto mb-2 h-8 w-8 text-stone-300" />
                  <p className="text-xs text-stone-500">
                    选好上方章节范围后点击「AI 拆解这 {selectedCount} 节剧本」，系统会逐节拆分旁白与角色对话并自动分配音色。
                  </p>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: CHAPTER SCENE ILLUSTRATION */}
          {tab === 'scene' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-stone-500">
                  综合所选 {selectedCount} 节剧情捕捉名场面并绘制定制意境插画
                </span>
                <button
                  onClick={handleGenerateScene}
                  disabled={loadingTask === 'scene'}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-amber-800 disabled:opacity-50"
                >
                  {loadingTask === 'scene' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" />
                  )}
                  绘制这 {selectedCount} 节配图
                </button>
              </div>

              {sceneImageUrl ? (
                <div className="overflow-hidden rounded-2xl border border-stone-200 bg-stone-950 shadow-sm">
                  <img
                    src={sceneImageUrl}
                    alt={chapterTitle}
                    className="mx-auto max-h-80 w-full object-contain"
                  />
                </div>
              ) : sceneSvg ? (
                <div
                  className="scene-svg-container overflow-hidden rounded-2xl border border-stone-200 bg-stone-950 shadow-md"
                  dangerouslySetInnerHTML={{ __html: sceneSvg }}
                />
              ) : (
                <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-amber-950 p-6 text-white shadow-inner">
                  <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] text-amber-200">
                    <ImageIcon className="h-3 w-3" />
                    先选好章节范围，再点击上方按钮绘制意境插画
                  </div>
                  <p className="text-xs leading-6 text-stone-300">
                    默认综合当前起连续 3 节剧情，避免单节内容过少导致画面单薄；若在后台配置了独立生图 API，还会自动生成高清位图插画。
                  </p>
                </div>
              )}

              {scenePrompt && (
                <div className="rounded-xl border border-stone-200 bg-stone-50 p-4">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-bold text-stone-700">画面描述词</span>
                    <button
                      onClick={() => {
                        void navigator.clipboard.writeText(scenePrompt);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-amber-700 hover:underline"
                    >
                      {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copied ? '已复制' : '复制提示词'}
                    </button>
                  </div>
                  <p className="novel-serif whitespace-pre-line text-xs leading-relaxed text-stone-600">
                    {scenePrompt}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
