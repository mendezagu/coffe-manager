import { ConfirmService } from 'src/app/components/confirm-dialog/confirm-dialog.component';
import { AfterViewInit, Component, ElementRef, HostListener, NgZone, OnDestroy, OnInit, QueryList, ViewChild, ViewChildren } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MenuDialogComponent } from '../menu-dialog/menu-dialog.component';
import { modifiersTotal } from 'src/app/utils/modifiers';
import { OrderInfoDialogComponent } from '../order-info-dialog/order-info-dialog.component';
import { GestionService, MenuItem, Table, Waiter } from 'src/app/services/gestionService';
import { WaiterDialogComponent } from '../waiter-dialog/waiter-dialog.component';
import { TotalDialogComponent } from '../total-dialog/total-dialog.component';
import { LinkTableDialogComponent } from '../link-table-dialog/link-table-dialog.component';
import { Observable } from 'rxjs';
import { UserService } from 'src/app/services/user.service';
import { SettingsService } from 'src/app/services/settings.service';
import { modifiersText } from 'src/app/utils/modifiers';
import { TicketService } from 'src/app/services/ticket.service';
import { RealtimeService } from 'src/app/services/realtime.service';
import { QrInbox, QrService } from 'src/app/services/qr.service';
import { LiveSummary, ReportsService } from 'src/app/services/reports.service';
import { QrInboxDialogComponent } from '../qr-inbox-dialog/qr-inbox-dialog.component';
import { OnboardingService } from 'src/app/services/onboarding.service';
import { ShiftService } from 'src/app/services/shift.service';
import { Subscription } from 'rxjs';

interface TableGroup {
  key: string;
  name: string | null;
  position?: number; // orden definido por el usuario en Administrar Mesas
  tables: Table[];
}

@Component({
  selector: 'app-card',
  templateUrl: './app-card.component.html',
  styleUrls: ['./app-card.component.scss']
})
export class CardComponent implements OnInit, AfterViewInit, OnDestroy {
  private tablesSub?: Subscription;
  private guideSub?: Subscription;
  private shiftSub?: Subscription;
  // Turno en curso: el resumen del Inicio cuenta solo desde que se comenzó y arranca en cero
  shiftStart: Date | null = null;
  tables: Table[] = [];
  // Guía de la primera venta (ver OnboardingService): muestra qué botón tocar en la primera mesa
  guideOn = false;
  searchText: string = '';
  // 'grouped': una sección por sector, con su título. 'flat': todas las mesas juntas en una sola grilla.
  // 'plan': el salón dibujado como plano (solo en pantallas anchas; en el celular se ve como 'grouped')
  viewMode: 'grouped' | 'flat' | 'plan' = 'grouped';
  selectedGroupKey: string | null = null; // sector elegido en las pestañas; null o '__all__' = todos
  statusFilter: 'all' | 'free' | 'busy' | 'qr' = 'all';
  // false hasta que llega la primera respuesta: mientras tanto se muestra un esqueleto en vez de "sin mesas"
  tablesLoaded = false;
  waiters: Waiter[] = [];
   selectedItems: MenuItem[] = [];
   menuItems: MenuItem[] = [];
     role$: Observable<string | null>;
    roleValue: string | null = null;

  constructor(
    private gestionService: GestionService,
    private dialog: MatDialog,
    private userService: UserService,
    private snackBar: MatSnackBar,
    public settings: SettingsService,
    private qr: QrService,
    private reports: ReportsService,
    private zone: NgZone,
    private tickets: TicketService,
    private realtime: RealtimeService,
    private onboarding: OnboardingService,
    private shift: ShiftService,
    private confirmDialog: ConfirmService,
  ) {
    this.role$ = this.userService.getRoleState();
  }

  ngOnInit(): void {
    this.nowTimer = setInterval(() => (this.now = Date.now()), 30000);
    this.watchDesktop();
    this.restoreView();
    this.guideSub = this.onboarding.guideActive$.subscribe((on) => (this.guideOn = on));
    // Las mesas se actualizan en el momento en que el servidor avisa un cambio (otro mozo, la cocina, un pedido por QR).
    // Sin conexión en vivo, se consultan cada 10 segundos como antes.
    this.tablesSub = this.realtime.refresh$('tables', 10000).subscribe(() => this.loadTables());
    this.loadMenu(); // 📌 Cargar los ítems del menú al iniciar

     // Cargar los mozos al iniciar el componente
     this.gestionService.getWaiters().subscribe({
      next: (waiters) => {
        this.waiters = waiters;
        console.log(waiters,'LOS MOZOS dede HOME');
        
      },
      error: (error) => {
        console.error('Error al cargar los mozos:', error);
      }
    });

    // Pedidos y avisos QR por mesa (badge en la tarjeta)
    this.qrSub = this.qr.inbox$.subscribe((inbox) => (this.qrInbox = inbox));

    // Al comenzar un turno nuevo (o cambiarlo desde otra pestaña) el resumen se vuelve a pedir
    this.shiftSub = this.shift.start$.subscribe((s) => {
      this.shiftStart = s;
      if (this.roleValue === 'admin') {
        this.live = null;
        this.loadLive();
      }
    });

    // Suscribirse al rol para uso en handlers sin pipes en templates
    this.role$.subscribe(role => {
      this.roleValue = role;
      // Ventas de hoy y permanencia: solo las ve el administrador
      if (this.liveTimer) clearInterval(this.liveTimer);
      this.live = null;
      if (role === 'admin') {
        this.loadLive();
        this.liveTimer = setInterval(() => this.loadLive(), 60000);
      }
    });
  }

  ngOnDestroy(): void {
    this.laneObserver?.disconnect();
    if (this.nowTimer) clearInterval(this.nowTimer);
    this.tablesSub?.unsubscribe();
    this.guideSub?.unsubscribe();
    this.shiftSub?.unsubscribe();
    if (this.liveTimer) clearInterval(this.liveTimer);
    this.qrSub?.unsubscribe();
    this.dragEnd();
    this.desktopQuery?.removeEventListener?.('change', this.onDesktopChange);
    this.planObserver?.disconnect();
  }

  private qrSub?: Subscription;

  // ---- Resumen del administrador ----
  live: LiveSummary | null = null;
  private liveTimer?: ReturnType<typeof setInterval>;
  // Reloj para el tiempo de espera de los pedidos por QR ("hace 4 min")
  now = Date.now();
  private nowTimer?: ReturnType<typeof setInterval>;

  // Las tarjetas ocupan todo el ancho. El administrador tiene cinco: en celular van de a dos y desde
  // pantallas medianas todas en una sola fila. Los demás roles tienen tres y siempre van en una fila.
  get summaryCardWidth(): string {
    return this.roleValue === 'admin' ? 'w-[calc(50%-4px)] lg:w-auto lg:flex-1' : 'flex-1';
  }

  // Con cinco tarjetas en una fila los íconos solo entran en pantallas grandes
  get summaryIconVisibility(): string {
    return this.roleValue === 'admin' ? 'hidden xl:flex' : 'hidden sm:flex';
  }

  loadLive(): void {
    this.reports.live(this.shiftStart).subscribe({ next: (l) => (this.live = l), error: () => {} });
  }

  // 45 -> "45 min"; 75 -> "1 h 15 min"
  stayText(minutes: number | null | undefined): string {
    if (minutes === null || minutes === undefined) return '—';
    if (minutes < 60) return `${minutes} min`;
    // más de un día: "2 d 5 h" (en horas sueltas no se entiende, y suele ser una mesa que quedó abierta)
    if (minutes >= 1440) return `${Math.floor(minutes / 1440)} d ${Math.floor((minutes % 1440) / 60)} h`;
    const m = minutes % 60;
    return m ? `${Math.floor(minutes / 60)} h ${m} min` : `${minutes / 60} h`;
  }
  qrInbox: QrInbox = { active: false, requests: [], calls: [] };

  qrRequestsOf(table: any): number {
    return this.qrInbox.requests.filter((r) => r.tableId === table.id).length;
  }

  // Mesa que espera atención del cliente: pedido por confirmar o aviso (mozo / cuenta)
  needsQrAttention(table: any): boolean {
    const calls = this.qrCallsOf(table);
    return this.qrRequestsOf(table) > 0 || calls.waiter || calls.bill;
  }

  qrCallsOf(table: any): { waiter: boolean; bill: boolean } {
    const calls = this.qrInbox.calls.filter((c) => c.tableId === table.id);
    return { waiter: calls.some((c) => c.type === 'WAITER'), bill: calls.some((c) => c.type === 'BILL') };
  }

  openQrInbox(table: any) {
    this.dialog
      .open(QrInboxDialogComponent, { data: { tableId: table.id }, width: '600px', maxWidth: '96vw', autoFocus: false })
      .afterClosed()
      .subscribe(() => this.loadTables()); // una confirmación abre la mesa
  }

  // Cantidad de líneas que cocina ya terminó y esperan ser servidas
  readyCount(table: any): number {
    return (table.orders || []).filter((o: any) => o.status === 'READY').length;
  }

  // Mesas filtradas por nombre (sin distinguir mayúsculas ni tildes)
  get filteredTables(): Table[] {
    const query = this.normalizeText(this.searchText);
    return this.tables.filter(table => {
      const matchesText =
        !query ||
        [table.name, table.sectorName, table.waiterId ? table.waiterName : ''].some(v => this.normalizeText(v).includes(query));
      return matchesText && this.matchesStatus(table);
    });
  }

  // Tono de la tarjeta: verde = libre, ámbar = tiene un pedido o aviso por QR esperando, rojo = ocupada
  toneOf(table: Table): 'green' | 'amber' | 'red' {
    if (this.needsQrAttention(table)) return 'amber';
    return this.isFree(table) ? 'green' : 'red';
  }

  // Las clases van completas (no armadas por partes) para que Tailwind las encuentre
  readonly toneStyles = {
    green: {
      card: 'bg-cafe-mint-50',
      title: 'text-cafe-green-900',
      status: 'text-cafe-green-800',
      dot: 'bg-cafe-mint-500',
      meta: 'text-cafe-green-700',
      strong: 'text-cafe-green-900',
      primary: 'bg-cafe-mint-500 text-[#084440] hover:bg-cafe-mint-600',
      secondary: 'bg-cafe-mint-100 text-cafe-green-800 hover:bg-cafe-mint-200',
    },
    amber: {
      // Pedido o aviso por QR esperando: ámbar lleno (distinto del rojo de ocupada), con el texto "Pendiente"
      card: 'bg-cafe-amber-700',
      title: 'text-[#ffffff]',
      status: 'text-[#ffffff]',
      dot: 'bg-[#ffffff]',
      meta: 'text-[#ffffffe6]',
      strong: 'text-[#ffffff]',
      primary: 'bg-[#ffffff] text-[#4a2c00] hover:bg-[#fdf3e1]',
      secondary: 'bg-[#ffffff26] text-[#ffffff] hover:bg-[#ffffff40]',
    },
    red: {
      // Ocupada: ladrillo lleno, para que lo que está en servicio se vea de lejos
      card: 'bg-cafe-red-700',
      title: 'text-[#ffffff]',
      status: 'text-[#ffffff]',
      dot: 'bg-[#ffffff]',
      meta: 'text-[#ffffffe6]',
      strong: 'text-[#ffffff]',
      primary: 'bg-[#ffffff] text-[#6b2015] hover:bg-[#fbedea]',
      secondary: 'bg-[#ffffff26] text-[#ffffff] hover:bg-[#ffffff40]',
    },
  } as const;

  // Estilos de una mesa según su tono
  styleOf(table: Table) {
    return this.toneStyles[this.toneOf(table)];
  }

  isFree(table: Table): boolean {
    return !!table.available && !table.controlledBy;
  }

  private matchesStatus(table: Table): boolean {
    switch (this.statusFilter) {
      case 'free': return this.isFree(table);
      case 'busy': return !this.isFree(table);
      case 'qr': return this.needsQrAttention(table);
      default: return true;
    }
  }

  // ---- Salón compacto: fichas por mesa y un panel con las acciones de la mesa elegida ----
  panelTableId: string | null = null;

  get panelTable(): Table | null {
    return this.panelTableId ? this.tables.find((t) => t.id === this.panelTableId) ?? null : null;
  }

  openPanel(table: Table): void { this.panelTableId = table.id; }
  closePanel(): void { this.panelTableId = null; }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.filterOpen) this.filterOpen = false;
    else if (this.panelTableId) this.closePanel();
  }

  // Botón "Filtros": despliega estado y vista. Queda abierto para elegir varias cosas; se cierra tocando afuera
  filterOpen = false;
  pickStatus(key: 'all' | 'free' | 'busy' | 'qr'): void { this.statusFilter = key; }
  // El estado que está filtrando (se muestra al lado del botón, con una X para quitarlo)
  get activeStatus() { return this.statusFilter === 'all' ? undefined : this.statusOptions.find((o) => o.key === this.statusFilter); }
  get filterCount(): number { return this.activeStatus ? 1 : 0; }

  // Sectores a la vista. En escritorio, con muchos se muestran los primeros y el resto bajo "+N más";
  // en celular y tablet van todos en una fila que se arrastra
  sectorsExpanded = false;
  readonly sectorLimit = 7;
  get sectorChips(): TableGroup[] {
    const groups = this.tableGroups;
    // si solo sobraría uno, se muestra: un "+1 más" ocupa lo mismo
    if (!this.isDesktop || this.sectorsExpanded || groups.length <= this.sectorLimit + 1) return groups;
    const first = groups.slice(0, this.sectorLimit);
    // el sector elegido nunca queda escondido
    const active = groups.slice(this.sectorLimit).find((g) => g.key === this.activeGroupKey);
    return active ? [...first, active] : first;
  }
  get hiddenSectors(): number { return this.tableGroups.length - this.sectorChips.length; }

  // Cierra el panel y ejecuta la acción (los diálogos se abren encima de la pantalla, no del panel)
  panelAction(kind: 'order' | 'orders' | 'total' | 'print' | 'qr', table: Table): void {
    this.closePanel();
    if (kind === 'order') this.orderButtonClicked(table);
    else if (kind === 'orders') this.openTableInfoDialog(table);
    else if (kind === 'total') this.openTotalDialog(table);
    else if (kind === 'print') this.printTicket(table.id);
    else this.openQrInbox(table);
  }

  // Desde cuándo espera un cliente en esta mesa (el más antiguo entre pedidos y avisos por QR)
  private waitingSince(table: Table): number | null {
    const times = [...this.qrInbox.requests, ...this.qrInbox.calls]
      .filter((x) => x.tableId === table.id)
      .map((x) => Date.parse(x.createdAt))
      .filter((n) => !isNaN(n));
    return times.length ? Math.min(...times) : null;
  }

  waitMinutes(table: Table): number | null {
    const t = this.waitingSince(table);
    return t === null ? null : Math.max(0, Math.floor((this.now - t) / 60000));
  }

  waitText(table: Table): string {
    const m = this.waitMinutes(table);
    if (m === null) return '';
    if (m < 1) return 'recién llegó';
    if (m < 60) return 'hace ' + m + ' min';
    return 'hace ' + Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  }

  // Más de 5 minutos esperando: la ficha late para que se atienda primero
  waitingLate(table: Table): boolean {
    const m = this.waitMinutes(table);
    return m !== null && m >= 5;
  }

  // La barra flotante de avisos solo aparece cuando la lista de atención quedó fuera de la pantalla
  laneVisible = true;
  private laneObserver?: IntersectionObserver;

  @ViewChild('lane') set laneRef(el: ElementRef<HTMLElement> | undefined) {
    this.laneObserver?.disconnect();
    this.laneObserver = undefined;
    if (!el) { this.laneVisible = false; return; }
    if (typeof IntersectionObserver === 'undefined') { this.laneVisible = true; return; }
    this.laneObserver = new IntersectionObserver(([entry]) => this.zone.run(() => (this.laneVisible = entry.isIntersecting)), { threshold: 0.2 });
    this.laneObserver.observe(el.nativeElement);
  }

  // Cifras del turno: en celular empiezan plegadas para que lo urgente quede arriba
  shiftOpen = false;

  // Mesas con un cliente esperando (pedido o aviso por QR), las que esperan hace más primero
  get attentionTables(): Table[] {
    return this.tables
      .filter((t) => this.needsQrAttention(t)) // solo clientes esperando; los platos listos se ven en la ficha de cada mesa
      .sort((a, b) => (this.waitingSince(a) ?? Infinity) - (this.waitingSince(b) ?? Infinity));
  }

  // Con muchas mesas esperando, la lista muestra las 5 que esperan hace más y el resto se despliega
  laneExpanded = false;
  readonly laneLimit = 5;
  get laneTables(): Table[] {
    const all = this.attentionTables;
    return this.laneExpanded ? all : all.slice(0, this.laneLimit);
  }

  // Texto corto para la píldora de espera de la lista de atención
  waitShort(table: Table): string {
    const m = this.waitMinutes(table);
    if (m === null) return 'Listo';
    if (m < 1) return 'Ahora';
    if (m < 60) return m + ' min';
    return Math.floor(m / 60) + ' h ' + (m % 60) + ' m';
  }

  // Qué se hace al tocar esa mesa
  actionLabel(table: Table): string {
    if (this.qrRequestsOf(table) > 0) return 'Atender';
    if (this.qrCallsOf(table).bill) return 'Cobrar';
    if (this.qrCallsOf(table).waiter) return 'Ver mesa';
    return 'Servir';
  }

  // Un pedido por confirmar solo se resuelve en la bandeja: se abre directo (un toque en vez de tres)
  tileClick(table: Table): void {
    if (this.qrRequestsOf(table) > 0) this.openQrInbox(table);
    else this.openPanel(table);
  }

  // Prioridad visual: atención (algo espera a alguien) > ocupada > libre
  tileTone(table: Table): 'free' | 'busy' | 'alert' {
    if (this.needsQrAttention(table)) return 'alert'; // los platos listos no pintan la ficha de naranja: una mesa ocupada se ve roja
    return this.isFree(table) ? 'free' : 'busy';
  }

  // Tamaño del nombre dentro del dibujo de la mesa: cuanto más largo, más chico (hasta dos renglones)
  iconNameClass(name: string): string {
    const n = (name ?? '').length;
    return n <= 5 ? 'mt-n1' : n <= 8 ? 'mt-n2' : n <= 12 ? 'mt-n3' : 'mt-n4';
  }

  // Lo que lleva consumido la mesa, a precio de lista y sin descuentos (igual al "Total" de la pantalla de cobro)
  private priceIndex?: { src: MenuItem[]; byId: Map<string, number> };
  tableTotal(table: Table): number {
    if (!this.menuItems.length) return 0;
    if (this.priceIndex?.src !== this.menuItems) this.priceIndex = { src: this.menuItems, byId: new Map(this.menuItems.map((m) => [m._id, m.price])) };
    let sum = 0;
    for (const order of (table.orders ?? []) as any[]) {
      const id = typeof order.menuItem === 'object' ? order.menuItem?._id : order.menuItem;
      const price = this.priceIndex.byId.get(id);
      if (price !== undefined) sum += (price + modifiersTotal(order.modifiers)) * (order.quantity ?? 1);
    }
    return Math.round(sum * 100) / 100;
  }

  // Tamaño del nombre según su largo, para que entre entero en la ficha
  nameSizeClass(name: string): string {
    const n = (name ?? '').length;
    return n <= 8 ? 'text-xl' : n <= 12 ? 'text-lg' : 'text-base';
  }

  // Qué espera en una mesa que pide atención
  tileReason(table: Table): string {
    const calls = this.qrCallsOf(table);
    const requests = this.qrRequestsOf(table);
    if (requests > 0) return requests === 1 ? 'Pedido por QR' : requests + ' pedidos por QR';
    if (calls.bill) return 'Pide la cuenta';
    if (calls.waiter) return 'Llama al mozo';
    const ready = this.readyCount(table);
    if (ready > 0) return ready === 1 ? '1 plato listo' : ready + ' platos listos';
    return '';
  }

  // El sector ya está en el título de la sección: se lo saca del nombre ("Salon M1" dentro de "Salon" -> "M1")
  shortName(table: Table, sectorName?: string | null): string {
    const name = String(table.name ?? '').trim();
    const sector = (sectorName ?? '').trim();
    const fold = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); // sin tildes ni mayúsculas
    if (sector && fold(name).startsWith(fold(sector)) && name.length > sector.length) {
      const rest = name.slice(sector.length).replace(/^[\s\-–·:]+/, '').trim();
      if (rest) return rest;
    }
    return name;
  }

  // ---- Lectura rápida de la ficha ----

  // Sector como etiqueta chica sobre el nombre (en la vista por sectores ya está en el título de la sección)
  tileSector(table: Table, groupName?: string | null): string {
    return groupName ? '' : String(table.sectorName ?? '').trim();
  }

  tileTitle(table: Table, groupName?: string | null): string {
    return this.shortName(table, groupName || table.sectorName || '');
  }

  // Minutos que lleva abierta la mesa (desde el primer pedido); null si está libre o el servidor no lo informa
  elapsedMinutes(table: Table): number | null {
    const at = table.openedAt ? Date.parse(table.openedAt) : NaN;
    if (this.isFree(table) || isNaN(at)) return null;
    return Math.max(0, Math.floor((this.now - at) / 60000));
  }

  // "42 min", "1 h 05" o "2 d 5 h"
  elapsedText(table: Table): string {
    const m = this.elapsedMinutes(table);
    if (m === null) return '';
    if (m < 60) return m + ' min';
    if (m >= 1440) return Math.floor(m / 1440) + ' d ' + Math.floor((m % 1440) / 60) + ' h';
    return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0');
  }

  // Más de una hora abierta: el tiempo se resalta para que se note qué mesa lleva mucho
  elapsedLong(table: Table): boolean {
    const m = this.elapsedMinutes(table);
    return m !== null && m >= 60;
  }

  // Ocupada hace 30 minutos o más: la ficha titila en rojo (si además pide atención por QR, manda el naranja)
  readonly overdueMinutes = 30;
  isOverdue(table: Table): boolean {
    const m = this.elapsedMinutes(table);
    return m !== null && m >= this.overdueMinutes && this.tileTone(table) === 'busy';
  }

  readonly tileStyles = {
    free: {
      tile: 'mt mt--free text-[var(--floor-free-ink)]',
      sub: 'text-[var(--floor-muted)]',
      dot: 'rounded-full border-2 border-[var(--floor-free-dot)]',
      count: 'bg-[var(--floor-line)] text-[var(--floor-free-ink)]',
    },
    busy: {
      tile: 'mt mt--busy text-[var(--floor-busy-ink)]',
      sub: 'text-[var(--floor-busy-ink)]',
      dot: 'rounded-full bg-[var(--floor-busy-accent)]',
      count: 'bg-[var(--floor-busy-accent)] text-[#ffffff]',
    },
    alert: {
      tile: 'mt mt--alert text-[#ffffff]',
      sub: 'text-[#ffffffeb]',
      dot: 'rotate-45 rounded-[2px] bg-[#ffffff]',
      count: 'bg-[#ffffff] text-[#7c2d12]',
    },
  } as const;

  // Sin esto, cada ciclo de cambios vuelve a crear los botones y un clic que cruza uno se pierde
  trackTable = (_: number, t: { id: any }) => t.id;
  trackOption = (_: number, o: { key: string }) => o.key;

  // Filtro por estado: un toque, con la cantidad de cada uno a la vista
  get statusOptions(): { key: 'all' | 'free' | 'busy' | 'qr'; label: string; count: number; hint?: string }[] {
    const opts: { key: 'all' | 'free' | 'busy' | 'qr'; label: string; count: number; hint?: string }[] = [
      { key: 'all', label: 'Todas', count: this.tables.length },
      { key: 'free', label: 'Libres', count: this.freeCount },
      { key: 'busy', label: 'Ocupadas', count: this.busyCount },
    ];
    if (this.settings.value.qrActive) opts.push({ key: 'qr', label: 'Piden atención', count: this.qrTablesCount, hint: 'Pidieron por QR, llaman al mozo o piden la cuenta' });
    return opts;
  }

  // Formas de ver las mesas, con una frase que explica cada una
  get viewOptions(): { key: string; mode: 'grouped' | 'flat' | 'plan'; label: string; hint: string; icon: string; active: boolean }[] {
    const mode = this.effectiveMode;
    const opts: { key: string; mode: 'grouped' | 'flat' | 'plan'; label: string; hint: string; icon: string; active: boolean }[] = this.hasSectors
      ? [
          { key: 'grouped', mode: 'grouped', label: 'Por sector', hint: 'Elegís un sector y ves solo sus mesas', icon: 'view_agenda', active: mode === 'grouped' },
          { key: 'flat', mode: 'flat', label: 'Todas juntas', hint: 'Todas las mesas en una sola lista', icon: 'grid_view', active: mode === 'flat' },
        ]
      : [{ key: 'grouped', mode: 'grouped', label: 'Lista', hint: 'Todas las mesas en una lista', icon: 'grid_view', active: mode !== 'plan' }];
    if (this.isDesktop) opts.push({ key: 'plan', mode: 'plan', label: 'Plano', hint: 'Las mesas ubicadas como en tu salón', icon: 'map', active: mode === 'plan' });
    return opts;
  }

  // ---- Resumen de arriba ----
  get freeCount(): number { return this.tables.filter(t => this.isFree(t)).length; }
  get busyCount(): number { return this.tables.length - this.freeCount; }
  get qrTablesCount(): number { return this.tables.filter(t => this.needsQrAttention(t)).length; }
  get occupancyPct(): number { return this.tables.length ? Math.round((this.busyCount / this.tables.length) * 100) : 0; }
  // Platos que cocina ya terminó y esperan ser servidos
  get readyTotal(): number { return this.tables.reduce((n, t) => n + this.readyCount(t), 0); }
  // Platos pedidos que todavía están en cocina o barra
  get cookingTotal(): number {
    return this.tables.reduce((n, t) => n + ((t.orders || []) as any[]).filter(o => o.status !== 'READY').length, 0);
  }
  // Anillos del resumen: libres y ocupadas sobre el total de mesas; con cocina activa, platos listos y en preparación
  get salonRings(): { key: string; label: string; value: number; pct: number; icon: string; color: string }[] {
    const share = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
    const total = this.tables.length;
    const rings = [
      { key: 'free', label: 'Libres', value: this.freeCount, pct: share(this.freeCount, total), icon: 'event_seat', color: 'var(--floor-free-dot)' },
      { key: 'busy', label: 'Ocupadas', value: this.busyCount, pct: share(this.busyCount, total), icon: 'groups', color: 'var(--floor-busy-accent)' },
    ];
    if (this.settings.value.kitchenEnabled) {
      const ready = this.readyTotal;
      const cooking = this.cookingTotal;
      rings.push(
        { key: 'ready', label: 'Listos', value: ready, pct: share(ready, ready + cooking), icon: 'room_service', color: 'var(--floor-ready)' },
        { key: 'cooking', label: 'En cocina', value: cooking, pct: share(cooking, ready + cooking), icon: 'soup_kitchen', color: 'var(--floor-muted)' },
      );
    }
    return rings;
  }

  // Pedidos y avisos de clientes esperando al personal
  get qrPendingTotal(): number { return this.qrInbox.requests.length + this.qrInbox.calls.length; }

  // Mesas ocupadas de un grupo (para el título de cada sector)
  // La guía se muestra en una sola mesa: la primera que ya tiene pedido y, si no hay, la primera de todas
  // Con pedidos y permiso para cobrar, "Cobrar la cuenta" es la acción principal y "Agregar al pedido" pasa a segunda
  chargeFirst(table: Table): boolean {
    return !!(table.orders && table.orders.length) && (this.roleValue === 'admin' || this.roleValue === 'cashier');
  }

  isGuide(table: Table): boolean {
    if (!this.guideOn || this.tables.length === 0) return false;
    const target = this.tables.find((t) => t.orders?.length) ?? this.tables[0];
    return target.id === table.id;
  }

  occupiedIn(group: { tables: Table[] }): number {
    return group.tables.filter(t => !this.isFree(t)).length;
  }

  openAllQr(): void {
    this.dialog
      .open(QrInboxDialogComponent, { data: null, width: '600px', maxWidth: '96vw', autoFocus: false })
      .afterClosed()
      .subscribe(() => this.loadTables());
  }

  // Mesas agrupadas por sector (ordenadas por nombre) y, al final, las que no tienen sector.
  // Sin ningún sector creado devuelve un solo grupo sin título, o sea la grilla de siempre.
  get tableGroups(): TableGroup[] {
    const tables = this.filteredTables;
    if (tables.length === 0) return [];

    const bySector = new Map<string, TableGroup>();
    const withoutSector: Table[] = [];
    for (const table of tables) {
      if (table.sectorId && table.sectorName) {
        const group = bySector.get(table.sectorId) ?? {
          key: table.sectorId,
          name: table.sectorName,
          position: table.sectorPosition ?? 0,
          tables: [],
        };
        group.tables.push(table);
        bySector.set(table.sectorId, group);
      } else {
        withoutSector.push(table);
      }
    }

    // Sin ningún sector creado: una sola grilla sin título. (Se mira hasSectors y no solo el
    // filtro actual, para que una búsqueda que deja solo mesas sin sector siga mostrando "Sin sector".)
    if (!this.hasSectors) return [{ key: '__all__', name: null, tables }];

    const groups: TableGroup[] = Array.from(bySector.values())
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || (a.name ?? '').localeCompare(b.name ?? '', 'es'));
    if (withoutSector.length > 0) {
      groups.push({ key: '__none__', name: 'Sin sector', tables: withoutSector });
    }
    return groups;
  }

  // Hay al menos una mesa con sector: recién ahí tiene sentido elegir tipo de vista
  get hasSectors(): boolean {
    return this.tables.some(table => !!table.sectorId);
  }

  // Grupo de la pestaña activa; si el elegido ya no existe (ej. la búsqueda lo dejó vacío), el primero
  get activeGroupKey(): string {
    const key = this.selectedGroupKey;
    return key && this.tableGroups.some(g => g.key === key) ? key : '__all__';
  }

  // Vista conjunta: todos los sectores uno arriba del otro. Vista por sector: solo el de la pestaña activa.
  get visibleGroups(): TableGroup[] {
    const groups = this.groupsForMode();
    if (!this.isMobile) return groups;
    // Celular: las mesas demoradas van arriba de todo, la que lleva más tiempo primero
    const late = groups.flatMap(g => g.tables).filter(t => this.isOverdue(t));
    if (late.length === 0) return groups;
    late.sort((a, b) => (this.elapsedMinutes(b) ?? 0) - (this.elapsedMinutes(a) ?? 0));
    const rest = groups
      .map(g => ({ ...g, tables: g.tables.filter(t => !this.isOverdue(t)) }))
      .filter(g => g.tables.length > 0);
    return [{ key: '__late__', name: 'Demoradas', tables: late }, ...rest];
  }

  private groupsForMode(): TableGroup[] {
    let groups = this.tableGroups;
    // El sector elegido solo filtra en la vista por sector; en la vista conjunta se ven todas las mesas
    if (this.effectiveMode !== 'flat' && this.hasSectors && this.activeGroupKey !== '__all__') {
      groups = groups.filter(g => g.key === this.activeGroupKey);
    }
    // Vista conjunta: sin títulos de sector, todas las mesas en una sola grilla
    if (this.effectiveMode === 'flat' && groups.length > 0) {
      return [{ key: '__flat__', name: null, tables: groups.flatMap(g => g.tables) }];
    }
    return groups;
  }

  setViewMode(mode: 'grouped' | 'flat' | 'plan'): void {
    if (this.editingPlan) return;
    this.viewMode = mode;
    this.persistView('tablesViewMode', mode);
  }

  // ---- Plano del salón (pantallas anchas) ----
  // En el celular el plano no entra bien: ahí la vista guardada como "plano" se muestra por sectores, como siempre.
  isDesktop = false;
  isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  private desktopQuery?: MediaQueryList;
  private onDesktopChange = () => this.syncDesktop();

  // El ancho de la ventana se vuelve a mirar al cambiar de tamaño y al volver a la pestaña: no depende solo del aviso
  // del navegador, así el botón Plano no se queda escondido si la ventana estaba angosta al abrir la pantalla.
  @HostListener('window:resize')
  @HostListener('window:focus')
  syncDesktop(): void {
    const wide = this.desktopQuery ? this.desktopQuery.matches : typeof window !== 'undefined' && window.innerWidth >= 1024;
    this.isDesktop = wide || (typeof window !== 'undefined' && window.innerWidth >= 1024);
    this.isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    if (!this.isDesktop) this.editingPlan = false;
  }

  private watchDesktop(): void {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    this.desktopQuery = window.matchMedia('(min-width: 1024px)');
    this.syncDesktop();
    this.desktopQuery.addEventListener?.('change', this.onDesktopChange);
  }

  get effectiveMode(): 'grouped' | 'flat' | 'plan' {
    return this.viewMode === 'plan' && !this.isDesktop ? 'grouped' : this.viewMode;
  }

  get planActive(): boolean {
    return this.effectiveMode === 'plan';
  }

  editingPlan = false;
  planSaving = false;
  // Lugar de cada mesa mientras se edita (id -> % del ancho y del alto)
  planDraft: Record<string, { x: number; y: number }> = {};
  private dragging: { id: string; rect: DOMRect; sx: number; sy: number; ox: number; oy: number } | null = null;

  // El plano se dibuja SIEMPRE en un lienzo de diseño de 1200 × 675 px y se escala entero al ancho disponible:
  // así el salón se ve idéntico (mismas distancias y proporciones) en un monitor chico y en uno grande.
  readonly planDesignW = 1200;
  readonly planDesignH = 675;
  // Mismo tamaño que las fichas de la grilla, para que se vean iguales
  readonly planBaseW = 196;
  readonly planBaseH = 128;

  // Con más de 16 mesas en un sector no entran a tamaño completo: se achican enteras (mismo diseño), todas por igual
  get planFit(): number {
    const perSector = new Map<string, number>();
    for (const t of this.tables) {
      const key = String(t.sectorName ?? '');
      perSector.set(key, (perSector.get(key) ?? 0) + 1);
    }
    let most = 0;
    perSector.forEach((n) => (most = Math.max(most, n)));
    return most <= 16 ? 1 : Math.max(144 / this.planBaseW, Math.sqrt(16 / most));
  }
  get planTileW(): number { return this.planBaseW * this.planFit; }
  get planTileH(): number { return this.planBaseH * this.planFit; }
  planScale = 1;
  @ViewChildren('planHost') planHosts?: QueryList<ElementRef<HTMLElement>>;
  private planObserver?: ResizeObserver;

  ngAfterViewInit(): void {
    this.syncDesktop();
    this.planHosts?.changes.subscribe(() => this.observePlan());
    this.observePlan();
  }

  private observePlan(): void {
    this.planObserver?.disconnect();
    // Se mide el contenedor (no el plano): el plano ocupa todo el ancho, igual que las otras vistas
    const host = this.planHosts?.first?.nativeElement?.parentElement;
    if (!host || typeof ResizeObserver === 'undefined') return;
    const update = () => this.zone.run(() => {
      const w = host.clientWidth;
      if (w > 0) this.planScale = Math.min(1.25, Math.max(0.6, w / this.planDesignW));
    });
    // El observador avisa solo apenas empieza a mirar, ya terminado el dibujado: medir acá mismo cambiaba el ancho
    // en medio de la revisión de Angular (error NG0100)
    this.planObserver = new ResizeObserver(update);
    this.planObserver.observe(host);
  }

  // Las mesas se acomodan a una grilla fija de 8 px del plano de diseño: el espacio entre mesas se ajusta con la
  // misma precisión en cualquier pantalla, y se pueden dejar bien pegadas o bien separadas.
  private readonly stepPx = 8;
  private snap(x: number, y: number): { x: number; y: number } {
    const halfW = this.planTileW / 2 + 4;
    const halfH = this.planTileH / 2 + 4;
    const px = Math.round(((x / 100) * this.planDesignW) / this.stepPx) * this.stepPx;
    const py = Math.round(((y / 100) * this.planDesignH) / this.stepPx) * this.stepPx;
    const cx = Math.min(this.planDesignW - halfW, Math.max(halfW, px));
    const cy = Math.min(this.planDesignH - halfH, Math.max(halfH, py));
    return { x: Math.round((cx / this.planDesignW) * 10000) / 100, y: Math.round((cy / this.planDesignH) * 10000) / 100 };
  }

  // Una mesa guardada en otro momento (con otro tamaño de ficha) nunca se muestra cortada por el borde del plano
  private keepInside(x: number, y: number): { x: number; y: number } {
    const mx = ((this.planTileW / 2 + 4) / this.planDesignW) * 100;
    const my = ((this.planTileH / 2 + 4) / this.planDesignH) * 100;
    return { x: Math.min(100 - mx, Math.max(mx, x)), y: Math.min(100 - my, Math.max(my, y)) };
  }

  // Lugar por defecto de las mesas que todavía no se ubicaron: una grilla pareja, sin que se pisen
  private gridPositions(tables: Table[]): Map<string, { x: number; y: number }> {
    const n = tables.length;
    const cw = this.planTileW + 16;
    const ch = this.planTileH + 16;
    const cols = Math.max(1, Math.min(n, Math.floor((this.planDesignW - 40) / cw)));
    const totalW = cols * cw - 16;
    const left = (this.planDesignW - totalW) / 2 + this.planTileW / 2;
    const out = new Map<string, { x: number; y: number }>();
    tables.forEach((t, i) => {
      const px = left + (i % cols) * cw;
      const py = 24 + this.planTileH / 2 + Math.floor(i / cols) * ch;
      out.set(t.id, this.snap((px / this.planDesignW) * 100, (py / this.planDesignH) * 100));
    });
    return out;
  }

  // Mesas de un sector con su lugar: el guardado, el del borrador (si se está editando) o el automático
  planItems(group: TableGroup): { table: Table; x: number; y: number }[] {
    const hasPlace = (t: Table) => (this.editingPlan ? !!this.planDraft[t.id] : t.layoutX != null && t.layoutY != null);
    const auto = this.gridPositions(group.tables.filter((t) => !hasPlace(t)));
    const items = group.tables.map((t) => {
      const p = this.editingPlan && this.planDraft[t.id] ? this.planDraft[t.id] : hasPlace(t) ? { x: t.layoutX as number, y: t.layoutY as number } : auto.get(t.id)!;
      const c = this.keepInside(p.x, p.y);
      return { table: t, x: c.x, y: c.y };
    });
    // Mientras se edita, cada mesa queda donde se la arrastra
    if (!this.editingPlan) this.separate([...items.filter((it) => hasPlace(it.table)), ...items.filter((it) => !hasPlace(it.table))]);
    return items;
  }

  // Un plano guardado con fichas más chicas puede quedar con mesas encimadas: la que pisa a otra se corre al hueco
  // libre más cercano. Las que no se pisan no se mueven.
  private separate(items: { x: number; y: number }[]): void {
    const W = this.planTileW;
    const H = this.planTileH;
    const gap = this.stepPx;
    const placed: { px: number; py: number }[] = [];
    const free = (px: number, py: number) => placed.every((o) => Math.abs(o.px - px) >= W - 1 || Math.abs(o.py - py) >= H - 1);
    const inside = (px: number, py: number) => px >= W / 2 && px <= this.planDesignW - W / 2 && py >= H / 2 && py <= this.planDesignH - H / 2;
    for (const item of items) {
      let px = (item.x / 100) * this.planDesignW;
      let py = (item.y / 100) * this.planDesignH;
      if (!free(px, py)) {
        const xs = [px, ...placed.flatMap((o) => [o.px - W - gap, o.px + W + gap])];
        const ys = [py, ...placed.flatMap((o) => [o.py - H - gap, o.py + H + gap])];
        let best: { px: number; py: number; far: number } | null = null;
        for (const cx of xs) {
          for (const cy of ys) {
            const far = (cx - px) ** 2 + (cy - py) ** 2;
            if ((!best || far < best.far) && inside(cx, cy) && free(cx, cy)) best = { px: cx, py: cy, far };
          }
        }
        if (best) {
          ({ px, py } = best);
          item.x = (px / this.planDesignW) * 100;
          item.y = (py / this.planDesignH) * 100;
        }
      }
      placed.push({ px, py });
    }
  }

  trackPlanItem = (_: number, it: { table: Table }) => it.table.id;

  startPlanEdit(): void {
    if (!this.planActive || this.roleValue !== 'admin') return;
    // Se editan todas las mesas: sin búsqueda ni filtros que escondan alguna
    this.searchText = '';
    this.statusFilter = 'all';
    this.filterOpen = false;
    const draft: Record<string, { x: number; y: number }> = {};
    for (const group of this.tableGroups) for (const it of this.planItems(group)) draft[it.table.id] = { x: it.x, y: it.y };
    this.planDraft = draft;
    this.editingPlan = true;
  }

  cancelPlanEdit(): void {
    this.editingPlan = false;
    this.dragging = null;
    this.planDraft = {};
  }

  autoArrange(): void {
    const draft = { ...this.planDraft };
    for (const group of this.tableGroups) this.gridPositions(group.tables).forEach((p, id) => (draft[id] = p));
    this.planDraft = draft;
  }

  savePlan(): void {
    if (this.planSaving) return;
    const positions = this.tables.filter((t) => this.planDraft[t.id]).map((t) => ({ id: t.id, x: this.planDraft[t.id].x, y: this.planDraft[t.id].y }));
    if (!positions.length) return this.cancelPlanEdit();
    this.planSaving = true;
    this.gestionService.saveTableLayout(positions).subscribe({
      next: () => {
        this.planSaving = false;
        this.editingPlan = false;
        this.planDraft = {};
        this.loadTables();
        this.snackBar.open('Plano guardado', 'Cerrar', { duration: 2500 });
      },
      error: () => {
        this.planSaving = false;
        this.snackBar.open('No se pudo guardar el plano. Probá de nuevo.', 'Cerrar', { duration: 4000 });
      },
    });
  }

  // Arrastrar una mesa (mouse, lápiz o dedo)
  planDown(event: PointerEvent, table: Table, canvas: HTMLElement): void {
    const cur = this.planDraft[table.id];
    if (!this.editingPlan || !cur) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    this.dragging = { id: table.id, rect: canvas.getBoundingClientRect(), sx: event.clientX, sy: event.clientY, ox: cur.x, oy: cur.y };
  }

  planMove(event: PointerEvent): void {
    const d = this.dragging;
    if (!d) return;
    const x = d.ox + ((event.clientX - d.sx) / d.rect.width) * 100;
    const y = d.oy + ((event.clientY - d.sy) / d.rect.height) * 100;
    this.planDraft = { ...this.planDraft, [d.id]: this.snap(x, y) };
  }

  planUp(): void {
    this.dragging = null;
  }

  // Con teclado: flechas mueven la mesa de a un paso
  planKey(event: KeyboardEvent, table: Table): void {
    const cur = this.planDraft[table.id];
    if (!this.editingPlan || !cur) return;
    const step = (event.shiftKey ? 4 : 1) * this.stepPx; // Mayús: pasos de 32 px
    const dx = ({ ArrowLeft: -1, ArrowRight: 1 } as Record<string, number>)[event.key] ?? 0;
    const dy = ({ ArrowUp: -1, ArrowDown: 1 } as Record<string, number>)[event.key] ?? 0;
    if (!dx && !dy) return;
    event.preventDefault();
    this.planDraft = { ...this.planDraft, [table.id]: this.snap(cur.x + ((dx * step) / this.planDesignW) * 100, cur.y + ((dy * step) / this.planDesignH) * 100) };
  }

  // Arrastrar la fila de sectores con el mouse (con el dedo ya se desplaza sola).
  // Los escuchas se enganchan solo mientras se arrastra y fuera de Angular: si no, cada movimiento del mouse
  // dispararía una actualización de la pantalla y los botones se recrearían antes de poder hacer clic.
  private dragMoved = false;
  private dragMoveHandler?: (e: MouseEvent) => void;
  private dragEndHandler?: () => void;

  dragStart(event: MouseEvent, el: HTMLElement): void {
    this.dragMoved = false;
    // si no hay nada para desplazar (escritorio), un clic con el mouse movido sigue siendo un clic
    if (event.button !== 0 || el.scrollWidth <= el.clientWidth) return;
    this.dragEnd();
    const startX = event.pageX;
    const startScroll = el.scrollLeft;
    this.zone.runOutsideAngular(() => {
      this.dragMoveHandler = (e: MouseEvent) => {
        const dx = e.pageX - startX;
        // Un movimiento chico sigue siendo un clic; uno grande es un arrastre y no debe elegir el sector
        if (Math.abs(dx) > 5) this.dragMoved = true;
        if (this.dragMoved) el.scrollLeft = startScroll - dx;
      };
      this.dragEndHandler = () => this.dragEnd();
      document.addEventListener('mousemove', this.dragMoveHandler);
      document.addEventListener('mouseup', this.dragEndHandler);
    });
  }

  dragEnd(): void {
    if (this.dragMoveHandler) document.removeEventListener('mousemove', this.dragMoveHandler);
    if (this.dragEndHandler) document.removeEventListener('mouseup', this.dragEndHandler);
    this.dragMoveHandler = undefined;
    this.dragEndHandler = undefined;
  }

  // Los grupos se calculan de nuevo en cada actualización: se identifican por su clave para que Angular
  // conserve los botones y las tarjetas en vez de volver a crearlos.
  trackGroup(_index: number, group: { key: string }): string {
    return group.key;
  }

  selectGroup(key: string): void {
    if (this.dragMoved) {
      this.dragMoved = false; // el clic que cierra un arrastre no elige nada
      return;
    }
    this.selectedGroupKey = key;
    this.persistView('tablesSelectedGroup', key);
  }

  // Recuerda la vista elegida entre sesiones; si el navegador bloquea el storage, simplemente no se guarda
  private persistView(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* sin persistencia */
    }
  }

  private restoreView(): void {
    try {
      const mode = localStorage.getItem('tablesViewMode');
      if (mode === 'grouped' || mode === 'flat' || mode === 'plan') this.viewMode = mode;
      // Sin elección guardada, en pantalla ancha el salón arranca como plano
      else if (this.isDesktop) this.viewMode = 'plan';
      this.selectedGroupKey = localStorage.getItem('tablesSelectedGroup');
    } catch {
      /* sin persistencia */
    }
  }

  private normalizeText(value: string | undefined | null): string {
    return (value || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .trim();
  }

  loadMenu(): void {
    this.gestionService.getMenu().subscribe({
      next: (menu) => {
        this.menuItems = menu; // Guardar los ítems en la variable global
        console.log('Menú cargado:', this.menuItems);
      },
      error: (error) => console.error('Error al cargar el menú:', error),
    });
  }

  loadTables(): void {
    this.gestionService.getTables().subscribe((tables) => {
      this.tablesLoaded = true;
      
      this.tables = tables.map((table) => {
        const waiter = this.waiters.find((w) => w._id === table.waiterId);
        return {
          ...table,
          // El servidor ya manda el nombre del mozo con la mesa. La lista de mozos se pide aparte y al cargar
          // la página puede llegar después que las mesas: sin este respaldo, el nombre aparecía recién al interactuar.
          waiterName: waiter ? waiter.name : table.waiterId && table.waiterName?.trim() ? table.waiterName : 'No asignado',
          available: table.controlledBy ? false : table.available, // Ocupa las mesas vinculadas
          linkedTables: table.linkedTables || [] // Asegura que siempre haya un array
        };
      });
    });
  }

  // Método para abrir el diálogo de agregar ítems
addMenuItems(table: Table): void {
  if (table.waiterId) {
    // 👉 Ya tiene mozo asignado: ir directo al menú
    const menuDialogRef = this.dialog.open(MenuDialogComponent, {
      width: '400px',
      maxWidth: '95vw',
      panelClass: 'menu-dialog-panel',
      data: {
        ...table,
        waiter: this.waiters.find(w => w._id === table.waiterId) || null
      }
    });

    menuDialogRef.afterClosed().subscribe((menu: any[]) => {
      if (menu && menu.length > 0) {
        this.gestionService.addItemsToTable(table.id, menu).subscribe(() => {
          this.loadTables();
        });
      } else {
                this.loadTables(); // el diálogo ya guardó los platos y se cerró sin devolverlos
              }
    });

  } else {
    // 👉 No tiene mozo: primero asignar mozo, luego mostrar menú
    const waiterDialogRef = this.dialog.open(WaiterDialogComponent, {
      width: '500px',
      maxWidth: '95vw',
      height: 'auto',
      data: { table }
    });

    waiterDialogRef.afterClosed().subscribe(result => {
      if (result) {
        const { waiterId, waiterName } = result;

        this.gestionService.assignWaiterToTable(table.id, waiterId).subscribe({
          next: () => {
            table.waiterId = waiterId;
            table.waiterName = waiterName;

            const logMessage = `Se asignó el mozo <strong>${waiterName}</strong> a la mesa <strong>${table.name}</strong>`;
            this.gestionService.saveLog(logMessage);

            const menuDialogRef = this.dialog.open(MenuDialogComponent, {
              width: '400px',
              maxWidth: '95vw',
              panelClass: 'menu-dialog-panel',
              data: {
                ...table,
                waiter: this.waiters.find(w => w._id === waiterId) || null
              }
            });

            menuDialogRef.afterClosed().subscribe((menu: any[]) => {
              if (menu && menu.length > 0) {
                this.gestionService.addItemsToTable(table.id, menu).subscribe(() => {
                  this.loadTables();
                });
              } else {
                this.loadTables(); // el diálogo ya guardó los platos y se cerró sin devolverlos
              }
            });
          },
          error: (error) => {
            console.error('Error al asignar el mozo:', error);
            this.confirmDialog.notice('No se pudo asignar el mozo. Inténtalo nuevamente.');
          }
        });
      }
    });
  }
}

  // Método para abrir el diálogo de información de la mesa
  openTableInfoDialog(table: Table): void {
    if (table && Array.isArray(table.orders)) {  // Validamos que orders sea un array
      const dialogRef = this.dialog.open(OrderInfoDialogComponent, {
        width: '500px',
        maxWidth: '95vw',
        data: table
      });
  
      dialogRef.afterClosed().subscribe(result => {
        this.loadTables();
      });
    } else {
      console.error('La mesa no tiene órdenes o es undefined:', table);
    }
  }
  openTotalDialog(table: Table): void {
    if (table && table.orders && table.orders.length > 0) {
      const dialogRef = this.dialog.open(TotalDialogComponent, {
        width: '450px',
        maxWidth: '95vw',
        panelClass: ['custom-dialog-container', 'total-dialog-panel'],
        data: { tableId: table.id,
            orders: table.orders,
            tableName: table.name,        // Asegúrate de pasar el nombre de la mesa
            waiterName: table.waiterName  }
      });
  
      dialogRef.afterClosed().subscribe(result => {
        this.loadLive(); // un cobro cambia las ventas de hoy
        if (result?.status === 'mesa_liberada') {
          console.log(`Mesa con ID ${result.tableId} liberada correctamente.`);
        }
        // Sea un cobro parcial o la mesa completa, se actualizan las mesas
        this.loadTables();
      });
    } else {
      console.warn('La mesa no tiene órdenes.');
    }
  }

  // Método para abrir el diálogo de asignación de mozo
openWaiterDialog(table: Table): void {
  const dialogRef = this.dialog.open(WaiterDialogComponent, {
    width: '500px',
    maxWidth: '95vw',
    data: { table }
  });

  dialogRef.afterClosed().subscribe(result => {
    if (result) {
      const { waiterId, waiterName } = result;

      this.gestionService.assignWaiterToTable(table.id, waiterId).subscribe({
        next: (response) => {
          console.log('Mozo asignado correctamente:', response);

          table.waiterId = response.table.waiterId;
          table.waiterName = response.table.waiterName;

          // ✅ Guardar en logs
          const logMessage = `Se asignó el mozo <strong>${table.waiterName}</strong> a la mesa <strong>${table.name}</strong>`;
          this.gestionService.saveLog(logMessage);

          // Abre el diálogo de menú después de asignar el mozo
          const menuDialogRef = this.dialog.open(MenuDialogComponent, {
            width: '400px',
            maxWidth: '95vw',
            panelClass: 'menu-dialog-panel',
            data: {
              ...table,
              waiter: this.waiters.find(w => w._id === table.waiterId) || null
            }
          });

          menuDialogRef.afterClosed().subscribe((menu: any[]) => {
            if (menu && menu.length > 0) {
              this.gestionService.addItemsToTable(table.id, menu).subscribe(() => {
                this.loadTables();
              });
            } else {
                this.loadTables(); // el diálogo ya guardó los platos y se cerró sin devolverlos
              }
          });
        },
        error: (error) => {
          console.error('Error al asignar el mozo:', error);
          this.confirmDialog.notice('No se pudo asignar el mozo. Inténtalo nuevamente.');
        }
      });
    }
  });
}


// Método para abrir el diálogo de vinculación de mesas
openLinkTablesDialog(table: Table): void {
  const dialogRef = this.dialog.open(LinkTableDialogComponent, {
    width: '400px',
    maxWidth: '95vw',
    data: { table }
  });

  dialogRef.afterClosed().subscribe(result => {
    if (result) {
      this.gestionService.linkTables(table.id, result).subscribe({
        next: (response) => {
          console.log('Mesas vinculadas correctamente:', response);

          // 🔄 Actualizar directamente el estado de las mesas
          this.tables = this.tables.map((t) => {
            if (t.id === table.id) {
              return { ...t, linkedTables: result, available: false };
            } else if (result.includes(t.id)) {
              return { ...t, controlledBy: table.id, available: false };
            }
            return t;
          });
        },
        error: (error) => {
          console.error('Error al vincular las mesas:', error);
        }
      });
    }
  });
}

// Método para desvincular mesas
unlinkTables(table: Table): void {
  const linkedTableIds = table.linkedTables;
  this.gestionService.unlinkTables(table.id, linkedTableIds).subscribe({
    next: (response) => {
      console.log('Mesas desvinculadas correctamente:', response);
      this.loadTables(); // Recargar las mesas actualizadas
    },
    error: (error) => {
      console.error('Error al desvincular las mesas:', error);
    }
  });
}

// Obtener el nombre de una mesa por su ID
getTableNameById(tableId: string): string {
  const table = this.tables.find(t => t.id === tableId);
  return table ? table.name : 'Desconocida';
}

getControllingTableName(controlledById: string): string {
  const controllingTable = this.tables.find((t) => t.id === controlledById);
  return controllingTable ? controllingTable.name : 'Desconocida';
}

// Verificar si una mesa es la última en la lista de mesas vinculadas
isLastLinkedTable(linkedTables: string[], tableId: string): boolean {
  return linkedTables.indexOf(tableId) === linkedTables.length - 1;
}

printTicket(tableId: string): void {
  const table = this.tables.find(t => t.id === tableId);

  if (!table) {
    this.confirmDialog.notice("Mesa no encontrada.");
    return;
  }

  if (!table.orders || table.orders.length === 0) {
    this.confirmDialog.notice("No hay órdenes registradas para imprimir.");
    return;
  }

  let win: Window | null = null;
  const build = (menu: MenuItem[]) => {
    const unknown: any[] = [];
    const lines = table.orders.map((order: any) => {
      // order.menuItem llega como id, o como el plato completo según el endpoint que armó la mesa
      const id = order.menuItem && typeof order.menuItem === 'object' ? order.menuItem._id : order.menuItem;
      const name = menu.find((item) => item._id === id)?.name ?? (typeof order.menuItem === 'object' ? order.menuItem?.name : undefined);
      if (!name) unknown.push(order);
      return { name: name ?? 'Producto desconocido', quantity: order.quantity, modifiers: modifiersText(order.modifiers), note: order.note };
    });
    return { lines, unknown };
  };
  const print = (lines: any[]) => {
    // Imprimir dos copias de la comanda (plantilla única en TicketService)
    this.tickets.printComanda({ tableName: table.name, waiterName: table.waiterName, lines }, win ? { copies: 2, win } : { copies: 2 });
    // ✅ Guardar log de impresión
    const logMessage = `Se imprimió <strong>la comanda</strong> de la mesa <strong>${table.name}</strong> atendida por <strong>${table.waiterName || 'Sin asignar'}</strong>`;
    this.gestionService.saveLog(logMessage);
  };

  // Siempre se pide el menú actual al servidor antes de imprimir: así los nombres salen al día aunque la lista
  // en pantalla esté vieja o no haya cargado. La ventana se abre ya, en el clic (si se abre después de esperar
  // al servidor, el navegador la bloquea). Si el servidor no responde, se usa la lista que ya había.
  win = this.tickets.preopen();
  this.gestionService.refreshMenu().subscribe({
    next: (menu) => {
      this.menuItems = menu;
      print(build(menu).lines);
    },
    error: () => print(build(this.menuItems).lines),
  });
}

  // "Ordenar" se bloquea si la mesa está administrada por otra, o si tiene un pedido por QR esperando:
  // primero hay que aceptarlo o rechazarlo (si no, el pedido del cliente y el del mozo se pisarían)
  orderBlocked(table: Table): boolean {
    return !!table.controlledBy || this.qrRequestsOf(table) > 0;
  }

  // Handler del botón Ordenar (evita usar pipes en template)
  orderButtonClicked(table: Table): void {
    if (this.orderBlocked(table)) return;
    this.addMenuItems(table);
  }

}
