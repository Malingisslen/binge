// Some TMDB titles carry punctuation in the title itself (a leading quote mark, an
// ellipsis), and a plain compare puts every one of them before "A". The alphabetical
// position is taken from the first letter or digit instead.
function sortKey(title: string): string {
  return title.replace(/^[^\p{L}\p{N}]+/u, '') || title;
}

// Firestore documents are not validated on read, and an older or imported one can lack its
// title; a sort that throws takes the whole list view down, so a missing title sorts as empty.
export function compareTitles(a: string | null | undefined, b: string | null | undefined): number {
  const x = a ?? '';
  const y = b ?? '';
  return sortKey(x).localeCompare(sortKey(y), 'sv') || x.localeCompare(y, 'sv');
}
