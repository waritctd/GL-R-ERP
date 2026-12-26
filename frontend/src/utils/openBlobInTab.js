/** Opens a file in a new tab. The tab is opened in the tap (a phone blocks a window opened after an await), then pointed at
 * the blob. Resolves 'ok', 'blocked' (the browser refused the tab) or 'failed' (the fetch failed: the blank tab is closed). */
export async function openBlobInTab(getBlob) {
  const tab = window.open('', '_blank');
  if (!tab) return 'blocked';
  try {
    const blob = await getBlob();
    const url = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: 'application/pdf' }));
    tab.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return 'ok';
  } catch {
    tab.close();
    return 'failed';
  }
}
