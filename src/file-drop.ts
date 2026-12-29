/** Paste (Ctrl+V) and drag and drop of files anywhere on the page. */

/** Whether a file looks like something the import can read. */
export function isImportable(file: File): boolean {
  return file.type === 'application/pdf' || file.type.startsWith('image/') || /\.(pdf|png|jpe?g|webp)$/i.test(file.name);
}

/**
 * Calls `onFile` with a pasted or dropped PDF or image, and `onUnsupported`
 * when only other files were dropped. Both are ignored while a dialog is open.
 */
export function listenForFiles(onFile: (file: File) => void, onUnsupported: () => void): void {
  const dialogOpen = () => document.querySelector('dialog[open]') !== null;
  document.addEventListener('paste', (e) => {
    if (dialogOpen() || (e.target instanceof Element && e.target.closest('input, textarea'))) return;
    const file = [...(e.clipboardData?.files ?? [])].find(isImportable);
    if (!file) return;
    e.preventDefault();
    onFile(file);
  });
  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    const accepts = !dialogOpen();
    e.dataTransfer.dropEffect = accepts ? 'copy' : 'none';
    document.body.classList.toggle('drop-target', accepts);
  });
  window.addEventListener('dragleave', (e) => {
    if (e.relatedTarget === null) document.body.classList.remove('drop-target');
  });
  window.addEventListener('drop', (e) => {
    document.body.classList.remove('drop-target');
    if (!e.dataTransfer?.types.includes('Files')) return;
    // Always, or the browser would leave the page to open the file.
    e.preventDefault();
    if (dialogOpen()) return;
    const file = [...e.dataTransfer.files].find(isImportable);
    if (file) onFile(file);
    else onUnsupported();
  });
}
