import { LogsComponent } from './logs.component';

describe('Historial de acciones', () => {
  const log = (action: string, day: number) => ({ action, timestamp: new Date(2026, 0, day, 12).toISOString() });

  function build(logs = [log('Se liberó la mesa <strong>4</strong>', 1), log('Se imprimió <strong>el ticket final</strong>', 2)]) {
    const component = new LogsComponent({ getLogs: () => logs } as any, {} as any, { locked: () => false } as any, {} as any);
    component.ngOnInit();
    return component;
  }

  it('muestra lo más reciente primero y reconoce el tipo de cada acción', () => {
    const rows = build().filtered;
    expect(rows.map((r) => r.kind)).toEqual(['print', 'sale']);
    expect(rows[1].text).toBe('Se liberó la mesa 4');
  });

  it('filtra por tipo y por texto, volviendo a la primera página', () => {
    const component = build();
    component.page = 3;
    component.setFilter('sale');
    expect(component.page).toBe(1);
    expect(component.filtered.length).toBe(1);
    component.setFilter('all');
    component.query = 'TICKET';
    expect(component.filtered.map((r) => r.kind)).toEqual(['print']);
  });

  it('"Otros" aparece solo si hay algo que no encaja', () => {
    expect(build().visibleFilters).not.toContain('other');
    expect(build([log('Algo distinto', 1)]).visibleFilters).toContain('other');
  });
});
