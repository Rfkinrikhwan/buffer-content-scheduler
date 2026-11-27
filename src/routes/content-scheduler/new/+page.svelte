<script lang="ts">
  import { goto } from '$app/navigation';
  import {
    createScheduledPost,
    uploadContentMedia,
  } from '$lib/data/scheduled-posts';
  import type { ScheduledPostChannel } from '$lib/types';
  import { toast } from '$lib/stores/toast';
  import { ArrowLeft, Upload } from '@lucide/svelte';
  import DateTimePicker from '$lib/components/ui/DateTimePicker.svelte';

  let title = $state('');
  let caption = $state('');
  let mediaUrl = $state('');
  let mediaType = $state<'image' | 'video'>('image');
  let channels = $state<ScheduledPostChannel[]>(['instagram', 'facebook']);
  let scheduledLocal = $state('');
  let status = $state<'draft' | 'queued'>('queued');
  let uploading = $state(false);
  let saving = $state(false);

  function toggleChannel(ch: ScheduledPostChannel) {
    if (channels.includes(ch)) channels = channels.filter((c) => c !== ch);
    else channels = [...channels, ch];
  }

  async function handleUpload(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    uploading = true;
    try {
      const uploaded = await uploadContentMedia(file);
      mediaUrl = uploaded.publicUrl;
      mediaType = uploaded.mediaType;
      toast.success('Media terunggah.');
    } catch (err: any) {
      toast.error(err.message || 'Upload gagal');
    } finally {
      uploading = false;
      input.value = '';
    }
  }

  async function save() {
    saving = true;
    try {
      if (!scheduledLocal) throw new Error('Isi tanggal & jam jadwal.');
      await createScheduledPost({
        title,
        caption,
        mediaUrl,
        mediaType,
        channels,
        scheduledAt: new Date(scheduledLocal).toISOString(),
        status,
      });
      toast.success(status === 'queued' ? 'Jadwal masuk antrian.' : 'Draft disimpan.');
      goto('/content-scheduler');
    } catch (err: any) {
      toast.error(err.message || 'Gagal menyimpan');
    } finally {
      saving = false;
    }
  }
</script>

<div class="w-full space-y-6">
  <button type="button" class="inline-flex items-center gap-1 text-sm text-on-surface-variant" onclick={() => goto('/content-scheduler')}>
    <ArrowLeft class="w-4 h-4" /> Kembali
  </button>

  <div>
    <h1 class="text-2xl font-bold">Buat Jadwal Konten</h1>
    <p class="text-sm text-on-surface-variant mt-1">Caption + media publik, lalu antrikan untuk sync ke Buffer.</p>
  </div>

  <div class="bg-white rounded-2xl border border-outline-variant/20 p-5 space-y-4">
    <label class="block text-sm font-medium">
      Judul internal
      <input class="mt-1 w-full h-10 px-3 rounded-xl border border-outline-variant/30" bind:value={title} maxlength="200" />
    </label>

    <label class="block text-sm font-medium">
      Caption
      <textarea class="mt-1 w-full min-h-32 px-3 py-2 rounded-xl border border-outline-variant/30" bind:value={caption} maxlength="2200"></textarea>
      <span class="text-xs text-on-surface-variant">{caption.length}/2200</span>
    </label>

    <div>
      <p class="text-sm font-medium mb-2">Media</p>
      <label class="inline-flex items-center gap-2 h-10 px-4 rounded-full border border-outline-variant/40 text-sm cursor-pointer">
        <Upload class="w-4 h-4" />
        {uploading ? 'Mengunggah...' : 'Upload gambar/video'}
        <input type="file" class="hidden" accept="image/*,video/mp4,video/quicktime" onchange={handleUpload} disabled={uploading} />
      </label>
      {#if mediaUrl}
        <div class="mt-3">
          {#if mediaType === 'video'}
            <video src={mediaUrl} controls class="w-full max-h-64 rounded-xl bg-black"></video>
          {:else}
            <img src={mediaUrl} alt="Preview" class="w-full max-h-64 object-contain rounded-xl bg-surface-container" />
          {/if}
          <p class="text-[11px] text-on-surface-variant mt-1 break-all">{mediaUrl}</p>
        </div>
      {/if}
    </div>

    <div>
      <p class="text-sm font-medium mb-2">Channel</p>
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
    </div>

    <div>
      <p class="text-sm font-medium mb-1">Jadwal publish (waktu lokal)</p>
      <DateTimePicker bind:value={scheduledLocal} clearable placeholder="dd/mm/yyyy, --.--" />
    </div>

    <label class="block text-sm font-medium">
      Status
      <select class="mt-1 w-full h-10 px-3 rounded-xl border border-outline-variant/30" bind:value={status}>
        <option value="queued">Antri (siap sync ke Buffer)</option>
        <option value="draft">Draft</option>
      </select>
    </label>

    <div class="pt-2 flex justify-end gap-2">
      <button type="button" class="h-10 px-4 rounded-full border text-sm" onclick={() => goto('/content-scheduler')}>Batal</button>
      <button
        type="button"
        class="h-10 px-5 rounded-full bg-primary text-on-primary text-sm font-semibold disabled:opacity-50"
        disabled={saving || uploading}
        onclick={save}
      >
        {saving ? 'Menyimpan...' : 'Simpan'}
      </button>
    </div>
  </div>
</div>
