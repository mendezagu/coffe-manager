import { Component, EventEmitter, Input, OnChanges, OnInit, Output } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { parseMoney } from './inventory-purchase.component';
import { convertQty } from 'src/app/utils/stock';
import { categoryOf } from 'src/app/utils/stock-category';
import { groupPurchases } from 'src/app/utils/purchase-duplicate';
import { ConfirmService } from 'src/app/components/confirm-dialog/confirm-dialog.component';
import { DishRecipe, InventoryService, StockItem, STOCK_UNITS, errorText } from 'src/app/services/inventory.service';
import { MAX_BULK_LINES, ParsedStockLine, STATUS_LABELS, costUnitLabel, formatQty, parseStockLines, toShownCost, toStoredCost, unitShort } from 'src/app/utils/stock';
import { of } from 'rxjs';
import { catchError, concatMap, map, mergeMap, toArray } from 'rxjs/operators';
import { from } from 'rxjs';

type PanelMode = 'waste' | 'adjust' | 'edit';

// Con menos ventas posibles que esto, el insumo se marca aunque no tenga un mínimo cargado
const FEW_SALES = 10;

// Para cuánto alcanza un insumo y cómo se muestra
interface Reach {
  tone: 'ok' | 'low' | 'out' | 'none';
  title: string;
  detail: string;
}

@Component({
  selector: 'app-inventory-stock',
  templateUrl: './inventory-stock.component.html',
})
export class InventoryStockComponent implements OnInit, OnChanges {
  @Input() startPurchase = false;
  @Output() purchased = new EventEmitter<void>();
  @Output() createRecipe = new EventEmitter<void>();
  // Avisa a Inventario cuando cambian los insumos (para actualizar la guía de arranque)
  @Output() changed = new EventEmitter<void>();

  items: StockItem[] = [];
  private dishes: DishRecipe[] = [];
  reach = new Map<string, Reach>();
  loading = true;
  busy = false;
  search = '';
  onlyAlerts = false;

  units = STOCK_UNITS;
  formatQty = formatQty;
  unitShort = unitShort;
  costUnitLabel = costUnitLabel;
  toShownCost = toShownCost;
  statusLabels = STATUS_LABELS;

  // Alta de insumo
  creating = false;
  private autoOpened = false;
  newItem = { name: '', unit: 'unidad', minStock: null as number | null, cost: null as number | null, initial: null as number | null };

  // Panel de una fila (entrada, merma, ajuste o edición)
  panel: { id: string; mode: PanelMode } | null = null;
  form = { quantity: null as number | null, cost: null as number | null, supplier: '', note: '', reason: '', counted: null as number | null, name: '', minStock: null as number | null, active: true, category: null as string | null, costShown: null as number | null, arrived: null as number | null, arrivedUnit: 'unidad', paid: '' };

  constructor(private inventory: InventoryService, private snackBar: MatSnackBar, private confirmDialog: ConfirmService) {}

  ngOnChanges() {
    if (this.startPurchase) this.openPurchase();
  }

  ngOnInit() {
    this.load();
  }

  load() {
    // Las recetas sirven para decir "alcanza para N": si no llegan, la lista se muestra igual
    this.inventory.recipes().subscribe({
      next: (dishes) => {
        this.dishes = dishes;
        this.computeReach();
      },
      error: () => {},
    });
    this.inventory.items().subscribe({
      next: (items) => {
        this.items = items;
        this.computeReach();
        this.loading = false;
        // Sin ningún insumo, "Cargar compra" ya viene abierta: es el primer paso
        if (items.length === 0 && !this.autoOpened) {
          this.autoOpened = true;
          this.buying = true;
        }
        this.changed.emit();
      },
      error: (err) => {
        this.loading = false;
        this.notify(errorText(err, 'No se pudo cargar el inventario'));
      },
    });
  }

  private computeReach() {
    this.reach = new Map(this.items.map((i) => [i._id, this.reachOf(i)]));
  }

  private reachOf(i: StockItem): Reach {
    // Si está en varios platos se cuenta con el que más gasta, para no prometer de más
    let dish = '';
    let spends = 0;
    for (const d of this.dishes) {
      const ing = d.ingredients.find((x) => x.stockItemId === i._id);
      if (ing && ing.quantity > spends) {
        spends = ing.quantity;
        dish = d.name;
      }
    }
    const committed = i.committed > 0 ? `${formatQty(i.committed, i.unit)} pedidos en mesas` : '';
    if (spends > 0) {
      const units = Math.max(0, Math.floor(i.available / spends + 1e-9));
      if (units === 0) return { tone: 'out', title: `No alcanza para ${dish}`, detail: committed || 'Hay que comprar' };
      const low = units < FEW_SALES || i.status !== 'ok';
      return { tone: low ? 'low' : 'ok', title: `Alcanza para ${units.toLocaleString('es-AR')} × ${dish}`, detail: [low ? 'Conviene comprar' : '', committed].filter(Boolean).join(' · ') };
    }
    if (i.usedIn > 0) {
      const title = i.status === 'out' ? 'Agotado' : i.status === 'low' ? 'Queda poco' : 'Hay stock';
      return { tone: i.status, title, detail: committed };
    }
    return { tone: 'none', title: 'Sin receta', detail: '' };
  }

  needsAttention(i: StockItem): boolean {
    const tone = this.reach.get(i._id)?.tone;
    return i.status !== 'ok' || tone === 'low' || tone === 'out';
  }

  costText(i: StockItem): string {
    if (!(i.costPerUnit > 0)) return 'Sin precio de compra';
    const price = toShownCost(i.costPerUnit, i.unit).toLocaleString('es-AR', { maximumFractionDigits: 2 });
    return `$ ${price} ${i.unit === 'unidad' ? 'cada uno' : 'el ' + costUnitLabel(i.unit)}`;
  }

  // '' = todas
  category = '';
  readonly noCategory = 'Sin categoría';
  private categoryCache: { items: StockItem[]; byId: Map<string, string>; chips: { name: string; count: number }[] } | null = null;

  private get categories() {
    if (this.categoryCache?.items !== this.items) {
      const byId = new Map(this.items.map((i) => [i._id, categoryOf(i, this.items) || this.noCategory]));
      const counts = new Map<string, number>();
      for (const c of byId.values()) counts.set(c, (counts.get(c) ?? 0) + 1);
      const chips = [...counts].map(([name, count]) => ({ name, count }))
        .sort((a, b) => Number(a.name === this.noCategory) - Number(b.name === this.noCategory) || a.name.localeCompare(b.name, 'es'));
      this.categoryCache = { items: this.items, byId, chips };
      if (this.category && !counts.has(this.category)) this.category = '';
    }
    return this.categoryCache;
  }

  get categoryChips() {
    return this.categories.chips;
  }

  categoryName(i: StockItem): string {
    return this.categories.byId.get(i._id) ?? this.noCategory;
  }

  get filtered(): StockItem[] {
    const q = this.search.trim().toLowerCase();
    return this.items.filter((i) => (!q || i.name.toLowerCase().includes(q)) && (!this.onlyAlerts || this.needsAttention(i)) && (!this.category || this.categoryName(i) === this.category));
  }

  get alertCount(): number {
    return this.items.filter((i) => i.active && this.needsAttention(i)).length;
  }

  // ---- compra con varios renglones ----

  buying = false;

  // ---- selección para editar varios a la vez ----
  selecting = false;
  selected = new Set<string>();
  editing: StockItem[] | null = null;

  toggleSelecting() {
    this.selecting = !this.selecting;
    this.selected.clear();
    this.panel = null;
  }

  toggleSelected(id: string) {
    if (!this.selected.delete(id)) this.selected.add(id);
  }

  // "Todos" es todo lo que se ve con la búsqueda y el filtro actuales
  get allSelected(): boolean {
    const list = this.filtered;
    return list.length > 0 && list.every((i) => this.selected.has(i._id));
  }

  toggleAll() {
    const all = this.allSelected;
    for (const i of this.filtered) {
      if (all) this.selected.delete(i._id);
      else this.selected.add(i._id);
    }
  }

  selectLatest() {
    this.inventory.movements({ type: 'PURCHASE', limit: 500 }).subscribe({
      next: (movements) => {
        const last = groupPurchases(movements)[0];
        const ids = new Set((last?.lines ?? []).map((l) => l.stockItemId));
        const found = this.items.filter((i) => ids.has(i._id));
        if (!found.length) {
          this.notify('Todavía no hay ninguna compra cargada');
          return;
        }
        this.search = '';
        this.onlyAlerts = false;
        this.category = '';
        this.selected = new Set(found.map((i) => i._id));
        this.notify(found.length === 1 ? 'Seleccioné el insumo de tu última compra' : `Seleccioné los ${found.length} insumos de tu última compra`);
      },
      error: (err) => this.notify(errorText(err, 'No se pudo buscar la última compra')),
    });
  }

  editSelected() {
    const items = this.items.filter((i) => this.selected.has(i._id));
    if (items.length) this.editing = items;
  }

  removeSelected() {
    this.removeMany(this.items.filter((i) => this.selected.has(i._id)));
  }

  // Los que están en alguna receta no se pueden borrar: se avisa cuáles quedan
  removeMany(items: StockItem[]) {
    if (!items.length) return;
    const free = items.filter((i) => !(i.usedIn > 0));
    const used = items.filter((i) => i.usedIn > 0);
    const names = (list: StockItem[]) => list.slice(0, 5).map((i) => i.name).join(', ') + (list.length > 5 ? ` y ${list.length - 5} más` : '');
    if (!free.length) {
      this.confirmDialog.notice(
        used.length === 1 ? `«${used[0].name}» se usa en una receta. Para eliminarlo, primero sacalo de la receta.` : `Estos insumos se usan en recetas: ${names(used)}. Para eliminarlos, primero sacalos de las recetas.`,
        'No se pueden eliminar',
      );
      return;
    }
    const kept = used.length ? ` No se van a tocar ${names(used)}, porque ${used.length === 1 ? 'se usa en una receta' : 'se usan en recetas'}.` : '';
    this.confirmDialog
      .ask({
        title: free.length === 1 ? 'Eliminar 1 insumo' : `Eliminar ${free.length} insumos`,
        message: `Se ${free.length === 1 ? 'va a eliminar' : 'van a eliminar'} ${names(free)}, con su stock y su historial. No se puede deshacer.${kept}`,
        confirmText: 'Eliminar',
        tone: 'danger',
        icon: 'delete',
      })
      .subscribe((ok) => {
        if (!ok) return;
        from(free)
          .pipe(
            mergeMap((i) => this.inventory.deleteItem(i._id).pipe(map(() => null), catchError(() => of(i.name))), 4),
            toArray(),
          )
          .subscribe((results) => {
            const failed = results.filter((n): n is string => !!n);
            const done = results.length - failed.length;
            this.notify(failed.length ? `No se pudo eliminar: ${failed.join(', ')}` : done === 1 ? 'Insumo eliminado' : `Se eliminaron ${done} insumos`);
            this.bulkEditDone(true);
          });
      });
  }

  bulkEditDone(saved: boolean) {
    this.editing = null;
    if (!saved) return;
    this.selecting = false;
    this.selected.clear();
    this.load();
    this.changed.emit();
  }

  massive = false;

  openPurchase(massive = false) {
    this.selecting = false;
    this.selected.clear();
    this.editing = null;
    this.massive = massive;
    this.buying = true;
    this.bulk = false;
    this.creating = false;
    this.panel = null;
  }

  purchaseSaved() {
    this.buying = false;
    this.load();
    this.purchased.emit();
  }

  // ---- alta de varios a la vez ----

  bulk = false;
  bulkText = '';
  bulkBusy = false;
  readonly bulkExample = 'Café en grano 5 kg\nLeche 20 litros\nAzúcar 10 kg\nVasos 200\nCoca-Cola 1.25L 24';
  readonly maxBulk = MAX_BULK_LINES;

  // La vista previa se recalcula en cada ciclo: sin esto el botón "Crear igual" se recrea y el clic se pierde
  trackBulk = (index: number, r: { name: string }) => index + "|" + r.name;

  toggleCreating() {
    this.creating = !this.creating;
    if (this.creating) this.bulk = false;
  }

  toggleBulk() {
    this.bulk = !this.bulk;
    if (this.bulk) this.creating = false;
  }

  useExample() {
    this.bulkText = this.bulkExample;
  }

  private norm(s: string): string {
    return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  // Palabras que cuentan de un nombre ("Granos de café" y "Café en grano" comparten café y grano)
  private tokens(name: string): string[] {
    const stop = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'en', 'con', 'y', 'x']);
    return this.norm(name)
      .split(' ')
      .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w))
      .filter((w) => w && !stop.has(w));
  }

  // Un nombre "se parece" a otro si todas las palabras del más corto están en el más largo
  private similarTo(name: string, pool: string[]): string | null {
    const mine = this.tokens(name);
    if (!mine.length) return null;
    for (const other of pool) {
      const theirs = this.tokens(other);
      if (!theirs.length) continue;
      const [small, big] = mine.length <= theirs.length ? [mine, theirs] : [theirs, mine];
      if (small.every((w) => big.includes(w))) return other;
    }
    return null;
  }

  // Los parecidos que el usuario decidió crear igual (por nombre)
  private forced = new Set<string>();

  toggleForce(r: { name: string }) {
    const key = this.norm(r.name);
    if (this.forced.has(key)) this.forced.delete(key);
    else this.forced.add(key);
  }

  // Lo que se entiende de la lista, marcando los que ya existen, están repetidos o se parecen a uno que ya tenés
  get bulkRows(): (ParsedStockLine & { dup: boolean; similar: string | null; forced: boolean })[] {
    const pool = this.items.map((i) => i.name);
    const seen = new Set(pool.map((n) => this.norm(n)));
    return parseStockLines(this.bulkText).map((r) => {
      const key = this.norm(r.name);
      const dup = r.ok && seen.has(key);
      const similar = r.ok && !dup ? this.similarTo(r.name, pool) : null;
      const forced = !!similar && this.forced.has(key);
      if (r.ok && !dup) {
        seen.add(key);
        // si se crea, los siguientes de la lista se comparan también con este
        if (!similar || forced) pool.push(r.name);
      }
      return { ...r, dup, similar, forced };
    });
  }

  get bulkReady(): ParsedStockLine[] {
    return this.bulkRows.filter((r) => r.ok && !r.dup && (!r.similar || r.forced));
  }

  createMany() {
    const rows = this.bulkReady;
    if (this.bulkBusy || !rows.length) return;
    this.bulkBusy = true;
    // de a uno y en orden: si alguno falla, los demás se crean igual y se avisa cuáles faltaron
    from(rows)
      .pipe(
        concatMap((r) =>
          this.inventory.createItem({ name: r.name, unit: r.unit, minStock: 0, costPerUnit: 0, initialQuantity: r.quantity }).pipe(
            concatMap(() => of({ row: r, ok: true })),
            catchError(() => of({ row: r, ok: false })),
          ),
        ),
        toArray(),
      )
      .subscribe((results) => {
        this.bulkBusy = false;
        const failed = results.filter((x) => !x.ok).map((x) => x.row.line);
        const created = results.length - failed.length;
        this.bulkText = failed.join('\n'); // lo que no se pudo crear queda para reintentar
        if (!failed.length) this.bulk = false;
        this.load();
        this.notify(
          failed.length
            ? `Se crearon ${created}. No se pudieron crear ${failed.length}: revisalos abajo.`
            : created === 1 ? 'Se creó 1 insumo' : `Se crearon ${created} insumos`,
        );
      });
  }

  // ---- alta ----

  create() {
    const n = this.newItem;
    if (this.busy || !n.name.trim()) return;
    this.busy = true;
    this.inventory
      .createItem({
        name: n.name.trim(),
        unit: n.unit,
        minStock: n.minStock ?? 0,
        costPerUnit: n.cost === null ? 0 : toStoredCost(n.cost, n.unit),
        initialQuantity: n.initial ?? 0,
      })
      .subscribe({
        next: () => {
          this.busy = false;
          this.newItem = { name: '', unit: n.unit, minStock: null, cost: null, initial: null };
          this.creating = false;
          this.load();
          this.notify('Insumo creado');
        },
        error: (err) => this.fail(err, 'No se pudo crear el insumo'),
      });
  }

  // ---- panel de fila ----

  open(item: StockItem, mode: PanelMode) {
    if (this.panel?.id === item._id && this.panel.mode === mode) {
      this.panel = null;
      return;
    }
    this.panel = { id: item._id, mode };
    this.form = {
      quantity: null,
      cost: null,
      supplier: '',
      note: '',
      reason: '',
      counted: item.onHand,
      name: item.name,
      minStock: item.minStock,
      active: item.active,
      category: null, // null = no la tocó
      costShown: this.shownCost(item),
      arrived: null,
      arrivedUnit: item.unit === 'g' ? 'kg' : item.unit === 'ml' ? 'l' : item.unit,
      paid: '',
    };
  }

  private shownCost(item: StockItem): number | null {
    return item.costPerUnit > 0 ? Math.round(toShownCost(item.costPerUnit, item.unit) * 100) / 100 : null;
  }

  // ---- "¿Llegó mercadería?", dentro de Editar ----
  unitsFor(item: StockItem) {
    return this.units.filter((u) => convertQty(1, u.value, item.unit) !== null);
  }

  private arrivedQty(item: StockItem): number | null {
    const q = this.form.arrived;
    if (!q || q <= 0) return null;
    return convertQty(q, this.form.arrivedUnit, item.unit);
  }

  arrivedPreview(item: StockItem): string {
    const qty = this.arrivedQty(item);
    if (qty === null) return '';
    let text = `Vas a tener ${formatQty(item.onHand + qty, item.unit)}`;
    const paid = parseMoney(this.form.paid);
    if (paid !== null && Number.isFinite(paid)) {
      const each = toShownCost(paid / qty, item.unit).toLocaleString('es-AR', { maximumFractionDigits: 2 });
      text += ` · te sale $ ${each} ${item.unit === 'unidad' ? 'cada uno' : 'el ' + costUnitLabel(item.unit)}`;
    }
    return text;
  }

  private saveEdit(item: StockItem) {
    const f = this.form;
    if (!f.name.trim() || this.busy) return;
    const paid = parseMoney(f.paid);
    const qty = this.arrivedQty(item);
    if (paid !== null && !Number.isFinite(paid)) return this.notify('No entiendo cuánto pagaste: escribí solo el número');
    if (paid !== null && qty === null) return this.notify('Escribí también cuánto llegó');
    if (f.arrived && qty === null) return this.notify('Revisá cuánto llegó');
    if (f.costShown !== null && f.costShown < 0) return this.notify('El costo no puede ser negativo');
    this.busy = true;
    const costChanged = f.costShown !== this.shownCost(item);
    this.inventory
      .updateItem(item._id, {
        name: f.name.trim(),
        minStock: f.minStock ?? 0,
        active: f.active,
        ...(f.category === null ? {} : { category: f.category }),
        ...(costChanged ? { costPerUnit: toStoredCost(f.costShown ?? 0, item.unit) } : {}),
      })
      .subscribe({
        next: () => {
          if (qty === null) return this.editDone('Cambios guardados');
          this.inventory.purchaseMany({ lines: [{ stockItemId: item._id, quantity: qty, ...(paid === null ? {} : { totalCost: paid }) }] }).subscribe({
            next: () => this.editDone('Cambios guardados y compra cargada'),
            error: (err) => this.fail(err, 'Se guardaron los datos, pero no se pudo cargar lo que llegó'),
          });
        },
        error: (err) => this.fail(err, 'No se pudieron guardar los cambios'),
      });
  }

  private editDone(message: string) {
    this.busy = false;
    this.panel = null;
    this.load();
    this.changed.emit();
    this.notify(message);
  }

  isOpen(item: StockItem, mode: PanelMode): boolean {
    return this.panel?.id === item._id && this.panel.mode === mode;
  }

  submit(item: StockItem) {
    if (!this.panel || this.busy) return;
    const f = this.form;
    let request;
    let done = 'Listo';

    switch (this.panel.mode) {
      case 'waste':
        if (!f.quantity || f.quantity <= 0 || !f.reason.trim()) return;
        request = this.inventory.waste(item._id, { quantity: f.quantity, reason: f.reason.trim() });
        done = 'Merma registrada';
        break;
      case 'adjust':
        if (f.counted === null || f.counted < 0) return;
        request = this.inventory.adjust(item._id, { counted: f.counted, note: f.note || 'Ajuste manual' });
        done = 'Stock ajustado';
        break;
      default:
        return this.saveEdit(item);
    }

    this.busy = true;
    request.subscribe({
      next: () => {
        this.busy = false;
        this.panel = null;
        this.load();
        this.notify(done);
      },
      error: (err) => this.fail(err, 'No se pudo completar la operación'),
    });
  }

  remove(item: StockItem) {
    this.confirmDialog
      .ask({ title: 'Eliminar insumo', message: `¿Querés eliminar «${item.name}»?`, confirmText: 'Eliminar', tone: 'danger', icon: 'delete' })
      .subscribe((ok) => {
        if (!ok) return;
        this.inventory.deleteItem(item._id).subscribe({
          next: () => {
            this.load();
            this.notify('Insumo eliminado');
          },
          error: (err) => this.notify(errorText(err, 'No se pudo eliminar el insumo')),
        });
      });
  }

  trackById = (_: number, i: StockItem) => i._id;

  private fail(err: any, fallback: string) {
    this.busy = false;
    this.notify(errorText(err, fallback));
  }

  private notify(message: string) {
    this.snackBar.open(message, 'Cerrar', { duration: 3500 });
  }
}
