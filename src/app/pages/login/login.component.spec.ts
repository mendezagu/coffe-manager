import { of, throwError } from 'rxjs';
import { LoginComponent } from './login.component';

describe('Ingreso', () => {
  function build(localInfo: () => unknown) {
    const route = { snapshot: { queryParamMap: { get: () => null } } };
    const component = new LoginComponent({ localInfo } as any, {} as any, {} as any, route as any);
    component.rememberLocal = false; // sin tocar lo guardado en el navegador
    return component;
  }

  it('con un código válido pasa a pedir usuario y contraseña', () => {
    const component = build(() => of({ code: 'mi-local', name: 'Mi local' }));
    component.codeControl.setValue('  MI-Local ');
    component.checkCode();
    expect(component.step).toBe('credentials');
    expect(component.local?.name).toBe('Mi local');
  });

  it('con un código que no existe avisa y no avanza', () => {
    const component = build(() => throwError(() => ({ status: 404 })));
    component.codeControl.setValue('otro');
    component.checkCode();
    expect(component.step).toBe('local');
    expect(component.codeError).toContain('No encontramos ese local');
  });
});
