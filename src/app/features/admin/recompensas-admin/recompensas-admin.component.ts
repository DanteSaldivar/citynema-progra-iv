import { CurrencyPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TIPOS_RECOMPENSA, TIPOS_RECOMPENSA_OPCIONES, TIPO_RECOMPENSA_ETIQUETAS, } from '../../../core/models/constantes';
import { TipoRecompensa } from '../../../core/models/database.types';
import { ToastService } from '../../../core/services/toast.service';
import { ProductoOptionAdmin, RecompensaAdminItem, RecompensasAdminService, } from '../services/recompensas-admin.service';

@Component({
  imports: [CurrencyPipe, ReactiveFormsModule],
  selector: 'app-recompensas-admin',
  styleUrl: './recompensas-admin.component.css',
  templateUrl: './recompensas-admin.component.html',
})
export class RecompensasAdminComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly service = inject(RecompensasAdminService);
  private readonly toast = inject(ToastService);

  readonly tiposRecompensa = TIPOS_RECOMPENSA;
  readonly tiposOpciones = TIPOS_RECOMPENSA_OPCIONES;
  readonly etiquetasTipo = TIPO_RECOMPENSA_ETIQUETAS;
  readonly tamanioPagina = 10;

  readonly cargando = signal(true);
  readonly errorCarga = signal<string | null>(null);
  readonly recompensas = signal<RecompensaAdminItem[]>([]);
  readonly totalRegistros = signal(0);
  readonly pagina = signal(1);

  readonly filtroTipo = signal<TipoRecompensa | 'todos'>('todos');
  readonly filtroEstado = signal<'activas' | 'inactivas' | 'todas'>('todas');

  readonly productosActivos = signal<ProductoOptionAdmin[]>([]);
  readonly mostrarFormulario = signal(false);
  readonly editandoItem = signal<RecompensaAdminItem | null>(null);
  readonly guardando = signal(false);
  readonly togglingId = signal<string | null>(null);

  readonly totalPaginas = computed(() => Math.max(1, Math.ceil(this.totalRegistros() / this.tamanioPagina)));

  readonly form = this.fb.nonNullable.group({
    tipo: [TIPOS_RECOMPENSA.ENTRADA as TipoRecompensa, [Validators.required]],
    producto_id: [''],
    descripcion: ['', [Validators.required, Validators.maxLength(160)]],
    costo_puntos: [500, [Validators.required, Validators.min(1)]],
    activa: [true],
  });

  ngOnInit(): void {
    void this.inicializar();
  }

  async inicializar(): Promise<void> {
    const resProds = await this.service.listarProductosActivos();
    if (resProds.ok) this.productosActivos.set(resProds.data);
    await this.cargarRecompensas();
  }

  async cargarRecompensas(): Promise<void> {
    this.cargando.set(true);
    this.errorCarga.set(null);

    const res = await this.service.listar({
      tipo: this.filtroTipo(),
      estado: this.filtroEstado(),
      pagina: this.pagina(),
      tamanioPagina: this.tamanioPagina,
    });

    this.cargando.set(false);
    if (!res.ok) {
      this.errorCarga.set(res.error);
      return;
    }

    this.recompensas.set(res.data.items);
    this.totalRegistros.set(res.data.total);
  }

  cambiarFiltroTipo(tipo: TipoRecompensa | 'todos'): void {
    this.filtroTipo.set(tipo);
    this.pagina.set(1);
    void this.cargarRecompensas();
  }

  cambiarFiltroEstado(estado: 'activas' | 'inactivas' | 'todas'): void {
    this.filtroEstado.set(estado);
    this.pagina.set(1);
    void this.cargarRecompensas();
  }

  cambiarPagina(nueva: number): void {
    if (nueva < 1 || nueva > this.totalPaginas()) return;
    this.pagina.set(nueva);
    void this.cargarRecompensas();
  }

  abrirCrear(): void {
    this.editandoItem.set(null);
    this.form.reset({
      tipo: TIPOS_RECOMPENSA.ENTRADA,
      producto_id: '',
      descripcion: '',
      costo_puntos: 500,
      activa: true,
    });
    this.alCambiarTipoFormulario();
    this.mostrarFormulario.set(true);
  }

  abrirEditar(item: RecompensaAdminItem): void {
    this.editandoItem.set(item);
    this.form.reset({
      tipo: item.tipo,
      producto_id: item.producto_id ?? '',
      descripcion: item.descripcion,
      costo_puntos: item.costo_puntos,
      activa: item.activa,
    });
    this.alCambiarTipoFormulario();
    this.mostrarFormulario.set(true);
  }

  cerrarFormulario(): void {
    if (this.guardando()) return;
    this.mostrarFormulario.set(false);
    this.editandoItem.set(null);
  }

  alCambiarTipoFormulario(): void {
    const esProducto = this.form.controls.tipo.value === TIPOS_RECOMPENSA.PRODUCTO;
    if (esProducto) {
      this.form.controls.producto_id.setValidators([Validators.required]);
    } else {
      this.form.controls.producto_id.clearValidators();
      this.form.controls.producto_id.setValue('');
    }
    this.form.controls.producto_id.updateValueAndValidity();
  }

  async guardar(): Promise<void> {
    if (this.form.invalid || this.guardando()) return;
    this.guardando.set(true);

    const raw = this.form.getRawValue();
    const payload = {
      tipo: raw.tipo,
      producto_id: raw.tipo === TIPOS_RECOMPENSA.PRODUCTO ? raw.producto_id || null : null,
      descripcion: raw.descripcion,
      costo_puntos: Number(raw.costo_puntos),
      activa: raw.activa,
    };

    const actual = this.editandoItem();
    const res = actual ? await this.service.editar(actual, payload) : await this.service.crear(payload);
    this.guardando.set(false);

    if (!res.ok) {
      this.toast.error(res.error);
      return;
    }

    this.toast.exito(actual ? 'Recompensa actualizada.' : 'Recompensa creada.');
    this.mostrarFormulario.set(false);
    this.editandoItem.set(null);
    await this.cargarRecompensas();
  }

  async toggleEstado(item: RecompensaAdminItem): Promise<void> {
    if (this.togglingId()) return;
    this.togglingId.set(item.id);
    const res = await this.service.toggleActiva(item);
    this.togglingId.set(null);

    if (!res.ok) {
      this.toast.error(res.error);
      return;
    }

    this.toast.exito(res.data.activa ? 'Recompensa activada.' : 'Recompensa desactivada.');
    await this.cargarRecompensas();
  }
}
