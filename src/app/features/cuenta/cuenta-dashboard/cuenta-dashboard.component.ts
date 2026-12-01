import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../../core/auth/auth.service';
import { Perfil } from '../../../core/models/database.types';
import { CuentaService } from '../cuenta.service';
import { MisComprasComponent } from '../mis-compras/mis-compras.component';
import { MisPeliculasComponent } from '../mis-peliculas/mis-peliculas.component';
import { RouterLink } from '@angular/router';
import { MisListasEsperaComponent } from '../mis-listas-espera/mis-listas-espera.component';
import { AvisosNavegadorService } from '../../../core/services/avisos-navegador.service';
import { ToastService } from '../../../core/services/toast.service';

@Component({
  imports: [CommonModule, RouterLink, MisPeliculasComponent, MisComprasComponent, MisListasEsperaComponent],
  selector: 'app-cuenta-dashboard',
  styleUrl: './cuenta-dashboard.component.css',
  templateUrl: './cuenta-dashboard.component.html',
})
export class CuentaDashboardComponent implements OnInit {
  private readonly cuentaService = inject(CuentaService);
  private readonly auth = inject(AuthService);
  readonly avisosNavegador = inject(AvisosNavegadorService);
  private readonly toast = inject(ToastService);

  cargando = signal(true);
  perfilDatos = signal<{ saldoPuntos: number; saldoCredito: number } | null>(null);
  perfil = signal<Perfil | null>(null);

  ngOnInit(): void {
    this.avisosNavegador.refrescarEstadoPermiso();
    void this.cargarDatos();
  }

  async activarAvisos(): Promise<void> {
    const estado = await this.avisosNavegador.solicitarPermisoDesdeClic();
    if (estado === 'granted') {
      this.toast.exito('Avisos del navegador activados.');
    } else if (estado === 'denied') {
      this.toast.info('Los avisos están bloqueados en el navegador. Reactivalos desde la configuración del sitio.');
    } else if (estado === 'unsupported') {
      this.toast.info('Tu navegador no soporta notificaciones nativas.');
    }
  }

  async cargarDatos(): Promise<void> {
    try {
      const datos = await this.cuentaService.getDatosPerfil();
      this.perfilDatos.set(datos);
      this.perfil.set(this.auth.perfil());
    } catch (e) {
      console.error('Error al cargar la cuenta', e);
    } finally {
      this.cargando.set(false);
    }
  }
}