import { Injectable, inject } from '@angular/core';
import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import { CLASIFICACIONES, TIPOS_BUTACA } from '../../core/models/constantes';
import { formatearFechaHora } from '../../core/utils/fechas';
import { ComprasService } from './compras.service';

@Injectable({
  providedIn: 'root',
})
export class ComprobantePdfService {
  private readonly comprasService = inject(ComprasService);

  nombreLineaCandy(item: any): string {
    if (item?.combos?.nombre) return `${item.combos.nombre} (Combo)`;
    if (item?.productos?.nombre) return item.productos.nombre;
    return 'Ítem Candy Bar';
  }

  esClasificacionRestringida(clasificacion?: string | null): boolean {
    const norm = (clasificacion ?? '').trim().toLowerCase();
    return norm !== '' && norm !== CLASIFICACIONES.ATP;
  }

  /**
   * Genera y descarga el PDF con los códigos QR de entradas y retiro de Candy Bar
   * a partir del ID de una orden (reutilizable desde éxito de compra y Mis compras).
   */
  async descargarComprobantePorOrdenId(ordenId: string): Promise<void> {
    const data = await this.comprasService.getOrdenCompleta(ordenId);
    if (!data) {
      throw new Error('No se encontró la orden solicitada.');
    }

    for (const entrada of data.entradas ?? []) {
      entrada.qrDataUrl = await QRCode.toDataURL(entrada.codigo_qr, { width: 150, margin: 1 });
    }

    if (data.codigo_candy) {
      data.qrCandyDataUrl = await QRCode.toDataURL(data.codigo_candy, { width: 150, margin: 1 });
    }

    await this.generarYGuardarPdf(data);
  }

  /** Genera el PDF a partir de una orden ya hidratada con qrDataUrl. */
  async generarYGuardarPdf(data: any): Promise<void> {
    const doc = new jsPDF();
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const purple: [number, number, number] = [138, 82, 229];
    const gold: [number, number, number] = [180, 120, 10];
    const dark: [number, number, number] = [30, 30, 40];
    const muted: [number, number, number] = [105, 105, 120];
    const margin = 18;
    let y = 20;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(30);
    doc.setTextColor(...dark);
    doc.text('city', 72, y);
    doc.setTextColor(...purple);
    doc.text('Nema', 90, y);

    y += 10;
    doc.setDrawColor(...purple);
    doc.line(margin, y, pageW - margin, y);
    y += 10;

    doc.setFontSize(16);
    doc.setTextColor(...dark);
    doc.text('Comprobante de compra', pageW / 2, y, { align: 'center' });

    y += 8;
    doc.setFontSize(11);
    doc.setTextColor(...purple);
    doc.text(
      `Orden #${data.numero ?? String(data.id).slice(0, 8)} · Estado: ${String(data.estado ?? '').toUpperCase()}`,
      pageW / 2,
      y,
      { align: 'center' }
    );

    y += 6;
    doc.setFontSize(9);
    doc.setTextColor(...muted);
    const fechaEmision = data.pagada_at
      ? formatearFechaHora(data.pagada_at)
      : formatearFechaHora(new Date());
    doc.text(fechaEmision, pageW / 2, y, { align: 'center' });

    y += 12;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(...dark);
    doc.text('Tus entradas', margin, y);
    y += 8;

    for (const entrada of data.entradas ?? []) {
      const pelicula = entrada.funciones?.peliculas;
      const fecha = entrada.funciones?.inicio ? formatearFechaHora(entrada.funciones.inicio) : '-';
      const restringida =
        Boolean(entrada.requiere_adulto) || this.esClasificacionRestringida(pelicula?.clasificacion);
      const esVip = entrada.tipo_butaca === TIPOS_BUTACA.VIP;
      const alto = restringida ? 48 : 40;
      const etiquetaButaca = entrada.butacas
        ? `${entrada.butacas.fila}${entrada.butacas.numero} (${String(entrada.tipo_butaca).toUpperCase()})`
        : String(entrada.tipo_butaca ?? '').toUpperCase();

      if (y + alto > pageH - 18) {
        doc.addPage();
        y = 20;
      }

      doc.setFillColor(250, 249, 253);
      doc.setDrawColor(220, 215, 230);
      doc.roundedRect(margin, y, pageW - margin * 2, alto, 2, 2, 'FD');
      doc.setFillColor(...(esVip ? gold : purple));
      doc.rect(margin, y, 2.5, alto, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(...dark);
      doc.text(String(pelicula?.titulo ?? 'Película'), margin + 7, y + 8, { maxWidth: 105 });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(...muted);
      doc.text(`Fecha: ${fecha}`, margin + 7, y + 16);
      doc.text(`Sala: ${entrada.funciones?.salas?.nombre ?? '-'}`, margin + 7, y + 22);

      if (esVip) {
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...gold);
      }
      doc.text(`Butaca: ${etiquetaButaca}`, margin + 7, y + 28);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...muted);
      doc.text(
        `Ticket: ${String(entrada.codigo_qr).slice(0, 8).toUpperCase()}${entrada.es_preventa ? ' · PREVENTA' : ''}`,
        margin + 7,
        y + 34
      );
      const esEntradaCanjeada = Number(entrada.precio ?? 0) === 0;
      doc.text(
        `Ticket: ${String(entrada.codigo_qr).slice(0, 8).toUpperCase()}${entrada.es_preventa ? ' · PREVENTA' : ''}${esEntradaCanjeada ? ' · CANJEADA POR PUNTOS' : ''}`,
        margin + 7,
        y + 34
      );

      if (restringida) {
        doc.setTextColor(190, 45, 45);
        doc.setFontSize(8);
        doc.text(
          `Clasificación: +${pelicula?.clasificacion}. Menores deben ir con un adulto.`,
          margin + 7,
          y + 41
        );
      }

      if (entrada.qrDataUrl) {
        doc.addImage(entrada.qrDataUrl, 'PNG', pageW - margin - 37, y + 3, 32, 32);
      }

      y += alto + 6;
    }

    if (data.orden_productos?.length) {
      const alto = Math.max(42, 18 + data.orden_productos.length * 6);
      if (y + alto > pageH - 18) {
        doc.addPage();
        y = 20;
      }

      y += 3;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.setTextColor(...dark);
      doc.text('Retiro de Candy Bar', margin, y);
      y += 8;

      doc.setFillColor(250, 249, 253);
      doc.setDrawColor(220, 215, 230);
      doc.roundedRect(margin, y, pageW - margin * 2, alto, 2, 2, 'FD');
      doc.setFillColor(...purple);
      doc.rect(margin, y, 2, alto, 'F');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(...muted);
      data.orden_productos.forEach((item: any, i: number) => {
        const sufijoCanje = Number(item.precio_unitario ?? 0) === 0 ? ' (Canjeado por puntos)' : '';
        doc.text(`${item.cantidad}x ${this.nombreLineaCandy(item)}${sufijoCanje}`, margin + 7, y + 9 + i * 6);
      });

      if (data.codigo_candy) {
        doc.setFontSize(8);
        doc.text(
          `Código retiro: ${String(data.codigo_candy).slice(0, 8).toUpperCase()}`,
          margin + 7,
          y + alto - 5
        );
      }

      if (data.qrCandyDataUrl) {
        doc.addImage(data.qrCandyDataUrl, 'PNG', pageW - margin - 37, y + 3, 32, 32);
      }

      y += alto + 8;
    }

    if (y + 34 > pageH - 18) {
      doc.addPage();
      y = 20;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...dark);
    doc.text('Resumen de pago', margin, y);
    y += 6;

    const canjeOrden = Array.isArray(data.canjes) ? data.canjes[0] : data.canjes;
    if (canjeOrden?.recompensas?.descripcion) {
      const etiquetaVale =
        canjeOrden.recompensas.tipo === 'entrada'
          ? `Entrada canjeada por puntos (${canjeOrden.recompensas.descripcion})`
          : `Producto canjeado por puntos (${canjeOrden.recompensas.descripcion})`;
      doc.text(`Vale aplicado: ${etiquetaVale}`, margin, y);
      y += 5;
    }
    
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...muted);
    doc.text(`Subtotal: $${Number(data.subtotal || 0).toFixed(2)}`, margin, y);
    y += 5;

    if (Number(data.descuento_cupon || 0) > 0) {
      doc.text(`Descuento cupón: -$${Number(data.descuento_cupon).toFixed(2)}`, margin, y);
      y += 5;
    }

    if (Number(data.credito_aplicado || 0) > 0) {
      doc.text(`Crédito aplicado: -$${Number(data.credito_aplicado).toFixed(2)}`, margin, y);
      y += 5;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...dark);
    doc.text(`Total abonado: $${Number(data.total || 0).toFixed(2)}`, margin, y);

    for (let i = 1; i <= doc.getNumberOfPages(); i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(...muted);
      doc.text(`cityNema · Página ${i}/${doc.getNumberOfPages()}`, pageW / 2, pageH - 8, {
        align: 'center',
      });
    }

    const sufijo = data.numero ? `orden-${data.numero}` : `orden-${String(data.id).split('-')[0]}`;
    doc.save(`entradas-${sufijo}.pdf`);
  }
}