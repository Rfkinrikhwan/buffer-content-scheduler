<script lang="ts">
  import { goto } from '$app/navigation';
  import {
    scheduledPostsStore,
    deleteScheduledPost,
    syncScheduledPosts,
    formatScheduleLabel,
    failedScheduledCount,
    previewContentCalendarImport,
    importContentCalendarRows,
    generateContentImage,
  } from '$lib/data/scheduled-posts';
  import type { ScheduledPost, ScheduledPostStatus } from '$lib/types';
  import type { CalendarImportRow } from '$lib/utils/content-calendar-import';
  import { toast } from '$lib/stores/toast';
  import { toDateKey, toLocalTimeKey } from '$lib/utils/format';
  import { browser } from '$app/environment';
  import {
    Plus,
    Search,
    CalendarDays,
    LayoutGrid,
    List,
    ChevronLeft,
    ChevronRight,
    Pencil,
    Trash2,
    AlertTriangle,
    RefreshCw,
    Send,
    X,
    FileSpreadsheet,
    Sparkles,
  } from '@lucide/svelte';

  let searchQuery = $state('');
  let filterStatus = $state('all');
  // 'calendar' fits the date-driven workflow (spot empty/clashing dates at a
  // glance); 'list' keeps dense search/detail. Kanban was deliberately not
  // chosen: statuses are system-driven, drag-drop would invite illegal moves.
  let view = $state<'calendar' | 'list'>('calendar');

  $effect(() => {
    if (!browser) return;
    try {
      const saved = localStorage.getItem('content_scheduler_view');
      if (saved === 'list' || saved === 'calendar') view = saved;
    } catch {
      /* ignore */
    }
  });

  function setView(v: 'calendar' | 'list') {
    view = v;
    try {
      localStorage.setItem('content_scheduler_view', v);
    } catch {
      /* ignore */
    }
  }

  // ── Calendar state ───────────────────────────────────────────────────────
  const todayKey = $derived(toDateKey(new Date()));
  let calYear = $state(new Date().getFullYear());
  let calMonth = $state(new Date().getMonth()); // 0-11
  const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

  const calTitle = $derived(
    new Date(calYear, calMonth, 1).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }),
  );

  function shiftMonth(dir: -1 | 1) {
    const d = new Date(calYear, calMonth + dir, 1);
    calYear = d.getFullYear();
    calMonth = d.getMonth();
  }

  function goToday() {
    const now = new Date();
    calYear = now.getFullYear();
    calMonth = now.getMonth();
  }

  /** Posts grouped by schedule date (respects search + status filter). */
  const postsByDate = $derived.by(() => {
    const map = new Map<string, ScheduledPost[]>();
    for (const p of filtered) {
      const key = toDateKey(p.scheduledAt);
      if (!key) continue;
      const list = map.get(key);
      if (list) list.push(p);
      else map.set(key, [p]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
    }
    return map;
  });

  interface CalCell {
    key: string; // yyyy-mm-dd
    day: number;
    inMonth: boolean;
    isToday: boolean;
  }

  const calCells = $derived.by((): CalCell[] => {
    // Monday-first grid (Indonesian convention).
    const offset = (new Date(calYear, calMonth, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const daysInPrev = new Date(calYear, calMonth, 0).getDate();
    const cells: CalCell[] = [];
    for (let i = offset - 1; i >= 0; i--) {
      const d = new Date(calYear, calMonth - 1, daysInPrev - i);
      const key = toDateKey(d);
      cells.push({ key, day: d.getDate(), inMonth: false, isToday: key === todayKey });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const key = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      cells.push({ key, day, inMonth: true, isToday: key === todayKey });
    }
    let next = 1;
    while (cells.length < 42) {
      const d = new Date(calYear, calMonth + 1, next);
      const key = toDateKey(d);
      cells.push({ key, day: next, inMonth: false, isToday: key === todayKey });
      next += 1;
    }
    return cells;
  });

  const monthStats = $derived.by(() => {
    const prefix = `${calYear}-${String(calMonth + 1).padStart(2, '0')}`;
    let total = 0;
    let failed = 0;
    for (const [key, list] of postsByDate) {
      if (!key.startsWith(prefix)) continue;
      total += list.length;
      failed += list.filter((p) => p.status === 'failed').length;
    }
    return { total, failed };
  });

  const statusDot: Record<ScheduledPostStatus, string> = {
    draft: 'bg-slate-400',
    queued: 'bg-amber-500',
    sent_to_buffer: 'bg-blue-500',
    published: 'bg-emerald-500',
    failed: 'bg-red-500',
  };

  /** Full-width tinted event pills so the month reads at a glance. */
  const statusPill: Record<ScheduledPostStatus, string> = {
    draft: 'bg-slate-100 text-slate-700 hover:bg-slate-200',
    queued: 'bg-amber-100 text-amber-900 hover:bg-amber-200/70',
    sent_to_buffer: 'bg-blue-100 text-blue-900 hover:bg-blue-200/70',
    published: 'bg-emerald-100 text-emerald-900 hover:bg-emerald-200/70',
    failed: 'bg-red-100 text-red-800 hover:bg-red-200/70',
  };

  const legendStatuses: ScheduledPostStatus[] = ['draft', 'queued', 'sent_to_buffer', 'published', 'failed'];
  let syncing = $state(false);
  let deleting = $state<ScheduledPost | null>(null);
  let isDeleting = $state(false);

  let showImport = $state(false);
  let importPreview = $state<CalendarImportRow[]>([]);
  let importBusy = $state(false);
  let generatingId = $state<string | null>(null);

  const statusLabel: Record<ScheduledPostStatus, string> = {
    draft: 'Draft',
    queued: 'Antri',
    sent_to_buffer: 'Di Buffer',
    published: 'Terbit',
    failed: 'Gagal',
  };

  const statusClass: Record<ScheduledPostStatus, string> = {
    draft: 'bg-slate-100 text-slate-700',
    queued: 'bg-amber-100 text-amber-800',
    sent_to_buffer: 'bg-blue-100 text-blue-800',
    published: 'bg-emerald-100 text-emerald-800',
    failed: 'bg-red-100 text-red-800',
  };

  const failedCount = $derived(failedScheduledCount($scheduledPostsStore));

  const filtered = $derived(
    $scheduledPostsStore.filter((p) => {
      if (filterStatus !== 'all' && p.status !== filterStatus) return false;
      if (!searchQuery) return true;
      const q = searchQuery.toLowerCase();
      return (
        p.title.toLowerCase().includes(q) ||
        p.caption.toLowerCase().includes(q) ||
        (p.contentCode || '').toLowerCase().includes(q)
      );
    }),
  );

  async function runSync(postId?: string) {
    syncing = true;
    try {
      const result = await syncScheduledPosts(postId);
      toast.success(`Sync selesai: ${result.processed} post diproses.`);
    } catch (e: any) {
      toast.error(e.message || 'Gagal sync ke Buffer');
    } finally {
      syncing = false;
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    isDeleting = true;
    try {
      await deleteScheduledPost(deleting.id);
      toast.success('Jadwal konten dihapus.');
      deleting = null;
    } catch (e: any) {
      toast.error(e.message || 'Gagal menghapus');
    } finally {
      isDeleting = false;
    }
  }

  async function onPickExcel(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    importBusy = true;
    try {
      importPreview = await previewContentCalendarImport(file);
      showImport = true;
      toast.success(`${importPreview.length} baris siap diimpor.`);
    } catch (err: any) {
      toast.error(err.message || 'Gagal membaca Excel');
      importPreview = [];
    } finally {
      importBusy = false;
      input.value = '';
    }
  }

  async function confirmImport() {
    if (!importPreview.length) return;
    importBusy = true;
    try {
      const result = await importContentCalendarRows(importPreview);
      toast.success(
        `Import selesai: ${result.created} baru, ${result.updated} diupdate, ${result.skipped} dilewati.`,
      );
      showImport = false;
      importPreview = [];
    } catch (err: any) {
      toast.error(err.message || 'Import gagal');
    } finally {
      importBusy = false;
    }
  }

  async function runGenerate(post: ScheduledPost) {
    generatingId = post.id;
    try {
      const result = await generateContentImage(post.id);
      toast.success(
        result.slidesTotal > 1
          ? `Carousel AI (${result.slidesTotal} slide) siap untuk ${post.contentCode || post.title || 'post'}.`
          : `Gambar AI siap untuk ${post.contentCode || post.title || 'post'}.`,
      );
    } catch (err: any) {
      toast.error(err.message || 'Gagal generate gambar');
    } finally {
      generatingId = null;
    }
  }
</script>

<div class="space-y-6">
  <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
    <div>
      <h1 class="text-2xl font-bold text-on-background flex items-center gap-2">
        <CalendarDays class="w-7 h-7 text-primary" />
        Jadwal Konten
      </h1>
      <p class="text-sm text-on-surface-variant mt-1">
        Import kalender Excel → draft + caption, generate gambar AI, lalu sync ke Buffer.
      </p>
    </div>
    <div class="flex flex-wrap gap-2">
      <label class="inline-flex items-center gap-2 h-10 px-4 rounded-full border border-outline-variant/40 text-sm font-semibold cursor-pointer {importBusy ? 'opacity-50 pointer-events-none' : ''}">
        <FileSpreadsheet class="w-4 h-4" />
        {importBusy ? 'Memproses…' : 'Import Excel'}
        <input type="file" class="hidden" accept=".xlsx,.xls" onchange={onPickExcel} disabled={importBusy} />
      </label>
      <button
        type="button"
        class="inline-flex items-center gap-2 h-10 px-4 rounded-full border border-outline-variant/40 text-sm font-semibold disabled:opacity-50"
        disabled={syncing}
        onclick={() => runSync()}
      >
        <RefreshCw class="w-4 h-4 {syncing ? 'animate-spin' : ''}" />
        Sync ke Buffer
      </button>
      <button
        type="button"
        class="inline-flex items-center gap-2 h-10 px-4 rounded-full bg-primary text-on-primary text-sm font-semibold"
        onclick={() => goto('/content-scheduler/new')}
      >
        <Plus class="w-4 h-4" />
        Buat Jadwal
      </button>
    </div>
  </div>

  {#if failedCount > 0}
    <div class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 flex items-start gap-3">
      <AlertTriangle class="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
      <div class="text-sm text-red-900">
        <p class="font-semibold">{failedCount} jadwal gagal dikirim ke Buffer.</p>
        <p class="mt-0.5 opacity-90">Buka detailnya, perbaiki, set status Antri, lalu Sync ulang.</p>
      </div>
    </div>
  {/if}

  <div class="flex flex-col sm:flex-row gap-3">
    <div class="relative grow">
      <Search class="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
      <input
        class="w-full h-10 pl-9 pr-3 rounded-xl border border-outline-variant/30 bg-white text-sm"
        placeholder="Cari judul / caption / kode..."
        bind:value={searchQuery}
      />
    </div>
    <select class="h-10 px-3 rounded-xl border border-outline-variant/30 bg-white text-sm" bind:value={filterStatus}>
      <option value="all">Semua status</option>
      <option value="draft">Draft</option>
      <option value="queued">Antri</option>
      <option value="sent_to_buffer">Di Buffer</option>
      <option value="failed">Gagal</option>
      <option value="published">Terbit</option>
    </select>
    <div class="flex h-10 rounded-xl border border-outline-variant/30 bg-white p-1 gap-1 self-start" role="tablist" aria-label="Tampilan">
      <button
        type="button"
        role="tab"
        aria-selected={view === 'calendar'}
        title="Tampilan kalender"
        onclick={() => setView('calendar')}
        class="h-full px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors {view === 'calendar' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-surface-container-low'}"
      >
        <LayoutGrid size={15} /> Kalender
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={view === 'list'}
        title="Tampilan daftar"
        onclick={() => setView('list')}
        class="h-full px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors {view === 'list' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-surface-container-low'}"
      >
        <List size={15} /> Daftar
      </button>
    </div>
  </div>

  {#if view === 'calendar'}
    <!-- ── Calendar view ── -->
    <div class="bg-white rounded-2xl border border-outline-variant/20 overflow-hidden shadow-sm">
      <div class="flex items-center justify-between px-4 py-3 border-b border-outline-variant/10 bg-gradient-to-r from-primary/[0.06] to-transparent">
        <div class="flex items-center gap-1">
          <button
            type="button"
            onclick={() => shiftMonth(-1)}
            aria-label="Bulan sebelumnya"
            class="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:bg-surface-container-low transition-colors"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            onclick={goToday}
            class="h-8 px-3 rounded-lg text-xs font-bold text-primary hover:bg-primary/10 transition-colors"
          >
            Hari ini
          </button>
          <button
            type="button"
            onclick={() => shiftMonth(1)}
            aria-label="Bulan berikutnya"
            class="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:bg-surface-container-low transition-colors"
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <p class="text-base md:text-lg font-extrabold font-[Plus_Jakarta_Sans] capitalize">{calTitle}</p>
        <p class="text-[11px] font-bold px-2.5 py-1 rounded-full bg-surface-container-low text-on-surface-variant whitespace-nowrap">
          {monthStats.total} konten{monthStats.failed ? ` · ${monthStats.failed} gagal` : ''}
        </p>
      </div>

      <div class="grid grid-cols-7 bg-surface-container-low/60">
        {#each WEEKDAYS as day, i}
          <div class="py-2 text-center text-[10px] font-extrabold uppercase tracking-wide {i >= 5 ? 'text-primary/70' : 'text-on-surface-variant'}">{day}</div>
        {/each}
      </div>

      <div class="grid grid-cols-7 auto-rows-fr">
        {#each calCells as cell, ci}
          {@const posts = postsByDate.get(cell.key) ?? []}
          {@const overdue = cell.inMonth && cell.key < todayKey && posts.some((p) => p.status === 'queued' || p.status === 'failed')}
          {@const weekend = ci % 7 >= 5}
          <div
            class="min-h-[76px] md:min-h-[112px] border-t border-l border-outline-variant/10 p-1 md:p-1.5 overflow-hidden first:border-l-0 [&:nth-child(7n+1)]:border-l-0 {cell.inMonth
              ? weekend
                ? 'bg-surface-container-low/40'
                : 'bg-white'
              : 'bg-surface-container-low/60'} {cell.isToday ? '!bg-primary/[0.06]' : ''}"
          >
            <p
              class="text-[10px] md:text-xs font-bold w-5 h-5 md:w-6 md:h-6 flex items-center justify-center rounded-full {cell.isToday
                ? 'bg-primary text-white shadow-sm'
                : overdue
                  ? 'text-red-600'
                  : cell.inMonth
                    ? 'text-on-surface'
                    : 'text-on-surface-variant/40'}"
            >
              {cell.day}
            </p>
            <div class="mt-1 space-y-1">
              {#each posts.slice(0, 3) as post}
                <button
                  type="button"
                  onclick={() => goto(`/content-scheduler/${post.id}/edit`)}
                  title="{post.contentCode ? post.contentCode + ' · ' : ''}{post.title || '(Tanpa judul)'}"
                  class="w-full flex items-center gap-1 rounded-lg pl-1 pr-1.5 py-1 text-left transition-all hover:shadow-sm hover:-translate-y-px {statusPill[post.status]}"
                >
                  <span class="w-1 h-4 md:h-5 rounded-full shrink-0 {statusDot[post.status]}"></span>
                  <span class="min-w-0">
                    <span class="block text-[9px] md:text-[10px] font-extrabold leading-tight">
                      {toLocalTimeKey(post.scheduledAt)}{post.contentCode ? ` · ${post.contentCode}` : ''}
                    </span>
                    <span class="hidden md:block text-[10px] font-medium leading-tight truncate opacity-90">
                      {post.title || '(Tanpa judul)'}
                    </span>
                  </span>
                </button>
              {/each}
              {#if posts.length > 3}
                <p class="text-[9px] font-bold text-on-surface-variant px-1">+{posts.length - 3} lagi</p>
              {/if}
            </div>
          </div>
        {/each}
      </div>

      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 border-t border-outline-variant/10">
        {#each legendStatuses as status}
          <span class="flex items-center gap-1 text-[10px] font-semibold text-on-surface-variant">
            <span class="w-1.5 h-1.5 rounded-full {statusDot[status]}"></span>{statusLabel[status]}
          </span>
        {/each}
      </div>
    </div>
  {:else}
  <div class="bg-white rounded-2xl border border-outline-variant/20 overflow-hidden">
    {#if filtered.length === 0}
      <div class="p-10 text-center text-on-surface-variant text-sm">Belum ada jadwal konten.</div>
    {:else}
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="bg-surface-container-low text-left text-on-surface-variant">
            <tr>
              <th class="px-4 py-3 font-medium">Jadwal</th>
              <th class="px-4 py-3 font-medium">Konten</th>
              <th class="px-4 py-3 font-medium">Channel</th>
              <th class="px-4 py-3 font-medium">Status</th>
              <th class="px-4 py-3 font-medium text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {#each filtered as post}
              <tr class="border-t border-outline-variant/10 hover:bg-surface-container-lowest/60">
                <td class="px-4 py-3 whitespace-nowrap font-medium">{formatScheduleLabel(post.scheduledAt)}</td>
                <td class="px-4 py-3 min-w-[220px]">
                  <div class="flex items-center gap-3">
                    {#if post.mediaUrl}
                      {#if post.mediaType === 'video'}
                        <video src={`${post.mediaUrl}#t=0.5`} muted playsinline preload="metadata" class="size-12 shrink-0 rounded-lg object-cover bg-surface-container"></video>
                      {:else}
                        <img src={post.mediaUrl} alt="" class="size-12 shrink-0 rounded-lg object-cover bg-surface-container" />
                      {/if}
                    {:else}
                      <div class="size-12 shrink-0 rounded-lg bg-surface-container flex items-center justify-center text-[10px] text-on-surface-variant text-center leading-tight">No img</div>
                    {/if}
                    <div class="min-w-0">
                      {#if post.contentCode}
                        <p class="text-[10px] font-bold text-primary uppercase tracking-wide">{post.contentCode}</p>
                      {/if}
                      <p class="font-semibold truncate">{post.title || '(Tanpa judul)'}</p>
                      <p class="text-xs text-on-surface-variant line-clamp-2">{post.caption}</p>
                      {#if post.errorMessage}
                        <p class="text-xs text-red-600 mt-1 line-clamp-2">{post.errorMessage}</p>
                      {/if}
                    </div>
                  </div>
                </td>
                <td class="px-4 py-3 whitespace-nowrap">
                  <div class="flex flex-col items-start gap-1">
                    {#each post.channels as ch}
                      <span class="px-2 py-0.5 rounded-full bg-surface-container text-[11px] font-medium uppercase whitespace-nowrap">{ch}</span>
                    {/each}
                  </div>
                </td>
                <td class="px-4 py-3 whitespace-nowrap">
                  <span class="inline-flex px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap {statusClass[post.status]}">
                    {statusLabel[post.status]}
                  </span>
                </td>
                <td class="px-4 py-3">
                  <div class="flex justify-end gap-1">
                    {#if post.status === 'draft' || post.status === 'queued' || post.status === 'failed'}
                      <button
                        type="button"
                        class="p-2 rounded-lg hover:bg-violet-50 text-violet-700 disabled:opacity-50"
                        title="Generate gambar AI"
                        disabled={generatingId === post.id}
                        onclick={() => runGenerate(post)}
                      >
                        <Sparkles class="w-4 h-4 {generatingId === post.id ? 'animate-pulse' : ''}" />
                      </button>
                    {/if}
                    {#if post.status === 'queued' || post.status === 'failed'}
                      <button
                        type="button"
                        class="p-2 rounded-lg hover:bg-blue-50 text-blue-700"
                        title="Sync post ini"
                        disabled={syncing}
                        onclick={() => runSync(post.id)}
                      >
                        <Send class="w-4 h-4" />
                      </button>
                    {/if}
                    {#if post.status === 'draft' || post.status === 'queued' || post.status === 'failed' || post.status === 'sent_to_buffer'}
                      <button
                        type="button"
                        class="p-2 rounded-lg hover:bg-amber-50 text-amber-800"
                        title={post.status === 'sent_to_buffer' ? 'Edit caption/jadwal (tersinkron ke Buffer)' : 'Edit'}
                        onclick={() => goto(`/content-scheduler/${post.id}/edit`)}
                      >
                        <Pencil class="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        class="p-2 rounded-lg hover:bg-red-50 text-red-700"
                        title="Hapus"
                        onclick={() => (deleting = post)}
                      >
                        <Trash2 class="w-4 h-4" />
                      </button>
                    {/if}
                  </div>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>
  {/if}
</div>

{#if deleting}
  <div class="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
    <div class="bg-white rounded-2xl p-5 w-full max-w-md shadow-xl">
      <div class="flex items-start justify-between gap-3 mb-3">
        <h2 class="text-lg font-bold">Hapus jadwal?</h2>
        <button type="button" onclick={() => (deleting = null)}><X class="w-5 h-5" /></button>
      </div>
      <p class="text-sm text-on-surface-variant mb-5">
        Hapus “{deleting.title || deleting.caption.slice(0, 40)}”?{deleting.status === 'sent_to_buffer'
          ? ' Post yang sudah masuk Buffer ikut dihapus dari antrian.'
          : ''}
      </p>
      <div class="flex justify-end gap-2">
        <button type="button" class="h-10 px-4 rounded-full border text-sm" onclick={() => (deleting = null)}>Batal</button>
        <button
          type="button"
          class="h-10 px-4 rounded-full bg-red-600 text-white text-sm font-semibold disabled:opacity-50"
          disabled={isDeleting}
          onclick={confirmDelete}
        >
          Hapus
        </button>
      </div>
    </div>
  </div>
{/if}

{#if showImport}
  <div class="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
    <div class="bg-white rounded-2xl p-5 w-full max-w-3xl shadow-xl max-h-[85vh] flex flex-col">
      <div class="flex items-start justify-between gap-3 mb-3">
        <div>
          <h2 class="text-lg font-bold">Preview import Excel</h2>
          <p class="text-sm text-on-surface-variant">{importPreview.length} draft akan dibuat/diupdate (kode sama = update draft).</p>
        </div>
        <button type="button" onclick={() => { showImport = false; importPreview = []; }}><X class="w-5 h-5" /></button>
      </div>
      <div class="overflow-auto grow border border-outline-variant/20 rounded-xl">
        <table class="w-full text-xs">
          <thead class="bg-surface-container-low sticky top-0">
            <tr>
              <th class="px-3 py-2 text-left">Kode</th>
              <th class="px-3 py-2 text-left">Jadwal</th>
              <th class="px-3 py-2 text-left">Judul</th>
              <th class="px-3 py-2 text-left">Caption</th>
            </tr>
          </thead>
          <tbody>
            {#each importPreview as row}
              <tr class="border-t border-outline-variant/10 align-top">
                <td class="px-3 py-2 font-semibold whitespace-nowrap">{row.contentCode}</td>
                <td class="px-3 py-2 whitespace-nowrap">{formatScheduleLabel(row.scheduledAt)}</td>
                <td class="px-3 py-2 min-w-[140px]">{row.title}</td>
                <td class="px-3 py-2 text-on-surface-variant line-clamp-3">{row.caption}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <div class="flex justify-end gap-2 mt-4">
        <button type="button" class="h-10 px-4 rounded-full border text-sm" onclick={() => { showImport = false; importPreview = []; }}>Batal</button>
        <button
          type="button"
          class="h-10 px-5 rounded-full bg-primary text-on-primary text-sm font-semibold disabled:opacity-50"
          disabled={importBusy || !importPreview.length}
          onclick={confirmImport}
        >
          {importBusy ? 'Mengimpor…' : 'Buat draft'}
        </button>
      </div>
    </div>
  </div>
{/if}
