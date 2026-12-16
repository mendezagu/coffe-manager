import { Component, ElementRef, EventEmitter, Input, Output, ViewChild } from '@angular/core';
import { ConfirmService } from 'src/app/components/confirm-dialog/confirm-dialog.component';
import { categoryOptions } from 'src/app/utils/stock-category';

const NEW = '__nueva__';

// Selector de la categoría de un insumo, con la opción de crear una propia.
@Component({
  selector: 'app-category-select',
  template: `
    <select #select [attr.aria-label]="label" (change)="pick(select.value)"
      class="h-[44px] w-full rounded-xl border border-sage-300 bg-white px-[10px] text-sm text-sage-800 focus:border-cafe-green-700 focus:outline-none">
      <option value="" [selected]="!value">{{ emptyLabel }}</option>
      <option *ngFor="let c of options" [value]="c" [selected]="c === value">{{ c }}</option>
      <option [value]="newValue">+ Nueva categoría…</option>
    </select>
  `,
})
export class CategorySelectComponent {
  @Input() value = '';
  @Input() known: { name: string; category?: string | null }[] = [];
  @Input() label = 'Categoría';
  @Input() emptyLabel = 'Sin categoría';
  @Output() valueChange = new EventEmitter<string>();
  @ViewChild('select', { static: true }) select!: ElementRef<HTMLSelectElement>;

  readonly newValue = NEW;

  constructor(private confirmDialog: ConfirmService) {}

  get options(): string[] {
    const list = categoryOptions(this.known);
    return this.value && !list.includes(this.value) ? [...list, this.value] : list;
  }

  pick(chosen: string) {
    if (chosen !== NEW) return this.valueChange.emit(chosen);
    this.select.nativeElement.value = this.value;
    this.confirmDialog
      .prompt({ title: 'Nueva categoría', message: '¿Cómo se llama?', confirmText: 'Crear', icon: 'sell', input: { label: 'Nombre', placeholder: 'Ej: Repostería', minLength: 2 } })
      .subscribe((typed) => {
        const name = (typed ?? '').trim().slice(0, 40);
        if (!name) return;
        // si ya existe con otras mayúsculas, se usa esa
        this.valueChange.emit(this.options.find((c) => c.toLowerCase() === name.toLowerCase()) ?? name);
      });
  }
}
