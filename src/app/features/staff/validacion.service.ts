import { Injectable, inject } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { ACCIONES_AUDITORIA, ESTADOS_CANDY, ESTADOS_ENTRADA, ESTADOS_FUNCION, ESTADOS_ORDEN, TIPOS_BUTACA, } from '../../core/models/constantes';
import { SupabaseService } from '../../core/supabase.service';
import { ahoraAR, fechaYMDAR, formatearFechaHora } from '../../core/utils/fechas';
import { traducirError } from '../../core/utils/errores';
import { DetalleEntradaStaff, EvaluacionCandyResult, EvaluacionEntradaResult, LineaCandyStaff } from '../../core/models/staff.models';

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

@Injectable({
  providedIn: 'root',
})
export class ValidacionService {
  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(AuthService);

  /**
   * Consulta una entrada por su codigo_qr y evalúa si puede ingresar.
   */
  async consultarEntradaPorCodigo(codigoRaw: string): Promise<Result<EvaluacionEntradaResult>> {
    const codigo = codigoRaw.trim();

    if (!codigo) {
      return { ok: false, error: 'Ingresá o escaneá un código QR.' };
    }

    if (codigo.length < 8) {
      return {
        ok: false,
        error: 'Ingresá al menos los 8 caracteres del código impreso en el ticket.',
      };
    }

    // 1. Buscar entrada
    const resultadoBusqueda = await this.buscarEntradaPorCodigo(codigo);

    if (!resultadoBusqueda.ok) {
      return resultadoBusqueda;
    }

    const data = resultadoBusqueda.data;
    if (!data) {
      return {
        ok: true,
        data: {
          estado: 'no_encontrada',
          motivo: 'Código inexistente. No corresponde a ninguna entrada registrada.',
          detalle: null,
        },
      };
    }

    // 2. Obtener información relacionada
    const row = data as any;
    const validadaPorNombre = await this.obtenerNombreValidador(row.validada_por);
    // 3. Construir detalle
    const detalle = this.construirDetalleEntrada(
      row,
      validadaPorNombre
    );

    // 4. Evaluar estado de entrada, orden y función
    const evaluacionEstado = this.evaluarEstadoEntrada(row, detalle, validadaPorNombre);

    if (evaluacionEstado) {
      return evaluacionEstado;
    }

    // 5. Evaluar fechas y horarios
    return this.evaluarVentanaTemporal(row, detalle);
  }


  /**
   * Busca una entrada mediante su código QR completo o un prefijo.
   * Devuelve null cuando no encuentra coincidencias.
   */
  private async buscarEntradaPorCodigo(codigo: string): Promise<Result<any | null>> {
    const esUuidCompleto = codigo.length >= 32;

    let query = this.supabase.client.from('entradas').select(`
    id,
    orden_id,
    funcion_id,
    butaca_id,
    tipo_butaca,
    es_preventa,
    requiere_adulto,
    codigo_qr,
    estado,
    validada_at,
    validada_por,
    butacas ( fila, numero ),
    ordenes ( id, numero, estado ),
    funciones (
      id,
      inicio,
      fin,
      estado,
      salas ( nombre ),
      peliculas ( titulo, clasificacion )
    )
  `);

    query = esUuidCompleto ? query.eq('codigo_qr', codigo) : query.ilike('codigo_qr', `${codigo}%`);

    const { data: rows, error } = await query.limit(2);

    if (error) {
      return { ok: false, error: traducirError(error) };
    }

    if (!rows || rows.length === 0) {
      return { ok: true, data: null };
    }

    if (rows.length > 1) {
      return {
        ok: false,
        error: 'Hay más de una entrada con ese prefijo. Ingresá más caracteres del código.',
      };
    }

    return { ok: true, data: rows[0] };
  }


  /**
   * Recupera el nombre del empleado que validó previamente la entrada.
   */
  private async obtenerNombreValidador(validadorId: string | null): Promise<string | null> {
    if (!validadorId) {
      return null;
    }

    const { data: validador } = await this.supabase.client
      .from('profiles')
      .select('nombre, apellido, email')
      .eq('id', validadorId)
      .maybeSingle();

    if (!validador) {
      return null;
    }

    const full = `${validador.nombre ?? ''} ${validador.apellido ?? ''}`.trim();

    return full || validador.email || String(validadorId);
  }


  /**
   * Transforma los datos de Supabase en el detalle utilizado por el personal.
   */
  private construirDetalleEntrada(row: any, validadaPorNombre: string | null): DetalleEntradaStaff {
    const funcion = row.funciones;
    const pelicula = funcion?.peliculas;
    const sala = funcion?.salas;
    const butaca = row.butacas;
    const orden = row.ordenes;

    const butacaNum = butaca ? `${butaca.fila}${butaca.numero}` : 'Sin asignar';

    const tipoStr = String(row.tipo_butaca ?? TIPOS_BUTACA.ESTANDAR).toUpperCase();

    return {
      entradaId: String(row.id),
      ordenId: String(row.orden_id),
      numeroOrden: orden?.numero ?? null,
      codigoQr: String(row.codigo_qr),
      peliculaTitulo: String(pelicula?.titulo ?? 'Película sin título'),
      clasificacion: String(pelicula?.clasificacion ?? 'atp'),
      salaNombre: String(sala?.nombre ?? 'Sala'),
      butacaEtiqueta: `${butacaNum} (${tipoStr})`,
      tipoButaca: String(row.tipo_butaca ?? TIPOS_BUTACA.ESTANDAR),
      funcionInicio: String(funcion?.inicio ?? ''),
      funcionFin: String(funcion?.fin ?? ''),
      funcionFechaHoraAR: funcion?.inicio ? formatearFechaHora(funcion.inicio) : '-',
      requiereAdulto: Boolean(row.requiere_adulto),
      esPreventa: Boolean(row.es_preventa),
      validadaAt: row.validada_at ?? null,
      validadaPorNombre,
    };
  }


  /**
   * Evalúa los estados de la entrada, la orden y la función.
   * Devuelve una evaluación cuando encuentra un estado que impide continuar.
   */
  private evaluarEstadoEntrada(
    row: any,
    detalle: DetalleEntradaStaff,
    validadaPorNombre: string | null
  ): Result<EvaluacionEntradaResult> | null {
    const funcion = row.funciones;
    const orden = row.ordenes;

    if (row.estado === ESTADOS_ENTRADA.USADA) {
      const cuando = row.validada_at ? formatearFechaHora(row.validada_at) : 'fecha desconocida';
      const quien = validadaPorNombre ? ` por ${validadaPorNombre}` : '';

      return {
        ok: true,
        data: {
          estado: 'ya_usada',
          motivo: `Entrada YA USADA (${cuando}${quien}).`,
          detalle,
        },
      };
    }

    // Priorizar el motivo específico si la función fue cancelada por administración
    if (funcion?.estado === ESTADOS_FUNCION.CANCELADA) {
      return {
        ok: true,
        data: {
          estado: 'funcion_cancelada',
          motivo: 'La función fue CANCELADA por administración. No habilitada para ingresar.',
          detalle,
        },
      };
    }

    if (row.estado === ESTADOS_ENTRADA.CANCELADA) {
      return {
        ok: true,
        data: {
          estado: 'entrada_cancelada',
          motivo: 'Entrada CANCELADA. No habilitada para ingresar.',
          detalle,
        },
      };
    }

    if (
      orden?.estado === ESTADOS_ORDEN.CANCELADA ||
      orden?.estado !== ESTADOS_ORDEN.PAGADA
    ) {
      return {
        ok: true,
        data: {
          estado: 'orden_cancelada',
          motivo: `La orden #${orden?.numero ?? ''} está en estado "${orden?.estado ?? 'no pagada'}".`,
          detalle,
        },
      };
    }

    return null;
  }


  /**
   * Evalúa si la entrada corresponde al día actual y si está dentro
   * de la ventana horaria permitida para ingresar.
   */
  private evaluarVentanaTemporal(row: any, detalle: DetalleEntradaStaff): Result<EvaluacionEntradaResult> {
    const funcion = row.funciones;

    const hoyAR = ahoraAR().fechaISO;
    const fechaFuncionAR = funcion?.inicio ? fechaYMDAR(funcion.inicio) : hoyAR;

    const ahora = new Date();

    const inicioDate = funcion?.inicio ? new Date(funcion.inicio) : ahora;

    const finDate = funcion?.fin ? new Date(funcion.fin) : ahora;

    // 1. Función ya finalizada o de un día anterior
    if (finDate < ahora || fechaFuncionAR < hoyAR) {
      return {
        ok: true,
        data: {
          estado: 'funcion_cancelada',
          motivo: `Entrada vencida. La función fue el ${detalle.funcionFechaHoraAR} y ya finalizó.`,
          detalle,
        },
      };
    }

    // 2. Función de un día posterior
    if (fechaFuncionAR > hoyAR) {
      return {
        ok: true,
        data: {
          estado: 'funcion_cancelada',
          motivo: `Entrada no válida para hoy. Corresponde al ${detalle.funcionFechaHoraAR}.`,
          detalle,
        },
      };
    }

    const minutosParaInicio = Math.round((inicioDate.getTime() - ahora.getTime()) / 60000);
    const horaInicioStr = detalle.funcionFechaHoraAR.split(' ')[1] ?? '';

    // 3. Falta más de una hora
    if (minutosParaInicio > 60) {
      return {
        ok: true,
        data: {
          estado: 'funcion_cancelada',
          motivo: `Todavía es muy temprano. La función es hoy a las ${horaInicioStr} (el ingreso se habilita 1 hora antes).`,
          detalle,
        },
      };
    }
    // 4. Entre 31 y 60 minutos antes
    if (minutosParaInicio > 30) {
      return {
        ok: true,
        data: {
          estado: 'requiere_confirmacion_fecha',
          motivo: 'Ingreso anticipado.',
          advertenciaFecha: `La función es hoy a las ${horaInicioStr} (faltan ${minutosParaInicio} min). ¿Confirmás el ingreso anticipado?`,
          detalle,
        },
      };
    }
    // 5. Dentro de los 30 minutos previos o función en curso
    return {
      ok: true,
      data: {
        estado: 'lista_para_validar',
        motivo: 'Entrada válida. Lista para confirmar ingreso.',
        detalle,
      },
    };
  }

  /**
   * Marca la entrada como 'usada' mediante UPDATE condicional (a prueba de doble escaneo)
   * y registra la acción en audit_log.
   */
  async confirmarValidacionEntrada(detalle: DetalleEntradaStaff): Promise<Result<DetalleEntradaStaff>> {
    const perfil = this.auth.perfil();
    if (!perfil) {
      return { ok: false, error: 'Tenés que iniciar sesión como empleado o administrador.' };
    }

    const ahoraIso = new Date().toISOString();

    // Update condicional: solo actualiza si sigue en estado 'valida'
    const { data: actualizada, error } = await this.supabase.client
      .from('entradas')
      .update({
        estado: ESTADOS_ENTRADA.USADA,
        validada_at: ahoraIso,
        validada_por: perfil.id,
      })
      .eq('id', detalle.entradaId)
      .eq('estado', ESTADOS_ENTRADA.VALIDA)
      .select('id, validada_at, validada_por');

    if (error) {
      return { ok: false, error: traducirError(error) };
    }

    if (!actualizada || actualizada.length === 0) {
      return {
        ok: false,
        error: 'Otro empleado validó esta entrada instantes antes. No se puede volver a usar.',
      };
    }

    // Registrar en audit_log (si falla, no revierte la validación ya confirmada)
    await this.supabase.client.from('audit_log').insert({
      actor_id: perfil.id,
      actor_rol: perfil.rol,
      accion: ACCIONES_AUDITORIA.VALIDAR_ENTRADA,
      entidad: 'entradas',
      entidad_id: detalle.entradaId,
      datos_antes: { estado: ESTADOS_ENTRADA.VALIDA },
      datos_despues: {
        estado: ESTADOS_ENTRADA.USADA,
        codigo_qr: detalle.codigoQr,
        validada_at: ahoraIso,
        validada_por: perfil.id,
      },
    });

    const nombreEmpleado = `${perfil.nombre ?? ''} ${perfil.apellido ?? ''}`.trim() || perfil.email;

    return {
      ok: true,
      data: {
        ...detalle,
        validadaAt: ahoraIso,
        validadaPorNombre: nombreEmpleado,
      },
    };
  }

  /**
   * Busca el pedido de Candy Bar aceptando tanto ordenes.codigo_candy como
   * cualquier entradas.codigo_qr perteneciente a la orden.
   */
  async consultarOrdenCandyPorCodigo(codigoRaw: string): Promise<Result<EvaluacionCandyResult>> {
    const codigo = codigoRaw.trim();
    if (!codigo) {
      return { ok: false, error: 'Ingresá o escaneá un código.' };
    }

    if (codigo.length < 8) {
      return {
        ok: false,
        error: 'Ingresá al menos los 8 caracteres del código de retiro o del ticket.',
      };
    }

    const esUuidCompleto = codigo.length >= 32;
    let ordenId: string | null = null;
    let origenCodigo: 'codigo_candy' | 'codigo_qr_entrada' | null = null;

    // 1. Buscar primero coincidencia en ordenes.codigo_candy (completo o prefijo de 8 chars)
    let queryCandy = this.supabase.client.from('ordenes').select('id');
    queryCandy = esUuidCompleto ? queryCandy.eq('codigo_candy', codigo) : queryCandy.ilike('codigo_candy', `${codigo}%`);

    const { data: ordenesCandy, error: errCandy } = await queryCandy.limit(2);

    if (errCandy) {
      return { ok: false, error: traducirError(errCandy) };
    }

    if (ordenesCandy && ordenesCandy.length > 1) {
      return {
        ok: false,
        error: 'Hay más de una orden con ese prefijo. Ingresá más caracteres del código.',
      };
    }

    if (ordenesCandy && ordenesCandy.length === 1) {
      ordenId = String(ordenesCandy[0].id);
      origenCodigo = 'codigo_candy';
    } else {
      const codigoNormalizado = codigo.toUpperCase();

      // 2. Si no coincide, buscar en entradas.codigo_qr filtrado por codigo_qr ANTES del limit
      const queryEntrada = this.supabase.client
        .from('entradas')
        .select('orden_id')
        .eq('codigo_qr', codigoNormalizado);

      const { data: entradasQr, error: errEntrada } = await queryEntrada.limit(2);

      if (errEntrada) {
        return { ok: false, error: traducirError(errEntrada) };
      }

      if (entradasQr && entradasQr.length > 1) {
        return {
          ok: false,
          error: 'Hay más de una entrada con ese prefijo. Ingresá más caracteres del código.',
        };
      }

      if (entradasQr && entradasQr.length === 1) {
        ordenId = String(entradasQr[0].orden_id);
        origenCodigo = 'codigo_qr_entrada';
      }
    }

    if (!ordenId) {
      return {
        ok: true,
        data: {
          estado: 'no_encontrada',
          motivo: 'Código inexistente. No corresponde a ninguna orden ni entrada.',
          ordenId: null,
          numeroOrden: null,
          codigoCandy: null,
          codigoEscaneado: codigo,
          origenCodigo: null,
          entregadoAt: null,
          entregadoPorNombre: null,
          items: [],
        },
      };
    }

    const { data: ordenData, error: errOrden } = await this.supabase.client
      .from('ordenes')
      .select(`
        id,
        numero,
        estado,
        codigo_candy,
        candy_estado,
        candy_entregado_at,
        candy_entregado_por,
        orden_productos (
          cantidad,
          productos ( nombre ),
          combos ( nombre )
        )
      `)
      .eq('id', ordenId)
      .single();

    if (errOrden || !ordenData) {
      return { ok: false, error: 'No se pudo recuperar el detalle de la orden.' };
    }

    const row = ordenData as any;
    const items: LineaCandyStaff[] = (row.orden_productos ?? []).map((op: any) => ({
      cantidad: Number(op.cantidad) || 1,
      nombre: op.combos?.nombre ? `${op.combos.nombre} (Combo)` : op.productos?.nombre ?? 'Producto Candy Bar',
      esCombo: Boolean(op.combos?.nombre),
    }));

    let entregadoPorNombre: string | null = null;
    if (row.candy_entregado_por) {
      const { data: emp } = await this.supabase.client
        .from('profiles')
        .select('nombre, apellido, email')
        .eq('id', row.candy_entregado_por)
        .maybeSingle();
      if (emp) {
        entregadoPorNombre =
          `${emp.nombre ?? ''} ${emp.apellido ?? ''}`.trim() || emp.email || null;
      }
    }

    if (row.estado === ESTADOS_ORDEN.CANCELADA || row.estado !== ESTADOS_ORDEN.PAGADA) {
      return {
        ok: true,
        data: {
          estado: 'orden_cancelada',
          motivo: `La orden #${row.numero} está en estado "${row.estado}". No se puede entregar candy.`,
          ordenId,
          numeroOrden: Number(row.numero),
          codigoCandy: row.codigo_candy ?? null,
          codigoEscaneado: codigo,
          origenCodigo,
          entregadoAt: null,
          entregadoPorNombre: null,
          items,
        },
      };
    }

    if (items.length === 0 || !row.codigo_candy) {
      return {
        ok: true,
        data: {
          estado: 'sin_candy',
          motivo: `La orden #${row.numero} no incluye productos ni combos de Candy Bar.`,
          ordenId,
          numeroOrden: Number(row.numero),
          codigoCandy: null,
          codigoEscaneado: codigo,
          origenCodigo,
          entregadoAt: null,
          entregadoPorNombre: null,
          items: [],
        },
      };
    }

    if (row.candy_estado === ESTADOS_CANDY.ENTREGADO) {
      const cuando = row.candy_entregado_at ? formatearFechaHora(row.candy_entregado_at) : 'fecha desconocida';
      const quien = entregadoPorNombre ? ` por ${entregadoPorNombre}` : '';
      return {
        ok: true,
        data: {
          estado: 'ya_entregado',
          motivo: `Pedido de Candy YA ENTREGADO (${cuando}${quien}).`,
          ordenId,
          numeroOrden: Number(row.numero),
          codigoCandy: row.codigo_candy,
          codigoEscaneado: codigo,
          origenCodigo,
          entregadoAt: row.candy_entregado_at ?? null,
          entregadoPorNombre,
          items,
        },
      };
    }

    return {
      ok: true,
      data: {
        estado: 'listo_para_entregar',
        motivo: `Orden #${row.numero} lista para entregar en barra.`,
        ordenId,
        numeroOrden: Number(row.numero),
        codigoCandy: row.codigo_candy,
        codigoEscaneado: codigo,
        origenCodigo,
        entregadoAt: null,
        entregadoPorNombre: null,
        items,
      },
    };
  }

  /**
   * Marca el candy de la orden como 'entregado' con UPDATE condicional y registra en audit_log.
   */
  async confirmarEntregaCandy(evalCandy: EvaluacionCandyResult): Promise<Result<EvaluacionCandyResult>> {
    const perfil = this.auth.perfil();
    if (!perfil || !evalCandy.ordenId) {
      return { ok: false, error: 'Sesión inválida para registrar la entrega.' };
    }

    const ahoraIso = new Date().toISOString();

    const { data: actualizada, error } = await this.supabase.client
      .from('ordenes')
      .update({
        candy_estado: ESTADOS_CANDY.ENTREGADO,
        candy_entregado_at: ahoraIso,
        candy_entregado_por: perfil.id,
      })
      .eq('id', evalCandy.ordenId)
      .eq('candy_estado', ESTADOS_CANDY.PENDIENTE)
      .select('id, candy_entregado_at, candy_entregado_por');

    if (error) {
      return { ok: false, error: traducirError(error) };
    }

    if (!actualizada || actualizada.length === 0) {
      return {
        ok: false,
        error: 'Otro empleado ya registró la entrega de este pedido instantes antes.',
      };
    }

    // Registrar en audit_log (si falla, no revierte la entrega ya confirmada)
    await this.supabase.client.from('audit_log').insert({
      actor_id: perfil.id,
      actor_rol: perfil.rol,
      accion: ACCIONES_AUDITORIA.ENTREGAR_CANDY,
      entidad: 'ordenes',
      entidad_id: evalCandy.ordenId,
      datos_antes: { candy_estado: ESTADOS_CANDY.PENDIENTE },
      datos_despues: {
        candy_estado: ESTADOS_CANDY.ENTREGADO,
        codigo_escaneado: evalCandy.codigoEscaneado,
        origen_codigo: evalCandy.origenCodigo,
        candy_entregado_at: ahoraIso,
        candy_entregado_por: perfil.id,
      },
    });

    const nombreEmpleado = `${perfil.nombre ?? ''} ${perfil.apellido ?? ''}`.trim() || perfil.email;

    return {
      ok: true,
      data: {
        ...evalCandy,
        estado: 'ya_entregado',
        motivo: `Pedido de Candy ENTREGADO correctamente (Orden #${evalCandy.numeroOrden}).`,
        entregadoAt: ahoraIso,
        entregadoPorNombre: nombreEmpleado,
      },
    };
  }
}