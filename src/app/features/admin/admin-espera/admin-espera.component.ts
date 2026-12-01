import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { formatearFechaHora } from '../../../core/utils/fechas';
import { ResumenEsperaAdminItem, ListaEsperaService } from '../../../core/services/lista-espera.service';

@Component({
  selector: 'app-admin-espera',
  styleUrl: './admin-espera.component.css',
  templateUrl: './admin-espera.component.html',
})
export class AdminEsperaComponent implements OnInit {
  private readonly listaEsperaService = inject(ListaEsperaService);

  readonly resumen = signal<ResumenEsperaAdminItem[]>([]);
  readonly cargando = signal<boolean>(true);
  readonly errorCarga = signal<string | null>(null);

  readonly totalPersonasEnEspera = computed(() =>
    this.resumen().reduce((acc, item) => acc + item.total_activos, 0)
  );

  ngOnInit(): void {
    void this.cargarResumen();
  }

  async cargarResumen(): Promise<void> {
    this.cargando.set(true);
    this.errorCarga.set(null);

    const res = await this.listaEsperaService.listarResumenAdmin();
    if (res.ok) {
      this.resumen.set(res.data);
    } else {
      this.errorCarga.set(res.error);
    }

    this.cargando.set(false);
  }

  formatearFechaAR(iso: string): string {
    return formatearFechaHora(iso);
  }
}