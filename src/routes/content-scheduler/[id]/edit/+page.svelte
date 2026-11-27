<script lang="ts">
  import { page } from '$app/stores';
  import { goto } from '$app/navigation';
  import { onMount } from 'svelte';
  import {
    scheduledPostsStore,
    updateScheduledPost,
    uploadContentMedia,
    loadScheduledPosts,
    generateContentImage,
    syncBufferEdits,
    MAX_CAROUSEL_SLIDES,
  } from '$lib/data/scheduled-posts';
  import type { ScheduledPostChannel } from '$lib/types';
  import { toast } from '$lib/stores/toast';
  import { ArrowLeft, Upload, Sparkles, X, ChevronLeft, ChevronRight } from '@lucide/svelte';
  import DateTimePicker from '$lib/components/ui/DateTimePicker.svelte';

  const id = $derived($page.params.id as string);

  let title = $state('');
  let caption = $state('');
  let mediaUrl = $state('');
  let mediaUrls = $state<string[]>([]);
  let mediaType = $state<'image' | 'video'>('image');
  let channels = $state<ScheduledPostChannel[]>(['instagram']);
  let scheduledLocal = $state('');
  let status = $state<'draft' | 'queued' | 'sent_to_buffer'>('queued');
  // Posts already in Buffer keep their media/channels frozen (Buffer edits
  // only carry text + schedule); caption and schedule stay editable.
  let isSentPost = $state(false);
  let contentCode = $state('');
  let category = $state('');
  let hook = $state('');
  let contentFormat = $state('');
  let cta = $state('');
  let designPrompt = $state('');
  let styleGuide = $state('');
  let uploading = $state(false);
  let generating = $state(false);
  let saving = $state(false);
  let loading = $state(true);
  let notFound = $state(false);

  function toDatetimeLocal(iso: string) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  onMount(async () => {
    try {
      if (!$scheduledPostsStore.length) await loadScheduledPosts();
      const post = $scheduledPostsStore.find((p) => p.id === id);
      if (!post || !['draft', 'queued', 'failed', 'sent_to_buffer'].includes(post.status)) {
        notFound = true;
        return;
      }
      isSentPost = post.status === 'sent_to_buffer';
      title = post.title;
      caption = post.caption;
      mediaUrl = post.mediaUrl;
      mediaUrls = post.mediaUrls?.length ? [...post.mediaUrls] : post.mediaUrl ? [post.mediaUrl] : [];
      mediaType = post.mediaType;
      channels = [...post.channels];
      scheduledLocal = toDatetimeLocal(post.scheduledAt);
      status = post.status === 'failed' ? 'queued' : (post.status as 'draft' | 'queued' | 'sent_to_buffer');
      contentCode = post.contentCode || '';
      category = post.category || '';
      hook = post.hook || '';
      contentFormat = post.contentFormat || '';
      cta = post.cta || '';
      designPrompt = post.designPrompt || '';
      styleGuide = post.styleGuide || '';
    } finally {
      loading = false;
    }
  });

  function toggleChannel(ch: ScheduledPostChannel) {
    if (channels.includes(ch)) channels = channels.filter((c) => c !== ch);
    else channels = [...channels, ch];
  }

  async function handleUpload(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = [...(input.files || [])].filter(
      (f) => f.type.startsWith('image/') || f.type.startsWith('video/'),
    );
    if (!files.length) return;
    uploading = true;
    try {
      // Videos stay single (no video carousel); images append in pick order.
      if (files[0]!.type.startsWith('video/')) {
        const uploaded = await uploadContentMedia(files[0]!);
        mediaUrl = uploaded.publicUrl;
        mediaUrls = [uploaded.publicUrl];
        mediaType = 'video';
      } else {
        const images = files.filter((f) => f.type.startsWith('image/'));
        const room = MAX_CAROUSEL_SLIDES - mediaUrls.length;
        if (room <= 0) throw new Error(`Maksimal ${MAX_CAROUSEL_SLIDES} slide per konten.`);
        const picked = images.slice(0, room);
        if (images.length > picked.length) {
          toast.error(`Hanya ${picked.length} gambar pertama yang ditambahkan (maksimal ${MAX_CAROUSEL_SLIDES} slide).`);
        }
        const urls: string[] = [];
        for (const file of picked) {
          const uploaded = await uploadContentMedia(file);
          urls.push(uploaded.publicUrl);
        }
        mediaUrls = [...mediaUrls, ...urls];
        mediaUrl = mediaUrls[0] || '';
        mediaType = 'image';
      }
      toast.success('Media terunggah.');
    } catch (err: any) {
      toast.error(err.message || 'Upload gagal');
    } finally {
      uploading = false;
      input.value = '';
    }
  }

  function removeSlide(index: number) {
    if (isSentPost) return;
    mediaUrls = mediaUrls.filter((_, i) => i !== index);
    mediaUrl = mediaUrls[0] || '';
    if (!mediaUrls.length) mediaType = 'image';
  }

  function moveSlide(index: number, dir: -1 | 1) {
    if (isSentPost) return;
    const target = index + dir;
    if (target < 0 || target >= mediaUrls.length) return;
    const next = [...mediaUrls];
    [next[index], next[target]] = [next[target]!, next[index]!];
    mediaUrls = next;
    mediaUrl = mediaUrls[0] || '';
  }

  async function handleGenerate() {
    generating = true;
    try {
      // Persist prompt edits first so Gemini uses the latest text
      if (!scheduledLocal) throw new Error('Isi tanggal & jam jadwal.');
      await updateScheduledPost(id, {
        title,
        caption,
        mediaUrl,
        mediaUrls,
        mediaType,
        channels,
        scheduledAt: new Date(scheduledLocal).toISOString(),
        status,
        contentCode,
        category,
        hook,
        contentFormat,
        cta,
        designPrompt,
        styleGuide,
      });
      const result = await generateContentImage(id);
      mediaUrl = result.mediaUrl || mediaUrl;
      mediaUrls = result.mediaUrls.length ? result.mediaUrls : mediaUrl ? [mediaUrl] : [];
      mediaType = 'image';
      toast.success(
        result.slidesTotal > 1
          ? `Carousel AI: ${result.slidesTotal} slide berhasil digenerate.`
          : 'Gambar AI berhasil digenerate.',
      );
    } catch (err: any) {
      toast.error(err.message || 'Gagal generate gambar');
    } finally {
      generating = false;
    }
  }

  async function save() {
    saving = true;
    try {
      if (!scheduledLocal) throw new Error('Isi tanggal & jam jadwal.');
      await updateScheduledPost(id, {
        title,
        caption,
        mediaUrl,
        mediaUrls,
        mediaType,
        channels,
        scheduledAt: new Date(scheduledLocal).toISOString(),
        status,
        contentCode,
        category,
        hook,
        contentFormat,
        cta,
        designPrompt,
        styleGuide,
      });
      if (isSentPost) {
        // Push the caption/schedule edit to the queued Buffer posts too.
        try {
          const result = await syncBufferEdits(id);
          toast.success(
            `Jadwal diperbarui + tersinkron ke Buffer (${result.updated.join(', ') || 'tanpa channel'}).`,
          );
        } catch (syncErr: any) {
          toast.error(
            `Tersimpan lokal, tapi gagal sync ke Buffer: ${syncErr?.message || 'coba lagi nanti'}.`,
          );
        }
      } else {
        toast.success('Jadwal diperbarui.');
      }
      goto('/content-scheduler');
    } catch (err: any) {
      toast.error(err.message || 'Gagal menyimpan');
    } finally {
      saving = false;
    }
  }
</script>

{#if loading}
  <div class="animate-pulse h-40 bg-surface-container rounded-2xl"></div>
{:else if notFound}
  <p class="text-sm text-on-surface-variant">Jadwal tidak ditemukan atau sudah terkunci (sudah di Buffer).</p>
{:else}
  <div class="w-full space-y-6">
    <button type="button" class="inline-flex items-center gap-1 text-sm text-on-surface-variant" onclick={() => goto('/content-scheduler')}>
      <ArrowLeft class="w-4 h-4" /> Kembali
    </button>

    <div>
      <h1 class="text-2xl font-bold">Edit Jadwal Konten</h1>
      {#if contentCode}
        <p class="text-sm text-primary font-semibold mt-1">{contentCode}</p>
      {/if}
    </div>

    <div class="bg-white rounded-2xl border border-outline-variant/20 p-5 space-y-4">
      <label class="block text-sm font-medium">
        Judul internal
        <input class="mt-1 w-full h-10 px-3 rounded-xl border border-outline-variant/30" bind:value={title} maxlength="200" />
      </label>

      <label class="block text-sm font-medium">
        Caption
        <textarea class="mt-1 w-full min-h-32 px-3 py-2 rounded-xl border border-outline-variant/30" bind:value={caption} maxlength="2200"></textarea>
      </label>

      <div>
        <div class="flex flex-wrap items-center gap-2 mb-2">
          <p class="text-sm font-medium">Media</p>
          {#if isSentPost}
            <span class="text-[11px] font-semibold text-on-surface-variant bg-surface-container-low px-2.5 py-1 rounded-full">
              Terkunci — sudah masuk Buffer. Buat jadwal baru untuk ganti gambar.
            </span>
          {:else}
            <button
              type="button"
              class="inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-violet-200 bg-violet-50 text-violet-800 text-xs font-semibold disabled:opacity-50"
              disabled={generating || uploading || saving}
              onclick={handleGenerate}
            >
              <Sparkles class="w-3.5 h-3.5" />
              {generating ? 'Generating…' : 'Generate gambar AI'}
            </button>
            <label class="inline-flex items-center gap-2 h-9 px-3 rounded-full border border-outline-variant/40 text-xs cursor-pointer">
              <Upload class="w-3.5 h-3.5" />
              {uploading ? 'Mengunggah...' : 'Upload manual'}
              <input type="file" class="hidden" accept="image/*,video/mp4,video/quicktime" multiple onchange={handleUpload} disabled={uploading || generating} />
            </label>
          {/if}
        </div>
        {#if mediaType === 'video' && mediaUrl}
          <div class="mt-3">
            <video src={mediaUrl} controls class="w-full max-h-64 rounded-xl bg-black"></video>
          </div>
        {:else if mediaUrls.length}
          <p class="mt-3 mb-1.5 text-[11px] text-on-surface-variant font-medium">
            {mediaUrls.length} slide — gambar pertama jadi cover. Pilih beberapa file sekaligus untuk menambah.
          </p>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {#each mediaUrls as url, i}
              <div class="relative rounded-xl overflow-hidden bg-surface-container border border-outline-variant/20 group">
                <img src={url} alt="Slide {i + 1}" class="w-full aspect-square object-cover" />
                <span class="absolute bottom-1 left-1 text-[10px] font-semibold bg-black/60 text-white px-1.5 py-0.5 rounded">
                  {i === 0 ? `Cover · ${i + 1}` : i + 1}/{mediaUrls.length}
                </span>
                {#if !isSentPost}
                  <div class="absolute top-1 right-1 flex gap-1">
                  {#if i > 0}
                    <button
                      type="button"
                      onclick={() => moveSlide(i, -1)}
                      aria-label="Geser ke kiri"
                      class="w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80"
                    >
                      <ChevronLeft size={14} />
                    </button>
                  {/if}
                  {#if i < mediaUrls.length - 1}
                    <button
                      type="button"
                      onclick={() => moveSlide(i, 1)}
                      aria-label="Geser ke kanan"
                      class="w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80"
                    >
                      <ChevronRight size={14} />
                    </button>
                  {/if}
                  <button
                    type="button"
                    onclick={() => removeSlide(i)}
                    aria-label="Hapus slide {i + 1}"
                    class="w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-red-600"
                  >
                    <X size={14} />
                  </button>
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        {/if}
      </div>

      <label class="block text-sm font-medium">
        Prompt desain (untuk Gemini)
        <textarea class="mt-1 w-full min-h-28 px-3 py-2 rounded-xl border border-outline-variant/30 text-sm" bind:value={designPrompt}></textarea>
      </label>

      <details class="text-sm">
        <summary class="cursor-pointer font-medium text-on-surface-variant">Style guide & meta Excel</summary>
        <div class="mt-3 space-y-3">
          <label class="block text-sm font-medium">
            Style guide
            <textarea
              class="mt-1 w-full min-h-24 px-3 py-2 rounded-xl border border-outline-variant/30 text-xs"
              bind:value={styleGuide}
              placeholder="Dari Excel: sheet Prompt Desain Feed → baris Style Guide Visual"
            ></textarea>
            {#if !styleGuide.trim()}
              <p class="mt-1 text-xs text-amber-700">
                Kosong — import ulang Excel (parser lama salah ambil baris instruksi) atau tempel manual dari sheet Prompt Desain Feed.
              </p>
            {/if}
          </label>
          <div class="grid grid-cols-2 gap-3">
            <label class="block text-sm font-medium">
              Kategori
              <input class="mt-1 w-full h-10 px-3 rounded-xl border border-outline-variant/30" bind:value={category} />
            </label>
            <label class="block text-sm font-medium">
              Format
              <input class="mt-1 w-full h-10 px-3 rounded-xl border border-outline-variant/30" bind:value={contentFormat} />
            </label>
          </div>
          <label class="block text-sm font-medium">
            Hook
            <input class="mt-1 w-full h-10 px-3 rounded-xl border border-outline-variant/30" bind:value={hook} />
          </label>
          <label class="block text-sm font-medium">
            CTA
            <input class="mt-1 w-full h-10 px-3 rounded-xl border border-outline-variant/30" bind:value={cta} />
          </label>
        </div>
      </details>

      <div>
        <p class="text-sm font-medium mb-2">Channel</p>
        {#if isSentPost}
          <div class="flex gap-2">
            {#each channels as ch}
              <span class="h-9 px-3 rounded-full text-sm font-semibold bg-surface-container-low text-on-surface-variant inline-flex items-center uppercase text-xs">{ch}</span>
            {/each}
          </div>
          <p class="mt-1 text-xs text-on-surface-variant">Channel terkunci setelah masuk Buffer.</p>
        {:else}
          <div class="flex gap-2">
            {#each ['instagram', 'facebook', 'tiktok'] as ch}
              <button
                type="button"
                class="h-9 px-3 rounded-full text-sm font-semibold border {channels.includes(ch as ScheduledPostChannel) ? 'bg-primary text-on-primary border-primary' : 'border-outline-variant/40'}"
                onclick={() => toggleChannel(ch as ScheduledPostChannel)}
              >
                {ch}
              </button>
            {/each}
          </div>
        {/if}
      </div>

      <div>
        <p class="text-sm font-medium mb-1">Jadwal publish (waktu lokal)</p>
        <DateTimePicker bind:value={scheduledLocal} clearable placeholder="dd/mm/yyyy, --.--" />
      </div>

      <label class="block text-sm font-medium">
        Status
        {#if isSentPost}
          <p class="mt-1 text-xs font-bold text-primary bg-primary/10 rounded-xl px-3 py-2.5 w-fit">
            Di Buffer — tersimpan + tersinkron saat Simpan
          </p>
        {:else}
          <select class="mt-1 w-full h-10 px-3 rounded-xl border border-outline-variant/30" bind:value={status}>
            <option value="queued">Antri (siap sync ke Buffer)</option>
            <option value="draft">Draft</option>
          </select>
        {/if}
      </label>

      <div class="pt-2 flex justify-end gap-2">
        <button type="button" class="h-10 px-4 rounded-full border text-sm" onclick={() => goto('/content-scheduler')}>Batal</button>
        <button
          type="button"
          class="h-10 px-5 rounded-full bg-primary text-on-primary text-sm font-semibold disabled:opacity-50"
          disabled={saving || uploading || generating}
          onclick={save}
        >
          {saving ? 'Menyimpan…' : 'Simpan'}
        </button>
      </div>
    </div>
  </div>
{/if}
