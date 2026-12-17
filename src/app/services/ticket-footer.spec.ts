import { DEFAULT_TICKET_FOOTER, customFooterLines, ticketFooterLines } from './settings.service';

describe('Mensaje al pie del ticket', () => {
  it('siempre incluye las dos líneas fijas, aunque el campo esté vacío', () => {
    expect(ticketFooterLines('')).toEqual(DEFAULT_TICKET_FOOTER);
    expect(ticketFooterLines(null)).toEqual(DEFAULT_TICKET_FOOTER);
  });

  it('no repite las fijas ni sus variantes viejas, y suma las del negocio debajo', () => {
    const text = 'Documento no válido como factura.\nPuede solicitar su factura en el mostrador.\nDocumento no valido como factura\nPedí tu factura en el mostrador\n\n¡Gracias por su visita!';
    expect(ticketFooterLines(text)).toEqual([...DEFAULT_TICKET_FOOTER, '¡Gracias por su visita!']);
    expect(customFooterLines(text)).toEqual(['¡Gracias por su visita!']);
  });

  it('si el negocio borró las fijas, vuelven a salir', () => {
    expect(ticketFooterLines('Solo esto')).toEqual([...DEFAULT_TICKET_FOOTER, 'Solo esto']);
  });
});
