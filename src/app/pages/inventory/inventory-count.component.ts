import { Component, OnInit } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ConfirmService } from 'src/app/components/confirm-dialog/confirm-dialog.component';
import { CountResult, InventoryService, StockItem, errorText } from 'src/app/services/inventory.service';
import { formatQty, unitShort } from 'src/app/utils/stock';

@Component({
  selector: 'app-inventory-count',
  templateUrl: './inventory-count.component.html',
})
export class InventoryCountComponent implements OnInit {
  items: StockItem[] = [];
  counted: Record<string, number | null> = {};
  note = '';
  loading = true;
  busy = false;
  search = '';
  result: CountResult | null = null;

  formatQty = formatQty;

  constructor(private inventory: InventoryService, private snackBar: MatSnackBar, private confirmDialog: ConfirmService) {}

  ngOnInit() {
    this.load();
  }

  load() {
    this.inventory.items().subscribe({
      next: (items) => {
        this.items = items.filter((i) => i.active);
        this.counted = {};
        this.loading = false;
      },
      error: (err) => {
        this.loading = false;
        this.notify(errorText(err, 'No se pudo cargar el inventario'));
      },
    });
  }

  get filtered(): StockItem[] {
    const q = this.search.trim().toLowerCase();
    return this.items.filter((i) => !q || i.name.toLowerCase().includes(q));
  }

  // Solo se ajustan los insumos que se contaron
  get filled(): { stockItemId: string; counted: number }[] {
    return this.items
      .filter((i) => this.counted[i._id] !== null && this.counted[i._id] !== undefined && Number(this.counted[i._id]) >= 0)
      .map((i) => ({ stockItemId: i._id, counted: Number(this.counted[i._id]) }));
  }

  difference(item: StockItem): number | null {
    const c = this.counted[item._id];
    return c === null || c === undefined || Number(c) < 0 ? null : Math.round((Number(c) - item.onHand) * 10000) / 10000;
  }

  unitShort = unitShort;

  // Qué significa lo que se escribió, en palabras y en plata (al costo)
  verdict(item: StockItem): { tone: 'ok' | 'less' | 'more'; text: string; money: number } | null {
    const d = this.difference(item);
    if (d === null) return null;
    if (d === 0) return { tone: 'ok', text: 'Está bien', money: 0 };
    const qty = formatQty(Math.abs(d), item.unit);
    const money = Math.abs(d) * (item.costPerUnit || 0);
    return d < 0 ? { tone: 'less', text: `Faltan ${qty}`, money } : { tone: 'more', text: `Sobran ${qty}`, money };
  }

  // Plata que falta y que sobra con lo contado hasta ahora
  total(tone: 'less' | 'more'): number {
    return this.items.reduce((sum, i) => {
      const v = this.verdict(i);
      return sum + (v?.tone === tone ? v.money : 0);
    }, 0);
  }

  confirm() {
    if (this.busy || this.filled.length === 0) return;
    const diffs = this.items.filter((i) => (this.difference(i) ?? 0) !== 0).length;
    const msg = diffs
      ? `Se van a corregir ${diffs} ${diffs === 1 ? 'insumo' : 'insumos'} con la cantidad que contaste. ¿Confirmás?`
      : 'Lo que contaste coincide con el sistema. ¿Registrar el conteo?';
    this.confirmDialog
      .ask({ title: diffs ? 'Corregir el stock' : 'Registrar el conteo', message: msg.replace(' ¿Confirmás?', '').replace(' ¿Registrar el conteo?', ''), confirmText: diffs ? 'Corregir' : 'Registrar', icon: 'checklist' })
      .subscribe((ok) => ok && this.send());
  }

  private send() {
    if (this.busy) return;
    this.busy = true;
    this.inventory.count({ counts: this.filled, note: this.note }).subscribe({
      next: (result) => {
        this.busy = false;
        this.result = result;
        this.note = '';
        this.load();
      },
      error: (err) => {
        this.busy = false;
        this.notify(errorText(err, 'No se pudo registrar el conteo'));
      },
    });
  }

  private notify(message: string) {
    this.snackBar.open(message, 'Cerrar', { duration: 4000 });
  }
}
