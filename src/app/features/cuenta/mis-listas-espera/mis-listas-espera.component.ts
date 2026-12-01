import { Component, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ESTADO_LISTA_ESPERA_ETIQUETAS, IDIOMA_ETIQUETAS } from '../../../core/models/constantes';
import { IdiomaFuncion } from '../../../core/models/database.types';
import { ModalService } from '../../../core/services/modal.service';
import { ToastService } from '../../../core/services/toast.service';
import { formatearFechaHora } from '../../../core/utils/fechas';
import { MiListaEsperaDetalle, ListaEsperaService } from '../../../core/services/lista-espera.service';

@Component({
  imports: [RouterLink],
  selector: 'app-mis-listas-espera',
  styleUrl: './mis-listas-espera.component.css',
  templateUrl: './mis-listas-espera.component.html',
})
export class MisListasEsperaComponent implements OnInit, OnDestroy {
  private readonly listaEsperaService = inject(ListaEsperaService);
  private readonly toast = inject(ToastService);
  private readonly modal = inject(ModalService);

  readonly listas = signal<MiListaEsperaDetalle[]>([]);
  readonly cargando = signal<boolean>(true);
  readonly errorCarga = signal<string | null>(null);
  readonly procesandoId = signal<string | null>(null);

  ngOnInit(): void {
    void this.cargarListas();
    this.listaEsperaService.suscribirCambiosPerfil(() => {
      void this.cargarListas(false);
    });
  }

  ngOnDestroy(): void {
    this.listaEsperaService.desuscribirPerfil();
  }

  async cargarListas(mostrarLoading = true): Promise<void> {
    if (mostrarLoading) {
      this.cargando.set(true);
    }
    this.errorCarga.set(null);

    const res = await this.listaEsperaService.listarMisListasEspera();
    if (res.ok) {
      this.listas.set(res.data);
    } else {
      this.errorCarga.set(res.error);
    }

    this.cargando.set(false);
  }

  etiquetaEstado(estado: MiListaEsperaDetalle['estado']): string {
    return ESTADO_LISTA_ESPERA_ETIQUETAS[estado] ?? estado;
  }

  etiquetaIdioma(idioma: string): string {
    return IDIOMA_ETIQUETAS[idioma as IdiomaFuncion] ?? idioma;
  }

  formatearFechaAR(iso: string): string {
    return formatearFechaHora(iso);
  }

  async darseDeBaja(item: MiListaEsperaDetalle): Promise<void> {
    if (this.procesandoId()) return;

    const confirmado = await this.modal.confirmar({
      titulo: 'Salir de la lista de espera',
      mensaje: `¿Confirmás que querés salir de la lista de espera para "${item.pelicula_titulo}" (${this.formatearFechaAR(item.funcion_inicio)})? Perderás tu posición #${item.posicion ?? '-'}.`,
      textoConfirmar: 'Salir de la lista',
      peligroso: true,
    });

    if (!confirmado) return;

    this.procesandoId.set(item.id);
    try {
      const res = await this.listaEsperaService.darseDeBaja(item.id);
      if (!res.ok) {
        this.toast.error(res.error);
        return;
      }
      this.listas.update((prev) => prev.filter((x) => x.id !== item.id));
      this.toast.info('Saliste de la lista de espera.');
    } finally {
      this.procesandoId.set(null);
    }
  }
}