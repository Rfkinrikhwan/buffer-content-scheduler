<script lang="ts">
  import '../app.css';
  import { page } from '$app/stores';
  import { goto } from '$app/navigation';
  import { browser } from '$app/environment';
  import { initAuth, isLoggedIn, isAdmin, authLoading, signOut, userDisplayName } from '$lib/stores/auth';
  import { toast } from '$lib/stores/toast';
  import { loadScheduledPosts, subscribeScheduledPosts, scheduledPostsStore, failedScheduledCount } from '$lib/data/scheduled-posts';
  import Skeleton from '$lib/components/ui/Skeleton.svelte';
  import { CheckCircle, AlertTriangle, Info, X, CalendarDays, LogOut } from '@lucide/svelte';

  let { children } = $props();

  const appName = import.meta.env.VITE_APP_NAME || 'Content Scheduler';
  const isLoginPage = $derived($page.url.pathname === '/login');
  let dataLoading = $state(false);
  const failed = $derived(failedScheduledCount($scheduledPostsStore));

  $effect(() => {
    if (browser) initAuth();
  });

  // Redirect: belum login / bukan admin -> /login
  $effect(() => {
    if (!browser || $authLoading) return;
    if ((!$isLoggedIn || !$isAdmin) && !isLoginPage) goto('/login');
  });

  // Load data + realtime begitu login valid.
  $effect(() => {
    if (!browser || !$isLoggedIn || !$isAdmin) return;
    dataLoading = true;
    loadScheduledPosts()
      .catch((e) => toast.error(e.message || 'Gagal memuat jadwal'))
      .finally(() => (dataLoading = false));
    return subscribeScheduledPosts();
  });

  async function logout() {
    await signOut();
    goto('/login');
  }
</script>

<svelte:head><title>{appName}</title></svelte:head>

{#if isLoginPage}
  {@render children()}
{:else}
  <div class="min-h-screen">
    <header class="sticky top-0 z-40 bg-sidebar text-sidebar-text-active">
      <div class="mx-auto max-w-7xl px-4 h-14 flex items-center justify-between gap-3">
        <a href="/content-scheduler" class="flex items-center gap-2 font-bold font-[Plus_Jakarta_Sans]">
          <CalendarDays size={20} /> {appName}
        </a>
        <div class="flex items-center gap-3 text-xs text-sidebar-text">
          {#if failed > 0}
            <span class="flex items-center gap-1 text-red-300 font-semibold"><AlertTriangle size={14} />{failed} gagal</span>
          {/if}
          <span class="hidden sm:inline">{$userDisplayName}</span>
          <button type="button" class="flex items-center gap-1 hover:text-white" onclick={logout}>
            <LogOut size={14} /> Keluar
          </button>
        </div>
      </div>
    </header>
    <main class="mx-auto max-w-7xl p-4 md:p-6">
      {#if $authLoading || dataLoading}
        <Skeleton variant="table" count={5} />
      {:else}
        {@render children()}
      {/if}
    </main>
  </div>
{/if}

<div class="fixed inset-x-0 top-0 z-[200] flex flex-col items-center gap-2 pointer-events-none px-4 pt-[max(1rem,env(safe-area-inset-top))]">
  {#each $toast as t}
    <div
      class="pointer-events-auto px-4 py-2.5 rounded-full shadow-elevated flex items-center gap-2 text-xs sm:text-sm font-semibold max-w-[min(100%,24rem)] animate-[toast-pop_0.25s_ease-out] {t.type === 'success' ? 'bg-primary text-on-primary' : t.type === 'error' ? 'bg-error text-on-error' : 'bg-inverse-surface text-inverse-on-surface'}"
    >
      {#if t.type === 'success'}<CheckCircle size={16} class="shrink-0" />{:else if t.type === 'error'}<AlertTriangle size={16} class="shrink-0" />{:else}<Info size={16} class="shrink-0" />{/if}
      <span class="leading-snug">{t.message}</span>
      <button class="ml-1 shrink-0 opacity-70 hover:opacity-100" onclick={() => toast.remove(t.id)} aria-label="Tutup"><X size={16} /></button>
    </div>
  {/each}
</div>
