/**
 * «تنزيل PDF»: opens the browser's print window on the page's paper version, with the file name
 * set to the report's name, so choosing «Save as PDF» gives a ready, named file.
 */
export function printToPdf(fileName: string) {
  const title = document.title
  document.title = fileName.replace(/[\\/:*?"<>|]/g, ' ').trim()
  const restore = () => { document.title = title; window.removeEventListener('afterprint', restore) }
  window.addEventListener('afterprint', restore)
  window.print()
  // Some browsers return from print() before showing the window; restore a little later in that case.
  window.setTimeout(restore, 1500)
}
