/**
 * The phone's Back button. The Android activity asks the page `window.__tariroBack()` first: it
 * closes the window on top (a dialog, a panel) or steps back to the previous screen, and answers
 * true. Only when there is nothing left to go back to does it answer false, and the app closes.
 */

declare global {
  interface Window {
    __tariroBack?: () => boolean;
  }
}

const visible = (el: Element) => (el as HTMLElement).getClientRects().length > 0;

/** The dialog on top, if any: the last one in the page that can be seen. */
function topDialog(): HTMLElement | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter(visible);
  return all[all.length - 1] ?? null;
}

/**
 * Closes the dialog on top with its own Close button (or Escape, which every dialog listens for).
 * Returns false when no dialog is open, or when the one on top is the start page.
 */
export function closeTopDialog(): boolean {
  const dialog = topDialog();
  if (!dialog) return false;
  // The start page is the first screen: Back there leaves the app (from Home too, or Back would
  // bounce between the start page and the editor for ever).
  if (dialog.dataset.testid === 'start-screen') return false;
  const close = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button[aria-label^="Close"], button[data-testid$="-close"]')).find(
    (b) => visible(b) && !b.disabled,
  );
  if (close) close.click();
  else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return true;
}

/** Installs the page's answer to Back; `fallback` steps back through the app's own screens. */
export function installBackHandler(fallback: () => boolean): () => void {
  window.__tariroBack = () => {
    try {
      return closeTopDialog() || fallback();
    } catch {
      return false;
    }
  };
  return () => {
    delete window.__tariroBack;
  };
}
