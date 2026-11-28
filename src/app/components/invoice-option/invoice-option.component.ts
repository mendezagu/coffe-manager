import { Component, EventEmitter, Input, OnInit, Output } from '@angular/core';
import { InvoiceReceiver, InvoiceService, InvoicingStatus } from 'src/app/services/invoice.service';
import { PlanService } from 'src/app/services/plan.service';

export interface InvoiceChoice {
  enabled: boolean; // se factura esta venta
  valid: boolean; // los datos del cliente están bien
  receiver: InvoiceReceiver;
  ask: boolean; // se eligió a mano en esta venta (el negocio no factura todas)
}

type DocKind = 99 | 96 | 80;

const validCuit = (v: string) => {
  if (!/^\d{11}$/.test(v)) return false;
  const sum = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((s, w, i) => s + w * Number(v[i]), 0);
  const check = 11 - (sum % 11);
  return Number(v[10]) === (check === 11 ? 0 : check === 10 ? 9 : check);
};

// Al cobrar: si se emite factura y a nombre de quién
@Component({
  selector: 'app-invoice-option',
  templateUrl: './invoice-option.component.html',
})
export class InvoiceOptionComponent implements OnInit {
  // true: ya se decidió facturar (desde Comprobantes), solo se piden los datos del cliente
  @Input() required = false;
  @Output() choiceChange = new EventEmitter<InvoiceChoice>();

  status: InvoicingStatus | null = null;
  enabled = false;
  kind: DocKind = 99;
  docNumber = '';
  ivaCondition = 5;

  readonly kinds: { value: DocKind; label: string }[] = [
    { value: 99, label: 'Cons. final' },
    { value: 96, label: 'DNI' },
    { value: 80, label: 'CUIT' },
  ];

  constructor(private invoices: InvoiceService, private plans: PlanService) {}

  ngOnInit(): void {
    if (!this.plans.has('invoicing')) return;
    this.invoices.status().subscribe({
      next: (s) => {
        this.status = s;
        this.enabled = s.active && (this.required || s.mode === 'always');
        this.emit();
      },
      error: () => this.emit(), // sin respuesta no se ofrece facturar: la venta se cobra igual
    });
  }

  // sin casilla para desmarcar
  get locked(): boolean {
    return this.required || this.status?.mode === 'always';
  }

  get numberValid(): boolean {
    const n = this.docNumber.replace(/\D/g, '');
    if (this.kind === 99) return true;
    return this.kind === 96 ? /^[1-9]\d{6,7}$/.test(n) : validCuit(n);
  }

  emit(): void {
    const receiver: InvoiceReceiver =
      this.kind === 99 ? { docType: 99 } : { docType: this.kind, docNumber: this.docNumber.replace(/\D/g, ''), ivaCondition: this.kind === 80 ? Number(this.ivaCondition) : 5 };
    this.choiceChange.emit({ enabled: this.enabled, valid: !this.enabled || this.numberValid, receiver, ask: !this.locked });
  }
}
