// Plantilla única de los papeles que imprime la app (58 mm): la comanda (cocina/barra, sin precios) y la
// cuenta (lo que se le da al cliente). Son funciones puras: reciben datos ya listos y devuelven el HTML.
// Todo texto que viene de afuera (negocio, mesa, mozo, platos, aclaraciones) se escapa acá, en un solo lugar.

// Marca del negocio que se repite en todos los papeles
export interface TicketBrand {
  name: string;
  logoUrl: string | null; // ya absoluta: la ventana de impresión no resuelve rutas relativas
  headerLines: string[]; // datos fiscales y pie (solo los usa la cuenta)
}

// ---- Comanda ----
export interface ComandaLine {
  name: string;
  quantity: number;
  modifiers?: string; // opciones elegidas, ya en texto ("Con leche · Grande")
  note?: string;
}

export interface ComandaData {
  tableName: string;
  waiterName?: string | null;
  lines: ComandaLine[];
}

// ---- Cuenta ----
export interface CuentaSubLine {
  text: string;
  amount?: string;
}

export interface CuentaLine {
  name: string;
  suffix?: string; // "(PROMO)", "(10% off)"
  quantity: number;
  unitPrice?: string; // precio de una unidad, ya con formato
  amount: string; // ya con formato de moneda
  mods?: CuentaSubLine[]; // extras con su importe
  discount?: CuentaSubLine; // renglón de descuento cuando el plato tiene extras
}

// Renglón del resumen: "Etiqueta: valor" (label + value) o una línea de texto suelta (text)
export interface CuentaRow {
  label?: string;
  value?: string;
  text?: string;
  bold?: boolean;
  big?: boolean; // tamaño grande (el total)
}

export interface CuentaData {
  tableName: string;
  waiterName: string;
  // venta por mostrador: sin mesa ni mozo, el ticket dice cómo se lleva y quién cobró
  counter?: { takeaway: boolean; cashierName?: string | null };
  lines: CuentaLine[];
  summary: CuentaRow[];
  // si la venta tiene factura electrónica, el papel es el comprobante
  invoice?: TicketInvoice;
}

export interface TicketInvoice {
  letter: string;
  type: number; // código de comprobante de ARCA (1 A, 6 B, 11 C y sus notas de crédito)
  issuedAt?: string; // momento en que se autorizó, para imprimir la hora
  credit?: boolean; // nota de crédito
  associated?: string; // en una nota de crédito, la factura que anula
  number: string; // 00001-00000002
  date: string; // aaaammdd
  cae: string | null;
  caeExpires: string | null; // aaaammdd
  docType: number;
  docNumber: string;
  ivaCondition: number;
  ivaLines: string[]; // detalle del IVA (facturas A y B)
  qrImage: string; // imagen del QR (data:)
  test: boolean;
  issuer: { cuit: string; legalName: string; address: string; grossIncome: string; activityStart: string; condition: string };
}

const ISSUER_CONDITION: Record<string, string> = { monotributo: 'Responsable Monotributo', responsable_inscripto: 'IVA Responsable Inscripto', exento: 'IVA Sujeto Exento' };
const RECEIVER_CONDITION: Record<number, string> = { 1: 'IVA Responsable Inscripto', 4: 'IVA Sujeto Exento', 5: 'Consumidor Final', 6: 'Responsable Monotributo' };
const arcaDay = (d: string | null) => (d && d.length === 8 ? `${d.slice(6)}/${d.slice(4, 6)}/${d.slice(0, 4)}` : (d ?? ''));
const isoDay = (d: string) => d.split('-').reverse().join('/');

// Fecha del comprobante, con la hora si se autorizó ese mismo día
function invoiceDate(i: TicketInvoice): string {
  const at = i.issuedAt ? new Date(i.issuedAt) : null;
  if (!at || isNaN(at.getTime())) return arcaDay(i.date);
  const two = (n: number) => String(n).padStart(2, '0');
  const sameDay = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}` === i.date;
  return sameDay ? `${arcaDay(i.date)} ${two(at.getHours())}:${two(at.getMinutes())}` : arcaDay(i.date);
}

const PAYMENT_TEXT: Record<string, string> = { efectivo: 'Pago en efectivo', transferencia: 'Pago por transferencia', qr: 'Pago con QR', tarjeta: 'Pago con tarjeta' };
// "QR: $100" se confundía con el código QR de la factura: se dice que es la forma de pago
export const paymentText = (method: string) => PAYMENT_TEXT[method] ?? `Pago (${method})`;

export interface TicketOptions {
  // Fecha y hora impresas (por defecto, ahora)
  date?: Date;
}

export function escapeHtml(text: unknown): string {
  return String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

const CSS = `
  @page { size: 58mm landscape; margin: 0; }
  body { font-family: 'Courier New', monospace; font-size: 14px; font-weight: bold; margin: 0; padding: 0; text-align: left; }
  .ticket { width: 58mm; padding: 5px; }
  .header { text-align: left; margin-bottom: 5px; }
  .header h2 { font-size: 14px; }
  .order-list { text-align: left; word-wrap: break-word; }
  .order-item { display: flex; justify-content: space-between; width: 100%; }
  .order-item p { margin: 0; padding-right: 5px; }
  .totals { margin-top: 5px; text-align: left; }
  .line { border-top: 1px dashed #000; margin: 3px 0; }
  .logo { text-align: center; margin-bottom: 10px; }
  .logo img { width: 70px; max-width: 58mm; height: auto; }
  .spacer { text-align: center; font-size: 8px; }

  /* Comanda: letra grande para leerla de lejos */
  .comanda .order-item p, .comanda .totals { font-size: 18px; }
  .comanda .mods { font-size: 14px; margin-left: 8px; }

  /* Cuenta: letra más chica para que entre el detalle */
  .cuenta .header, .cuenta .order-list, .cuenta .totals { font-size: 14px; }
  .cuenta .title { margin-left: 4rem; }
  .cuenta .fiscal strong, .cuenta .foot, .cuenta .foot strong { font-size: 10px; }
  .cuenta .item { margin-bottom: 3px; }
  .cuenta .item p { font-size: 12px; margin: 0; }
  .cuenta .sub p { font-size: 11px; }
  .cuenta .sub p:first-child { margin-left: 6px; }
  .cuenta .big, .cuenta .big strong { font-size: 16px; }

  /* Factura electrónica */
  .cuenta .inv p { margin: 1px 0; font-size: 11px; word-wrap: break-word; }
  .cuenta .inv .kind { font-size: 16px; }
  .cuenta .inv .code { font-size: 11px; }
  .cuenta .qr { text-align: center; margin-top: 6px; }
  .cuenta .qr img { width: 36mm; height: 36mm; }
  .cuenta .inv .test { text-align: center; border: 1px solid #000; padding: 2px; }
`;

// Arma la página completa: estilo, contenido y el script que imprime y avisa a la pantalla de origen
function page(kind: 'comanda' | 'cuenta', inner: string, waitImages = false): string {
  return `<html>
  <head>
    <meta charset="utf-8">
    <title>Ticket</title>
    <style>${CSS}</style>
  </head>
  <body>
    <div class="ticket ${kind}">
${inner}
    </div>
    <script>
      // El aviso de "ya se imprimió" se prepara ANTES de imprimir: en Chrome print() espera a que se cierre el
      // cuadro de impresión, y un aviso preparado después llegaba tarde y la ventana quedaba abierta.
      var finished = false;
      function finish() {
        if (finished) return;
        finished = true;
        try { if (window.opener) window.opener.postMessage('closeDialog', '*'); } catch (e) {}
        window.close();
      }
      window.onafterprint = finish;
      var printed = false;
      function go() {
        if (printed) return;
        printed = true;
        var started = Date.now();
        window.print();
        // Si print() esperó a que se cerrara el cuadro (tardó) y el navegador no avisó, se cierra igual
        if (Date.now() - started > 400) setTimeout(finish, 300);
      }
      ${waitImages ? '// el QR tiene que estar dibujado antes de imprimir\n      window.onload = go;\n      setTimeout(go, 1500);' : 'go();'}
    </script>
  </body>
</html>`;
}

function logo(brand: TicketBrand): string {
  return brand.logoUrl ? `<div class="logo"><img src="${escapeHtml(brand.logoUrl)}" alt="Logo"></div>` : '';
}

function when(opts: TicketOptions): string {
  return escapeHtml((opts.date ?? new Date()).toLocaleString());
}

// Comanda: lo que hay que preparar. Sin precios.
export function buildComanda(data: ComandaData, brand: TicketBrand, opts: TicketOptions = {}): string {
  const e = escapeHtml;
  const items = data.lines
    .map((l) => {
      const mods = l.modifiers ? `<div class="mods">+ ${e(l.modifiers)}</div>` : '';
      return `      <div class="order-item"><p>${e(l.name)}</p><p>x${e(l.quantity)}</p></div>${mods}`;
    })
    .join('\n');
  const notes =
    data.lines
      .filter((l) => l.note)
      .map((l) => `<p>- ${e(l.name)}: ${e(l.note)}</p>`)
      .join('') || '<p>-</p>';

  return page(
    'comanda',
    `      ${logo(brand)}
      <div class="header">
        <h2>🍽️ ${e(brand.name.toUpperCase())}</h2>
        <p>Mesa: <strong>${e(data.tableName)}</strong></p>
        <p>Mozo: <strong>${e(data.waiterName?.trim() || 'No asignado')}</strong></p>
        <p>${when(opts)}</p>
      </div>
      <div class="line"></div>
      <div class="order-list">
${items}
      </div>
      <div class="line"></div>
      <div class="totals">
        <p>Aclaración:</p>
        ${notes}
      </div>
      <div class="line"></div>
      <p class="spacer"><br></p>`
  );
}

// Pie del ticket: mesa y mozo, o los datos de una venta por mostrador (sin mesa ni mozo)
function footer(data: CuentaData): string {
  // reimpresión de un comprobante cuya venta ya no está: no hay datos de mesa
  if (!data.counter && !data.tableName && !data.waiterName) return '';
  if (data.counter) {
    const cashier = data.counter.cashierName?.trim();
    return [
      `      <p class="foot"><strong>Venta en mostrador</strong> · ${data.counter.takeaway ? 'Para llevar' : 'Lo consume en el local'}</p>`,
      cashier ? `      <p class="foot"><strong>Cobró:</strong> ${escapeHtml(cashier)}</p>` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }
  return `      <p class="foot"><strong>Nro de mesa:</strong> ${escapeHtml(data.tableName)}</p>
      <p class="foot"><strong>Atendido por:</strong> ${escapeHtml(data.waiterName)}</p>`;
}

// Cuenta: el detalle con precios, el total y los pagos, para el cliente.
export function buildCuenta(data: CuentaData, brand: TicketBrand, opts: TicketOptions = {}): string {
  const e = escapeHtml;
  const sub = (s: CuentaSubLine) => `      <div class="order-item sub"><p>${e(s.text)}</p><p>${e(s.amount ?? '')}</p></div>`;
  const items = data.lines
    .map((l) => {
      const name = [l.name, l.suffix?.trim()].filter(Boolean).join(' ');
      return [
        // el nombre va en su renglón: así no se parte al compartirlo con la cantidad y el importe
        `      <div class="item"><p class="name">${e(name)}</p><div class="order-item"><p>${e(l.unitPrice ? `${l.quantity} x ${l.unitPrice}` : `x${l.quantity}`)}</p><p>${e(l.amount)}</p></div></div>`,
        ...(l.mods ?? []).map(sub),
        ...(l.discount ? [sub(l.discount)] : []),
      ].join('\n');
    })
    .join('\n');

  const rows = data.summary
    .map((r) => {
      if (r.label !== undefined) return `<p${r.big ? ' class="big"' : ''}><strong>${e(r.label)}</strong> ${e(r.value ?? '')}</p>`;
      return r.bold ? `<p><strong>${e(r.text)}</strong></p>` : `<p>${e(r.text)}</p>`;
    })
    .join('\n        ');

  const inv = data.invoice;
  // Con factura van los datos fiscales con los que se emitió (no el encabezado ni el pie del ticket común)
  const fiscal = inv ? invoiceHeader(inv) : brand.headerLines.map((l) => `<p class="fiscal"><strong>${e(l)}</strong></p>`).join('');

  return page(
    'cuenta',
    `      ${logo(brand)}
      <div class="header">
        <h2 class="title">${e(brand.name.toUpperCase())}</h2>
        <div class="line"></div>
        ${fiscal}
        <div class="line"></div>
        ${inv ? '' : `<p>${when(opts)}</p>`}
      </div>
      <div class="order-list">
${items}
      </div>
      <div class="line"></div>
      <div class="totals">
        ${rows}
      </div>
      <div class="line"></div>
${footer(data)}
      <div class="line"></div>${inv ? invoiceFooter(inv) : ''}`,
    !!inv
  );
}

function invoiceHeader(i: TicketInvoice): string {
  const e = escapeHtml;
  const doc = i.docType === 80 ? `CUIT ${e(i.docNumber)}` : i.docType === 96 ? `DNI ${e(i.docNumber)}` : '';
  const to = doc ? `Cliente: ${doc} · ${e(RECEIVER_CONDITION[i.ivaCondition] ?? '')}` : 'A CONSUMIDOR FINAL';
  return `<div class="inv">
          <p><strong>ORIGINAL</strong></p>
          <p class="kind"><strong>${i.credit ? 'NOTA DE CRÉDITO' : 'FACTURA'} ${e(i.letter)}</strong> <span class="code">Cód. ${e(String(i.type).padStart(3, '0'))}</span></p>
          <p>Nº ${e(i.number)}</p>
          <p>Fecha: ${e(invoiceDate(i))}</p>${i.associated ? `<p>Comprobante asociado: ${e(i.associated)}</p>` : ''}
          <p><strong>${e(i.issuer.legalName)}</strong></p>
          <p>CUIT: ${e(i.issuer.cuit)}</p>
          <p>${e(i.issuer.address)}</p>
          <p>Ing. Brutos: ${e(i.issuer.grossIncome)}</p>
          <p>Inicio de actividades: ${e(isoDay(i.issuer.activityStart))}</p>
          <p>${e(ISSUER_CONDITION[i.issuer.condition] ?? '')}</p>
          <div class="line"></div>
          <p>${to}</p>
        </div>`;
}

function invoiceFooter(i: TicketInvoice): string {
  const e = escapeHtml;
  return `
      <div class="inv">
        ${i.ivaLines.map((l) => `<p>${e(l)}</p>`).join('')}
        <p>CAE: ${e(i.cae)}</p>
        <p>Vto. CAE: ${e(arcaDay(i.caeExpires))}</p>
        ${i.qrImage ? `<div class="qr"><img src="${e(i.qrImage)}" alt="QR del comprobante"></div>` : ''}
        ${i.test ? '<p class="test">COMPROBANTE DE PRUEBA · SIN VALIDEZ FISCAL</p>' : ''}
      </div>
      <p class="spacer"><br></p>`;
}
