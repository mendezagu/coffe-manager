import { Component, EventEmitter, Input, OnInit, Output } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Invoice, InvoiceReceiver, invoiceNumber, InvoiceService } from 'src/app/services/invoice.service';
import { CuentaData } from 'src/app/utils/ticket-html';

// Después de cobrar: emite la factura de la venta y muestra cómo quedó
@Component({
  selector: 'app-sale-invoice',
  templateUrl: './sale-invoice.component.html',
})
export class SaleInvoiceComponent implements OnInit {
  @Input() saleId!: string;
  @Input() receiver?: InvoiceReceiver;
  // detalle de la venta, para imprimirlo junto con la factura
  @Input() ticket!: CuentaData;
  // la factura se imprime recién después del ticket
  @Input() waitTicket = false;
  @Output() settled = new EventEmitter<Invoice | null>();

  invoice: Invoice | null = null;
  loading = false;
  error = '';

  constructor(private invoices: InvoiceService, private snack: MatSnackBar) {}

  ngOnInit(): void {
    this.emit();
  }

  get number(): string {
    return this.invoice ? invoiceNumber(this.invoice) : '';
  }

  emit(): void {
    if (this.loading) return;
    this.loading = true;
    this.error = '';
    this.invoices.emit(this.saleId, this.receiver).subscribe({
      next: (invoice) => {
        this.invoice = invoice;
        this.loading = false;
        this.settled.emit(invoice);
      },
      error: (e) => {
        const m = e?.error?.message;
        this.error = (Array.isArray(m) ? m.join('. ') : m) || 'No pudimos comunicarnos con el servidor.';
        this.loading = false;
        this.settled.emit(null);
      },
    });
  }

  async print(): Promise<void> {
    if (!this.invoice || this.waitTicket) return;
    const ok = await this.invoices.print(this.invoice, this.ticket).catch(() => false);
    if (!ok) this.snack.open('El navegador bloqueó la impresión. Permití las ventanas emergentes.', 'Cerrar', { duration: 4000 });
  }
}
