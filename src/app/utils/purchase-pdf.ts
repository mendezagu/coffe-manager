// Lectura de una factura en PDF para "Cargar compra". Solo sirve con PDF que tienen texto: una foto o un escaneo no.
import { Cell, detectColumns } from './purchase-import';

/** Un pedazo de texto del PDF con su lugar en la página. */
export interface PdfText {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Box {
  text: string;
  left: number;
  right: number;
}

// Junta los pedazos en renglones (misma altura) y los renglones en celdas (separadas por un espacio grande).
function toLines(items: PdfText[]): Box[][] {
  const sorted = items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PdfText[][] = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last[0].y - item.y) <= 3) last.push(item);
    else lines.push([item]);
  }
  return lines.map((line) => {
    const boxes: Box[] = [];
    for (const item of line.sort((a, b) => a.x - b.x)) {
      const last = boxes[boxes.length - 1];
      const gap = last ? item.x - last.right : Infinity;
      if (last && gap < (item.height || 10) * 0.8) {
        last.text += (gap > (item.height || 10) * 0.15 ? ' ' : '') + item.str;
        last.right = Math.max(last.right, item.x + item.width);
      } else boxes.push({ text: item.str, left: item.x, right: item.x + item.width });
    }
    return boxes.map((b) => ({ ...b, text: b.text.replace(/\s+/g, ' ').trim() }));
  });
}

/**
 * De las páginas del PDF a una tabla. Si se encuentran los títulos (Producto, Cantidad…), la tabla empieza ahí y cada dato
 * va a la columna cuyo título tiene más cerca; si no, se devuelven los renglones con más de un dato, para preguntar qué es cada uno.
 */
export function pagesToTable(pages: PdfText[][]): Cell[][] {
  const lines = pages.flatMap(toLines);
  const headerAt = lines.findIndex((line) => {
    if (line.length < 2) return false;
    const found = detectColumns([line.map((b) => b.text)]);
    return found.hasHeader && found.fields.includes('quantity');
  });
  if (headerAt < 0) return lines.filter((l) => l.length >= 2).map((l) => l.map((b) => b.text));

  const header = lines[headerAt];
  const titles = header.map((b) => b.text);
  const rows: Cell[][] = [titles];
  const distance = (a: Box, b: Box) => Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right));
  const middle = (b: Box) => (b.left + b.right) / 2;
  for (const line of lines.slice(headerAt + 1)) {
    if (line.length < 2 || line.map((b) => b.text).join('|') === titles.join('|')) continue;
    const row: string[] = titles.map(() => '');
    for (const box of line) {
      let best = 0;
      header.forEach((h, i) => {
        const d = distance(box, h) - distance(box, header[best]);
        if (d < 0 || (d === 0 && Math.abs(middle(box) - middle(h)) < Math.abs(middle(box) - middle(header[best])))) best = i;
      });
      row[best] = row[best] ? row[best] + ' ' + box.text : box.text;
    }
    rows.push(row);
  }
  return rows;
}

export async function readPdf(buffer: ArrayBuffer): Promise<Cell[][]> {
  // Se baja recién cuando alguien importa un PDF. El segundo import deja el lector corriendo sin un worker aparte.
  const [pdfjs] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf') as Promise<any>,
    // @ts-ignore: no trae tipos
    import('pdfjs-dist/legacy/build/pdf.worker.entry'),
  ]);
  const lib = pdfjs.getDocument ? pdfjs : pdfjs.default;
  // isEvalSupported: false evita que un PDF armado a propósito ejecute código (CVE-2024-4367)
  const doc = await lib.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise;
  try {
    const pages: PdfText[][] = [];
    for (let n = 1; n <= Math.min(doc.numPages, 20); n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      pages.push(content.items.filter((i: any) => typeof i.str === 'string').map((i: any) => ({ str: i.str, x: i.transform[4], y: i.transform[5], width: i.width, height: i.height })));
    }
    return pagesToTable(pages);
  } finally {
    await doc.destroy();
  }
}
