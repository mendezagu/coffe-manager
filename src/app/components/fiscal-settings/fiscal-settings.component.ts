import { Component, OnInit } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { FiscalCheck, FiscalData, FiscalService, FiscalView } from 'src/app/services/fiscal.service';
import { PlanService } from 'src/app/services/plan.service';
import { SettingsService } from 'src/app/services/settings.service';

// Mi negocio → Facturación: datos fiscales y prueba de conexión con ARCA
@Component({
  selector: 'app-fiscal-settings',
  templateUrl: './fiscal-settings.component.html',
})
export class FiscalSettingsComponent implements OnInit {
  view: FiscalView | null = null;
  form: FiscalData | null = null;
  loadError = '';
  saveError = '';
  saving = false;
  checking = false;
  result: FiscalCheck | null = null;

  readonly invoiceModes: { value: FiscalData['invoiceMode']; label: string; hint: string }[] = [
    { value: 'ask', label: 'Elegir en cada venta', hint: 'Quien cobra marca “Emitir factura” cuando corresponde.' },
    { value: 'always', label: 'Facturar todas las ventas', hint: 'Cada cobro emite su factura sin marcarlo, también los pedidos de la tienda online.' },
  ];

  constructor(private fiscal: FiscalService, public plans: PlanService, private snack: MatSnackBar, private settings: SettingsService) {}

  ngOnInit(): void {
    if (!this.plans.locked('invoicing')) this.load();
  }

  load(): void {
    this.loadError = '';
    this.fiscal.get().subscribe({
      next: (v) => this.apply(v),
      error: (e) => (this.loadError = this.message(e, 'No pudimos cargar tus datos fiscales.')),
    });
  }

  private apply(view: FiscalView) {
    this.view = view;
    const { condition, cuit, pointOfSale, legalName, address, grossIncome, activityStart, invoiceMode } = view;
    this.form = { condition, cuit, pointOfSale, legalName, address, grossIncome, activityStart, invoiceMode };
  }

  // Los datos que el negocio ya cargó para el ticket (Mi negocio → Negocio): se pueden reutilizar acá
  get ticketData(): { legalName: string; cuit: string; address: string } | null {
    const t = this.settings.value;
    const label = (t.taxIdLabel || 'CUIT').trim().toUpperCase();
    const digits = label === 'CUIT' ? (t.taxId || '').replace(/\D/g, '') : '';
    const address = [t.address, t.city].map((x) => (x || '').trim()).filter(Boolean).join(', ');
    const data = { legalName: (t.legalName || '').trim(), cuit: digits.length === 11 ? digits : '', address };
    return data.legalName || data.cuit || data.address ? data : null;
  }

  // ¿Hay algo del ticket para copiar que todavía no está igual acá?
  get canUseTicketData(): boolean {
    const t = this.ticketData;
    const f = this.form;
    if (!t || !f) return false;
    return (!!t.legalName && t.legalName !== f.legalName) || (!!t.cuit && t.cuit !== f.cuit) || (!!t.address && t.address !== f.address);
  }

  // Copia razón social, CUIT y domicilio del ticket (solo lo que tiene valor); después se revisa y se guarda
  useTicketData(): void {
    const t = this.ticketData;
    if (!t || !this.form) return;
    if (t.legalName) this.form.legalName = t.legalName;
    if (t.cuit) this.form.cuit = t.cuit;
    if (t.address) this.form.address = t.address;
  }

  // Hay cambios sin guardar: la prueba usa lo guardado
  get dirty(): boolean {
    const form = this.form;
    const view = this.view;
    if (!form || !view) return false;
    return (Object.keys(form) as (keyof FiscalData)[]).some((k) => String(form[k] ?? '') !== String(view[k] ?? ''));
  }

  get invoiceLetter(): string {
    return this.form?.condition === 'responsable_inscripto' ? 'facturas A y B' : 'facturas C';
  }

  save(): void {
    if (!this.form || this.saving) return;
    this.saving = true;
    this.saveError = '';
    this.fiscal.save({ ...this.form, pointOfSale: Number(this.form.pointOfSale) }).subscribe({
      next: (v) => {
        this.apply(v);
        this.result = null;
        this.saving = false;
        this.snack.open('Datos fiscales guardados', 'Cerrar', { duration: 2500 });
      },
      error: (e) => {
        this.saveError = this.message(e, 'No se pudo guardar. Probá de nuevo.');
        this.saving = false;
      },
    });
  }

  check(): void {
    if (this.checking || this.dirty || !this.view?.cuit) return;
    this.checking = true;
    this.result = null;
    this.fiscal.check().subscribe({
      next: (r) => {
        this.result = r;
        this.checking = false;
      },
      error: (e) => {
        this.result = { ok: false, steps: [{ label: 'Conexión', status: 'error', detail: this.message(e, 'No se pudo hacer la prueba.') }] };
        this.checking = false;
      },
    });
  }

  private message(e: any, fallback: string): string {
    const m = e?.error?.message ?? e?.message;
    const text = Array.isArray(m) ? m.join('. ') : m;
    return text && !/^Http failure/i.test(text) && text !== 'Internal server error' ? text : fallback;
  }
}
