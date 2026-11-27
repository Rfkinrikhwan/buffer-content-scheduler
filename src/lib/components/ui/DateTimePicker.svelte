<script lang="ts">
  import { browser } from '$app/environment';
  import { nextPickerId, notifyPickerOpened, onOtherPickerOpened } from '$lib/utils/pickerCoordinator';
  import { Calendar, ChevronUp, ChevronDown } from '@lucide/svelte';

  interface Props {
    value: string; // YYYY-MM-DDTHH:mm (datetime-local)
    min?: string;
    max?: string;
    id?: string;
    clearable?: boolean;
    placeholder?: string;
  }

  let {
    value = $bindable(''),
    min,
    max,
    id,
    clearable = false,
    placeholder = 'dd/mm/yyyy, --.--',
  }: Props = $props();

  let open = $state(false);
  const pickerId = nextPickerId();
  let rootEl: HTMLDivElement | undefined = $state();
  let hourListEl: HTMLDivElement | undefined = $state();
  let minuteListEl: HTMLDivElement | undefined = $state();
  let viewYear = $state(new Date().getFullYear());
  let viewMonth = $state(new Date().getMonth());
  let selectedDate = $state(''); // YYYY-MM-DD
  let selectedHour = $state(9);
  let selectedMinute = $state(0);

  const WEEKDAYS = ['M', 'S', 'S', 'R', 'K', 'J', 'S'];
  const MONTHS = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
  ];
  const HOURS = Array.from({ length: 24 }, (_, i) => i);
  const MINUTES = Array.from({ length: 60 }, (_, i) => i);

  function pad(n: number) {
    return String(n).padStart(2, '0');
  }

  function toDateKey(date: Date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function parseDateKey(dateStr: string) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function parseValue(raw: string) {
    if (!raw) return null;
    const match = raw.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/);
    if (!match) return null;
    return {
      date: match[1],
      hour: Number(match[2]),
      minute: Number(match[3]),
    };
  }

  function composeValue(date: string, hour: number, minute: number) {
    if (!date) return '';
    return `${date}T${pad(hour)}:${pad(minute)}`;
  }

  function formatDisplay(raw: string) {
    const parsed = parseValue(raw);
    if (!parsed) return placeholder;
    const [y, m, d] = parsed.date.split('-');
    return `${d}/${m}/${y}, ${pad(parsed.hour)}.${pad(parsed.minute)}`;
  }

  function isDisabledDate(dateStr: string) {
    if (min && dateStr < min.slice(0, 10)) return true;
    if (max && dateStr > max.slice(0, 10)) return true;
    return false;
  }

  function syncFromValue() {
    const parsed = parseValue(value);
    const now = new Date();
    if (parsed) {
      selectedDate = parsed.date;
      selectedHour = parsed.hour;
      selectedMinute = parsed.minute;
      const d = parseDateKey(parsed.date);
      viewYear = d.getFullYear();
      viewMonth = d.getMonth();
    } else {
      selectedDate = toDateKey(now);
      selectedHour = now.getHours();
      selectedMinute = now.getMinutes();
      viewYear = now.getFullYear();
      viewMonth = now.getMonth();
    }
  }

  function applyValue() {
    if (!selectedDate) return;
    value = composeValue(selectedDate, selectedHour, selectedMinute);
  }

  function toggleOpen(e: MouseEvent) {
    e.stopPropagation();
    if (!open) {
      syncFromValue();
      open = true;
      notifyPickerOpened(pickerId);
      queueMicrotask(scrollTimeIntoView);
    } else {
      open = false;
    }
  }

  function scrollTimeIntoView() {
    const hourBtn = hourListEl?.querySelector<HTMLElement>(`[data-hour="${selectedHour}"]`);
    const minuteBtn = minuteListEl?.querySelector<HTMLElement>(`[data-minute="${selectedMinute}"]`);
    hourBtn?.scrollIntoView({ block: 'center' });
    minuteBtn?.scrollIntoView({ block: 'center' });
  }

  function selectDate(dateStr: string) {
    if (isDisabledDate(dateStr)) return;
    selectedDate = dateStr;
    applyValue();
  }

  function selectHour(hour: number) {
    selectedHour = hour;
    applyValue();
  }

  function selectMinute(minute: number) {
    selectedMinute = minute;
    applyValue();
  }

  function selectToday() {
    const today = toDateKey(new Date());
    if (isDisabledDate(today)) return;
    selectedDate = today;
    const now = new Date();
    selectedHour = now.getHours();
    selectedMinute = now.getMinutes();
    viewYear = now.getFullYear();
    viewMonth = now.getMonth();
    applyValue();
    queueMicrotask(scrollTimeIntoView);
  }

  function clearValue(e: MouseEvent) {
    e.stopPropagation();
    value = '';
    selectedDate = '';
    open = false;
  }

  function prevMonth() {
    if (viewMonth === 0) {
      viewMonth = 11;
      viewYear -= 1;
    } else {
      viewMonth -= 1;
    }
  }

  function nextMonth() {
    if (viewMonth === 11) {
      viewMonth = 0;
      viewYear += 1;
    } else {
      viewMonth += 1;
    }
  }

  const calendarDays = $derived.by(() => {
    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const daysInPrevMonth = new Date(viewYear, viewMonth, 0).getDate();
    const today = toDateKey(new Date());
    const cells: {
      day: number;
      dateStr: string;
      inMonth: boolean;
      disabled: boolean;
      selected: boolean;
      isToday: boolean;
    }[] = [];

    for (let i = firstDay - 1; i >= 0; i--) {
      const day = daysInPrevMonth - i;
      const month = viewMonth - 1;
      const year = month < 0 ? viewYear - 1 : viewYear;
      const actualMonth = month < 0 ? 11 : month;
      const dateStr = toDateKey(new Date(year, actualMonth, day));
      cells.push({
        day,
        dateStr,
        inMonth: false,
        disabled: isDisabledDate(dateStr),
        selected: dateStr === selectedDate,
        isToday: dateStr === today,
      });
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = toDateKey(new Date(viewYear, viewMonth, day));
      cells.push({
        day,
        dateStr,
        inMonth: true,
        disabled: isDisabledDate(dateStr),
        selected: dateStr === selectedDate,
        isToday: dateStr === today,
      });
    }

    while (cells.length < 42) {
      const day = cells.length - firstDay - daysInMonth + 1;
      const month = viewMonth + 1;
      const year = month > 11 ? viewYear + 1 : viewYear;
      const actualMonth = month > 11 ? 0 : month;
      const dateStr = toDateKey(new Date(year, actualMonth, day));
      cells.push({
        day,
        dateStr,
        inMonth: false,
        disabled: isDisabledDate(dateStr),
        selected: dateStr === selectedDate,
        isToday: dateStr === today,
      });
    }

    return cells;
  });

  $effect(() => {
    if (!browser || !open) return;
    const onClickOutside = (e: MouseEvent) => {
      if (rootEl && !rootEl.contains(e.target as Node)) open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') open = false;
    };
    const timer = setTimeout(() => {
      document.addEventListener('click', onClickOutside);
      document.addEventListener('keydown', onKey);
    }, 0);
    const stopCoop = onOtherPickerOpened(pickerId, () => (open = false));
    return () => {
      clearTimeout(timer);
      document.removeEventListener('click', onClickOutside);
      document.removeEventListener('keydown', onKey);
      stopCoop();
    };
  });
</script>

<div class="relative" bind:this={rootEl}>
  <button
    {id}
    type="button"
    onclick={toggleOpen}
    aria-haspopup="dialog"
    aria-expanded={open}
    class="w-full h-10 rounded-xl bg-white border border-outline-variant/30 px-3 text-sm outline-none focus:border-[#1b4332] focus:ring-1 focus:ring-[#1b4332]/30 transition-all font-medium flex items-center justify-between gap-2 text-left {open
      ? 'border-[#1b4332] ring-1 ring-[#1b4332]/30'
      : ''}"
  >
    <span class="truncate {value ? 'text-on-surface' : 'text-on-surface-variant/60'}">{formatDisplay(value)}</span>
    <Calendar size={18} class="text-[#1b4332] shrink-0" />
  </button>

  {#if open}
    <div
      role="dialog"
      aria-label="Pilih tanggal dan waktu"
      class="absolute z-[70] top-full left-0 mt-1.5 w-[min(100vw-2rem,22.5rem)] bg-white rounded-xl border border-outline-variant/15 shadow-elevated p-3 animate-[toast-pop_0.25s_ease-out]"
    >
      <div class="flex gap-3">
        <!-- Calendar -->
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between mb-2">
            <p class="text-xs font-bold text-on-surface font-[Plus_Jakarta_Sans]">
              {MONTHS[viewMonth]} {viewYear}
            </p>
            <div class="flex items-center gap-0.5">
              <button
                type="button"
                onclick={prevMonth}
                class="w-7 h-7 rounded-lg flex items-center justify-center text-on-surface-variant hover:bg-[#1b4332]/10 hover:text-[#1b4332] transition-colors"
                aria-label="Bulan sebelumnya"
              >
                <ChevronUp size={16} />
              </button>
              <button
                type="button"
                onclick={nextMonth}
                class="w-7 h-7 rounded-lg flex items-center justify-center text-on-surface-variant hover:bg-[#1b4332]/10 hover:text-[#1b4332] transition-colors"
                aria-label="Bulan berikutnya"
              >
                <ChevronDown size={16} />
              </button>
            </div>
          </div>

          <div class="grid grid-cols-7 gap-0.5 mb-1">
            {#each WEEKDAYS as day}
              <div class="text-[9px] font-extrabold text-on-surface-variant text-center py-1 uppercase tracking-wide">
                {day}
              </div>
            {/each}
          </div>

          <div class="grid grid-cols-7 gap-0.5">
            {#each calendarDays as cell}
              <button
                type="button"
                disabled={cell.disabled}
                onclick={() => selectDate(cell.dateStr)}
                class="h-8 rounded-lg text-[11px] font-semibold transition-all
                  {cell.selected
                  ? 'bg-[#1b4332] text-white shadow-sm'
                  : cell.isToday
                    ? 'bg-[#1b4332]/10 text-[#1b4332] ring-1 ring-[#1b4332]/25'
                    : cell.inMonth
                      ? 'text-on-surface hover:bg-[#1b4332]/10 hover:text-[#1b4332]'
                      : 'text-on-surface-variant/40 hover:bg-surface-container-low'}
                  {cell.disabled ? 'opacity-30 cursor-not-allowed hover:bg-transparent' : ''}"
              >
                {cell.day}
              </button>
            {/each}
          </div>

          <div class="mt-3 pt-3 border-t border-outline-variant/10 flex items-center justify-between gap-2">
            <div class="flex items-center gap-1">
              {#if clearable}
                <button
                  type="button"
                  onclick={clearValue}
                  class="text-[10px] font-bold text-on-surface-variant px-2.5 py-1.5 rounded-lg hover:bg-surface-container-low transition-colors"
                >
                  Hapus
                </button>
              {/if}
              <button
                type="button"
                onclick={selectToday}
                class="text-[10px] font-bold text-[#1b4332] px-2.5 py-1.5 rounded-lg bg-[#1b4332]/10 hover:bg-[#1b4332]/20 transition-colors"
              >
                Hari ini
              </button>
            </div>
            <button
              type="button"
              onclick={() => (open = false)}
              class="text-[10px] font-bold text-on-surface-variant px-2.5 py-1.5 rounded-lg hover:bg-surface-container-low transition-colors"
            >
              Selesai
            </button>
          </div>
        </div>

        <!-- Time columns -->
        <div class="w-[5.25rem] shrink-0 border-l border-outline-variant/10 pl-2 flex gap-1">
          <div class="flex-1 min-w-0">
            <p class="text-[9px] font-extrabold text-on-surface-variant text-center mb-1 uppercase">Jam</p>
            <div
              bind:this={hourListEl}
              class="h-[15.5rem] overflow-y-auto overscroll-contain rounded-lg bg-surface-container-lowest/60 py-1 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
            >
              {#each HOURS as hour}
                <button
                  type="button"
                  data-hour={hour}
                  onclick={() => selectHour(hour)}
                  class="w-full h-8 rounded-md text-[11px] font-semibold transition-all
                    {selectedHour === hour
                    ? 'bg-[#1b4332] text-white shadow-sm'
                    : 'text-on-surface hover:bg-[#1b4332]/10 hover:text-[#1b4332]'}"
                >
                  {pad(hour)}
                </button>
              {/each}
            </div>
          </div>
          <div class="flex-1 min-w-0">
            <p class="text-[9px] font-extrabold text-on-surface-variant text-center mb-1 uppercase">Mnt</p>
            <div
              bind:this={minuteListEl}
              class="h-[15.5rem] overflow-y-auto overscroll-contain rounded-lg bg-surface-container-lowest/60 py-1 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
            >
              {#each MINUTES as minute}
                <button
                  type="button"
                  data-minute={minute}
                  onclick={() => selectMinute(minute)}
                  class="w-full h-8 rounded-md text-[11px] font-semibold transition-all
                    {selectedMinute === minute
                    ? 'bg-[#1b4332] text-white shadow-sm'
                    : 'text-on-surface hover:bg-[#1b4332]/10 hover:text-[#1b4332]'}"
                >
                  {pad(minute)}
                </button>
              {/each}
            </div>
          </div>
        </div>
      </div>
    </div>
  {/if}
</div>
