/**
 * Copies text to the system clipboard using the async Clipboard API when
 * available, falling back to a hidden readonly `<textarea>` with
 * `document.execCommand('copy')`. Never throws; resolves `false` when copying
 * is unavailable or fails.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  let textarea: HTMLTextAreaElement | null = null;
  let appended = false;
  try {
    textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    appended = true;
    textarea.select();
    return Boolean(document.execCommand('copy'));
  } catch {
    return false;
  } finally {
    if (appended && textarea) {
      try {
        document.body.removeChild(textarea);
      } catch {
        // Ignore cleanup errors if the textarea was already detached
      }
    }
  }
}
