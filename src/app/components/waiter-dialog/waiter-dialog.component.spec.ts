import { of } from 'rxjs';
import { WaiterDialogComponent } from './waiter-dialog.component';

describe('Asignar mozo', () => {
  function build() {
    const ref = jasmine.createSpyObj('MatDialogRef', ['close']);
    const component = new WaiterDialogComponent(ref, {}, { getWaiters: () => of([{ _id: 'w1', name: 'Ana' }]) } as any, { notice: () => {} } as any);
    component.ngOnInit();
    return { component, ref };
  }

  it('carga los mozos al abrir', () => {
    expect(build().component.waiters.map((w) => w.name)).toEqual(['Ana']);
  });

  it('al confirmar devuelve el mozo elegido', () => {
    const { component, ref } = build();
    component.selectedWaiterId = 'w1';
    component.onConfirm();
    expect(ref.close).toHaveBeenCalledWith({ waiterId: 'w1', waiterName: 'Ana' });
  });

  it('al cancelar no asigna a nadie', () => {
    const { component, ref } = build();
    component.onCancel();
    expect(ref.close).toHaveBeenCalledWith(null);
  });
});
