import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from 'src/environments/environment';

export type IssuerCondition = 'monotributo' | 'responsable_inscripto' | 'exento';

export interface FiscalData {
  condition: IssuerCondition;
  cuit: string;
  pointOfSale: number;
  legalName: string;
  address: string;
  grossIncome: string;
  activityStart: string; // aaaa-mm-dd
  invoiceMode: 'ask' | 'always';
}

export interface FiscalView extends FiscalData {
  approved: boolean;
  lastCheckAt: string | null;
  lastCheckOk: boolean;
  server: {
    configured: boolean;
    env: 'homologacion' | 'produccion';
    problem: string | null;
    // CUIT de Tavolapp que el negocio tiene que autorizar en ARCA
    representativeCuit: string | null;
  };
}

export interface FiscalCheck {
  ok: boolean;
  steps: { label: string; status: 'ok' | 'error' | 'info'; detail: string }[];
}

// Facturación electrónica (ARCA)
@Injectable({ providedIn: 'root' })
export class FiscalService {
  private readonly base = `${environment.apiUrl}/fiscal`;

  constructor(private http: HttpClient) {}

  get(): Observable<FiscalView> {
    return this.http.get<FiscalView>(this.base);
  }

  save(data: FiscalData): Observable<FiscalView> {
    return this.http.put<FiscalView>(this.base, data);
  }

  // Prueba la conexión con ARCA: no emite comprobantes
  check(): Observable<FiscalCheck> {
    return this.http.post<FiscalCheck>(`${this.base}/check`, {});
  }
}
