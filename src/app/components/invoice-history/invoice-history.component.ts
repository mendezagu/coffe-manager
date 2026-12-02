import { Component, OnInit } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Observable } from 'rxjs';
import { ConfirmService } from 'src/app/components/confirm-dialog/confirm-dialog.component';
import { InvoiceChoice } from 'src/app/components/invoice-option/invoice-option.component';
import { Invoice, InvoiceReceiver, InvoiceRecord, invoiceNumber, InvoiceService, UnbilledSale } from 'src/app/services/invoice.service';
import { SettingsService } from 'src/app/services/settings.service';
import { CuentaData, CuentaRow } from 'src/app/utils/ticket-html';

type Tone = 'ok' | 'warn' | 'bad' | 'off';
type Filter = 'all' | 'unfinished' | 'unbilled';
// El servidor reintenta solas las pendientes durante estos días
const AUTO_RETRY_MS = 5 * 24 * 3600_000;

// Mi negocio → Facturación: comprobantes emitidos, reimpresión, reintentos y anulación
@Component({
  selector: 'app-invoice-history',
  templateUrl: './invoice-history.component.html',
})
export class InvoiceHistoryComponent implements OnInit {
  items: InvoiceRecord[] = [];
  filter: Filter = 'all';
  // ventas cobradas sin factura
  sales: UnbilledSale[] = [];
  days = 30;
  // panel abierto para emitir una factura (venta sin facturar o anulada)
  form: { key: string; saleId: string; again: boolean; choice: InvoiceChoice | null } | null = null;
  next: string | null = null;
  unfinished = 0;
  loading = false;
  loaded = false;
  error = '';
  busyId = ''; // comprobante sobre el que se está trabajando

  constructor(
    private invoices: InvoiceService,
    private settings: SettingsService,
    private confirm: ConfirmService,
    private snack: MatSnackBar,
  ) {}

  ngOnInit(): void {
    this.load();
  }

  load(more = false): void {
    if (this.loading) return;
    this.loading = true;
    this.error = '';
    const before = more ? this.next : null;
    const fail = (e: any) => {
      this.error = this.message(e, 'No pudimos cargar la lista.');
      this.loading = false;
    };
    const done = (next: string | null) => {
      this.next = next;
      this.loading = false;
      this.loaded = true;
    };
    if (this.filter === 'unbilled') {
      this.invoices.unbilled(before).subscribe({
        next: (page) => {
          this.sales = more ? [...this.sales, ...page.items] : page.items;
          this.days = page.days;
          done(page.next);
        },
        error: fail,
      });
      return;
    }
    this.invoices.list(this.filter, before).subscribe({
      next: (page) => {
        this.items = more ? [...this.items, ...page.items] : page.items;
        this.unfinished = page.unfinished;
        done(page.next);
      },
      error: fail,
    });
  }

  show(filter: Filter): void {
    if (this.filter === filter || this.loading) return;
    this.reset(filter);
    this.load();
  }

  private reset(filter: Filter): void {
    this.filter = filter;
    this.items = [];
    this.sales = [];
    this.form = null;
    this.next = null;
    this.loaded = false;
  }

  track = (_: number, i: InvoiceRecord) => i.id;
  trackSale = (_: number, s: UnbilledSale) => s.saleId;

  // Abre (o cierra) el panel para elegir a nombre de quién va la factura
  open(key: string, saleId: string, again: boolean): void {
    this.form = this.form?.key === key ? null : { key, saleId, again, choice: null };
  }

  choose(choice: InvoiceChoice): void {
    if (this.form) this.form.choice = choice;
  }

  get canIssue(): boolean {
    return !this.busyId && !!this.form?.choice?.enabled && this.form.choice.valid;
  }

  issue(): void {
    const form = this.form;
    if (!form?.choice || !this.canIssue) return;
    this.run(form.key, this.invoices.emit(form.saleId, form.choice.receiver, form.again), () => this.reset('all'));
  }

  willRetry(i: InvoiceRecord): boolean {
    return i.status === 'pending' && Date.now() - new Date(i.createdAt).getTime() < AUTO_RETRY_MS;
  }

  title(i: InvoiceRecord): string {
    const kind = i.credit ? 'Nota de crédito' : 'Factura';
    return i.number ? `${kind} ${i.letter} ${invoiceNumber(i)}` : `${kind} ${i.letter} sin número`;
  }

  day(i: InvoiceRecord): string {
    return `${i.date.slice(6)}/${i.date.slice(4, 6)}/${i.date.slice(0, 4)}`;
  }

  client(i: InvoiceRecord): string {
    return i.docType === 80 ? `CUIT ${i.docNumber}` : i.docType === 96 ? `DNI ${i.docNumber}` : 'Consumidor final';
  }

  origin(i: InvoiceRecord): string {
    if (i.credit) return i.creditOf?.number ? `Anula la factura ${i.creditOf.letter} ${invoiceNumber(i.creditOf)}` : '';
    return i.sale?.tableName ?? '';
  }

  badge(i: InvoiceRecord): { text: string; tone: Tone } {
    if (i.status === 'rejected') return { text: 'Rechazada', tone: 'bad' };
    if (i.status === 'pending') return { text: 'Pendiente', tone: 'warn' };
    if (i.creditNote?.status === 'authorized') return { text: 'Anulada', tone: 'off' };
    if (i.creditNote) return { text: 'Anulación sin terminar', tone: 'warn' };
    return { text: 'Emitida', tone: 'ok' };
  }

  canCancel(i: InvoiceRecord): boolean {
    return !i.credit && i.status === 'authorized' && !i.creditNote;
  }

  canRetry(i: InvoiceRecord): boolean {
    return i.status !== 'authorized' && (i.credit ? !!i.creditOf : !!i.saleId);
  }

  retry(i: InvoiceRecord, receiver?: InvoiceReceiver): void {
    if (!this.canRetry(i)) return;
    this.run(i.id, i.credit ? this.invoices.creditNote(i.creditOf!.id) : this.invoices.emit(i.saleId!, receiver));
  }

  cancel(i: InvoiceRecord): void {
    if (!this.canCancel(i) || this.busyId) return;
    this.confirm
      .ask({
        title: '¿Anular la factura?',
        message: `Se emite una nota de crédito por ${this.settings.format(i.total)} que anula la factura ${i.letter} ${invoiceNumber(i)}. No se puede deshacer. La venta sigue registrada y la plata no se devuelve sola.`,
        confirmText: 'Emitir nota de crédito',
        tone: 'danger',
        icon: 'undo',
      })
      .subscribe((ok) => {
        if (ok) this.run(i.id, this.invoices.creditNote(i.id));
      });
  }

  async print(i: InvoiceRecord): Promise<void> {
    const ok = await this.invoices.print(i, this.ticket(i)).catch(() => false);
    if (!ok) this.snack.open('El navegador bloqueó la impresión. Permití las ventanas emergentes.', 'Cerrar', { duration: 4000 });
  }

  private run(key: string, request: Observable<Invoice>, after?: () => void): void {
    if (this.busyId) return;
    this.busyId = key;
    request.subscribe({
      next: (result) => {
        this.busyId = '';
        const text =
          result.status === 'authorized'
            ? result.credit
              ? 'Nota de crédito emitida'
              : 'Factura emitida'
            : result.status === 'rejected'
              ? 'ARCA rechazó el comprobante: mirá el motivo en la lista'
              : 'Quedó pendiente: probá de nuevo en unos minutos';
        this.snack.open(text, 'Cerrar', { duration: 4000 });
        after?.();
        this.load();
      },
      error: (e) => {
        this.busyId = '';
        this.snack.open(this.message(e, 'No se pudo completar. Probá de nuevo.'), 'Cerrar', { duration: 5000 });
      },
    });
  }

  // Detalle para volver a imprimir el comprobante
  private ticket(i: InvoiceRecord): CuentaData {
    const fmt = (n: number) => this.settings.format(n);
    const sale = i.sale;
    const summary: CuentaRow[] = [{ label: 'Total:', value: fmt(i.total), big: true }];
    const base: CuentaData = {
      tableName: sale?.source === 'mesa' ? sale.tableName : '',
      waiterName: sale?.source === 'mesa' ? sale.waiterName : '',
      counter: sale?.source === 'mostrador' ? { takeaway: sale.takeaway, cashierName: sale.cashierName } : undefined,
      lines: [],
      summary,
    };
    // La nota de crédito anula el total: no repite el detalle
    if (i.credit || !sale) {
      return { ...base, lines: [{ name: i.credit ? 'Anulación de factura' : 'Consumo', quantity: 1, amount: fmt(i.total) }] };
    }
    const gross = sale.items.reduce((s, l) => s + l.lineTotal, 0);
    if (gross - i.total > 0.005) summary.unshift({ label: 'Subtotal:', value: fmt(gross) }, { label: 'Descuento:', value: `-${fmt(gross - i.total)}` });
    const lines = sale.items.map((l) => ({
      name: l.name,
      suffix: l.isPromo ? '(PROMO)' : l.discountPct > 0 ? `(${l.discountPct}% off)` : '',
      quantity: l.quantity,
      unitPrice: l.unitPrice != null ? fmt(l.unitPrice) : undefined,
      amount: fmt(l.lineTotal),
    }));
    return { ...base, lines };
  }

  private message(e: any, fallback: string): string {
    const m = e?.error?.message;
    const text = Array.isArray(m) ? m.join('. ') : m;
    return text && text !== 'Internal server error' ? text : fallback;
  }
}
