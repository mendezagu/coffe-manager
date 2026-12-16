import { Component, EventEmitter, Input, OnInit, Output } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ConfirmService } from 'src/app/components/confirm-dialog/confirm-dialog.component';
import { InventoryService, StockItem, STOCK_UNITS, errorText } from 'src/app/services/inventory.service';
import { Cell, Field, ImportedLine, detectColumns, parseDelimited, parseList, readXlsx, tableToLines } from 'src/app/utils/purchase-import';
import { readPdf } from 'src/app/utils/purchase-pdf';
import { DuplicateMatch, PastPurchase, findDuplicate, groupPurchases } from 'src/app/utils/purchase-duplicate';
import { categoryOf, guessCategory } from 'src/app/utils/stock-category';
import { convertQty, costUnitLabel, formatQty, namesSimilar, normalizeName, toShownCost, unitShort } from 'src/app/utils/stock';

interface Row {
  id: number;
  name: string;
  quantity: number | null;
  unit: string;
  paid: string;
  min: number | null; // avisar cuando baje de, en la unidad del renglón
  minTouched?: boolean; // si no lo tocó, se propone la mitad del stock
  category?: string; // solo si la eligió; si no, se muestra la sugerida
  warn?: string; // algo para revisar en un renglón que vino de una lista o un archivo
}

/** Lo que se pagó, como se escribe acá: "100.000", "1.250,50" o "1250.5". null = vacío; NaN = no se entiende. */
export function parseMoney(text: string): number | null {
  const t = text.replace(/[$\s]/g, '');
  if (!t) return null;
  if (!/^[\d.,]+$/.test(t)) return NaN;
  if (t.includes(',')) return Number(t.replace(/\./g, '').replace(',', '.'));
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, ''));
  return Number(t);
}

// Carga de una factura entera: un renglón por cosa que llegó, con lo que se pagó.
@Component({
  selector: 'app-inventory-purchase',
  templateUrl: './inventory-purchase.component.html',
})
export class InventoryPurchaseComponent implements OnInit {
  @Input() items: StockItem[] = [];
  // Se llega desde "Carga masiva": arranca con la lista para pegar ya abierta
  @Input() startWithPaste = false;
  // Se llega desde "Crear insumo" en una receta: el primer renglón ya trae lo que se estaba buscando
  @Input() initialName = '';
  @Output() saved = new EventEmitter<void>();
  @Output() closed = new EventEmitter<void>();

  supplier = '';
  note = '';
  busy = false;
  private nextId = 1;
  rows: Row[] = [this.emptyRow()];
  lastCosts: Record<string, number> = {};

  formatQty = formatQty;
  unitShort = unitShort;

  constructor(private inventory: InventoryService, private snackBar: MatSnackBar, private confirmDialog: ConfirmService) {}

  // Compras anteriores, para avisar si esta se parece a una que ya se cargó
  private past: PastPurchase[] = [];

  get duplicate(): DuplicateMatch | null {
    return findDuplicate(this.past, this.filled.map((r) => ({ stockItemId: this.item(r)?._id ?? null, quantity: this.storedQty(r) })));
  }

  private duplicateText(d: DuplicateMatch): string {
    const when = d.purchase.date.toLocaleDateString('es-AR', { day: 'numeric', month: 'long' }) + ' a las ' + d.purchase.date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
    const who = d.purchase.by ? `${d.purchase.by} cargó` : 'se cargó';
    const from = d.purchase.supplier ? ` de ${d.purchase.supplier}` : '';
    if (d.total === 1) return `El ${when} ${who} este mismo insumo con la misma cantidad${from}.`;
    const same = d.matched === d.total ? `los ${d.total} insumos son los mismos, con las mismas cantidades` : `${d.matched} de estos ${d.total} insumos son los mismos, con las mismas cantidades`;
    return `El ${when} ${who} una compra${from} muy parecida: ${same}.`;
  }

  get duplicateMessage(): string {
    const d = this.duplicate;
    return d ? this.duplicateText(d) : '';
  }

  ngOnInit() {
    // si no llega, se puede cargar igual; solo no va a haber aviso
    this.inventory.movements({ type: 'PURCHASE', limit: 500 }).subscribe({ next: (m) => (this.past = groupPurchases(m)), error: () => {} });
    if (this.startWithPaste) this.importMode = 'paste';
    if (this.initialName) this.rows[0].name = this.initialName.slice(0, 60);
    // la comparación con la compra anterior es un extra: si no llega, se puede cargar igual
    this.inventory.lastCosts().subscribe({ next: (c) => (this.lastCosts = c), error: () => {} });
  }

  // ---- pegar una lista o importar un archivo ----
  importMode: 'none' | 'paste' | 'columns' = 'none';
  pasteText = '';
  importError = '';
  fileName = '';
  table: Cell[][] = [];
  fields: Field[] = [];
  hasHeader = true;
  priceIsUnit = false;
  // solo se pregunta lo que no se pudo deducir del archivo
  askColumns = false;
  askPrice = false;
  readonly fieldOptions: { value: Field; label: string }[] = [
    { value: 'name', label: 'Qué llegó' },
    { value: 'quantity', label: 'Cuánto llegó' },
    { value: 'unit', label: 'Unidad' },
    { value: 'paid', label: 'Cuánto pagaste' },
    { value: 'ignore', label: 'No importar' },
  ];

  openPaste() {
    this.importError = '';
    this.importMode = this.importMode === 'paste' ? 'none' : 'paste';
  }

  closeImport() {
    this.importMode = 'none';
    this.importError = '';
    this.table = [];
  }

  usePasted() {
    const text = this.pasteText;
    if (!text.trim()) return;
    this.importError = '';
    // celdas copiadas de una planilla vienen separadas por tabulaciones
    if (text.includes('\t')) return this.openTable(parseDelimited(text), 'lo que pegaste');
    this.addLines(parseList(text));
    this.pasteText = '';
  }

  async onFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.importError = '';
    if (file.size > 5_000_000) {
      this.importError = 'El archivo es muy grande (máximo 5 MB).';
      return;
    }
    if (/\.xls$/i.test(file.name)) {
      this.importError = 'Ese es un Excel del formato viejo (.xls). Abrilo y guardalo como .xlsx.';
      return;
    }
    if (!/\.(xlsx|csv|txt|pdf)$/i.test(file.name)) {
      this.importError = 'Se pueden importar archivos Excel (.xlsx), CSV o PDF.';
      return;
    }
    try {
      let rows: Cell[][];
      if (/\.xlsx$/i.test(file.name)) rows = await readXlsx(await file.arrayBuffer());
      else if (/\.pdf$/i.test(file.name)) {
        rows = await readPdf(await file.arrayBuffer());
        if (!rows.length) {
          this.importError = 'No encontré texto para leer en ese PDF. Si es una foto o una factura escaneada, todavía no se puede importar.';
          return;
        }
      } else {
        const bytes = await file.arrayBuffer();
        let text = new TextDecoder().decode(bytes);
        // Excel en Windows suele guardar el CSV en Latin-1: sin esto se rompen los acentos
        if (text.includes('\ufffd')) text = new TextDecoder('windows-1252').decode(bytes);
        rows = parseDelimited(text);
      }
      this.openTable(rows, file.name);
    } catch {
      this.importError = 'No pude leer ese archivo. Probá guardarlo de nuevo, o copiá las celdas y usá Pegar lista.';
    }
  }

  private openTable(rows: Cell[][], name: string) {
    if (!rows.length) {
      this.importError = 'No encontré ningún dato ahí.';
      return;
    }
    this.table = rows;
    this.fileName = name;
    const found = detectColumns(rows);
    this.fields = found.fields;
    this.hasHeader = found.hasHeader;
    this.priceIsUnit = found.priceIsUnit;
    this.askColumns = !found.hasHeader || !this.fields.includes('name') || !this.fields.includes('quantity');
    this.askPrice = !found.priceClear;
    if (!this.askColumns && !this.askPrice) return this.useTable();
    this.importMode = 'columns';
  }

  // La pregunta del precio, con los números de la primera fila para que se entienda
  get priceExample(): { name: string; qty: string; price: string; perUnit: string } | null {
    const row = this.dataRows[0];
    if (!row) return null;
    const line = tableToLines([row], this.fields, false)[0];
    if (!line || !line.quantity || line.paid === null) return null;
    const n = (v: number) => '$ ' + v.toLocaleString('es-AR', { maximumFractionDigits: 2 });
    return { name: line.name, qty: `${line.quantity.toLocaleString('es-AR')} ${unitShort(line.unit)}`, price: n(line.paid), perUnit: unitShort(line.unit) };
  }

  get dataRows(): Cell[][] {
    return this.hasHeader ? this.table.slice(1) : this.table;
  }

  columnTitle(c: number): string {
    const head = this.hasHeader ? String(this.table[0]?.[c] ?? '') : '';
    return head || 'Columna ' + (c + 1);
  }

  columnSample(c: number): string {
    return String(this.dataRows[0]?.[c] ?? '');
  }

  // cada dato sale de una sola columna: al elegirlo en otra, la anterior deja de importarse
  setField(c: number, field: Field) {
    this.fields = this.fields.map((f, i) => (i === c ? field : f === field && field !== 'ignore' ? 'ignore' : f));
  }

  useTable() {
    if (!this.fields.includes('name')) {
      this.importError = 'Elegí cuál es la columna de «Qué llegó».';
      return;
    }
    this.importError = '';
    this.addLines(tableToLines(this.dataRows, this.fields, this.priceIsUnit));
  }

  private addLines(lines: ImportedLine[]) {
    if (!lines.length) {
      this.importError = 'No encontré ningún renglón para cargar.';
      return;
    }
    const added: Row[] = lines.map((l) => {
      const row: Row = {
        id: this.nextId++,
        name: l.name.slice(0, 60),
        quantity: l.quantity,
        unit: l.unit,
        paid: l.paid === null ? '' : l.paid.toLocaleString('es-AR', { maximumFractionDigits: 2 }),
        min: null,
        warn: l.warn,
      };
      const found = this.item(row);
      if (found && convertQty(1, row.unit, found.unit) === null) {
        // no se adivina la conversión: se deja la cantidad vacía para que la escriba
        row.warn = `Decía ${l.quantity ?? ''} ${unitShort(l.unit)}, pero «${found.name}» se cuenta en ${unitShort(found.unit)}: escribí cuánto llegó`;
        row.quantity = null;
        row.unit = found.unit;
      }
      return row;
    });
    this.rows = [...this.filled, ...added];
    this.closeImport();
    this.notify(added.length === 1 ? 'Agregué 1 renglón. Revisalo y guardá.' : `Agregué ${added.length} renglones. Revisalos y guardá.`);
  }

  private emptyRow(): Row {
    return { id: this.nextId++, name: '', quantity: null, unit: 'unidad', paid: '', min: null };
  }

  trackRow = (_: number, r: Row) => r.id;

  addRow() {
    this.rows.push(this.emptyRow());
  }

  removeRow(row: Row) {
    this.rows = this.rows.filter((r) => r !== row);
    if (!this.rows.length) this.rows = [this.emptyRow()];
  }

  item(row: Row): StockItem | null {
    const key = normalizeName(row.name);
    return (key && this.items.find((i) => normalizeName(i.name) === key)) || null;
  }

  onName(row: Row) {
    const found = this.item(row);
    // al elegir un insumo, la unidad arranca en la que se suele comprar (kilos o litros)
    if (found && !this.units(row).some((u) => u.value === row.unit)) row.unit = found.unit === 'g' ? 'kg' : found.unit === 'ml' ? 'l' : found.unit;
  }

  units(row: Row) {
    const found = this.item(row);
    return found ? STOCK_UNITS.filter((u) => convertQty(1, u.value, found.unit) !== null) : STOCK_UNITS;
  }

  similar(row: Row): StockItem | null {
    if (this.item(row) || row.name.trim().length < 3) return null;
    return this.items.find((i) => namesSimilar(i.name, row.name)) ?? null;
  }

  useItem(row: Row, item: StockItem) {
    row.name = item.name;
    this.onName(row);
  }

  category(row: Row): string {
    if (row.category !== undefined) return row.category;
    const found = this.item(row);
    return found ? categoryOf(found, this.items) : guessCategory(row.name, this.items);
  }

  private storedUnit(row: Row): string {
    return this.item(row)?.unit ?? row.unit;
  }

  private storedQty(row: Row): number | null {
    if (!row.quantity || row.quantity <= 0) return null;
    return convertQty(row.quantity, row.unit, this.storedUnit(row));
  }

  // El aviso del renglón: lo que escribió o, mientras no lo toque, la mitad de lo que va a tener.
  // Un insumo que ya tiene su aviso cargado lo conserva.
  minValue(row: Row): number | null {
    if (row.minTouched) return row.min;
    const found = this.item(row);
    if ((found?.minStock ?? 0) > 0) return null;
    if (this.storedQty(row) === null) return null;
    const total = found ? convertQty(this.after(row, found), found.unit, row.unit) : row.quantity;
    if (total === null || !(total > 0)) return null;
    return row.unit === 'unidad' ? Math.floor(total / 2) : Math.round(total * 50) / 100;
  }

  setMin(row: Row, value: number | null) {
    row.min = value;
    row.minTouched = true;
  }

  private storedMin(row: Row): number | null {
    const min = this.minValue(row);
    if (min === null || min < 0) return null;
    return min === 0 ? 0 : convertQty(min, row.unit, this.storedUnit(row));
  }

  isEmpty(row: Row): boolean {
    return !row.name.trim() && !row.quantity && !row.paid.trim();
  }

  isReady(row: Row): boolean {
    const paid = parseMoney(row.paid);
    const qty = this.storedQty(row);
    return !!row.name.trim() && qty !== null && qty >= 0.0001 && (paid === null || (Number.isFinite(paid) && paid >= 0)) && (row.min === null || this.storedMin(row) !== null);
  }

  problem(row: Row): string {
    if (this.isEmpty(row) || this.isReady(row)) return '';
    if (!row.name.trim()) return 'Falta qué llegó';
    if (!row.quantity || row.quantity <= 0) return 'Falta cuánto llegó';
    const paid = parseMoney(row.paid);
    if (paid !== null && !Number.isFinite(paid)) return 'No entiendo cuánto pagaste: escribí solo el número';
    if (row.min !== null && this.storedMin(row) === null) return 'Revisá el número del aviso';
    return 'Revisá la cantidad';
  }

  // Stock antes y después de esta compra, contando todos los renglones del mismo insumo
  after(row: Row, item: StockItem): number {
    return this.rows.filter((r) => this.item(r) === item).reduce((sum, r) => sum + (this.storedQty(r) ?? 0), item.onHand);
  }

  cost(row: Row): { text: string; compare: string; tone: string } | null {
    const paid = parseMoney(row.paid);
    const qty = this.storedQty(row);
    if (paid === null || !Number.isFinite(paid) || !qty) return null;
    const unit = this.storedUnit(row);
    const perUnit = paid / qty;
    const shown = toShownCost(perUnit, unit).toLocaleString('es-AR', { maximumFractionDigits: 2 });
    const label = unit === 'unidad' ? 'cada uno' : 'el ' + costUnitLabel(unit);
    const item = this.item(row);
    const last = item ? this.lastCosts[item._id] : undefined;
    let compare = item ? '' : 'primera compra';
    let tone = 'text-sage-600';
    if (last && last > 0) {
      const pct = Math.round((perUnit / last - 1) * 100);
      if (pct > 0) {
        compare = `▲ ${pct}% más caro que la última vez`;
        tone = 'text-cafe-amber-800';
      } else if (pct < 0) {
        compare = `▼ ${-pct}% más barato que la última vez`;
        tone = 'text-cafe-green-700';
      } else {
        compare = '= igual que la última vez';
      }
    }
    return { text: `$ ${shown} ${label}`, compare, tone };
  }

  get filled(): Row[] {
    return this.rows.filter((r) => !this.isEmpty(r));
  }

  get total(): number {
    return this.filled.reduce((sum, r) => {
      const paid = parseMoney(r.paid);
      return sum + (paid !== null && Number.isFinite(paid) ? paid : 0);
    }, 0);
  }

  get canSave(): boolean {
    return !this.busy && this.filled.length > 0 && this.filled.every((r) => this.isReady(r));
  }

  cancel() {
    const onlyPrefill = this.filled.length === 1 && this.filled[0].name === this.initialName && !this.filled[0].quantity && !this.filled[0].paid.trim();
    if (!this.filled.length || onlyPrefill) return this.closed.emit();
    this.confirmDialog
      .ask({ title: '¿Salir sin guardar?', message: 'Se pierden los renglones de esta compra.', confirmText: 'Salir', cancelText: 'Seguir cargando', tone: 'danger', icon: 'logout' })
      .subscribe((ok) => ok && this.closed.emit());
  }

  save(acceptedDuplicate = false) {
    if (!this.canSave) return;
    // un insumo nuevo escrito en dos renglones se crearía dos veces
    const fresh = this.filled.filter((r) => !this.item(r)).map((r) => normalizeName(r.name));
    if (new Set(fresh).size !== fresh.length) {
      this.notify('Hay un insumo nuevo repetido: juntalo en un solo renglón');
      return;
    }
    if (this.filled.length > 100) {
      this.notify('Se pueden guardar hasta 100 renglones por compra. Partila en dos.');
      return;
    }
    const dup = this.duplicate;
    if (dup && !acceptedDuplicate) {
      this.confirmDialog
        .ask({ title: 'Puede que esta compra esté repetida', message: `${this.duplicateText(dup)} Si la guardás, el stock se suma otra vez.`, confirmText: 'Guardar igual', cancelText: 'Revisar', tone: 'danger', icon: 'warning' })
        .subscribe((ok) => ok && this.save(true));
      return;
    }
    this.busy = true;
    const lines = this.filled.map((r) => {
      const found = this.item(r);
      const paid = parseMoney(r.paid);
      const min = this.storedMin(r);
      // a uno nuevo se le guarda la sugerida; a uno que ya estaba, solo si la cambió acá
      const category = found ? r.category : this.category(r) || undefined;
      return {
        ...(category === undefined ? {} : { category }),
        ...(found ? { stockItemId: found._id } : { name: r.name.trim(), unit: r.unit }),
        quantity: this.storedQty(r) as number,
        ...(paid === null ? {} : { totalCost: paid }),
        ...(min === null ? {} : { minStock: min }),
      };
    });
    this.inventory.purchaseMany({ lines, supplier: this.supplier.trim(), note: this.note.trim() }).subscribe({
      next: () => {
        this.busy = false;
        this.notify('Compra guardada');
        this.saved.emit();
      },
      error: (err) => {
        this.busy = false;
        this.notify(errorText(err, 'No se pudo guardar la compra'));
      },
    });
  }

  private notify(message: string) {
    this.snackBar.open(message, 'Cerrar', { duration: 3500 });
  }
}
