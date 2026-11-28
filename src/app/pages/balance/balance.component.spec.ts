import { BalanceComponent } from './balance.component';

describe('Balance', () => {
  const build = (showTables: boolean, showCounter: boolean) =>
    new BalanceComponent({} as any, {} as any, {} as any, { loaded: true, showTables, showCounter } as any, {} as any);

  it('con salón y mostrador muestra las dos pestañas', () => {
    const component = build(true, true);
    expect(component.hasTabs).toBeTrue();
    expect(component.activeView).toBe('mesas');
  });

  it('un negocio sin salón ve solo lo de mostrador', () => {
    const component = build(false, true);
    expect(component.hasTabs).toBeFalse();
    expect(component.activeView).toBe('takeaway');
  });

  it('sin mostrador ve solo las mesas', () => {
    expect(build(true, false).activeView).toBe('mesas');
  });
});
