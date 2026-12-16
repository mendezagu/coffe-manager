import { Component, EventEmitter, Input, OnInit, Output } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { from, of } from 'rxjs';
import { catchError, map, mergeMap, toArray } from 'rxjs/operators';
import { ConfirmService } from 'src/app/components/confirm-dialog/confirm-dialog.component';
import { InventoryService, StockItem } from 'src/app/services/inventory.service';
import { categoryOf } from 'src/app/utils/stock-category';
import { costUnitLabel, formatQty, toShownCost, toStoredCost, unitShort } from 'src/app/utils/stock';

interface Row {
  item: StockItem;
  name: string;
  category: string | null; // null = no la tocó
  cost: number | null;
  min: number | null;
}

// Edición de varios insumos a la vez: se ven todos en una tabla, se cambian a mano o con los atajos, y se guardan juntos.
@Component({
  selector: 'app-inventory-bulk-edit',
  templateUrl: './inventory-bulk-edit.component.html',
})
export class InventoryBulkEditComponent implements OnInit {
  @Input() items: StockItem[] = [];
  // todos los insumos, no solo los que se editan: de ahí salen las sugerencias y las categorías propias
  @Input() known: StockItem[] = [];
  @Output() saved = new EventEmitter<void>();
  @Output() closed = new EventEmitter<void>();
  @Output() remove = new EventEmitter<StockItem[]>();

  rows: Row[] = [];
  percent: number | null = 10;
  busy = false;
  // algo ya se guardó: al salir hay que recargar la lista
  private partial = false;

  formatQty = formatQty;
  unitShort = unitShort;
  costUnitLabel = costUnitLabel;

  constructor(private inventory: InventoryService, private snackBar: MatSnackBar, private confirmDialog: ConfirmService) {}

  ngOnInit() {
    this.rows = this.items.map((item) => ({ item, name: item.name, category: null, cost: this.shownCost(item), min: item.minStock }));
  }

  trackRow = (_: number, r: Row) => r.item._id;

  private shownCost(item: StockItem): number {
    return Math.round(toShownCost(item.costPerUnit, item.unit) * 100) / 100;
  }

  category(r: Row): string {
    return r.category ?? categoryOf(r.item, this.known);
  }

  categoryToAll(category: string) {
    if (!category) return;
    for (const r of this.rows) r.category = category;
  }

  minToHalf() {
    for (const r of this.rows) {
      const half = Math.max(0, r.item.onHand) / 2;
      r.min = r.item.unit === 'unidad' ? Math.floor(half) : Math.round(half * 100) / 100;
    }
  }

  clearMins() {
    for (const r of this.rows) r.min = 0;
  }

  applyPercent(sign: 1 | -1) {
    const p = Number(this.percent);
    if (!(p > 0) || (sign < 0 && p >= 100)) {
      this.notify('Escribí un porcentaje válido');
      return;
    }
    for (const r of this.rows) {
      if (r.cost && r.cost > 0) r.cost = Math.round(r.cost * (1 + (sign * p) / 100) * 100) / 100;
    }
  }

  private changes(r: Row): { name?: string; category?: string; minStock?: number; costPerUnit?: number } {
    const out: { name?: string; category?: string; minStock?: number; costPerUnit?: number } = {};
    if (r.category !== null && r.category !== (r.item.category ?? '')) out.category = r.category;
    if (r.name.trim() !== r.item.name) out.name = r.name.trim();
    if ((r.min ?? 0) !== r.item.minStock) out.minStock = r.min ?? 0;
    if ((r.cost ?? 0) !== this.shownCost(r.item)) out.costPerUnit = toStoredCost(r.cost ?? 0, r.item.unit);
    return out;
  }

  changed(r: Row): boolean {
    return Object.keys(this.changes(r)).length > 0;
  }

  get pending(): Row[] {
    return this.rows.filter((r) => this.changed(r));
  }

  get invalid(): boolean {
    return this.rows.some((r) => !r.name.trim() || (r.min ?? 0) < 0 || (r.cost ?? 0) < 0);
  }

  cancel() {
    const leave = () => (this.partial ? this.saved.emit() : this.closed.emit());
    if (!this.pending.length) return leave();
    this.confirmDialog
      .ask({ title: '¿Salir sin guardar?', message: 'Se pierden los cambios que hiciste en estos insumos.', confirmText: 'Salir', cancelText: 'Seguir editando', tone: 'danger', icon: 'logout' })
      .subscribe((ok) => ok && leave());
  }

  save() {
    const pending = this.pending;
    if (this.busy || this.invalid || !pending.length) return;
    this.busy = true;
    from(pending)
      .pipe(
        mergeMap(
          (row) =>
            this.inventory.updateItem(row.item._id, this.changes(row)).pipe(
              map((updated) => ({ row, updated: updated as StockItem | null })),
              catchError(() => of({ row, updated: null as StockItem | null })),
            ),
          4,
        ),
        toArray(),
      )
      .subscribe((results) => {
        this.busy = false;
        const failed = results.filter((r) => !r.updated);
        // lo que se guardó deja de contar como pendiente; lo que falló queda para reintentar
        for (const { row, updated } of results) {
          if (!updated) continue;
          row.item = updated;
          row.name = updated.name;
          row.category = null;
          row.cost = this.shownCost(updated);
          row.min = updated.minStock;
          this.partial = true;
        }
        if (!failed.length) {
          this.notify(results.length === 1 ? 'Se guardó 1 insumo' : `Se guardaron ${results.length} insumos`);
          this.saved.emit();
        } else {
          this.notify(`No se pudo guardar: ${failed.map((f) => f.row.name).join(', ')}. Revisalos y probá de nuevo.`);
        }
      });
  }

  private notify(message: string) {
    this.snackBar.open(message, 'Cerrar', { duration: 4500 });
  }
}
