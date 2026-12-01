import { inject, Injectable, signal } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { ESTADOS_CANDY, ESTADOS_ENTRADA, ESTADOS_FUNCION, ESTADOS_ORDEN, MetodoPago, TIPOS_BUTACA, TIPOS_RECOMPENSA } from '../../core/models/constantes';
import { Butaca, Cupon, Funcion, Pelicula, TipoRecompensa } from '../../core/models/database.types';
import { ContextoCuponCalculo, ContextoUsuarioCalculo, ContextoValeCalculo, ItemCandyCalculo } from '../../core/models/precios.models';
import { CreditosService } from '../../core/services/creditos.service';
import { CuponesService } from '../../core/services/cupones.service';
import { PreciosService, redondearMoneda } from '../../core/services/precios.service';
import { SupabaseService } from '../../core/supabase.service';
import { traducirError } from '../../core/utils/errores';
import { edadEn } from '../../core/utils/fechas';
import { ReservasService } from './reserva.service';
import { ListaEsperaService } from '../../core/services/lista-espera.service';
import { CuentaService } from '../cuenta/cuenta.service';

export type CodigoErrorCompra = | 'BUTACA_OCUPADA' | 'HOLD_EXPIRADO' | 'TOTAL_MODIFICADO' | 'EDAD_INSUFICIENTE' | 'VALE_YA_USADO' | 'VALIDACION';

export type ResultadoConfirmarCompra = | { ok: true; data: { ordenId: string; numeroOrden: number; puntosGanados: number } } | { ok: false; error: string; codigo?: CodigoErrorCompra };

export interface ParamsConfirmarCompra {
  funcionId: string;
  peliculaId: string;
  butacas: ReadonlyArray<Butaca>;
  itemsCandy: ReadonlyArray<ItemCandyCalculo>;
  canjeId: string | null;
  cuponId: string | null;
  creditoSolicitado: number;
  metodoPago: MetodoPago;
  totalMostrado: number;
  requiereAdulto: boolean;
  invitado: {
    email: string;
    fechaNacimientoDeclarada: string | null;
  } | null;
}

@Injectable({
  providedIn: 'root',
})
export class ComprasService {
  private readonly auth = inject(AuthService);
  private readonly supabase = inject(SupabaseService);
  private readonly preciosService = inject(PreciosService);
  private readonly cuponesService = inject(CuponesService);
  private readonly creditosService = inject(CreditosService);
  private readonly reservasService = inject(ReservasService);
  private readonly cuentaService = inject(CuentaService);

    private readonly listaEsperaService = inject(ListaEsperaService);

  readonly confirmando = signal<boolean>(false);

  calcularSubtotal(precioBase: number, butacas: Butaca[]): number {
    return this.preciosService.calcularSubtotalButacas(precioBase, butacas);
  }

async confirmarCompra(params: ParamsConfirmarCompra): Promise<ResultadoConfirmarCompra> {
    if (this.confirmando()) {
      return { ok: false, error: 'Ya hay una confirmación de compra en curso.' };
    }

    this.confirmando.set(true);

    try {
      const perfil = this.auth.perfil();
      const userId = perfil?.id ?? null;
      const sessionId = this.reservasService.getSessionId();
      const ahora = new Date();
      const ahoraIso = ahora.toISOString();

      if (!userId && !params.invitado?.email?.trim()) {
        return { ok: false, error: 'Completá tu email para recibir las entradas.', codigo: 'VALIDACION' };
      }

      const butacaIds = params.butacas.map((b) => b.id);
      if (butacaIds.length === 0) {
        return { ok: false, error: 'No hay butacas seleccionadas.', codigo: 'VALIDACION' };
      }

      // 1. Revalidar reservas temporales vigentes
      const { data: holdsVigentes, error: errHold } = await this.supabase.client
        .from('reservas_butaca')
        .select('butaca_id')
        .eq('funcion_id', params.funcionId)
        .eq('session_id', sessionId)
        .in('butaca_id', butacaIds)
        .gt('expira_at', ahoraIso);

      if (errHold || (holdsVigentes?.length ?? 0) !== butacaIds.length) {
        return { ok: false, error: 'Tu tiempo de reserva venció. Volvé a seleccionar tus butacas.', codigo: 'HOLD_EXPIRADO' };
      }

      // 2. Verificar que ninguna butaca tenga ya una entrada 'valida' o 'usada'
      const { count: entradasExistentes, error: errCheckEntradas } = await this.supabase.client
        .from('entradas')
        .select('*', { count: 'exact', head: true })
        .eq('funcion_id', params.funcionId)
        .in('butaca_id', butacaIds)
        .in('estado', [ESTADOS_ENTRADA.VALIDA, ESTADOS_ENTRADA.USADA]);

      if (errCheckEntradas) return { ok: false, error: traducirError(errCheckEntradas) };
      if ((entradasExistentes ?? 0) > 0) {
        return { ok: false, error: 'Una o más butacas ya fueron tomadas. Volvé al mapa para elegir otras.', codigo: 'BUTACA_OCUPADA' };
      }

      // 3. Releer función, película y butacas desde la base
      const [resFuncion, resPelicula, resButacas] = await Promise.all([
        this.supabase.client
          .from('funciones')
          .select('*')
          .eq('id', params.funcionId)
          .eq('estado', ESTADOS_FUNCION.PROGRAMADA)
          .single(),
        this.supabase.client
          .from('peliculas')
          .select('*')
          .eq('id', params.peliculaId)
          .eq('activa', true)
          .single(),
        this.supabase.client
          .from('butacas')
          .select('*')
          .in('id', butacaIds)
          .eq('activa', true),
      ]);

      if (resFuncion.error || !resFuncion.data || resPelicula.error || !resPelicula.data) {
        return { ok: false, error: 'La función o película ya no se encuentra disponible.' };
      }

      if (resButacas.error || !resButacas.data || resButacas.data.length !== butacaIds.length) {
        return { ok: false, error: 'Algunas butacas seleccionadas ya no están habilitadas.', codigo: 'BUTACA_OCUPADA' };
      }

      const funcionReal = resFuncion.data as Funcion;
      const peliculaReal = resPelicula.data as Pelicula;
      const butacasReales = resButacas.data as Butaca[];

      // 3b. Verificar que las butacas libres no estén reservadas por turnos activos de lista de espera de otros usuarios
      const ahoraParaTurnos = new Date().toISOString();
      await this.supabase.client
        .from('lista_espera')
        .update({ estado: 'vencido' })
        .eq('funcion_id', params.funcionId)
        .eq('estado', 'notificado')
        .lt('expira_at', ahoraParaTurnos);

      const { data: turnosVigentes } = await this.supabase.client
        .from('lista_espera')
        .select('id, user_id')
        .eq('funcion_id', params.funcionId)
        .eq('estado', 'notificado')
        .gt('expira_at', ahoraParaTurnos);

      const turnosOtros = (turnosVigentes ?? []).filter((t) => t.user_id !== userId).length;
      if (turnosOtros > 0) {
        const [{ count: capActiva }, { count: vendidasCount }, { count: holdsOtros }] = await Promise.all([
          this.supabase.client
            .from('butacas')
            .select('id', { count: 'exact', head: true })
            .eq('sala_id', funcionReal.sala_id)
            .eq('activa', true),
          this.supabase.client
            .from('entradas')
            .select('id', { count: 'exact', head: true })
            .eq('funcion_id', params.funcionId)
            .in('estado', [ESTADOS_ENTRADA.VALIDA, ESTADOS_ENTRADA.USADA]),
          this.supabase.client
            .from('reservas_butaca')
            .select('id', { count: 'exact', head: true })
            .eq('funcion_id', params.funcionId)
            .neq('session_id', sessionId)
            .gt('expira_at', ahoraIso),
        ]);

        const libresTotales = Math.max(0, (capActiva ?? 0) - (vendidasCount ?? 0) - (holdsOtros ?? 0));
        if (libresTotales - butacaIds.length < turnosOtros) {
          return {
            ok: false,
            error: 'La butaca liberada está reservada temporalmente para el siguiente cliente en lista de espera.',
            codigo: 'BUTACA_OCUPADA',
          };
        }
      }

      // 4. Validar restricción de edad contra datos reales
      const edadMinima = peliculaReal.clasificacion === '18' ? 18 : peliculaReal.clasificacion === '13' ? 13 : 0;
      if (edadMinima > 0) {
        const fechaNac = perfil ? perfil.fecha_nacimiento : params.invitado?.fechaNacimientoDeclarada ?? null;
        if (!fechaNac || edadEn(fechaNac, ahora) < edadMinima) {
          return { ok: false, error: `Esta película requiere tener al menos ${edadMinima} años.`, codigo: 'EDAD_INSUFICIENTE' };
        }
      }

      // 5. Releer precios activos de productos y combos del candy bar
      const prodIds = params.itemsCandy.filter((i) => !i.esCombo && i.cantidad > 0).map((i) => i.id);
      const comboIds = params.itemsCandy.filter((i) => i.esCombo && i.cantidad > 0).map((i) => i.id);

      const [resProds, resCombos] = await Promise.all([
        prodIds.length > 0
          ? this.supabase.client.from('productos').select('id, nombre, precio, activo').in('id', prodIds).eq('activo', true)
          : Promise.resolve({ data: [], error: null }),
        comboIds.length > 0
          ? this.supabase.client.from('combos').select('id, nombre, precio, incluye_entradas, activo').in('id', comboIds).eq('activo', true)
          : Promise.resolve({ data: [], error: null }),
      ]);

      if (resProds.error || resCombos.error) {
        return { ok: false, error: 'No se pudieron verificar los precios del Candy Bar.' };
      }

      const mapaProds = new Map((resProds.data ?? []).map((p) => [String(p.id), p]));
      const mapaCombos = new Map((resCombos.data ?? []).map((c) => [String(c.id), c]));

      const itemsCandyReales: ItemCandyCalculo[] = [];
      for (const item of params.itemsCandy) {
        if (item.cantidad <= 0) continue;
        if (!item.esCombo) {
          const p = mapaProds.get(item.id);
          if (!p) return { ok: false, error: `El producto "${item.nombre}" ya no está activo.` };
          itemsCandyReales.push({
            id: String(p.id),
            nombre: String(p.nombre),
            cantidad: item.cantidad,
            precioUnitario: Number(p.precio),
            esCombo: false,
            incluyeEntradas: 0,
          });
        } else {
          const c = mapaCombos.get(item.id);
          if (!c) return { ok: false, error: `El combo "${item.nombre}" ya no está activo.` };
          itemsCandyReales.push({
            id: String(c.id),
            nombre: String(c.nombre),
            cantidad: item.cantidad,
            precioUnitario: Number(c.precio),
            esCombo: true,
            incluyeEntradas: Math.max(0, Number(c.incluye_entradas) || 0),
          });
        }
      }

      // 6. Reconstruir contexto de usuario, vale, cupón y crédito desde la BD
      let usuarioCalculo: ContextoUsuarioCalculo | null = null;
      let saldoCreditoReal = 0;
      let valeContextoReal: ContextoValeCalculo | null = null;

      if (perfil) {
        const [{ count: previas }, resSaldo] = await Promise.all([
          this.supabase.client.from('ordenes').select('*', { count: 'exact', head: true }).eq('user_id', perfil.id).eq('estado', ESTADOS_ORDEN.PAGADA),
          this.creditosService.obtenerSaldo(perfil.id),
        ]);

        usuarioCalculo = {
          userId: perfil.id,
          fechaNacimiento: perfil.fecha_nacimiento,
          tieneOrdenesPagadasPrevias: (previas ?? 0) > 0,
        };
        saldoCreditoReal = resSaldo.ok ? resSaldo.data : 0;

        if (params.canjeId) {
          const { data: canjeRow, error: errCanje } = await this.supabase.client
            .from('canjes')
            .select('id, user_id, orden_id, recompensa_id, recompensas ( id, tipo, descripcion, producto_id, productos ( nombre, activo ) )')
            .eq('id', params.canjeId)
            .eq('user_id', perfil.id)
            .maybeSingle();

          const row = canjeRow as any;
          if (errCanje || !row || row.orden_id !== null || !row.recompensas) {
            return { ok: false, error: 'Ese vale ya fue usado o no se encuentra disponible.', codigo: 'VALE_YA_USADO' };
          }

          if (row.recompensas.tipo === TIPOS_RECOMPENSA.PRODUCTO && row.recompensas.productos?.activo === false) {
            return { ok: false, error: 'El producto asociado al vale seleccionado ya no está activo.', codigo: 'VALIDACION' };
          }

          valeContextoReal = {
            canjeId: String(row.id),
            recompensaId: String(row.recompensa_id),
            descripcion: String(row.recompensas.descripcion ?? 'Recompensa canjeada'),
            tipo: row.recompensas.tipo as TipoRecompensa,
            productoId: row.recompensas.producto_id ? String(row.recompensas.producto_id) : null,
            productoNombre: row.recompensas.productos?.nombre ?? null,
          };
        }
      }

      let cuponContextoReal: ContextoCuponCalculo | null = null;
      if (params.cuponId) {
        const { data: cupData } = await this.supabase.client.from('cupones').select('*').eq('id', params.cuponId).maybeSingle();
        if (cupData) {
          const resCtx = await this.cuponesService.construirContexto(cupData as Cupon, userId);
          if (resCtx.ok) cuponContextoReal = resCtx.data;
        }
      }

      // 7. Recalcular el desglose completo con el motor único
      const desgloseReal = this.preciosService.calcularTotal({
        funcion: funcionReal,
        butacas: butacasReales,
        pelicula: peliculaReal,
        itemsCandy: itemsCandyReales,
        valeContexto: valeContextoReal,
        cuponContexto: cuponContextoReal,
        saldoCreditoDisponible: saldoCreditoReal,
        creditoSolicitado: params.creditoSolicitado,
        metodoPagoSeleccionado: params.metodoPago,
        usuario: usuarioCalculo,
        ahora,
      });

      if (desgloseReal.compraBloqueadaPorPreventa) {
        return { ok: false, error: desgloseReal.motivoBloqueoPreventa ?? 'La preventa aún no está habilitada.', codigo: 'VALIDACION' };
      }

      if (redondearMoneda(desgloseReal.totalAPagar) !== redondearMoneda(params.totalMostrado)) {
        return { ok: false, error: 'Los importes o promociones cambiaron. Revisá el resumen actualizado antes de pagar.', codigo: 'TOTAL_MODIFICADO' };
      }

      // 8. Secuencia de persistencia:
      //    8.1 orden pendiente -> 8.2 entradas -> 8.3 orden_productos -> 8.4 update condicional canjes -> 8.5 cupón -> 8.6 crédito -> 8.7 orden pagada -> 8.8 puntos -> 8.9 holds
      const itemsCandyFinales: ItemCandyCalculo[] = desgloseReal.itemCandyPorVale
        ? [...itemsCandyReales, desgloseReal.itemCandyPorVale]
        : itemsCandyReales;

      const tieneCandy = itemsCandyFinales.length > 0;
      const codigoCandy = tieneCandy ? crypto.randomUUID() : null;
      const candyEstado = tieneCandy ? ESTADOS_CANDY.PENDIENTE : null;

      const { data: ordenCreada, error: errOrden } = await this.supabase.client
        .from('ordenes')
        .insert({
          user_id: userId,
          email_invitado: userId ? null : params.invitado?.email.trim() ?? null,
          nombre_invitado: userId ? null : 'Invitado',
          subtotal: desgloseReal.subtotalGeneral,
          descuento_cupon: desgloseReal.descuentoCupon,
          credito_aplicado: desgloseReal.creditoAplicado,
          puntos_aplicados: 0,
          total: desgloseReal.totalAPagar,
          cupon_id: desgloseReal.cuponAplicado?.id ?? null,
          metodo_pago: desgloseReal.metodoPagoEfectivo,
          estado: ESTADOS_ORDEN.PENDIENTE,
          codigo_candy: codigoCandy,
          candy_estado: candyEstado,
        })
        .select('id, numero')
        .single();

      if (errOrden || !ordenCreada) {
        return { ok: false, error: errOrden ? traducirError(errOrden) : 'No se pudo iniciar la orden.' };
      }

      const ordenId = String(ordenCreada.id);
      const numeroOrden = Number(ordenCreada.numero);

      // Paso 8.2: Insertar entradas (la bonificada por vale lleva precioFinal = 0)
      const filasEntradas = desgloseReal.detalleButacas.map((det) => ({
        orden_id: ordenId,
        funcion_id: params.funcionId,
        butaca_id: det.butacaId,
        precio: det.precioFinal,
        tipo_butaca: det.tipo ?? TIPOS_BUTACA.ESTANDAR,
        es_preventa: det.esPreventa,
        requiere_adulto: params.requiereAdulto,
        codigo_qr: crypto.randomUUID(),
        estado: ESTADOS_ENTRADA.VALIDA,
      }));

      const { error: errEntradas } = await this.supabase.client.from('entradas').insert(filasEntradas);
      if (errEntradas) {
        await this.compensarOrdenFallida(ordenId);
        if (errEntradas.code === '23505') {
          return { ok: false, error: 'Esa butaca ya fue tomada por otro cliente.', codigo: 'BUTACA_OCUPADA' };
        }
        return { ok: false, error: traducirError(errEntradas) };
      }

      // Paso 8.3: Insertar productos / combos de candy bar (incluye producto canjeado a $0)
      if (tieneCandy) {
        const filasCandy = itemsCandyFinales.map((item) => ({
          orden_id: ordenId,
          producto_id: item.esCombo ? null : item.id,
          combo_id: item.esCombo ? item.id : null,
          cantidad: item.cantidad,
          precio_unitario: item.precioUnitario,
        }));

        const { error: errCandy } = await this.supabase.client.from('orden_productos').insert(filasCandy);
        if (errCandy) {
          await this.compensarOrdenFallida(ordenId);
          return { ok: false, error: `No se pudo registrar el pedido de Candy Bar: ${traducirError(errCandy)}` };
        }
      }

      // Paso 8.4: Marcar el vale usado con UPDATE condicional (orden_id IS NULL)
      if (userId && desgloseReal.valeAplicado) {
        const { data: canjesActualizados, error: errCanjeUpd } = await this.supabase.client
          .from('canjes')
          .update({ orden_id: ordenId })
          .eq('id', desgloseReal.valeAplicado.canjeId)
          .eq('user_id', userId)
          .is('orden_id', null)
          .select('id');

        if (errCanjeUpd || !canjesActualizados || canjesActualizados.length !== 1) {
          await this.compensarOrdenFallida(ordenId);
          return { ok: false, error: 'Ese vale ya fue usado.', codigo: 'VALE_YA_USADO' };
        }
      }

      // Paso 8.5: Registrar uso de cupón si aplicó
      if (desgloseReal.cuponAplicado) {
        const { error: errCuponUso } = await this.supabase.client.from('cupon_usos').insert({
          cupon_id: desgloseReal.cuponAplicado.id,
          user_id: userId,
          orden_id: ordenId,
        });

        if (errCuponUso) {
          await this.compensarOrdenFallida(ordenId);
          return { ok: false, error: `No se pudo registrar el uso del cupón: ${traducirError(errCuponUso)}` };
        }
      }

      // Paso 8.6: Descontar crédito en cuenta antes de marcar orden como pagada
      if (userId && desgloseReal.creditoAplicado > 0) {
        const { error: errCredito } = await this.supabase.client.from('creditos_movimientos').insert({
          user_id: userId,
          tipo: 'uso',
          monto: -Math.abs(desgloseReal.creditoAplicado),
          orden_id: ordenId,
          descripcion: `Crédito aplicado en orden #${numeroOrden}`,
        });

        if (errCredito) {
          await this.compensarOrdenFallida(ordenId);
          return { ok: false, error: `No se pudo aplicar el crédito en cuenta: ${traducirError(errCredito)}` };
        }
      }

      // Paso 8.7: Marcar orden como pagada
      const { error: errPagada } = await this.supabase.client
        .from('ordenes')
        .update({ estado: ESTADOS_ORDEN.PAGADA, pagada_at: new Date().toISOString() })
        .eq('id', ordenId);

      if (errPagada) {
        return {
          ok: false,
          error: `La orden #${numeroOrden} quedó pendiente de confirmación: ${traducirError(errPagada)}. Contactá soporte con ese número.`,
        };
      }

      // Paso 8.8: Acreditar puntos ganados sobre lo efectivamente pagado
      if (userId && desgloseReal.puntosGanados > 0) {
        await this.supabase.client.from('puntos_movimientos').insert({
          user_id: userId,
          tipo: 'acumulacion',
          puntos: desgloseReal.puntosGanados,
          orden_id: ordenId,
          descripcion: `Puntos ganados por orden #${numeroOrden}`,
        });
      }
      if (userId) {
        await this.cuentaService.refrescarSaldos();
      }

      // Paso 8.9: Liberar reservas temporales de butacas
      await this.supabase.client.from('reservas_butaca').delete().eq('funcion_id', params.funcionId).in('butaca_id', butacaIds);

      // Paso 8.10: Si el usuario estaba en lista de espera para esta función, marcar 'comprado'
      if (userId) {
        await this.listaEsperaService.marcarCompradoSiCorresponde(params.funcionId, userId);
      }

      return { ok: true, data: { ordenId, numeroOrden, puntosGanados: desgloseReal.puntosGanados } };
    } finally {
      this.confirmando.set(false);
    }
  }

  /** Revierte hijos y libera el vale si la orden queda fallida antes de marcarse pagada. */
  private async compensarOrdenFallida(ordenId: string): Promise<void> {
    await this.supabase.client.from('canjes').update({ orden_id: null }).eq('orden_id', ordenId);
    await this.supabase.client.from('cupon_usos').delete().eq('orden_id', ordenId);
    await this.supabase.client.from('orden_productos').delete().eq('orden_id', ordenId);
    await this.supabase.client.from('entradas').delete().eq('orden_id', ordenId);
    await this.supabase.client.from('ordenes').update({ estado: ESTADOS_ORDEN.EXPIRADA }).eq('id', ordenId);
  }

  /** Obtiene la orden completa con entradas, butacas, productos, combos y canje aplicado. */
  async getOrdenCompleta(ordenId: string) {
    const { data, error } = await this.supabase.client
      .from('ordenes')
      .select(`
        *,
        canjes (
          id,
          costo_puntos,
          recompensas ( descripcion, tipo )
        ),
        entradas (
          *,
          butacas ( fila, numero ),
          funciones ( inicio, pelicula_id, formato, idioma, salas(nombre), peliculas(titulo, clasificacion) )
        ),
        orden_productos (
          id,
          producto_id,
          combo_id,
          cantidad,
          precio_unitario,
          productos ( nombre ),
          combos ( nombre, incluye_entradas )
        )
      `)
      .eq('id', ordenId)
      .single();

    if (error) {
      throw new Error(`Error al recuperar la orden: ${error.message}`);
    }

    return data;
  } 
}