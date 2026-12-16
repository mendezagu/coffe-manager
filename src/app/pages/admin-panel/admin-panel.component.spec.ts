import { of } from 'rxjs';
import { AdminPanelComponent } from './admin-panel.component';

describe('Panel de administración', () => {
  // servicios que responden vacío a cualquier pedido
  const empty = () => new Proxy({}, { get: () => () => of([]) }) as any;

  function build(section: string | null, showTables = true) {
    const route = { paramMap: of({ get: () => section }) };
    const plans = { showTables, limit: () => undefined };
    return new AdminPanelComponent(empty(), empty(), {} as any, {} as any, { value: {} } as any, plans as any, {} as any, {} as any, route as any, {} as any);
  }

  it('abre la sección que dice la dirección, y el inicio si no existe', () => {
    expect(build('menu').section).toBe('menu');
    expect(build('cualquiera').section).toBeNull();
  });

  it('sin salón no ofrece mesas, sectores, mozos ni códigos QR', () => {
    const keys = build(null, false).cards.map((c) => c.key);
    expect(keys).toContain('menu');
    for (const hidden of ['tables', 'sectors', 'waiters', 'qr'] as const) expect(keys).not.toContain(hidden);
  });
});
