// Lectura de una compra desde texto pegado, un CSV o un Excel (.xlsx), para llenar los renglones de "Cargar compra".
// Todo se lee en el navegador; nada se guarda hasta que la persona revisa y toca "Guardar compra".

export type Cell = string | number;
export type Field = 'name' | 'quantity' | 'unit' | 'paid' | 'ignore';

export interface ImportedLine {
  name: string;
  quantity: number | null;
  unit: string;
  paid: number | null;
  warn: string;
}

const UNITS: Record<string, string> = {
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogramo: 'kg', kilogramos: 'kg',
  g: 'g', gr: 'g', grs: 'g', gramo: 'g', gramos: 'g',
  l: 'l', lt: 'l', lts: 'l', litro: 'l', litros: 'l',
  ml: 'ml', cc: 'ml', mililitro: 'ml', mililitros: 'ml',
  u: 'unidad', un: 'unidad', uni: 'unidad', unid: 'unidad', unidad: 'unidad', unidades: 'unidad',
};

const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

export function unitOf(text: string): string | null {
  return UNITS[plain(text).replace(/\.$/, '')] ?? null;
}

/** "24.000", "$ 1.250,50", "12,5" o un número de Excel. null si está vacío o no es un número. */
export function toNumber(value: Cell | undefined): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const t = (value ?? '').replace(/[$\s]/g, '');
  if (!t || !/^[\d.,]+$/.test(t)) return null;
  let n: number;
  if (t.includes(',') && t.includes('.') && t.lastIndexOf('.') > t.lastIndexOf(',')) n = Number(t.replace(/,/g, ''));
  else if (t.includes(',')) n = Number(t.replace(/\./g, '').replace(',', '.'));
  else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) n = Number(t.replace(/\./g, ''));
  else n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const NUM = String.raw`\$?\s*\d[\d.,]*`;

/** Una línea escrita a mano: "leche 20 l 24000", "25 kg harina $ 18.750", "vasos 300". */
export function parseListLine(raw: string): ImportedLine | null {
  const line = raw.replace(/^[\s\-*•·]+/, '').replace(/\s+/g, ' ').trim();
  if (!line) return null;
  const clean = (s: string) => s.replace(/(^|\s)(de|x|a|por)(?=\s|$)/gi, ' ').replace(/[-:;|$]+/g, ' ').replace(/\s+/g, ' ').trim();

  const re = /(\d[\d.,]*)\s*([a-záéíóú]+)\.?(?=\s|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const unit = unitOf(m[2]);
    if (!unit) continue;
    let before = line.slice(0, m.index);
    let after = line.slice(m.index + m[0].length);
    let paid: number | null = null;
    const tail = after.match(new RegExp(`(${NUM})\\s*$`));
    if (tail) {
      paid = toNumber(tail[1]);
      after = after.slice(0, tail.index);
    }
    return { name: clean(before) || clean(after), quantity: toNumber(m[1]), unit, paid, warn: '' };
  }

  // sin unidad: el primer número del final es la cantidad y, si hay otro, lo que se pagó
  const two = line.match(new RegExp(`^(.*?\\S)\\s+(\\d[\\d.,]*)\\s+(${NUM})$`));
  if (two) return { name: clean(two[1]), quantity: toNumber(two[2]), unit: 'unidad', paid: toNumber(two[3]), warn: '' };
  const one = line.match(/^(.*?\S)\s+(\d[\d.,]*)$/);
  if (one) return { name: clean(one[1]), quantity: toNumber(one[2]), unit: 'unidad', paid: null, warn: '' };
  return { name: clean(line), quantity: null, unit: 'unidad', paid: null, warn: '' };
}

export function parseList(text: string): ImportedLine[] {
  return text.split(/\r?\n/).map(parseListLine).filter((l): l is ImportedLine => !!l);
}

/** CSV o celdas pegadas desde una planilla. El separador sale de la primera línea: tab, punto y coma o coma. */
export function parseDelimited(text: string): Cell[][] {
  const first = text.split(/\r?\n/, 1)[0];
  const sep = first.includes('\t') ? '\t' : first.includes(';') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some((v) => v !== ''));
}

// ---- .xlsx: es un zip con XML adentro; se lee solo la primera hoja ----

async function unzip(buffer: ArrayBuffer, wanted: (name: string) => boolean): Promise<Record<string, string>> {
  const view = new DataView(buffer);
  let end = -1;
  for (let i = buffer.byteLength - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('not a zip');
  const out: Record<string, string> = {};
  const decoder = new TextDecoder();
  let p = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const header = view.getUint32(p + 42, true);
    const name = decoder.decode(new Uint8Array(buffer, p + 46, nameLen));
    if (wanted(name)) {
      const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
      const bytes = new Uint8Array(buffer, start, size);
      if (method === 0) out[name] = decoder.decode(bytes);
      else {
        const stream = new Blob([bytes]).stream().pipeThrough(new (window as any).DecompressionStream('deflate-raw'));
        out[name] = await new Response(stream).text();
      }
    }
    p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return out;
}

const decodeXml = (s: string) =>
  s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

const textOf = (xml: string) =>
  decodeXml([...xml.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => m[1]).join(''));

export async function readXlsx(buffer: ArrayBuffer): Promise<Cell[][]> {
  const files = await unzip(buffer, (n) => n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels' || n === 'xl/sharedStrings.xml' || n.startsWith('xl/worksheets/sheet'));
  let path = 'xl/worksheets/sheet1.xml';
  const rid = files['xl/workbook.xml']?.match(/<(?:\w+:)?sheet\b[^>]*\br:id="([^"]+)"/)?.[1];
  if (rid) {
    const rel = [...(files['xl/_rels/workbook.xml.rels'] ?? '').matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${rid}"`));
    const target = rel?.match(/Target="([^"]+)"/)?.[1];
    if (target) path = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
  }
  const sheet = files[path];
  if (!sheet) throw new Error('no sheet');
  const shared = [...(files['xl/sharedStrings.xml'] ?? '').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => textOf(m[1]));
  const rows: Cell[][] = [];
  for (const rowMatch of sheet.matchAll(/<(?:\w+:)?row\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const row: Cell[] = [];
    for (const c of (rowMatch[1] ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const attrs = c[1], body = c[2] ?? '';
      const letters = attrs.match(/\br="([A-Z]+)/)?.[1];
      const col = letters ? [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : row.length;
      if (col > 100) continue;
      const type = attrs.match(/\bt="(\w+)"/)?.[1];
      const v = body.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
      let value: Cell = '';
      if (type === 's') value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = textOf(body);
      else if (type === 'str') value = decodeXml(v ?? '');
      else if (v !== undefined && type !== 'e') value = Number(v);
      while (row.length < col) row.push('');
      row[col] = typeof value === 'string' ? value.trim() : value;
    }
    if (row.some((v) => v !== '')) rows.push(row);
  }
  return rows;
}

// ---- de la tabla a los renglones ----

const HEADERS: [Field, RegExp][] = [
  ['unit', /^(unidad( de medida)?|u\.?m\.?|medida)$/],
  ['quantity', /^(cant(idad)?\.?|cuanto|kilos|peso)$/],
  ['paid', /(importe|total|precio|costo|monto|pagado|subtotal)/],
  ['name', /(producto|insumo|descripcion|articulo|nombre|detalle|item|mercaderia)/],
];

// priceClear: el título de la columna de plata dice sin dudas si es el total o el precio por unidad
export function detectColumns(rows: Cell[][]): { hasHeader: boolean; fields: Field[]; priceIsUnit: boolean; priceClear: boolean } {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const fields: Field[] = Array(width).fill('ignore');
  const first = rows[0] ?? [];
  let priceIsUnit = false;
  let priceClear = true;
  first.forEach((cell, c) => {
    const h = plain(String(cell));
    const found = HEADERS.find(([f, re]) => re.test(h) && !fields.includes(f))?.[0];
    if (found) {
      fields[c] = found;
      if (found === 'paid') {
        priceIsUnit = /unit|c\/u|por /.test(h);
        priceClear = priceIsUnit || /importe|total|monto|pagado/.test(h);
      }
    }
  });
  if (fields.includes('name')) return { hasHeader: true, fields, priceIsUnit, priceClear };
  // sin encabezado: la primera columna de texto es el nombre; después, cantidad, unidad y precio
  fields.fill('ignore');
  for (let c = 0; c < width; c++) {
    const v = first[c];
    if (v === undefined || v === '') continue;
    if (toNumber(v) !== null) {
      if (!fields.includes('quantity')) fields[c] = 'quantity';
      else if (!fields.includes('paid')) fields[c] = 'paid';
    } else if (unitOf(String(v))) {
      if (!fields.includes('unit')) fields[c] = 'unit';
    } else if (!fields.includes('name')) fields[c] = 'name';
  }
  return { hasHeader: false, fields, priceIsUnit: false, priceClear: !fields.includes('paid') };
}

export function tableToLines(rows: Cell[][], fields: Field[], priceIsUnit: boolean): ImportedLine[] {
  const at = (row: Cell[], f: Field) => (fields.indexOf(f) >= 0 ? row[fields.indexOf(f)] : undefined);
  const out: ImportedLine[] = [];
  for (const row of rows) {
    const name = String(at(row, 'name') ?? '').trim();
    if (!name || /^(sub)?total\b/i.test(plain(name))) continue;
    const rawQty = at(row, 'quantity');
    let quantity = toNumber(rawQty);
    let unitText = String(at(row, 'unit') ?? '').trim();
    if (quantity === null && typeof rawQty === 'string') {
      // la cantidad y la unidad en la misma celda: "20 kg"
      const both = rawQty.match(/^([\d.,]+)\s*([^\d\s]+)$/);
      if (both) {
        quantity = toNumber(both[1]);
        unitText = unitText || both[2];
      }
    }
    const unit = unitText ? unitOf(unitText) : 'unidad';
    let paid = toNumber(at(row, 'paid'));
    if (paid !== null && priceIsUnit) paid = quantity === null ? null : Math.round(paid * quantity * 100) / 100;
    out.push({ name, quantity, unit: unit ?? 'unidad', paid, warn: unit ? '' : `No conozco la unidad «${unitText}»: revisá la cantidad y la unidad` });
  }
  return out;
}
