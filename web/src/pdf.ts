// Läser ut texten ur en PDF i webbläsaren. Filen skickas aldrig till servern.
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

/** En rad per höjd på sidan, textbitarna från vänster till höger åtskilda med " | ". */
export async function pdfLines(file: File): Promise<string[]> {
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const doc = await task.promise;
    const lines: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const { items } = await (await doc.getPage(p)).getTextContent();
      const rows: { y: number; items: { x: number; s: string }[] }[] = [];
      for (const item of items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const [x, y] = [item.transform[4] as number, item.transform[5] as number];
        let row = rows.find((r) => Math.abs(r.y - y) < 3);
        if (!row) rows.push(row = { y, items: [] });
        row.items.push({ x, s: item.str.trim() });
      }
      rows.sort((a, b) => b.y - a.y);
      lines.push(...rows.map((r) => r.items.sort((a, b) => a.x - b.x).map((i) => i.s).join(' | ')));
    }
    return lines;
  } finally {
    await task.destroy();
  }
}
