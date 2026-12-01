import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { Router } from '@angular/router';
import { CLASIFICACIONES, ESTADOS_PELICULA } from '../../../core/models/constantes';
import { ClasificacionPelicula } from '../../../core/models/database.types';
import { AuthService } from '../../../core/auth/auth.service';
import { AlertasEstrenoService } from '../../../core/services/alertas-estreno.service';
import { ToastService } from '../../../core/services/toast.service';
import { hoyAR, parsearFechaLocalAR } from '../../../core/utils/fechas';
import { PeliculaConGeneros } from '../../../features/catalogo/catalogo.service';
import { PreciosService } from '../../../core/services/precios.service';
import { ResenasService } from '../../../features/reseñas/resenas.service';

@Component({
  imports: [],
  selector: 'app-pelicula-card',
  styleUrl: './pelicula-card.component.css',
  templateUrl: './pelicula-card.component.html',
})
export class PeliculaCardComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly resenasService = inject(ResenasService);
  private readonly alertasService = inject(AlertasEstrenoService);
  private readonly preciosService = inject(PreciosService);
  private readonly toast = inject(ToastService);
  readonly auth = inject(AuthService);

  readonly pelicula = input.required<PeliculaConGeneros>();
  readonly esProximamente = input<boolean>(false);
  readonly alertaInicial = input<boolean>(false);
  readonly alertaCambiada = output<{ peliculaId: string; activa: boolean }>();

  readonly resenas = signal<{ promedio: number; total: number }>({ promedio: 0, total: 0 });
  readonly tieneAlerta = signal<boolean>(false);
  readonly guardandoAlerta = signal<boolean>(false);

  readonly ventanaPreventa = computed(() => this.preciosService.evaluarVentanaPreventa(this.pelicula()));

  readonly esEstrenoFuturo = computed(
    () =>
      this.pelicula().estado !== ESTADOS_PELICULA.FINALIZADA &&
      this.pelicula().fecha_estreno > hoyAR()
  );

  readonly fechaEstrenoCorta = computed(() => {
    const { dia, mes } = parsearFechaLocalAR(this.pelicula().fecha_estreno);
    return `${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}`;
  });

  readonly fechaAperturaCorta = computed(() => {
    const apertura = this.ventanaPreventa().fechaAperturaAR;
    if (!apertura) return null;
    const { dia, mes } = parsearFechaLocalAR(apertura);
    return `${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}`;
  });

  readonly etiquetaClasificacion = computed(() => {
    const c = this.pelicula().clasificacion;
    if (c === CLASIFICACIONES.ATP) return 'ATP';
    if (c === CLASIFICACIONES.MAS_13) return '+13';
    if (c === CLASIFICACIONES.MAS_18) return '+18';
    return String(c).toUpperCase();
  });

  readonly esSoloAdultos = computed(
    () => this.pelicula().clasificacion === (CLASIFICACIONES.MAS_18 as ClasificacionPelicula)
  );

  async ngOnInit(): Promise<void> {
    this.tieneAlerta.set(this.alertaInicial());

    const res = await this.resenasService.obtenerResumen(this.pelicula().id);
    if (res.ok) this.resenas.set(res.data);

    await this.auth.esperarInicializacion();
    const uid = this.auth.perfil()?.id;
    if (uid && this.esEstrenoFuturo() && !this.alertaInicial()) {
      const resAlerta = await this.alertasService.tieneAlerta(uid, this.pelicula().id);
      if (resAlerta.ok) this.tieneAlerta.set(resAlerta.data);
    }
  }

  async toggleAlerta(event: Event): Promise<void> {
    event.stopPropagation();
    const uid = this.auth.perfil()?.id;
    if (!uid || this.guardandoAlerta()) return;

    this.guardandoAlerta.set(true);
    const nuevoEstado = !this.tieneAlerta();
    const res = await this.alertasService.alternarAlerta(uid, this.pelicula().id, nuevoEstado);
    this.guardandoAlerta.set(false);

    if (!res.ok) {
      this.toast.error(res.error);
      return;
    }

    this.tieneAlerta.set(res.data);
    this.alertaCambiada.emit({ peliculaId: this.pelicula().id, activa: res.data });
    this.toast.exito(
      res.data
        ? `Te avisaremos cuando abra la venta de "${this.pelicula().titulo}".`
        : `Quitaste el aviso de estreno para "${this.pelicula().titulo}".`
    );
  }

  comprarEntradas(): void {
    void this.router.navigate(['/pelicula', this.pelicula().id]);
  }
}