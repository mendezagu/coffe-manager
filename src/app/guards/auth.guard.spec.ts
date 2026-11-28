import { TestBed } from '@angular/core/testing';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';
import { AppRole, UserService } from '../services/user.service';
import { authGuard, guestGuard, pendingPasswordGuard, roleGuard } from './auth.guard';

describe('Guardas de ingreso', () => {
  // Ejecuta la guarda con una sesión simulada; devuelve true o la dirección a la que manda
  function run(guard: CanActivateFn, session: { role: AppRole; mustChange?: boolean } | null): true | string {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [RouterTestingModule],
      providers: [
        {
          provide: UserService,
          useValue: { isAuthenticated: () => !!session, mustChangePassword: () => !!session?.mustChange, currentRole: () => session?.role ?? null },
        },
      ],
    });
    const result = TestBed.runInInjectionContext(() => guard({} as any, {} as any)) as true | UrlTree;
    return result === true ? true : TestBed.inject(Router).serializeUrl(result);
  }

  it('sin sesión se va al ingreso', () => {
    expect(run(authGuard, null)).toBe('/login');
    expect(run(roleGuard('admin'), null)).toBe('/login');
    expect(run(pendingPasswordGuard, null)).toBe('/login');
    expect(run(guestGuard, null)).toBeTrue();
  });

  it('con la contraseña pendiente solo se puede cambiarla', () => {
    const session = { role: 'admin' as AppRole, mustChange: true };
    expect(run(authGuard, session)).toBe('/cambiar-clave');
    expect(run(roleGuard('admin'), session)).toBe('/cambiar-clave');
    expect(run(guestGuard, session)).toBe('/cambiar-clave');
    expect(run(pendingPasswordGuard, session)).toBeTrue();
  });

  it('cada rol entra solo a lo suyo', () => {
    expect(run(roleGuard('admin', 'cashier'), { role: 'cashier' })).toBeTrue();
    expect(run(roleGuard('admin'), { role: 'cashier' })).toBe('/home');
    expect(run(roleGuard('admin'), { role: 'kitchen' })).toBe('/kitchen');
    expect(run(guestGuard, { role: 'waiter' })).toBe('/home');
  });
});
