import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ESTADO_PROPUESTA_ETIQUETAS, ESTADOS_PROPUESTA } from '../../../core/models/constantes';
import { PropuestaPelicula } from '../../../core/models/database.types';
import { ToastService } from '../../../core/services/toast.service';
import { formatearFechaHora } from '../../../core/utils/fechas';
import { PropuestasService } from '../../propuestas/services/propuesta.service';

@Component({
  imports: [ReactiveFormsModule, RouterLink],
  selector: 'app-mis-propuestas',
  styleUrl: './mis-propuestas.component.css',
  templateUrl: './mis-propuestas.component.html',
})
export class MisPropuestasComponent implements OnInit {
  private readonly propuestasService = inject(PropuestasService);
  private readonly toast = inject(ToastService);
  private readonly fb = inject(FormBuilder);

  readonly maxTitulo = 120;
  readonly maxDescripcion = 1000;
  readonly maxMotivo = 500;

  readonly propuestas = signal<PropuestaPelicula[]>([]);
  readonly cargando = signal<boolean>(true);
  readonly errorCarga = signal<string | null>(null);
  readonly enviando = signal<boolean>(false);
  readonly errorEnvio = signal<string | null>(null);

  /** RF-PRO-02 / RN-X1: Si ya existe una propuesta pendiente, se oculta el formulario. */
  readonly propuestaPendiente = computed(
    () => this.propuestas().find((p) => p.estado === ESTADOS_PROPUESTA.PENDIENTE) ?? null
  );

  readonly form = this.fb.nonNullable.group({
    titulo: [
      '',
      [Validators.required, Validators.maxLength(this.maxTitulo), Validators.pattern(/.*\S.*/)],
    ],
    descripcion: [
      '',
      [Validators.required, Validators.maxLength(this.maxDescripcion), Validators.pattern(/.*\S.*/)],
    ],
    motivo: [
      '',
      [Validators.required, Validators.maxLength(this.maxMotivo), Validators.pattern(/.*\S.*/)],
    ],
  });

  ngOnInit(): void {
    void this.cargarPropuestas();
  }

  async cargarPropuestas(): Promise<void> {
    this.cargando.set(true);
    this.errorCarga.set(null);

    const res = await this.propuestasService.listarMisPropuestas();
    if (res.ok) {
      this.propuestas.set(res.data);
    } else {
      this.errorCarga.set(res.error);
    }

    this.cargando.set(false);
  }

  etiquetaEstado(estado: PropuestaPelicula['estado']): string {
    return ESTADO_PROPUESTA_ETIQUETAS[estado] ?? estado;
  }

  formatearFechaAR(iso: string): string {
    return formatearFechaHora(iso);
  }

  async onSubmit(): Promise<void> {
    this.errorEnvio.set(null);

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    if (this.enviando() || this.propuestaPendiente()) return;
    this.enviando.set(true);

    try {
      const v = this.form.getRawValue();
      const res = await this.propuestasService.crearPropuesta({
        titulo: v.titulo,
        descripcion: v.descripcion,
        motivo: v.motivo,
      });

      if (!res.ok) {
        this.errorEnvio.set(res.error);
        this.toast.error(res.error);
        // Si falló por 23505 (ya había una pendiente creada desde otra pestaña), recargamos
        await this.cargarPropuestas();
        return;
      }

      this.form.reset({ titulo: '', descripcion: '', motivo: '' });
      this.propuestas.update((prev) => [res.data, ...prev]);
      this.toast.exito('Tu propuesta fue enviada y quedó pendiente de revisión.');
    } finally {
      this.enviando.set(false);
    }
  }
}