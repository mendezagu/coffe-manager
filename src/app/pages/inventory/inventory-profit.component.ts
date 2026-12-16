import { Component, EventEmitter, Input, OnInit, Output } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { forkJoin } from 'rxjs';
import { DishRecipe, InventoryService, errorText } from 'src/app/services/inventory.service';

// Por debajo de este margen se marca el plato (el costo se come casi todo el precio)
const LOW_MARGIN_PCT = 40;

@Component({
  selector: 'app-inventory-profit',
  templateUrl: './inventory-profit.component.html',
})
export class InventoryProfitComponent implements OnInit {
  // Plato cuya receta se acaba de guardar: se muestra arriba, en grande
  @Input() highlightId: string | null = null;
  @Output() purchase = new EventEmitter<void>();
  @Output() recipes = new EventEmitter<void>();

  dishes: DishRecipe[] = [];
  // Insumos sin costo cargado: con ellos el margen saldría inflado
  private withoutCost = new Set<string>();
  loading = true;
  sortBy: 'marginPct' | 'margin' | 'name' = 'marginPct';
  lowMargin = LOW_MARGIN_PCT;

  constructor(private inventory: InventoryService, private snackBar: MatSnackBar) {}

  ngOnInit() {
    forkJoin({ dishes: this.inventory.recipes(), items: this.inventory.items() }).subscribe({
      next: ({ dishes, items }) => {
        this.withoutCost = new Set(items.filter((i) => !(i.costPerUnit > 0)).map((i) => i._id));
        this.dishes = dishes;
        this.loading = false;
      },
      error: (err) => {
        this.loading = false;
        this.snackBar.open(errorText(err, 'No se pudo cargar'), 'Cerrar', { duration: 4000 });
      },
    });
  }

  missing(d: DishRecipe): string {
    return d.ingredients
      .filter((i) => this.withoutCost.has(i.stockItemId))
      .map((i) => i.name)
      .join(', ');
  }

  // Tocar un plato de la tabla lo muestra arriba, en grande
  select(d: DishRecipe) {
    this.highlightId = d.menuItemId;
    setTimeout(() => document.getElementById('profit-detail')?.scrollIntoView({ block: 'nearest' }));
  }

  get highlighted(): DishRecipe | undefined {
    return this.dishes.find((d) => d.menuItemId === this.highlightId && d.cost !== null);
  }

  // Solo los platos con receta tienen costo. Los que tienen algún insumo sin costo van al final, sin margen.
  get rows(): DishRecipe[] {
    const list = this.dishes.filter((d) => d.cost !== null);
    return [...list].sort((a, b) => {
      if (this.sortBy === 'name') return a.name.localeCompare(b.name, 'es');
      const ma = this.missing(a) ? 1 : 0;
      const mb = this.missing(b) ? 1 : 0;
      return ma - mb || ((b[this.sortBy] ?? -Infinity) as number) - ((a[this.sortBy] ?? -Infinity) as number);
    });
  }

  get withoutRecipe(): number {
    return this.dishes.filter((d) => d.cost === null).length;
  }

  get averageMargin(): number | null {
    const withPct = this.rows.filter((r) => r.marginPct !== null && !this.missing(r));
    return withPct.length ? withPct.reduce((s, r) => s + (r.marginPct as number), 0) / withPct.length : null;
  }
}
