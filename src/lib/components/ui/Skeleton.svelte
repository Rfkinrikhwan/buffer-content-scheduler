<script lang="ts">
  let { 
    variant = "text", 
    count = 1,
    height = "auto",
    className = ""
  }: {
    variant?: "text" | "card" | "table" | "dashboard" | "circle";
    count?: number;
    height?: string;
    className?: string;
  } = $props();
</script>

<div class="animate-pulse w-full {className}">
  {#if variant === "text"}
    <div class="space-y-2.5">
      {#each Array(count) as _}
        <div class="h-4 bg-outline-variant/20 rounded-md w-full"></div>
      {/each}
    </div>
  {:else if variant === "circle"}
    <div class="flex items-center gap-3">
      {#each Array(count) as _}
        <div class="bg-outline-variant/20 rounded-full" style="width: {height !== 'auto' ? height : '48px'}; height: {height !== 'auto' ? height : '48px'};"></div>
      {/each}
    </div>
  {:else if variant === "card"}
    <div class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
      {#each Array(count) as _}
        <div class="bg-white rounded-2xl border border-outline-variant/10 overflow-hidden shadow-sm flex flex-col p-3.5 space-y-3">
          <div class="aspect-square bg-outline-variant/15 rounded-xl w-full"></div>
          <div class="h-4 bg-outline-variant/20 rounded w-2/3"></div>
          <div class="h-3 bg-outline-variant/15 rounded w-1/2"></div>
          <div class="h-10 bg-outline-variant/20 rounded-lg w-full mt-2"></div>
        </div>
      {/each}
    </div>
  {:else if variant === "table"}
    <div class="bg-white rounded-2xl border border-outline-variant/15 overflow-hidden shadow-sm">
      <div class="p-4 border-b border-outline-variant/10 bg-surface-container-low/20 h-14 flex items-center justify-between">
        <div class="h-4 bg-outline-variant/20 rounded w-1/4"></div>
        <div class="h-8 bg-outline-variant/20 rounded-lg w-1/3"></div>
      </div>
      <div class="p-4 space-y-4">
        {#each Array(count) as _}
          <div class="flex items-center justify-between py-2 border-b border-outline-variant/5">
            <div class="flex items-center gap-3 w-1/2">
              <div class="w-10 h-10 rounded-full bg-outline-variant/20 flex-shrink-0"></div>
              <div class="space-y-1.5 w-full">
                <div class="h-3 bg-outline-variant/20 rounded w-2/3"></div>
                <div class="h-2.5 bg-outline-variant/15 rounded w-1/3"></div>
              </div>
            </div>
            <div class="h-3 bg-outline-variant/20 rounded w-1/6"></div>
            <div class="h-3 bg-outline-variant/20 rounded w-12 text-right"></div>
          </div>
        {/each}
      </div>
    </div>
  {:else if variant === "dashboard"}
    <div class="space-y-6">
      <!-- Top Metrics -->
      <div class="grid grid-cols-1 md:grid-cols-4 gap-4">
        {#each Array(4) as _}
          <div class="bg-white rounded-2xl border border-outline-variant/15 p-5 shadow-sm space-y-3">
            <div class="flex items-center justify-between">
              <div class="h-3 bg-outline-variant/15 rounded w-1/2"></div>
              <div class="w-8 h-8 bg-outline-variant/20 rounded-xl"></div>
            </div>
            <div class="h-6 bg-outline-variant/25 rounded w-3/4"></div>
            <div class="h-3 bg-outline-variant/15 rounded w-1/3"></div>
          </div>
        {/each}
      </div>

      <!-- Charts & Lists -->
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div class="lg:col-span-2 bg-white rounded-2xl border border-outline-variant/15 p-5 shadow-sm space-y-4">
          <div class="h-4 bg-outline-variant/20 rounded w-1/4"></div>
          <div class="h-56 bg-outline-variant/10 rounded-xl w-full"></div>
        </div>
        <div class="bg-white rounded-2xl border border-outline-variant/15 p-5 shadow-sm space-y-4">
          <div class="h-4 bg-outline-variant/20 rounded w-1/3"></div>
          <div class="space-y-3">
            {#each Array(4) as _}
              <div class="flex items-center justify-between">
                <div class="h-3 bg-outline-variant/15 rounded w-1/2"></div>
                <div class="h-3 bg-outline-variant/20 rounded w-10"></div>
              </div>
            {/each}
          </div>
        </div>
      </div>
    </div>
  {/if}
</div>
