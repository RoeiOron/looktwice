/**
 * Optimal-string-alignment distance: the number of single-letter edits
 * (insert, delete, replace, or swap two neighbours) that turn `a` into `b`.
 *
 *   editDistance("steam", "stema") === 1   // swapped letters, the most common typosquat
 *   editDistance("roblox", "roblex") === 1
 */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  // table[i][j] = distance between the first i letters of a and the first j letters of b.
  const table: number[][] = [];
  const cell = (i: number, j: number) => table[i]?.[j] ?? 0;

  for (let i = 0; i <= a.length; i++) {
    const row: number[] = [];
    for (let j = 0; j <= b.length; j++) {
      if (i === 0) {
        row.push(j);
        continue;
      }
      if (j === 0) {
        row.push(i);
        continue;
      }
      const replaceCost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        cell(i - 1, j) + 1, // delete
        (row[j - 1] ?? 0) + 1, // insert
        cell(i - 1, j - 1) + replaceCost, // replace (or keep)
      );
      const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      if (swapped) best = Math.min(best, cell(i - 2, j - 2) + 1);
      row.push(best);
    }
    table.push(row);
  }
  return cell(a.length, b.length);
}
