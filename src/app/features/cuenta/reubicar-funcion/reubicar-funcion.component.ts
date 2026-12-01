import { CurrencyPipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { IDIOMA_ETIQUETAS } from '../../../core/models/constantes';
import { CreditosService } from '../../../core/services/creditos.service';
import { SupabaseService } from '../../../core/supabase.service';
import { formatearFechaHora } from '../../../core/utils/fechas';
import { CatalogoService, FuncionCatalogoItem, PeliculaConGeneros, } from '../../catalogo/catalogo.service';
import { CarritoService } from '../../compra/carrito.service';
import { IdiomaFuncion } from '../../../core/models/database.types';

@Component({
  selector: 'app-reubicar-funcion',
  standalone: true,
  imports: [CurrencyPipe, RouterLink],
  templateUrl: './reubicar-funcion.component.html',
  styleUrl: './reubicar-funcion.component.css',
})
export class ReubicarFuncionComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly catalogoService = inject(CatalogoService);
  private readonly creditosService = inject(CreditosService);
  private readonly carrito = inject(CarritoService);
  private readonly supabase = inject(SupabaseService);

  readonly cargando = signal<boolean>(true);
  readonly errorCarga = signal<string | null>(null);
  readonly pelicula = signal<PeliculaConGeneros | null>(null);
  readonly funcionesDisponibles = signal<FuncionCatalogoItem[]>([]);
  readonly saldoCredito = signal<number>(0);
  readonly montoAcreditadoNotif = signal<number | null>(null);

  ngOnInit(): void {
    void this.cargarReubicacion();
  }

  async cargarReubicacion(): Promise<void> {
    this.cargando.set(true);
    this.errorCarga.set(null);

    const userId = this.auth.perfil()?.id;
    if (!userId) {
      this.errorCarga.set('Iniciá sesión para gestionar tu reubicación.');
      this.cargando.set(false);
      return;
    }

    const montoParam = Number(this.route.snapshot.queryParamMap.get('monto'));
    if (Number.isFinite(montoParam) && montoParam > 0) {
      this.montoAcreditadoNotif.set(montoParam);
    }

    let peliculaId = this.route.snapshot.paramMap.get('peliculaId') ?? '';
    const funcionCanceladaId = this.route.snapshot.queryParamMap.get('funcionCanceladaId');

    if ((!peliculaId || peliculaId === 'resolver') && funcionCanceladaId) {
      const { data: fnRow } = await this.supabase.client
        .from('funciones')
        .select('pelicula_id')
        .eq('id', funcionCanceladaId)
        .maybeSingle();
      if (fnRow?.pelicula_id) {
        peliculaId = String(fnRow.pelicula_id);
      }
    }

    if (!peliculaId || peliculaId === 'resolver') {
      this.errorCarga.set('No se pudo identificar la película de la función cancelada.');
      this.cargando.set(false);
      return;
    }

    const [resPelicula, resFunciones, resSaldo] = await Promise.all([
      this.catalogoService.getPeliculaById(peliculaId),
      this.catalogoService.getFuncionesDisponibles(peliculaId),
      this.creditosService.obtenerSaldo(userId),
    ]);

    if (resSaldo.ok) {
      this.saldoCredito.set(resSaldo.data);
    }

    if (!resPelicula.ok) {
      this.errorCarga.set(resPelicula.error);
      this.cargando.set(false);
      return;
    }

    this.pelicula.set(resPelicula.data);

    if (!resFunciones.ok) {
      this.errorCarga.set(resFunciones.error);
      this.cargando.set(false);
      return;
    }

    this.funcionesDisponibles.set(resFunciones.data);
    this.cargando.set(false);
  }

  elegirFuncion(funcion: FuncionCatalogoItem): void {
    this.carrito.activarPrecargaCreditoReubicacion();
    void this.router.navigate(['/compra/asientos', funcion.id]);
  }

  formatearInicio(iso: string): string {
    return formatearFechaHora(iso);
  }

  etiquetaIdioma(idioma: IdiomaFuncion): string {
    return IDIOMA_ETIQUETAS[idioma] ?? idioma;
  }
}