import { Component, Inject, Injectable } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  // "danger" para lo que borra o no se puede deshacer (el botón va en rojo y el foco queda en Cancelar)
  tone?: 'default' | 'danger';
  icon?: string;
  // aviso: un solo botón para cerrarlo
  hideCancel?: boolean;
  // pide un texto antes de confirmar
  input?: { label: string; placeholder?: string; type?: 'text' | 'password'; minLength?: number };
}

// Reemplaza al confirm() del navegador: mismo uso, pero con el estilo de la app
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  constructor(private dialog: MatDialog) {}

  ask(options: ConfirmOptions): Observable<boolean> {
    return this.open(options).pipe(map((result) => result === true));
  }

  /** Reemplaza al alert() del navegador. */
  notice(message: string, title = 'Atención'): void {
    this.open({ title, message, hideCancel: true, confirmText: 'Entendido', icon: 'info' }).subscribe();
  }

  /** Reemplaza al prompt() del navegador: emite lo escrito, o null si se canceló. */
  prompt(options: ConfirmOptions & { input: NonNullable<ConfirmOptions['input']> }): Observable<string | null> {
    return this.open(options).pipe(map((result) => (typeof result === 'string' ? result : null)));
  }

  private open(options: ConfirmOptions): Observable<boolean | string | undefined> {
    return this.dialog
      .open<ConfirmDialogComponent, ConfirmOptions, boolean | string>(ConfirmDialogComponent, {
        data: options,
        width: '440px',
        maxWidth: '92vw',
        autoFocus: 'first-tabbable',
      })
      .afterClosed();
  }
}

@Component({
  selector: 'app-confirm-dialog',
  templateUrl: './confirm-dialog.component.html',
})
export class ConfirmDialogComponent {
  value = '';

  constructor(public ref: MatDialogRef<ConfirmDialogComponent, boolean | string>, @Inject(MAT_DIALOG_DATA) public data: ConfirmOptions) {}

  get valid(): boolean {
    return !this.data.input || this.value.length >= (this.data.input.minLength ?? 0);
  }

  accept(): void {
    if (this.valid) this.ref.close(this.data.input ? this.value : true);
  }

  get danger(): boolean {
    return this.data.tone === 'danger';
  }
}
