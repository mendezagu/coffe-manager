import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { BehaviorSubject, Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { environment } from 'src/environments/environment';
import { UserService } from './user.service';

// Datos del negocio: marca, datos para tickets, moneda y turnos. Vienen de la API (por negocio).
// Mensaje al pie que sale SIEMPRE en el ticket (el negocio puede sumar más líneas, pero estas no se pueden quitar)
export const DEFAULT_TICKET_FOOTER = ['Documento no válido como factura.', 'Puede solicitar su factura en el mostrador.'];

const plain = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ¿Es una de las líneas fijas, o una variante vieja de lo mismo ("Documento no valido como factura", "Pedí tu factura en el mostrador")?
const isFixedLine = (line: string) => {
  const t = plain(line);
  return t.includes('no valido como factura') || t.includes('factura en el mostrador');
};

// Lo que escribió el negocio, sin las líneas fijas ni renglones vacíos (es lo que se guarda)
export function customFooterLines(custom: string | null | undefined): string[] {
  return (custom || '').split('\n').map((l) => l.trim()).filter((l) => l && !isFixedLine(l));
}

// Las líneas del pie del ticket: las fijas primero y, después, las del negocio
export function ticketFooterLines(custom: string | null | undefined): string[] {
  return [...DEFAULT_TICKET_FOOTER, ...customFooterLines(custom)];
}

export interface TenantSettings {
  id: string;
  name: string;
  // Código con el que el personal ingresa a este local (junto a su usuario)
  loginCode?: string;
  legalName: string;
  taxIdLabel: string;
  taxId: string;
  address: string;
  city: string;
  postalCode: string;
  phone: string;
  ticketFooter: string;
  logoUrl: string | null;
  brandColor: string;
  currencyCode: string;
  locale: string;
  shiftMorningStart: number;
  shiftAfternoonStart: number;
  shiftNightStart: number;
  // plan y funciones habilitadas
  plan: string;
  planLabel?: string; // Esencial / Pro / Beneficios
  features: string[];
  commissionActive?: boolean; // lo que rige (elegido y permitido por el plan)
  reservationsActive?: boolean;
  // plan más bajo que incluye cada función, y el nombre de cada plan (para las etiquetas)
  featurePlans?: Record<string, 'basic' | 'pro' | 'benefits'>;
  planLabels?: Record<string, string>;
  // topes de cantidad del plan (vacío = sin límites): tables, menuItems, users, counterSalesPerMonth, onlineOrdersPerMonth, historyDays
  limits?: Record<string, number>;
  kitchenEnabled: boolean; // el negocio usa la pantalla de cocina (opcional, apagada por defecto)
  splitKitchenBar: boolean; // lo que el negocio eligió
  splitActive: boolean; // lo que rige (elegido y permitido por el plan)
  // propinas y caja
  cashierDiscounts: boolean; // el cajero puede aplicar descuentos al cobrar
  waiterCanRemoveItems: boolean; // los mozos pueden eliminar ítems de una orden
  cashierCanRemoveItems: boolean; // los cajeros pueden eliminar ítems de una orden
  tipEnabled: boolean;
  tipSuggestedPct: number;
  // comisión para los mozos por las mesas que atendieron (porcentaje sobre lo vendido, sin propina)
  commissionEnabled: boolean;
  commissionPct: number;
  // reservas de mesa: el negocio las habilita y define sus reglas (horarios en minutos desde la medianoche)
  coverImageUrl?: string | null; // portada de la carta
  backgroundImageUrl?: string | null; // fondo de la carta
  coverIntensity?: number | null; // cuánto se ve la portada (0 a 100); null = automática
  backgroundIntensity?: number | null; // cuánto se ve el fondo (0 a 100); null = automático
  menuTheme?: string; // estilo de la carta del cliente: 'light' | 'dark'
  imagesAvailable?: boolean; // el servidor tiene configurado el almacenamiento de fotos
  menuPublicEnabled?: boolean; // carta online (para ver el menú, sin pedir)
  showPhonePublic?: boolean; // mostrar el teléfono del local en la carta, la tienda y las reservas
  salesMode?: 'both' | 'counter' | 'tables'; // cómo vende el negocio: define qué partes de la app se muestran
  addons?: string[]; // funciones sueltas sumadas al plan
  menuSlug?: string | null;
  reservationsEnabled: boolean;
  reservationSlug: string | null;
  reservationOpenMin: number;
  reservationCloseMin: number;
  reservationDays: number[]; // 0 = domingo
  reservationSlotMin: number;
  reservationDurationMin: number;
  reservationCapacity: number;
  reservationMaxParty: number;
  reservationAdvanceDays: number;
  reservationNoticeMin: number;
  requireOpenRegister: boolean;
  // inventario: lo que el negocio eligió, lo que rige (elegido y permitido por el plan) y si bloquea pedidos sin stock
  inventoryEnabled: boolean;
  inventoryActive: boolean;
  blockOutOfStock: boolean;
  // pedido por QR: lo que el negocio eligió, lo que rige (elegido y permitido por el plan), confirmación automática y código de mesa
  qrEnabled: boolean;
  qrActive: boolean;
  qrAutoConfirm: boolean;
  qrRequirePin: boolean;
  // el asistente de primeros pasos ya se terminó (o se salteó)
  onboardingDone: boolean;
  // tienda online (/delivery/<local>): lo que eligió el negocio y lo que rige (elegido y permitido por el plan)
  deliveryEnabled: boolean;
  deliveryActive: boolean;
  deliveryPaused: boolean;
  deliveryPickup: boolean;
  deliveryHome: boolean;
  deliveryFee: number;
  deliveryDest: 'system' | 'whatsapp' | 'both';
  deliveryWhatsapp: string;
  deliveryPayCash: boolean;
  deliveryPayTransfer: boolean;
  deliveryBankInfo: string;
  deliveryPrepMin: number;
}

export type SettingsUpdate = Partial<Omit<TenantSettings, 'id'>>;

const CACHE_KEY = 'tenant_settings';

// Se usa antes de que lleguen los datos (y en el login, donde todavía no hay sesión).
const DEFAULTS: TenantSettings = {
  id: '',
  name: 'CoffeManager',
  legalName: '',
  taxIdLabel: 'CUIT',
  taxId: '',
  address: '',
  city: '',
  postalCode: '',
  phone: '',
  ticketFooter: '',
  logoUrl: null,
  brandColor: '#0b7d66',
  currencyCode: 'ARS',
  locale: 'es-AR',
  shiftMorningStart: 6,
  shiftAfternoonStart: 12,
  shiftNightStart: 18,
  plan: 'pro',
  features: [],
  kitchenEnabled: false,
  splitKitchenBar: false,
  splitActive: false,
  cashierDiscounts: false,
  waiterCanRemoveItems: false,
  cashierCanRemoveItems: false,
  tipEnabled: false,
  tipSuggestedPct: 10,
  commissionEnabled: false,
  commissionPct: 0,
  reservationsEnabled: false,
  reservationSlug: null,
  reservationOpenMin: 720,
  reservationCloseMin: 1380,
  reservationDays: [0, 1, 2, 3, 4, 5, 6],
  reservationSlotMin: 30,
  reservationDurationMin: 90,
  reservationCapacity: 30,
  reservationMaxParty: 10,
  reservationAdvanceDays: 30,
  reservationNoticeMin: 60,
  requireOpenRegister: true,
  inventoryEnabled: false,
  inventoryActive: false,
  blockOutOfStock: true,
  qrEnabled: false,
  qrActive: false,
  qrAutoConfirm: false,
  qrRequirePin: false,
  onboardingDone: true,
  deliveryEnabled: false,
  deliveryActive: false,
  deliveryPaused: false,
  deliveryPickup: true,
  deliveryHome: false,
  deliveryFee: 0,
  deliveryDest: 'system',
  deliveryWhatsapp: '',
  deliveryPayCash: true,
  deliveryPayTransfer: false,
  deliveryBankInfo: '',
  deliveryPrepMin: 30,
};

@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly url = `${environment.apiUrl}/settings`;
  private state = new BehaviorSubject<TenantSettings>(this.readCache() ?? DEFAULTS);
  private formatter?: Intl.NumberFormat;

  readonly settings$ = this.state.asObservable();

  constructor(private http: HttpClient, users: UserService) {
    // Con sesión se traen los datos del negocio. Al cerrar sesión se conservan los últimos:
    // así la pantalla de login muestra la marca del último negocio que usó este dispositivo.
    users.getAuthState().subscribe((user) => {
      if (user) this.load();
    });
  }

  get value(): TenantSettings {
    return this.state.value;
  }

  // Pide los datos al servidor y los deja como vigentes en toda la app
  refresh(): Observable<TenantSettings> {
    return this.http.get<TenantSettings>(this.url).pipe(tap((s) => this.apply(s)));
  }

  load(): void {
    this.refresh().subscribe({ error: () => {} });
  }

  update(changes: SettingsUpdate): Observable<TenantSettings> {
    return this.http.put<TenantSettings>(this.url, changes).pipe(tap((s) => this.apply(s)));
  }

  // ---- Utilidades de presentación ----

  // Dinero con la moneda y el idioma del negocio (ej: $ 1.234,50)
  format(amount: number | null | undefined): string {
    const n = Number(amount ?? 0);
    if (!this.formatter) {
      try {
        this.formatter = new Intl.NumberFormat(this.value.locale, {
          style: 'currency',
          currency: this.value.currencyCode,
        });
      } catch {
        this.formatter = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' });
      }
    }
    return this.formatter.format(n);
  }

  // El logo puede ser una ruta de la app (assets/...) o una imagen embebida.
  // En ventanas de impresión (about:blank) las rutas relativas no resuelven: se pasan a absolutas.
  absoluteLogoUrl(): string | null {
    const logo = this.value.logoUrl;
    if (!logo) return null;
    return logo.startsWith('data:') ? logo : new URL(logo, document.baseURI).href;
  }

  shiftLabel(date = new Date()): string {
    const h = date.getHours();
    const s = this.value;
    if (h >= s.shiftMorningStart && h < s.shiftAfternoonStart) return 'Turno Mañana';
    if (h >= s.shiftAfternoonStart && h < s.shiftNightStart) return 'Turno Tarde';
    return 'Turno Noche';
  }

  // Líneas de datos fiscales del negocio para tickets (omite las vacías)
  ticketHeaderLines(): string[] {
    const s = this.value;
    return [
      s.legalName,
      s.taxId ? `${s.taxIdLabel || 'CUIT'}: ${s.taxId}` : '',
      s.address ? `Dom.Comer: ${s.address}` : '',
      s.postalCode ? `CP: ${s.postalCode}` : '',
      s.city,
      s.phone ? `Tel: ${s.phone}` : '',
      ...ticketFooterLines(s.ticketFooter),
    ]
      .map((l) => l.trim())
      .filter(Boolean);
  }

  // Los textos del negocio van dentro de HTML de impresión: se escapan.
  escape(text: string): string {
    return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  }

  private apply(s: TenantSettings) {
    this.formatter = undefined;
    this.state.next(s);
    document.title = s.name;
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(s));
    } catch {}
  }

  private readCache(): TenantSettings | null {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : null;
    } catch {
      return null;
    }
  }
}
