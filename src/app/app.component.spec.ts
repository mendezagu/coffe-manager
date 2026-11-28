import { isPublicPath } from './app.component';

describe('Pantallas sin el menú del restaurante', () => {
  it('las de clientes y las de pantalla completa van solas', () => {
    for (const url of ['/mesa/abc', '/carta/mi-local', '/delivery/mi-local', '/reservar/mi-local?x=1', '/hotel/algo', '/hotel-portal', '/bienvenida', '/cambiar-clave']) {
      expect(isPublicPath(url)).withContext(url).toBeTrue();
    }
  });

  it('las del panel llevan el menú', () => {
    for (const url of ['/home', '/counter', '/settings', '/delivery-orders', '/home?volver=/mesa/1']) {
      expect(isPublicPath(url)).withContext(url).toBeFalse();
    }
  });
});
