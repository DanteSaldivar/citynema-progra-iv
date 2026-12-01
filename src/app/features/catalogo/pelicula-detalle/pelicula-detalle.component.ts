import { CurrencyPipe, UpperCasePipe } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { CatalogoService, FuncionCatalogoItem, PeliculaConGeneros } from '../catalogo.service';
import { ReseniaItem, ResenasService, ResumenResenas } from '../../reseñas/resenas.service';
import { AuthService } from '../../../core/auth/auth.service';
import { ToastService } from '../../../core/services/toast.service';
import { ModalService } from '../../../core/services/modal.service';
import { CLASIFICACIONES, CLASIFICACION_ETIQUETAS, ESTADOS_PELICULA, IDIOMA_ETIQUETAS } from '../../../core/models/constantes';
import { ClasificacionPelicula, IdiomaFuncion } from '../../../core/models/database.types';
import { ZONA_AR, formatearFecha, hoyAR, obtenerPartesAR, parsearFechaLocalAR } from '../../../core/utils/fechas';
import { PreciosService, redondearMoneda } from '../../../core/services/precios.service';
import { AlertasEstrenoService } from '../../../core/services/alertas-estreno.service';
import { ListaEsperaService } from '../../../core/services/lista-espera.service';

interface GrupoFuncionesDia {
  fechaYMD: string;
  etiquetaCorta: string;
  etiquetaLarga: string;
  funciones: FuncionCatalogoItem[];
}

const formateadorDiaCortoAR = new Intl.DateTimeFormat('es-AR', {
  timeZone: ZONA_AR,
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
});

const formateadorDiaLargoAR = new Intl.DateTimeFormat('es-AR', {
  timeZone: ZONA_AR,
  weekday: 'long',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

@Component({
  imports: [CurrencyPipe, UpperCasePipe, ReactiveFormsModule],
  selector: 'app-pelicula-detalle.component',
  styleUrl: './pelicula-detalle.component.css',
  templateUrl: './pelicula-detalle.component.html',
})
export class PeliculaDetalleComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private readonly catalogoService = inject(CatalogoService);
  private readonly resenasService = inject(ResenasService);
  readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly modal = inject(ModalService);

  private readonly preciosService = inject(PreciosService);
  private readonly alertasService = inject(AlertasEstrenoService);

  readonly pelicula = signal<PeliculaConGeneros | null>(null);
  readonly cargando = signal<boolean>(true);
  readonly errorCarga = signal<string | null>(null);

  // Reseñas y elegibilidad
  readonly resumenResenas = signal<ResumenResenas>({ promedio: 0, total: 0 });
  readonly listaResenas = signal<ReseniaItem[]>([]);
  readonly totalResenas = signal<number>(0);
  readonly cargandoMasResenas = signal<boolean>(false);
  readonly puedeResenar = signal<boolean>(false);
  readonly motivoNoResena = signal<string | null>(null);
  readonly resenaPropia = signal<ReseniaItem | null>(null);
  readonly editandoResena = signal<boolean>(false);
  readonly guardandoResena = signal<boolean>(false);
  readonly eliminandoResena = signal<boolean>(false);
  readonly estrellaHover = signal<number>(0);
  readonly comentarioLength = signal<number>(0);

  readonly resenasPublicasVisibles = computed(() => {
    const propiaId = this.resenaPropia()?.id;
    const lista = this.listaResenas();
    return propiaId ? lista.filter((r) => r.id !== propiaId) : lista;
  });

  readonly cargandoDisponibilidad = signal<boolean>(true);

  readonly estrellasOpciones = [1, 2, 3, 4, 5];
  readonly limiteComentario = 300;
  private readonly limiteResenasPagina = 5;

  readonly formResena = this.fb.nonNullable.group({
    puntaje: [0, [Validators.required, Validators.min(1), Validators.max(5)]],
    comentario: ['', [Validators.maxLength(300)]],
  });

  // Lista de espera
  private readonly listaEsperaService = inject(ListaEsperaService);
  readonly funcionesAgotadasMap = signal<Record<string, boolean>>({});
  readonly misListasEsperaMap = signal<Record<string, string>>({});
  readonly procesandoEsperaFuncionId = signal<string | null>(null);

  // Funciones agrupadas por día en zona America/Argentina/Buenos_Aires
  readonly funcionesAgrupadas = signal<GrupoFuncionesDia[]>([]);
  readonly fechaSeleccionada = signal<string | null>(null);

  readonly etiquetaClasificacion = computed(() => {
    const c = this.pelicula()?.clasificacion;
    if (!c) return 'ATP';
    return CLASIFICACION_ETIQUETAS[c] ?? String(c).toUpperCase();
  });

  readonly requiereAdulto = computed(() => {
    const c = this.pelicula()?.clasificacion;
    return Boolean(c && c !== (CLASIFICACIONES.ATP as ClasificacionPelicula));
  });

  readonly esSoloAdultos = computed(
    () => this.pelicula()?.clasificacion === (CLASIFICACIONES.MAS_18 as ClasificacionPelicula)
  );

  readonly fechaActiva = computed(() => {
    const grupos = this.funcionesAgrupadas();
    const sel = this.fechaSeleccionada();
    return grupos.find((g) => g.fechaYMD === sel)?.fechaYMD ?? grupos[0]?.fechaYMD ?? null;
  });

  readonly funcionesFechaSeleccionada = computed(
    () => this.funcionesAgrupadas().find((g) => g.fechaYMD === this.fechaActiva()) ?? null
  );

  readonly hayMasResenas = computed(() => this.listaResenas().length < this.totalResenas());

  // Sobre Estrenos
  readonly tieneAlertaEstreno = signal<boolean>(false);
  readonly guardandoAlertaEstreno = signal<boolean>(false);

  readonly ventanaPreventa = computed(() => {
    const p = this.pelicula();
    return p ? this.preciosService.evaluarVentanaPreventa(p) : null;
  });

  readonly esEstrenoFuturo = computed(() => {
    const p = this.pelicula();
    if (!p) return false;
    return p.estado !== ESTADOS_PELICULA.FINALIZADA && p.fecha_estreno > hoyAR();
  });

  readonly fechaEstrenoCorta = computed(() => {
    const p = this.pelicula();
    if (!p) return '';
    const { dia, mes } = parsearFechaLocalAR(p.fecha_estreno);
    return `${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}`;
  });

  readonly fechaAperturaPreventaCorta = computed(() => {
    const apertura = this.ventanaPreventa()?.fechaAperturaAR;
    if (!apertura) return null;
    const { dia, mes } = parsearFechaLocalAR(apertura);
    return `${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}`;
  });

  esFuncionEnPreventa(funcionInicioIso: string): boolean {
    const p = this.pelicula();
    if (!p) return false;
    return this.preciosService.evaluarVentanaPreventa(p, new Date(), funcionInicioIso).esPreventa;
  }

  precioFuncionVisible(precioBase: number, funcionInicioIso: string): number {
    const p = this.pelicula();
    if (!p) return precioBase;
    const prev = this.preciosService.evaluarVentanaPreventa(p, new Date(), funcionInicioIso);
    if (!prev.esPreventa || prev.porcentajeDescuento <= 0) return precioBase;
    return redondearMoneda(precioBase * (1 - prev.porcentajeDescuento / 100));
  }

  async toggleAlertaEstreno(): Promise<void> {
    const peli = this.pelicula();
    const uid = this.auth.perfil()?.id;
    if (!peli || !uid || this.guardandoAlertaEstreno()) return;

    this.guardandoAlertaEstreno.set(true);
    const res = await this.alertasService.alternarAlerta(uid, peli.id, !this.tieneAlertaEstreno());
    this.guardandoAlertaEstreno.set(false);

    if (!res.ok) {
      this.toast.error(res.error);
      return;
    }

    this.tieneAlertaEstreno.set(res.data);
    this.toast.exito(
      res.data
        ? `Te avisaremos cuando abra la venta de "${peli.titulo}".`
        : `Quitaste el aviso de estreno para "${peli.titulo}".`
    );
  }

  ngOnInit(): void {
    this.formResena.controls.comentario.valueChanges.subscribe((val) => {
      this.comentarioLength.set((val ?? '').length);
    });

    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      void this.cargarDatos(id);
    } else {
      this.errorCarga.set('Identificador de película inválido.');
      this.cargando.set(false);
    }
  }

  async cargarDatos(peliculaId: string): Promise<void> {
    this.cargando.set(true);
    this.errorCarga.set(null);

    await this.auth.esperarInicializacion();
    const userId = this.auth.perfil()?.id ?? null;

    const [resPeli, resResumen, resListaResenas, resFunciones, resElegibilidad, resAlerta] = await Promise.all([
      this.catalogoService.getPeliculaById(peliculaId),
      this.resenasService.obtenerResumen(peliculaId),
      this.resenasService.listarPorPelicula(peliculaId, 0, this.limiteResenasPagina),
      this.catalogoService.getFuncionesDisponibles(peliculaId),
      userId ? this.resenasService.verificarElegibilidad(userId, peliculaId) : Promise.resolve(null),
      userId ? this.alertasService.tieneAlerta(userId, peliculaId) : Promise.resolve(null),
    ]);

    if (!resPeli.ok) {
      this.errorCarga.set(resPeli.error);
      this.cargando.set(false);
      return;
    }

    this.pelicula.set(resPeli.data);

    if (resResumen.ok) this.resumenResenas.set(resResumen.data);
    if (resListaResenas.ok) {
      this.listaResenas.set(resListaResenas.data.items);
      this.totalResenas.set(resListaResenas.data.total);
    }
    if (resFunciones.ok) this.agruparFuncionesPorDiaAR(resFunciones.data);

    if (resFunciones.ok && resFunciones.data.length > 0) {
      this.cargandoDisponibilidad.set(true);
      await this.cargarDisponibilidadFunciones(resFunciones.data, userId);
      this.cargandoDisponibilidad.set(false);
    } else {
      this.funcionesAgotadasMap.set({});
      this.cargandoDisponibilidad.set(false);
    }

    if (resAlerta && resAlerta.ok) {
      this.tieneAlertaEstreno.set(resAlerta.data);
    } else {
      this.tieneAlertaEstreno.set(false);
    }

    if (resElegibilidad && resElegibilidad.ok) {
      this.puedeResenar.set(resElegibilidad.data.puedeResenar);
      this.motivoNoResena.set(resElegibilidad.data.motivo);
      this.resenaPropia.set(resElegibilidad.data.resenaPropia);

      const abrirEditor = this.route.snapshot.queryParamMap.get('editarResena') === '1';
      if (resElegibilidad.data.resenaPropia) {
        this.cargarFormularioDesdeResena(resElegibilidad.data.resenaPropia);
        this.editandoResena.set(abrirEditor);
      } else {
        this.editandoResena.set(resElegibilidad.data.puedeResenar);
      }
    }

    this.cargando.set(false);
  }

  private cargarFormularioDesdeResena(resena: ReseniaItem): void {
    this.formResena.patchValue({
      puntaje: resena.puntaje,
      comentario: resena.comentario ?? '',
    });
    this.comentarioLength.set((resena.comentario ?? '').length);
  }

  seleccionarPuntaje(valor: number): void {
    this.formResena.controls.puntaje.setValue(valor);
    this.formResena.controls.puntaje.markAsTouched();
  }

  manejarTecladoEstrella(event: KeyboardEvent, estrellaActual: number): void {
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault();
      const siguiente = Math.min(5, (this.formResena.controls.puntaje.value || estrellaActual) + 1);
      this.seleccionarPuntaje(siguiente);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault();
      const anterior = Math.max(1, (this.formResena.controls.puntaje.value || estrellaActual) - 1);
      this.seleccionarPuntaje(anterior);
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      this.seleccionarPuntaje(estrellaActual);
    }
  }

  iniciarEdicionResena(): void {
    const propia = this.resenaPropia();
    if (!propia) return;
    this.cargarFormularioDesdeResena(propia);
    this.editandoResena.set(true);
  }

  cancelarEdicionResena(): void {
    const propia = this.resenaPropia();
    if (propia) {
      this.cargarFormularioDesdeResena(propia);
      this.editandoResena.set(false);
    } else {
      this.formResena.reset({ puntaje: 0, comentario: '' });
    }
  }

  async enviarResena(): Promise<void> {
    const peli = this.pelicula();
    const userId = this.auth.perfil()?.id;
    if (!peli || !userId || this.guardandoResena()) return;

    if (this.formResena.invalid) {
      this.formResena.markAllAsTouched();
      this.toast.error('Seleccioná entre 1 y 5 estrellas antes de publicar.');
      return;
    }

    this.guardandoResena.set(true);
    const { puntaje, comentario } = this.formResena.getRawValue();
    const eraEdicion = Boolean(this.resenaPropia());

    const res = await this.resenasService.guardarResena(userId, peli.id, puntaje, comentario);
    if (!res.ok) {
      this.guardandoResena.set(false);
      this.toast.error(res.error);
      return;
    }

    this.resenaPropia.set(res.data);
    this.editandoResena.set(false);
    await this.refrescarResenas(peli.id);
    this.guardandoResena.set(false);
    this.toast.exito(eraEdicion ? 'Tu reseña fue actualizada.' : '¡Gracias por publicar tu reseña!');
  }

  async confirmarEliminarResena(): Promise<void> {
    const peli = this.pelicula();
    const propia = this.resenaPropia();
    const userId = this.auth.perfil()?.id;
    if (!peli || !propia || !userId || this.eliminandoResena()) return;

    const confirmado = await this.modal.confirmar({
      titulo: 'Eliminar reseña',
      mensaje: '¿Seguro que querés eliminar tu reseña de esta película? Esta acción no se puede deshacer.',
      textoConfirmar: 'Eliminar reseña',
      textoCancelar: 'Cancelar',
      peligroso: true,
    });

    if (!confirmado) return;

    this.eliminandoResena.set(true);
    const res = await this.resenasService.eliminarResena(propia.id, userId);
    if (!res.ok) {
      this.eliminandoResena.set(false);
      this.toast.error(res.error);
      return;
    }

    this.resenaPropia.set(null);
    this.formResena.reset({ puntaje: 0, comentario: '' });
    this.editandoResena.set(this.puedeResenar());
    await this.refrescarResenas(peli.id);
    this.eliminandoResena.set(false);
    this.toast.info('Tu reseña fue eliminada.');
  }

  private async refrescarResenas(peliculaId: string): Promise<void> {
    const limiteActual = Math.max(this.limiteResenasPagina, this.listaResenas().length);
    const [resResumen, resLista] = await Promise.all([
      this.resenasService.obtenerResumen(peliculaId),
      this.resenasService.listarPorPelicula(peliculaId, 0, limiteActual),
    ]);
    if (resResumen.ok) this.resumenResenas.set(resResumen.data);
    if (resLista.ok) {
      this.listaResenas.set(resLista.data.items);
      this.totalResenas.set(resLista.data.total);
    }
  }

  async cargarMasResenas(): Promise<void> {
    const peli = this.pelicula();
    if (!peli || this.cargandoMasResenas() || !this.hayMasResenas()) return;

    this.cargandoMasResenas.set(true);
    const res = await this.resenasService.listarPorPelicula(peli.id, this.listaResenas().length, this.limiteResenasPagina);
    if (res.ok) {
      this.listaResenas.update((prev) => [...prev, ...res.data.items]);
      this.totalResenas.set(res.data.total);
    }
    this.cargandoMasResenas.set(false);
  }

  private agruparFuncionesPorDiaAR(funciones: FuncionCatalogoItem[]): void {
    const mapa = new Map<string, FuncionCatalogoItem[]>();

    for (const fn of funciones) {
      const p = obtenerPartesAR(fn.inicio);
      const fechaYMD = `${p.anio}-${String(p.mes).padStart(2, '0')}-${String(p.dia).padStart(2, '0')}`;
      const lista = mapa.get(fechaYMD) ?? [];
      lista.push(fn);
      mapa.set(fechaYMD, lista);
    }

    const grupos: GrupoFuncionesDia[] = Array.from(mapa.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([fechaYMD, lista]) => {
        const { anio, mes, dia } = parsearFechaLocalAR(fechaYMD);
        const refMediodia = new Date(Date.UTC(anio, mes - 1, dia, 15, 0, 0));
        return {
          fechaYMD,
          etiquetaCorta: formateadorDiaCortoAR.format(refMediodia),
          etiquetaLarga: formateadorDiaLargoAR.format(refMediodia),
          funciones: lista,
        };
      });

    this.funcionesAgrupadas.set(grupos);
  }

  seleccionarFecha(fechaYMD: string): void {
    this.fechaSeleccionada.set(fechaYMD);
  }

  formatearHorarioAR(iso: string): string {
    const p = obtenerPartesAR(iso);
    return `${String(p.hora).padStart(2, '0')}:${String(p.minuto).padStart(2, '0')}`;
  }

  formatearFechaResenia(iso: string): string {
    return formatearFecha(iso);
  }

  etiquetaIdioma(idioma: IdiomaFuncion): string {
    return IDIOMA_ETIQUETAS[idioma] ?? idioma;
  }

  comprar(funcionId: string): void {
    void this.router.navigate(['/compra/asientos', funcionId]);
  }

  // Lista de Espera
  private async cargarDisponibilidadFunciones(
    funciones: FuncionCatalogoItem[],
    userId: string | null
  ): Promise<void> {
    const mapaAgotadas: Record<string, boolean> = {};
    const mapaEspera: Record<string, string> = {};

    await Promise.all(
      funciones.map(async (fn) => {
        const resAg = await this.listaEsperaService.verificarFuncionAgotada(fn.id);
        mapaAgotadas[fn.id] = resAg.ok ? resAg.data : false;

        if (userId) {
          const resReg = await this.listaEsperaService.obtenerMiRegistroEnFuncion(fn.id);
          if (
            resReg.ok &&
            resReg.data &&
            (resReg.data.estado === 'esperando' || resReg.data.estado === 'notificado')
          ) {
            mapaEspera[fn.id] = resReg.data.id;
          }
        }
      })
    );

    this.funcionesAgotadasMap.set(mapaAgotadas);
    this.misListasEsperaMap.set(mapaEspera);
  }

  async anotarseEsperaDesdeFicha(funcionId: string): Promise<void> {
    if (this.procesandoEsperaFuncionId()) return;
    this.procesandoEsperaFuncionId.set(funcionId);

    try {
      const res = await this.listaEsperaService.anotarse(funcionId);
      if (!res.ok) {
        this.toast.error(res.error);
        return;
      }
      this.misListasEsperaMap.update((m) => ({ ...m, [funcionId]: res.data.id }));
      this.toast.exito('Te anotaste en la lista de espera para esta función.');
    } finally {
      this.procesandoEsperaFuncionId.set(null);
    }
  }

  async salirEsperaDesdeFicha(funcionId: string): Promise<void> {
    const registroId = this.misListasEsperaMap()[funcionId];
    if (!registroId || this.procesandoEsperaFuncionId()) return;
    this.procesandoEsperaFuncionId.set(funcionId);

    try {
      const res = await this.listaEsperaService.darseDeBaja(registroId);
      if (!res.ok) {
        this.toast.error(res.error);
        return;
      }
      this.misListasEsperaMap.update((m) => {
        const copia = { ...m };
        delete copia[funcionId];
        return copia;
      });
      this.toast.info('Saliste de la lista de espera.');
    } finally {
      this.procesandoEsperaFuncionId.set(null);
    }
  }
}