import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { AdminCuponesService, CuponConUsos, PayloadCupon } from '../services/admin-cupones.service';
import { ToastService } from '../../../core/services/toast.service';
import { TipoCupon } from '../../../core/models/database.types';
import { ahoraAR, construirTimestamptzAR, fechaYMDAR, finDelDiaAR, formatearFecha, parsearFechaLocalAR } from '../../../core/utils/fechas';
import { TIPOS_CUPON } from '../../../core/models/constantes';
import { FechaHoraSelectComponent } from '../../../shared/ui/fecha-hora-select/fecha-hora-select.component';
import { CommonModule } from '@angular/common';

@Component({
  imports: [ReactiveFormsModule, FechaHoraSelectComponent, CommonModule],
  selector: 'app-admin-cupones',
  styleUrl: './admin-cupones.component.css',
  templateUrl: './admin-cupones.component.html',
})
export class AdminCuponesComponent implements OnInit {
  private readonly service = inject(AdminCuponesService);
  private readonly fb = inject(FormBuilder);
  private readonly toast = inject(ToastService);

  readonly cupones = signal<CuponConUsos[]>([]);
  readonly cargando = signal<boolean>(true);
  readonly errorCarga = signal<string | null>(null);
  readonly filtroTipo = signal<string>('todos');
  readonly filtroEstado = signal<string>('todos');

  readonly modalAbierto = signal<boolean>(false);
  readonly cuponEditando = signal<CuponConUsos | null>(null);
  readonly guardando = signal<boolean>(false);
  readonly procesandoId = signal<string | null>(null);
  readonly errorFormulario = signal<string | null>(null);

  readonly tieneVencimiento = signal<boolean>(false);
  readonly fechaDesdeDate = signal<Date | undefined>(undefined);
  readonly fechaHastaDate = signal<Date | undefined>(undefined);

  readonly cuponesFiltrados = computed(() => {
    const tipo = this.filtroTipo();
    const estado = this.filtroEstado();
    return this.cupones().filter((c) => {
      if (tipo !== 'todos' && c.tipo !== tipo) return false;
      if (estado === 'activos' && !c.activo) return false;
      if (estado === 'inactivos' && c.activo) return false;
      return true;
    });
  });

  readonly form = this.fb.nonNullable.group({
    codigo: ['', [Validators.required, Validators.maxLength(40)]],
    descripcion: [''],
    tipo: ['general' as TipoCupon, [Validators.required]],
    porcentaje: [20, [Validators.required, Validators.min(0.01), Validators.max(100)]],
    edad_minima: [50 as number | null],
    vigencia_desde: [ahoraAR().fechaISO, [Validators.required]],
    vigencia_hasta: [''],
    usos_maximos: [null as number | null],
    usos_por_usuario: [1, [Validators.required, Validators.min(1)]],
    activo: [true],
  });

  ngOnInit(): void {
    void this.cargar();
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.errorCarga.set(null);

    const res = await this.service.listarTodos();
    if (!res.ok) {
      this.errorCarga.set(res.error);
      this.cargando.set(false);
      return;
    }

    this.cupones.set(res.data);
    this.cargando.set(false);
  }

  abrirNuevo(): void {
    this.cuponEditando.set(null);
    this.errorFormulario.set(null);
    const hoyYMD = ahoraAR().fechaISO;
    this.tieneVencimiento.set(false);
    this.fechaDesdeDate.set(this.ymdADate(hoyYMD));
    this.fechaHastaDate.set(undefined);

    this.form.reset({
      codigo: '',
      descripcion: '',
      tipo: TIPOS_CUPON.GENERAL,
      porcentaje: 20,
      edad_minima: null,
      vigencia_desde: hoyYMD,
      vigencia_hasta: '',
      usos_maximos: null,
      usos_por_usuario: 1,
      activo: true,
    });
    this.alCambiarTipo();
    this.modalAbierto.set(true);
  }

  abrirEditar(cupon: CuponConUsos): void {
    this.cuponEditando.set(cupon);
    this.errorFormulario.set(null);

    const desdeYMD = fechaYMDAR(cupon.vigencia_desde);
    const hastaYMD = cupon.vigencia_hasta ? fechaYMDAR(cupon.vigencia_hasta) : '';

    this.tieneVencimiento.set(Boolean(hastaYMD));
    this.fechaDesdeDate.set(this.ymdADate(desdeYMD));
    this.fechaHastaDate.set(hastaYMD ? this.ymdADate(hastaYMD) : undefined);

    this.form.reset({
      codigo: cupon.codigo,
      descripcion: cupon.descripcion ?? '',
      tipo: cupon.tipo,
      porcentaje: Number(cupon.porcentaje),
      edad_minima: cupon.edad_minima,
      vigencia_desde: desdeYMD,
      vigencia_hasta: hastaYMD,
      usos_maximos: cupon.usos_maximos,
      usos_por_usuario: cupon.usos_por_usuario,
      activo: cupon.activo,
    });
    this.alCambiarTipo();
    this.modalAbierto.set(true);
  }

  cerrarModal(): void {
    if (this.guardando()) return;
    this.modalAbierto.set(false);
  }

  alCambiarFechaDesde(fecha: Date): void {
    this.form.controls.vigencia_desde.setValue(fechaYMDAR(fecha));
  }

  alToggleVencimiento(activo: boolean): void {
    this.tieneVencimiento.set(activo);
    if (activo) {
      const baseYMD = this.form.controls.vigencia_desde.value || ahoraAR().fechaISO;
      this.fechaHastaDate.set(this.ymdADate(baseYMD));
      this.form.controls.vigencia_hasta.setValue(baseYMD);
    } else {
      this.fechaHastaDate.set(undefined);
      this.form.controls.vigencia_hasta.setValue('');
    }
  }

  alCambiarFechaHasta(fecha: Date): void {
    if (!this.tieneVencimiento()) return;
    this.form.controls.vigencia_hasta.setValue(fechaYMDAR(fecha));
  }

  alCambiarTipo(): void {
    const tipo = this.form.controls.tipo.value;
    const ctrlEdad = this.form.controls.edad_minima;

    if (tipo === TIPOS_CUPON.EDAD_MINIMA) {
      ctrlEdad.setValidators([Validators.required, Validators.min(1), Validators.max(120)]);
      if (ctrlEdad.value === null) {
        ctrlEdad.setValue(50);
      }
    } else {
      ctrlEdad.clearValidators();
      ctrlEdad.setValue(null);
    }
    ctrlEdad.updateValueAndValidity();

    if (tipo === TIPOS_CUPON.PRIMERA_COMPRA) {
      this.form.controls.usos_por_usuario.setValue(1);
    }
  }

  async guardar(): Promise<void> {
    if (this.guardando() || this.form.invalid) return;

    const raw = this.form.getRawValue();
    if (this.tieneVencimiento() && raw.vigencia_hasta && raw.vigencia_hasta < raw.vigencia_desde) {
      this.errorFormulario.set('La fecha de vencimiento no puede ser anterior al inicio.');
      return;
    }

    this.guardando.set(true);
    this.errorFormulario.set(null);

    const payload: PayloadCupon = {
      codigo: raw.codigo.trim().toUpperCase(),
      descripcion: raw.descripcion.trim() || null,
      tipo: raw.tipo,
      porcentaje: Number(raw.porcentaje),
      edad_minima: raw.tipo === TIPOS_CUPON.EDAD_MINIMA ? Number(raw.edad_minima) : null,
      vigencia_desde: construirTimestamptzAR(raw.vigencia_desde, '00:00'),
      vigencia_hasta:
        this.tieneVencimiento() && raw.vigencia_hasta ? finDelDiaAR(raw.vigencia_hasta) : null,
      usos_maximos:
        raw.usos_maximos !== null && Number(raw.usos_maximos) > 0
          ? Number(raw.usos_maximos)
          : null,
      usos_por_usuario: Math.max(1, Number(raw.usos_por_usuario) || 1),
      activo: raw.activo,
    };

    const actual = this.cuponEditando();
    const res = actual
      ? await this.service.actualizar(actual, payload)
      : await this.service.crear(payload);

    this.guardando.set(false);

    if (!res.ok) {
      this.errorFormulario.set(res.error);
      return;
    }

    this.toast.exito(actual ? 'Cupón actualizado correctamente.' : 'Cupón creado correctamente.');
    this.modalAbierto.set(false);
    await this.cargar();
  }

  async toggleActivo(cupon: CuponConUsos): Promise<void> {
    if (this.procesandoId()) return;
    this.procesandoId.set(cupon.id);

    const res = await this.service.cambiarEstadoActivo(cupon, !cupon.activo);
    this.procesandoId.set(null);

    if (!res.ok) {
      this.toast.error(res.error);
      return;
    }

    this.cupones.update((lista) =>
      lista.map((item) => (item.id === cupon.id ? { ...item, activo: !cupon.activo } : item))
    );
    this.toast.exito(!cupon.activo ? 'Cupón activado.' : 'Cupón desactivado.');
  }

  etiquetaTipo(tipo: TipoCupon): string {
    switch (tipo) {
      case TIPOS_CUPON.PRIMERA_COMPRA:
        return 'Primera compra';
      case TIPOS_CUPON.EDAD_MINIMA:
        return 'Por edad mínima';
      default:
        return 'General';
    }
  }

  formatearFechaAR(iso: string): string {
    return formatearFecha(iso);
  }

  private ymdADate(ymd: string): Date {
    const { anio, mes, dia } = parsearFechaLocalAR(ymd);
    return new Date(anio, mes - 1, dia, 12, 0, 0);
  }
}