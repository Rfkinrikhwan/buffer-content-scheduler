<script lang="ts">
  import { goto } from '$app/navigation';
  import { signIn, isLoggedIn, isAdmin } from '$lib/stores/auth';
  import { isSupabaseConfigured } from '$lib/supabase.client';
  import { CalendarDays } from '@lucide/svelte';

  const appName = import.meta.env.VITE_APP_NAME || 'Content Scheduler';
  let email = $state('');
  let password = $state('');
  let error = $state('');
  let loading = $state(false);

  async function submit(e: Event) {
    e.preventDefault();
    loading = true;
    error = '';
    try {
      await signIn(email, password);
      goto('/content-scheduler');
    } catch (err: any) {
      error = err.message || 'Gagal login';
    }
    loading = false;
  }

  $effect(() => {
    if ($isLoggedIn && $isAdmin) goto('/content-scheduler');
  });
</script>

<div class="min-h-screen flex items-center justify-center p-6 bg-gradient-to-tr from-[#0a1f0e] via-[#102d16] to-[#1b4332]">
  <form class="w-full max-w-sm bg-white rounded-2xl p-6 shadow-xl space-y-4" onsubmit={submit}>
    <div class="flex items-center gap-2 text-primary font-extrabold text-xl font-[Plus_Jakarta_Sans]">
      <CalendarDays /> {appName}
    </div>
    {#if !isSupabaseConfigured()}
      <p class="text-xs rounded-lg bg-amber-50 text-amber-800 p-3">
        VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY belum diisi di <code>.env</code>.
      </p>
    {/if}
    <label class="block text-sm font-medium">Email
      <input type="email" required class="mt-1 w-full h-10 px-3 rounded-xl border border-outline-variant/40" bind:value={email} autocomplete="username" />
    </label>
    <label class="block text-sm font-medium">Password
      <input type="password" required class="mt-1 w-full h-10 px-3 rounded-xl border border-outline-variant/40" bind:value={password} autocomplete="current-password" />
    </label>
    {#if error}<p class="text-xs text-red-600">{error}</p>{/if}
    <button class="w-full h-10 rounded-full bg-primary text-on-primary font-semibold disabled:opacity-50" disabled={loading}>
      {loading ? 'Masuk…' : 'Masuk'}
    </button>
  </form>
</div>
