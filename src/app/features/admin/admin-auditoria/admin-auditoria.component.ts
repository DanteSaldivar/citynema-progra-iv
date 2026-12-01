import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuditService, FiltroRolAuditoria, ItemAuditoriaAdmin, } from '../../../core/services/audit.service';
import { FechaHoraSelectComponent } from '../../../shared/ui/fecha-hora-select/fecha-hora-select.component';
import { fechaYMDAR, parsearFechaLocalAR } from '../../../core/utils/fechas';

@Component({
  imports: [CommonModule, FormsModule, FechaHoraSelectComponent],
  selector: 'app-admin-auditoria',
  styleUrl: './admin-auditoria.component.css',
  templateUrl: './admin-auditoria.component.html',
})
export class AdminAuditoriaComponent implements OnInit {
  private readonly auditService = inject(AuditService);

  readonly tamanioPagina = 8;

  // Filtros simples
  readonly filtroRol = signal<FiltroRolAuditoria>('todos');
  readonly filtroActor = signal<string>('');
  readonly usarFiltroFechas = signal<boolean>(false);
  readonly desdeYMD = signal<string>(fechaYMDAR(new Date()));
  readonly hastaYMD = signal<string>(fechaYMDAR(new Date()));
  readonly fechaInicialDesde = signal<Date>(this.ymdADateMediodia(fechaYMDAR(new Date())));
  readonly fechaInicialHasta = signal<Date>(this.ymdADateMediodia(fechaYMDAR(new Date())));

  // Estado listado
  readonly items = signal<ItemAuditoriaAdmin[]>([]);
  readonly totalRegistros = signal<number>(0);
  readonly pagina = signal<number>(1);
  readonly cargando = signal<boolean>(true);
  readonly errorCarga = signal<string | null>(null);

  readonly totalPaginas = computed(() =>
    Math.max(1, Math.ceil(this.totalRegistros() / this.tamanioPagina))
  );

  ngOnInit(): void {
    void this.cargarAuditoria();
  }

  private ymdADateMediodia(ymd: string): Date {
    const p = parsearFechaLocalAR(ymd);
    return new Date(p.anio, p.mes - 1, p.dia, 12, 0, 0);
  }

  seleccionarRol(rol: FiltroRolAuditoria): void {
    this.filtroRol.set(rol);
    this.pagina.set(1);
    void this.cargarAuditoria();
  }

  async cargarAuditoria(): Promise<void> {
    this.cargando.set(true);
    this.errorCarga.set(null);

    const res = await this.auditService.listarAuditoria({
      rolActor: this.filtroRol(),
      actorTexto: this.filtroActor(),
      desdeYMD: this.usarFiltroFechas() ? this.desdeYMD() : undefined,
      hastaYMD: this.usarFiltroFechas() ? this.hastaYMD() : undefined,
      pagina: this.pagina(),
      tamanioPagina: this.tamanioPagina,
    });

    if (!res.ok) {
      this.errorCarga.set(res.error);
      this.items.set([]);
      this.totalRegistros.set(0);
      this.cargando.set(false);
      return;
    }

    this.items.set(res.data.items);
    this.totalRegistros.set(res.data.total);
    this.cargando.set(false);
  }

  aplicarFiltros(): void {
    this.pagina.set(1);
    void this.cargarAuditoria();
  }

  limpiarFiltros(): void {
    this.filtroRol.set('todos');
    this.filtroActor.set('');
    this.usarFiltroFechas.set(false);
    this.pagina.set(1);
    void this.cargarAuditoria();
  }

  onDesdeCambio(fecha: Date): void {
    this.desdeYMD.set(fechaYMDAR(fecha));
  }

  onHastaCambio(fecha: Date): void {
    this.hastaYMD.set(fechaYMDAR(fecha));
  }

  cambiarPagina(nueva: number): void {
    if (nueva < 1 || nueva > this.totalPaginas()) return;
    this.pagina.set(nueva);
    void this.cargarAuditoria();
  }
}