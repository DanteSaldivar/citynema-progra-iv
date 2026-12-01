import { Component, ElementRef, OnDestroy, OnInit, ViewChild, computed, effect, inject, signal, } from '@angular/core';
import { CommonModule } from '@angular/common';
import jsPDF from 'jspdf';
import { BarController, BarElement, CategoryScale, Chart, LinearScale, Tooltip, } from 'chart.js';
import { AdminReportesService, FilaFacturacionDiaria, PeliculaMasVistaItem, PeriodoTopPeliculas, ProductoCandyVendidoItem, ResumenFacturacionRango, } from '../services/admin-reportes.service';
import { FechaHoraSelectComponent } from '../../../shared/ui/fecha-hora-select/fecha-hora-select.component';
import { ToastService } from '../../../core/services/toast.service';
import { ahoraAR, fechaYMDAR, formatearFecha, formatearFechaHora, parsearFechaLocalAR, sumarDiasYMDAR, } from '../../../core/utils/fechas';

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip);

@Component({
  imports: [CommonModule, FechaHoraSelectComponent],
  selector: 'app-admin-dashboard',
  styleUrl: './admin-dashboard.component.css',
  templateUrl: './admin-dashboard.component.html',
})
export class AdminDashboardComponent implements OnInit, OnDestroy {
  private readonly reportesService = inject(AdminReportesService);
  private readonly toast = inject(ToastService);

  private canvasPeliculasRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasPeliculas')
  set canvasPeliculas(el: ElementRef<HTMLCanvasElement> | undefined) {
    this.canvasPeliculasRef = el;
    this.renderizarGraficoPeliculas();
  }

  private canvasCandyRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasCandy')
  set canvasCandy(el: ElementRef<HTMLCanvasElement> | undefined) {
    this.canvasCandyRef = el;
    this.renderizarGraficoCandy();
  }

  private chartPeliculas: Chart<'bar'> | null = null;
  private chartCandy: Chart<'bar'> | null = null;

  readonly tamanioPagina = 8;

  // Rango facturación (inicializado antes del primer render para que app-fecha-hora-select arranque en el rango real)
  readonly desdeYMD = signal<string>(sumarDiasYMDAR(ahoraAR().fechaISO, -6));
  readonly hastaYMD = signal<string>(ahoraAR().fechaISO);
  readonly fechaInicialDesde = signal<Date>(this.ymdADateMediodia(sumarDiasYMDAR(ahoraAR().fechaISO, -6)));
  readonly fechaInicialHasta = signal<Date>(this.ymdADateMediodia(ahoraAR().fechaISO));
  readonly selectoresVersion = signal<number>(1);

  readonly cargando = signal<boolean>(true);
  readonly errorCarga = signal<string | null>(null);

  readonly filas = signal<FilaFacturacionDiaria[]>([]);
  readonly resumen = signal<ResumenFacturacionRango>({
    totalFacturado: 0,
    totalEntradas: 0,
    totalCandy: 0,
    entradasVendidas: 0,
    cantidadOrdenes: 0,
  });

  readonly pagina = signal<number>(1);

  readonly totalPaginas = computed(() =>
    Math.max(1, Math.ceil(this.filas().length / this.tamanioPagina))
  );

  readonly filasPaginadas = computed(() => {
    const inicio = (this.pagina() - 1) * this.tamanioPagina;
    return this.filas().slice(inicio, inicio + this.tamanioPagina);
  });

  readonly hayVentasEnRango = computed(() =>
    this.filas().some(
      (f) => f.cantidadOrdenes > 0 || f.entradasVendidas > 0 || f.facturacionTotal > 0
    )
  );

  // Gráfico películas más vistas (RF-REP-03)
  readonly periodoPeliculas = signal<PeriodoTopPeliculas>('semana');
  readonly cargandoPeliculas = signal<boolean>(true);
  readonly errorPeliculas = signal<string | null>(null);
  readonly topPeliculas = signal<PeliculaMasVistaItem[]>([]);

  // Gráfico + Ranking Candy Bar (RF-REP-04)
  readonly cargandoCandy = signal<boolean>(true);
  readonly errorCandy = signal<string | null>(null);
  readonly topCandy = signal<ProductoCandyVendidoItem[]>([]);

  readonly productoCandyEstrella = computed(() => this.topCandy()[0] ?? null);

  constructor() {
    effect(() => {
      this.topPeliculas();
      queueMicrotask(() => this.renderizarGraficoPeliculas());
    });

    effect(() => {
      this.topCandy();
      queueMicrotask(() => this.renderizarGraficoCandy());
    });
  }

  ngOnInit(): void {
    void Promise.all([
      this.consultarFacturacion(),
      this.cargarTopPeliculas('semana'),
      this.cargarTopCandy(),
    ]);
  }

  private ymdADateMediodia(ymd: string): Date {
    const p = parsearFechaLocalAR(ymd);
    return new Date(p.anio, p.mes - 1, p.dia, 12, 0, 0);
  }

  private aplicarRangoYResincronizar(desde: string, hasta: string): void {
    this.desdeYMD.set(desde);
    this.hastaYMD.set(hasta);
    this.fechaInicialDesde.set(this.ymdADateMediodia(desde));
    this.fechaInicialHasta.set(this.ymdADateMediodia(hasta));
    this.selectoresVersion.update((v) => v + 1);
  }

  onDesdeCambio(fecha: Date): void {
    this.desdeYMD.set(fechaYMDAR(fecha));
  }

  onHastaCambio(fecha: Date): void {
    this.hastaYMD.set(fechaYMDAR(fecha));
  }

  seleccionarAtajo(diasAtras: number): void {
    const hoy = ahoraAR().fechaISO;
    const desde = diasAtras === 0 ? hoy : sumarDiasYMDAR(hoy, -diasAtras);
    this.aplicarRangoYResincronizar(desde, hoy);
    void this.consultarFacturacion();
  }

  async consultarFacturacion(): Promise<void> {
    this.cargando.set(true);
    this.errorCarga.set(null);

    const res = await this.reportesService.obtenerFacturacionPorRango(
      this.desdeYMD(),
      this.hastaYMD()
    );

    if (!res.ok) {
      this.errorCarga.set(res.error);
      this.filas.set([]);
      this.cargando.set(false);
      return;
    }

    this.filas.set(res.data.filas);
    this.resumen.set(res.data.resumen);
    this.pagina.set(1);
    this.cargando.set(false);
  }

  async cambiarPeriodoPeliculas(periodo: PeriodoTopPeliculas): Promise<void> {
    if (this.periodoPeliculas() === periodo && !this.errorPeliculas()) return;
    await this.cargarTopPeliculas(periodo);
  }

  async cargarTopPeliculas(periodo: PeriodoTopPeliculas): Promise<void> {
    this.periodoPeliculas.set(periodo);
    this.cargandoPeliculas.set(true);
    this.errorPeliculas.set(null);

    const res = await this.reportesService.obtenerPeliculasMasVistas(periodo);
    if (!res.ok) {
      this.errorPeliculas.set(res.error);
      this.topPeliculas.set([]);
      this.cargandoPeliculas.set(false);
      return;
    }

    this.topPeliculas.set(res.data);
    this.cargandoPeliculas.set(false);
  }

  async cargarTopCandy(): Promise<void> {
    this.cargandoCandy.set(true);
    this.errorCandy.set(null);

    const res = await this.reportesService.obtenerTopProductosCandy(5);
    if (!res.ok) {
      this.errorCandy.set(res.error);
      this.topCandy.set([]);
      this.cargandoCandy.set(false);
      return;
    }

    this.topCandy.set(res.data);
    this.cargandoCandy.set(false);
  }

  private renderizarGraficoPeliculas(): void {
    const canvas = this.canvasPeliculasRef?.nativeElement;
    if (!canvas) return;

    if (this.chartPeliculas) {
      this.chartPeliculas.destroy();
      this.chartPeliculas = null;
    }

    const datos = this.topPeliculas();
    if (datos.length === 0) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const styles = getComputedStyle(document.documentElement);
    const colorPrimario = styles.getPropertyValue('--color-primary').trim() || '#e50914';
    const colorTexto = styles.getPropertyValue('--text-main').trim() || '#f5f5f5';
    const colorMuted = styles.getPropertyValue('--text-muted').trim() || '#a3a3a3';
    const colorBorde = styles.getPropertyValue('--border-color').trim() || 'rgba(255,255,255,0.12)';

    this.chartPeliculas = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: datos.map((d) =>
          d.titulo.length > 26 ? `${d.titulo.slice(0, 24)}…` : d.titulo
        ),
        datasets: [
          {
            label: 'Entradas vistas (usadas)',
            data: datos.map((d) => d.entradasVistas),
            backgroundColor: colorPrimario,
            borderRadius: 6,
            maxBarThickness: 44,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (items) => {
                const idx = items[0]?.dataIndex ?? 0;
                return datos[idx]?.titulo ?? '';
              },
              label: (item) => ` ${item.parsed.y} entrada(s) usada(s)`,
            },
          },
        },
        scales: {
          x: {
            ticks: { color: colorTexto, font: { size: 11 } },
            grid: { display: false },
          },
          y: {
            beginAtZero: true,
            ticks: { color: colorMuted, precision: 0 },
            grid: { color: colorBorde },
          },
        },
      },
    });
  }

  private renderizarGraficoCandy(): void {
    const canvas = this.canvasCandyRef?.nativeElement;
    if (!canvas) return;

    if (this.chartCandy) {
      this.chartCandy.destroy();
      this.chartCandy = null;
    }

    const datos = this.topCandy();
    if (datos.length === 0) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const styles = getComputedStyle(document.documentElement);
    const colorAcento = styles.getPropertyValue('--color-warning').trim() || '#f59e0b';
    const colorTexto = styles.getPropertyValue('--text-main').trim() || '#f5f5f5';
    const colorMuted = styles.getPropertyValue('--text-muted').trim() || '#a3a3a3';
    const colorBorde = styles.getPropertyValue('--border-color').trim() || 'rgba(255,255,255,0.12)';

    this.chartCandy = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: datos.map((d) =>
          d.nombre.length > 26 ? `${d.nombre.slice(0, 24)}…` : d.nombre
        ),
        datasets: [
          {
            label: 'Unidades vendidas',
            data: datos.map((d) => d.unidadesVendidas),
            backgroundColor: colorAcento,
            borderRadius: 6,
            maxBarThickness: 32,
          },
        ],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (items) => {
                const idx = items[0]?.dataIndex ?? 0;
                return datos[idx]?.nombre ?? '';
              },
              label: (item) => ` ${item.parsed.x} unidad(es) vendida(s)`,
            },
          },
        },
        scales: {
          x: {
            beginAtZero: true,
            ticks: { color: colorMuted, precision: 0 },
            grid: { color: colorBorde },
          },
          y: {
            ticks: { color: colorTexto, font: { size: 11 } },
            grid: { display: false },
          },
        },
      },
    });
  }

  /**
   * RF-REP-02: Exporta exactamente el reporte visible en pantalla a CSV estándar RFC-4180
   * (separador ',' y punto decimal, compatible con Excel/Calc/Google Sheets sin partir columnas).
   */
  exportarExcelCSV(): void {
    const lista = this.filas();
    if (lista.length === 0) {
      this.toast.error('No hay datos en el rango seleccionado para exportar.');
      return;
    }

    const res = this.resumen();
    const fmtNum = (n: number): string => n.toFixed(2);

    const lineas: string[] = [
      'Fecha (AR),Entradas vendidas,Facturacion entradas ($),Facturacion candy ($),Total del dia ($)',
    ];

    for (const f of lista) {
      lineas.push(
        [
          this.formatearDia(f.fechaYMD),
          String(f.entradasVendidas),
          fmtNum(f.facturacionEntradas),
          fmtNum(f.facturacionCandy),
          fmtNum(f.facturacionTotal),
        ].join(',')
      );
    }

    lineas.push(
      [
        `"TOTAL (${lista.length} dias)"`,
        String(res.entradasVendidas),
        fmtNum(res.totalEntradas),
        fmtNum(res.totalCandy),
        fmtNum(res.totalFacturado),
      ].join(',')
    );

    const contenido = '\uFEFF' + lineas.join('\r\n');
    const blob = new Blob([contenido], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = `facturacion_citynema_${this.desdeYMD()}_a_${this.hastaYMD()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    this.toast.exito('Archivo CSV descargado.');
  }

  /**
   * RF-REP-02: Exporta el mismo reporte del rango seleccionado a PDF con jsPDF.
   */
  exportarPDF(): void {
    const lista = this.filas();
    if (lista.length === 0) {
      this.toast.error('No hay datos en el rango seleccionado para exportar.');
      return;
    }

    const res = this.resumen();
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const emitidoAR = formatearFechaHora(ahoraAR().date);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text('cityNema — Reporte de Facturación', 14, 18);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(
      `Período (AR): ${this.formatearDia(this.desdeYMD())} al ${this.formatearDia(this.hastaYMD())}`,
      14,
      25
    );
    doc.text(`Emitido: ${emitidoAR} hs`, 14, 30);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(
      `Total facturado: $${res.totalFacturado.toFixed(2)}  |  Entradas vendidas: ${res.entradasVendidas}`,
      14,
      38
    );

    let y = 48;
    const dibujarCabeceraTabla = (posY: number) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.text('Fecha (AR)', 14, posY);
      doc.text('Entradas', 62, posY, { align: 'right' });
      doc.text('Fact. Entradas', 105, posY, { align: 'right' });
      doc.text('Fact. Candy', 150, posY, { align: 'right' });
      doc.text('Total Día', 195, posY, { align: 'right' });
      doc.line(14, posY + 2, 196, posY + 2);
    };

    dibujarCabeceraTabla(y);
    y += 7;

    doc.setFont('helvetica', 'normal');
    for (const f of lista) {
      if (y > 272) {
        doc.addPage();
        y = 18;
        dibujarCabeceraTabla(y);
        y += 7;
        doc.setFont('helvetica', 'normal');
      }

      doc.text(this.formatearDia(f.fechaYMD), 14, y);
      doc.text(String(f.entradasVendidas), 62, y, { align: 'right' });
      doc.text(`$${f.facturacionEntradas.toFixed(2)}`, 105, y, { align: 'right' });
      doc.text(`$${f.facturacionCandy.toFixed(2)}`, 150, y, { align: 'right' });
      doc.text(`$${f.facturacionTotal.toFixed(2)}`, 195, y, { align: 'right' });
      y += 6;
    }

    if (y > 272) {
      doc.addPage();
      y = 18;
    }

    doc.line(14, y - 2, 196, y - 2);
    doc.setFont('helvetica', 'bold');
    doc.text(`TOTAL (${lista.length} días)`, 14, y + 3);
    doc.text(String(res.entradasVendidas), 62, y + 3, { align: 'right' });
    doc.text(`$${res.totalEntradas.toFixed(2)}`, 105, y + 3, { align: 'right' });
    doc.text(`$${res.totalCandy.toFixed(2)}`, 150, y + 3, { align: 'right' });
    doc.text(`$${res.totalFacturado.toFixed(2)}`, 195, y + 3, { align: 'right' });

    doc.save(`facturacion_citynema_${this.desdeYMD()}_a_${this.hastaYMD()}.pdf`);
    this.toast.exito('Archivo PDF descargado.');
  }

  cambiarPagina(nueva: number): void {
    if (nueva < 1 || nueva > this.totalPaginas()) return;
    this.pagina.set(nueva);
  }

  formatearDia(fechaYMD: string): string {
    return formatearFecha(fechaYMD);
  }

  ngOnDestroy(): void {
    if (this.chartPeliculas) this.chartPeliculas.destroy();
    if (this.chartCandy) this.chartCandy.destroy();
  } 
}