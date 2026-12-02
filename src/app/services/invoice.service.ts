import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from 'src/environments/environment';
import { CuentaData } from '../utils/ticket-html';
import { SettingsService } from './settings.service';
import { TicketService } from './ticket.service';

export interface InvoicingStatus {
  active: boolean;
  reason: string;
  configured: boolean;
  env: 'homologacion' | 'produccion';
  mode: 'ask' | 'always';
  condition: 'monotributo' | 'responsable_inscripto' | 'exento';
}

// Cliente de la factura: 99 consumidor final · 96 DNI · 80 CUIT
export interface InvoiceReceiver {
  docType: number;
  docNumber?: string;
  ivaCondition?: number;
}

export interface Invoice {
  id: string;
  status: 'pending' | 'authorized' | 'rejected';
  env: 'homologacion' | 'produccion';
  letter: string;
  type: number; // código de comprobante de ARCA
  issuedAt: string; // cuándo se autorizó
  credit: boolean; // nota de crédito
  creditOf?: { id: string; letter: string; pointOfSale: number; number: number | null } | null;
  pointOfSale: number;
  number: number | null;
  cae: string | null;
  caeExpires: string | null;
  date: string; // aaaammdd
  total: number;
  net: number;
  iva: number;
  docType: number;
  docNumber: string;
  ivaCondition: number;
  messages: string[];
  qrUrl: string | null;
  issuer: { cuit: string; legalName: string; address: string; grossIncome: string; activityStart: string; condition: InvoicingStatus['condition'] };
}

// Un renglón del historial
export interface InvoiceRecord extends Invoice {
  createdAt: string;
  saleId: string | null;
  reissuable: boolean; // anulada: se puede emitir otra para la misma venta
  creditNote: { id: string; status: Invoice['status']; pointOfSale: number; number: number | null } | null;
  sale: SoldDetail | null;
}

export interface SoldDetail {
  tableName: string;
  waiterName: string;
  cashierName: string;
  source: string; // mesa | mostrador
  takeaway: boolean;
  totalAmount: number;
  globalDiscountPct: number;
  items: { name: string; quantity: number; unitPrice: number; discountPct: number; lineTotal: number; isPromo: boolean }[];
}

// Venta cobrada sin factura
export interface UnbilledSale {
  saleId: string;
  date: string;
  sale: SoldDetail;
}

export interface InvoicePage {
  items: InvoiceRecord[];
  next: string | null;
  unfinished: number;
}

export const invoiceNumber = (i: { pointOfSale: number; number: number | null }) =>
  `${String(i.pointOfSale).padStart(5, '0')}-${String(i.number ?? 0).padStart(8, '0')}`;

// Facturar ventas ya cobradas
@Injectable({ providedIn: 'root' })
export class InvoiceService {
  private readonly base = `${environment.apiUrl}/invoices`;

  constructor(private http: HttpClient, private tickets: TicketService, private settings: SettingsService) {}

  status(): Observable<InvoicingStatus> {
    return this.http.get<InvoicingStatus>(`${this.base}/status`);
  }

  // Emite o reintenta: pedirlo dos veces nunca genera dos facturas. "again": otra para una venta ya anulada
  emit(saleId: string, receiver?: InvoiceReceiver, again = false): Observable<Invoice> {
    return this.http.post<Invoice>(`${this.base}/sale/${saleId}`, { ...receiver, ...(again ? { again } : {}) });
  }

  unbilled(before: string | null): Observable<{ items: UnbilledSale[]; next: string | null; days: number }> {
    return this.http.get<{ items: UnbilledSale[]; next: string | null; days: number }>(`${this.base}/unbilled`, { params: before ? { before } : {} });
  }

  list(filter: 'all' | 'unfinished', before: string | null): Observable<InvoicePage> {
    return this.http.get<InvoicePage>(this.base, { params: { filter, ...(before ? { before } : {}) } });
  }

  // Anula una factura (o reintenta la anulación que quedó sin terminar)
  creditNote(invoiceId: string): Observable<Invoice> {
    return this.http.post<Invoice>(`${this.base}/${invoiceId}/credit-note`, {});
  }

  /** Imprime el ticket de la venta con los datos de la factura y su QR. false si el navegador bloqueó la ventana. */
  async print(invoice: Invoice, ticket: CuentaData): Promise<boolean> {
    // La ventana se abre en el momento del clic: armar el QR lleva un instante
    const win = this.tickets.preopen('width=600,height=800');
    if (!win) return false;
    const QRCode = (await import('qrcode')).default;
    const qrImage = invoice.qrUrl ? await QRCode.toDataURL(invoice.qrUrl, { width: 220, margin: 1, errorCorrectionLevel: 'M' }) : '';
    const fmt = (n: number) => this.settings.format(n);
    // La A discrimina el IVA; la B informa el que ya está incluido; la C no lleva
    const ivaLines =
      invoice.letter === 'A'
        ? [`Neto gravado: ${fmt(invoice.net)}`, `IVA 21%: ${fmt(invoice.iva)}`]
        : invoice.letter === 'B'
          ? ['Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)', `IVA contenido: ${fmt(invoice.iva)}`, `Otros Impuestos Nacionales Indirectos: ${fmt(0)}`]
          : [];
    const of = invoice.creditOf;
    const associated = of?.number ? `Factura ${of.letter} ${invoiceNumber(of)}` : '';
    this.tickets.printCuenta({ ...ticket, invoice: { ...invoice, number: invoiceNumber(invoice), qrImage, ivaLines, associated, test: invoice.env !== 'produccion' } }, { win });
    return true;
  }
}
