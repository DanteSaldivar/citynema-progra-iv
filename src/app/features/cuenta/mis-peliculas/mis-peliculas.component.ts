import { Component, inject, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { CuentaService } from '../cuenta.service';
import { formatearFecha } from '../../../core/utils/fechas';

export interface PeliculaVistaItem {
  id: string;
  titulo: string;
  poster_url: string | null;
  ultima_fecha: string;
  calificacion: number;
  comentario: string;
  tieneResena: boolean;
}

@Component({
  imports: [RouterLink],
  selector: 'app-mis-peliculas',
  styleUrl: './mis-peliculas.component.css',
  templateUrl: './mis-peliculas.component.html',
})
export class MisPeliculasComponent implements OnInit {
  private readonly cuentaService = inject(CuentaService);
  private readonly router = inject(Router);

  readonly peliculas = signal<PeliculaVistaItem[]>([]);
  readonly cargando = signal<boolean>(true);
  readonly errorCarga = signal<string | null>(null);

  ngOnInit(): void {
    void this.cargarHistorial();
  }

  async cargarHistorial(): Promise<void> {
    this.cargando.set(true);
    this.errorCarga.set(null);
    try {
      const data = await this.cuentaService.getMisPeliculasVistas();
      this.peliculas.set(data);
    } catch (e: unknown) {
      this.errorCarga.set(e instanceof Error ? e.message : 'No se pudo cargar tu historial de películas.');
    } finally {
      this.cargando.set(false);
    }
  }

  formatearFechaAR(iso: string): string {
    return formatearFecha(iso);
  }

  abrirFormularioResena(peliculaId: string): void {
    void this.router.navigate(['/pelicula', peliculaId], {
      queryParams: { editarResena: '1' },
      fragment: 'resenias',
    });
  }
}