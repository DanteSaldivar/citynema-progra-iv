import { Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ConfiguracionModal, ModalService } from '../../../core/services/modal.service';
import { ModalComponent } from '../modal/modal.component';

@Component({
  selector: 'app-modal-host',
  standalone: true,
  imports: [ModalComponent, FormsModule],
  templateUrl: './modal-host.component.html',
  styleUrl: './modal-host.component.css',
})
export class ModalHostComponent {
  readonly modalService = inject(ModalService);
  readonly valoresFormulario = signal<Record<string, string | number>>({});
  readonly errorValidacion = signal<string | null>(null);

  constructor() {
    effect(() => {
      const cfg = this.modalService.activo();
      this.errorValidacion.set(null);
      if (cfg?.tipo === 'formulario' && cfg.campos) {
        const iniciales: Record<string, string | number> = {};
        for (const campo of cfg.campos) {
          iniciales[campo.clave] =
            campo.valorInicial ?? (campo.tipo === 'number' ? '' : '');
        }
        this.valoresFormulario.set(iniciales);
      } else {
        this.valoresFormulario.set({});
      }
    });
  }

  actualizarCampo(clave: string, valor: string | number): void {
    this.valoresFormulario.update((prev) => ({ ...prev, [clave]: valor }));
    if (this.errorValidacion()) {
      this.errorValidacion.set(null);
    }
  }

  cancelar(cfg: ConfiguracionModal): void {
    if (cfg.tipo === 'confirmar') {
      this.modalService.cerrarConResultado(false);
    } else if (cfg.tipo === 'formulario') {
      this.modalService.cerrarConResultado(null);
    } else {
      this.modalService.cerrarConResultado(undefined);
    }
  }

  confirmar(cfg: ConfiguracionModal): void {
    if (cfg.tipo === 'confirmar') {
      this.modalService.cerrarConResultado(true);
      return;
    }

    if (cfg.tipo === 'informar') {
      this.modalService.cerrarConResultado(undefined);
      return;
    }

    const actuales = this.valoresFormulario();
    const resultado: Record<string, string | number> = {};

    for (const campo of cfg.campos ?? []) {
      const raw = actuales[campo.clave];
      const str = raw !== undefined && raw !== null ? String(raw).trim() : '';

      if (campo.requerido && !str) {
        this.errorValidacion.set(`Completá el campo "${campo.etiqueta}".`);
        return;
      }

      if (campo.tipo === 'number') {
        if (str === '') {
          resultado[campo.clave] = '';
        } else {
          const num = Number(str);
          if (!Number.isFinite(num)) {
            this.errorValidacion.set(`Ingresá un número válido en "${campo.etiqueta}".`);
            return;
          }
          resultado[campo.clave] = num;
        }
      } else {
        resultado[campo.clave] = str;
      }
    }

    this.modalService.cerrarConResultado(resultado);
  }
}