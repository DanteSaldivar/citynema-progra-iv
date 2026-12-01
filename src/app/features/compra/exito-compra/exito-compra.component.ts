import { CurrencyPipe, SlicePipe, UpperCasePipe } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import QRCode from 'qrcode';
import { CLASIFICACIONES, TIPOS_BUTACA } from '../../../core/models/constantes';
import { SupabaseService } from '../../../core/supabase.service';
import { formatearFechaHora } from '../../../core/utils/fechas';
import { ComprasService } from '../compras.service';
import { ComprobantePdfService } from '../comprobante-pdf.service';

@Component({
  imports: [RouterLink, CurrencyPipe, UpperCasePipe, SlicePipe],
  selector: 'app-exito-compra',
  styleUrl: './exito-compra.component.css',
  templateUrl: './exito-compra.component.html',
})
export class ExitoCompraComponent implements OnInit {

  private readonly route = inject(ActivatedRoute);
  private readonly comprasService = inject(ComprasService);
  private readonly supabase = inject(SupabaseService);
  private readonly comprobantePdfService = inject(ComprobantePdfService);

  readonly tipoButacaVip = TIPOS_BUTACA.VIP;

  cargando = signal(true);
  generandoPDF = signal(false);
  orden = signal<any>(null);
  puntosGanados = signal<number>(0);
  fechaConfirmacion = signal<string>('');
  private ordenIdString = '';

  readonly tieneDescuentosOCredito = computed(() => {
    const o = this.orden();
    if (!o) return false;
    return Number(o.descuento_cupon || 0) > 0 || Number(o.credito_aplicado || 0) > 0;
  });

  ngOnInit() {
    const ordenId = this.route.snapshot.paramMap.get('ordenId');
    if (ordenId) {
      this.ordenIdString = ordenId;
      void this.cargarOrden(ordenId);
    }
    this.fechaConfirmacion.set(formatearFechaHora(new Date()));
  }

  nombreLineaCandy(item: any): string {
    if (item?.combos?.nombre) return `${item.combos.nombre} (Combo)`;
    if (item?.productos?.nombre) return item.productos.nombre;
    return 'Ítem Candy Bar';
  }

  esClasificacionRestringida(clasificacion?: string | null): boolean {
    const norm = (clasificacion ?? '').trim().toLowerCase();
    return norm !== '' && norm !== CLASIFICACIONES.ATP;
  }

  formatearFechaAR(iso: string): string {
    return formatearFechaHora(iso);
  }

  async cargarOrden(ordenId: string) {
    try {
      const data = await this.comprasService.getOrdenCompleta(ordenId);

      for (const entrada of data.entradas) {
        entrada.qrDataUrl = await QRCode.toDataURL(entrada.codigo_qr, { width: 150, margin: 1 });
      }

      if (data.codigo_candy) {
        data.qrCandyDataUrl = await QRCode.toDataURL(data.codigo_candy, { width: 150, margin: 1 });
      }

      if (data.pagada_at) {
        this.fechaConfirmacion.set(formatearFechaHora(data.pagada_at));
      }

      // Si es usuario registrado, consultar los puntos acreditados por esta orden
      if (data.user_id) {
        const { data: movPuntos } = await this.supabase.client
          .from('puntos_movimientos')
          .select('puntos')
          .eq('orden_id', ordenId)
          .eq('tipo', 'acumulacion')
          .maybeSingle();

        this.puntosGanados.set(Number(movPuntos?.puntos) || 0);
      }

      this.orden.set(data);
    } catch (e) {
      console.error(e);
    } finally {
      this.cargando.set(false);
    }
  }

  async descargarPDF(): Promise<void> {
    const data = this.orden();
    if (!data || this.generandoPDF()) return;

    this.generandoPDF.set(true);
    try {
      await this.comprobantePdfService.generarYGuardarPdf(data);
    } finally {
      this.generandoPDF.set(false);
    }
  }
}