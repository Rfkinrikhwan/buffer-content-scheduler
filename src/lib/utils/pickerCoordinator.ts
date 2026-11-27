// Coordinator so only one picker popup is open at a time.
//
// Every picker trigger calls stopPropagation, which also shields the other
// pickers' outside-click listeners — opening picker B therefore never closes
// picker A. Instead each picker broadcasts when it opens, and every other
// open picker closes itself on that broadcast.

const PICKER_OPEN_EVENT = "app:picker-open";

let pickerCounter = 0;

/** Unique id per picker instance, used to ignore our own broadcast. */
export function nextPickerId(): string {
  pickerCounter += 1;
  return `picker-${pickerCounter}`;
}

/** Broadcast that this picker just opened (call from the trigger handler). */
export function notifyPickerOpened(pickerId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(PICKER_OPEN_EVENT, { detail: pickerId }));
}

/**
 * Close this picker when any *other* picker opens.
 * Register inside the component's browser effect and call the returned
 * cleanup when the effect re-runs or the component is destroyed.
 */
export function onOtherPickerOpened(pickerId: string, close: () => void): () => void {
  const handler = (e: Event) => {
    if ((e as CustomEvent<string>).detail !== pickerId) close();
  };
  window.addEventListener(PICKER_OPEN_EVENT, handler);
  return () => window.removeEventListener(PICKER_OPEN_EVENT, handler);
}
