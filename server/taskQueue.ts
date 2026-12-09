import { db, getSetting } from './db.ts';
import { getOrSynthesizeSegment } from './mimoTts.ts';
import { splitChapterIntoSegments } from './txtParser.ts';

interface TaskControl {
  paused: boolean;
  cancelled: boolean;
}

const activeControls = new Map<number, TaskControl>();

// Rolling 3-chapter lookahead prefetcher (deduplicated per book+voice)
const activePrefetchTokens = new Map<string, number>();

export function scheduleRollingPrefetch(
  bookId: number,
  currentChapterId: number,
  voiceId: number,
  lookaheadChapters = 3
): { chapters: Array<{ id: number; title: string }>; totalSegments: number } {
  const apiKey = getSetting('mimo_api_key').trim();
  if (!apiKey) {
    return { chapters: [], totalSegments: 0 };
  }

  const curCh = db
    .prepare('SELECT chapter_index FROM chapters WHERE id = ? AND book_id = ?')
    .get(currentChapterId, bookId) as { chapter_index: number } | undefined;

  if (!curCh) {
    return { chapters: [], totalSegments: 0 };
  }

  // Only current chapter + next N chapters (default: 3 chapters ahead!)
  const limit = Math.max(1, Math.min(5, lookaheadChapters)) + 1;
  const targetChapters = db
    .prepare(
      `SELECT id, title, content FROM chapters
       WHERE book_id = ? AND chapter_index >= ?
       ORDER BY chapter_index ASC
       LIMIT ?`
    )
    .all(bookId, curCh.chapter_index, limit) as Array<{
    id: number;
    title: string;
    content: string;
  }>;

  const workItems: Array<{ chapterId: number; segIndex: number }> = [];
  for (const ch of targetChapters) {
    const segs = splitChapterIntoSegments(ch.content);
    for (const seg of segs) {
      workItems.push({ chapterId: ch.id, segIndex: seg.segIndex });
    }
  }

  const key = `${bookId}:${voiceId}`;
  const runToken = (activePrefetchTokens.get(key) || 0) + 1;
  activePrefetchTokens.set(key, runToken);

  // Run gently in background (1 worker so it never fights the active player!)
  void (async () => {
    for (const item of workItems) {
      if (activePrefetchTokens.get(key) !== runToken) return;
      try {
        await getOrSynthesizeSegment(item.chapterId, item.segIndex, voiceId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.startsWith('NO_API_KEY:')) return;
      }
    }
  })();

  return {
    chapters: targetChapters.map((c) => ({ id: c.id, title: c.title })),
    totalSegments: workItems.length,
  };
}

export function createBatchTtsTask(
  bookId: number,
  voiceId: number,
  startChapterIndex = 1,
  chapterLimit = 3
): number {
  let chapters: Array<{ id: number; content: string }>;
  if (chapterLimit > 0) {
    chapters = db
      .prepare(
        'SELECT id, content FROM chapters WHERE book_id = ? AND chapter_index >= ? ORDER BY chapter_index ASC LIMIT ?'
      )
      .all(bookId, Math.max(1, startChapterIndex), chapterLimit) as Array<{
      id: number;
      content: string;
    }>;
  } else {
    chapters = db
      .prepare('SELECT id, content FROM chapters WHERE book_id = ? ORDER BY chapter_index ASC')
      .all(bookId) as Array<{ id: number; content: string }>;
  }

  if (chapters.length === 0) {
    throw new Error('指定范围内没有可合成的章节');
  }

  const chapterIds = chapters.map((c) => c.id);
  let totalSegments = 0;
  for (const ch of chapters) {
    totalSegments += splitChapterIntoSegments(ch.content).length;
  }

  const res = db
    .prepare(
      `INSERT INTO tts_tasks (book_id, voice_id, status, total_segments)
       VALUES (?, ?, 'queued', ?)`
    )
    .run(bookId, voiceId, totalSegments);

  const taskId = Number(res.lastInsertRowid);
  void runBatchTask(taskId, chapterIds, voiceId);
  return taskId;
}

export function controlBatchTask(taskId: number, action: 'pause' | 'resume' | 'cancel'): void {
  const ctrl = activeControls.get(taskId);
  if (action === 'cancel') {
    if (ctrl) ctrl.cancelled = true;
    db.prepare(
      "UPDATE tts_tasks SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ?"
    ).run(taskId);
    return;
  }
  if (action === 'pause') {
    if (ctrl) ctrl.paused = true;
    db.prepare(
      "UPDATE tts_tasks SET status = 'paused', updated_at = CURRENT_TIMESTAMP WHERE id = ?"
    ).run(taskId);
    return;
  }
  if (action === 'resume') {
    if (ctrl) {
      ctrl.paused = false;
      db.prepare(
        "UPDATE tts_tasks SET status = 'running', updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).run(taskId);
    } else {
      const row = db
        .prepare('SELECT book_id, voice_id FROM tts_tasks WHERE id = ?')
        .get(taskId) as { book_id: number; voice_id: number } | undefined;
      if (row) {
        const chs = db
          .prepare('SELECT id FROM chapters WHERE book_id = ? ORDER BY chapter_index ASC LIMIT 3')
          .all(row.book_id) as Array<{ id: number }>;
        void runBatchTask(
          taskId,
          chs.map((c) => c.id),
          row.voice_id
        );
      }
    }
  }
}

async function runBatchTask(taskId: number, chapterIds: number[], voiceId: number): Promise<void> {
  const control: TaskControl = { paused: false, cancelled: false };
  activeControls.set(taskId, control);

  db.prepare(
    "UPDATE tts_tasks SET status = 'running', completed_segments = 0, cached_segments = 0, failed_segments = 0, last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?"
  ).run(taskId);

  const workItems: Array<{ chapterId: number; segIndex: number }> = [];
  for (const chId of chapterIds) {
    const ch = db.prepare('SELECT id, content FROM chapters WHERE id = ?').get(chId) as
      | { id: number; content: string }
      | undefined;
    if (!ch) continue;
    const segs = splitChapterIntoSegments(ch.content);
    for (const seg of segs) {
      workItems.push({ chapterId: ch.id, segIndex: seg.segIndex });
    }
  }

  const concurrency = Math.max(1, Math.min(5, Number(getSetting('max_concurrency', '2')) || 2));
  let cursor = 0;
  let completed = 0;
  let cachedCount = 0;
  let failed = 0;
  let lastError = '';

  const worker = async () => {
    while (true) {
      if (control.cancelled) return;
      while (control.paused && !control.cancelled) {
        await new Promise((r) => setTimeout(r, 400));
      }
      if (control.cancelled) return;

      const idx = cursor++;
      if (idx >= workItems.length) return;

      const item = workItems[idx];
      try {
        const result = await getOrSynthesizeSegment(item.chapterId, item.segIndex, voiceId);
        completed++;
        if (result.cached) cachedCount++;
      } catch (err) {
        failed++;
        lastError = err instanceof Error ? err.message : String(err);
        if (lastError.startsWith('NO_API_KEY:')) {
          control.cancelled = true;
          db.prepare(
            "UPDATE tts_tasks SET status = 'failed', failed_segments = ?, last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
          ).run(failed, lastError.replace('NO_API_KEY:', ''), taskId);
          return;
        }
      }

      db.prepare(
        `UPDATE tts_tasks
         SET completed_segments = ?, cached_segments = ?, failed_segments = ?, last_error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(completed, cachedCount, failed, lastError, taskId);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  activeControls.delete(taskId);

  const currentStatus = (
    db.prepare('SELECT status FROM tts_tasks WHERE id = ?').get(taskId) as
      | { status: string }
      | undefined
  )?.status;

  if (!control.cancelled && currentStatus !== 'failed') {
    const finalStatus = failed > 0 && completed === 0 ? 'failed' : 'completed';
    db.prepare(
      'UPDATE tts_tasks SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(finalStatus, taskId);
  }
}
