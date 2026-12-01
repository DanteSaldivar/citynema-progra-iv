


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";






CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";






CREATE OR REPLACE FUNCTION "public"."cancelar_funcion"("p_funcion_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_funcion record;
  v_orden record;
  v_monto_cred numeric;
  v_pts_rev integer;
  v_ordenes_afectadas integer := 0;
  v_usuarios_acreditados integer := 0;
  v_monto_total numeric := 0;
  v_ordenes_manuales integer := 0;
BEGIN
  -- a. Validar que el invocador autenticado tenga rol 'admin' en app_metadata del JWT
  IF v_admin_id IS NULL OR coalesce(auth.jwt()->'app_metadata'->>'rol', '') <> 'admin' THEN
    RAISE EXCEPTION 'Acceso denegado: solo un administrador puede cancelar funciones';
  END IF;

  -- b. Bloquear la función, verificar existencia, estado y ausencia de entradas ya usadas
  SELECT * INTO v_funcion FROM public.funciones WHERE id = p_funcion_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La función indicada no existe';
  END IF;
  IF v_funcion.estado = 'cancelada' THEN
    RAISE EXCEPTION 'La función ya se encuentra cancelada';
  END IF;
  IF EXISTS (SELECT 1 FROM public.entradas WHERE funcion_id = p_funcion_id AND estado = 'usada') THEN
    RAISE EXCEPTION 'No se puede cancelar: la función ya comenzó (tiene entradas validadas)';
  END IF;

  -- c. Procesar cada orden pagada con entradas válidas en la función
  FOR v_orden IN
    SELECT DISTINCT o.*
      FROM public.ordenes o
      JOIN public.entradas e ON e.orden_id = o.id
     WHERE e.funcion_id = p_funcion_id
       AND e.estado = 'valida'
       AND o.estado = 'pagada'
     FOR UPDATE OF o
  LOOP
    v_ordenes_afectadas := v_ordenes_afectadas + 1;
    IF v_orden.user_id IS NOT NULL THEN
      -- Acreditar total pagado + crédito previamente aplicado (incluye candy de la orden)
      v_monto_cred := coalesce(v_orden.total, 0) + coalesce(v_orden.credito_aplicado, 0);
      IF v_monto_cred > 0 THEN
        INSERT INTO public.creditos_movimientos (user_id, orden_id, tipo, monto, descripcion)
        VALUES (v_orden.user_id, v_orden.id, 'acreditacion', v_monto_cred, 'Crédito por cancelación de función');
      END IF;
      -- Revertir puntos ganados en esa orden con movimiento ajuste negativo
      SELECT coalesce(sum(puntos), 0) INTO v_pts_rev
        FROM public.puntos_movimientos
       WHERE orden_id = v_orden.id AND user_id = v_orden.user_id;
      IF v_pts_rev > 0 THEN
        INSERT INTO public.puntos_movimientos (user_id, orden_id, tipo, puntos, descripcion)
        VALUES (v_orden.user_id, v_orden.id, 'ajuste', -v_pts_rev, 'Reversión de puntos por cancelación de función');
      END IF;
      -- Liberar el vale de canje aplicado en esa orden (si hubo)
      UPDATE public.canjes SET orden_id = NULL WHERE orden_id = v_orden.id;
      -- Registrar cancelación y notificar al usuario afectado
      INSERT INTO public.cancelaciones (orden_id, user_id, monto_acreditado, motivo)
      VALUES (v_orden.id, v_orden.user_id, v_monto_cred, 'Cancelación de función por administración');
      INSERT INTO public.notificaciones (user_id, tipo, mensaje, datos)
      VALUES (
        v_orden.user_id,
        'funcion_cancelada',
        'Una función de tu compra fue cancelada y acreditamos el importe en tu cuenta.',
        jsonb_build_object('funcion_id', p_funcion_id, 'pelicula_id', v_funcion.pelicula_id, 'orden_id', v_orden.id)
      );
      v_usuarios_acreditados := v_usuarios_acreditados + 1;
      v_monto_total := v_monto_total + v_monto_cred;
    ELSE
      -- Compra anónima: marcar para reembolso manual en boletería sin acreditar ni notificar
      UPDATE public.ordenes SET reembolso_manual = true WHERE id = v_orden.id;
      v_ordenes_manuales := v_ordenes_manuales + 1;
    END IF;
    -- Marcar entradas y orden como canceladas
    UPDATE public.entradas SET estado = 'cancelada' WHERE orden_id = v_orden.id AND estado = 'valida';
    UPDATE public.ordenes SET estado = 'cancelada', cancelada_at = now() WHERE id = v_orden.id;
  END LOOP;

  -- d. Marcar función cancelada, limpiar holds de butacas y cancelar lista de espera activa
  UPDATE public.funciones SET estado = 'cancelada' WHERE id = p_funcion_id;
  DELETE FROM public.reservas_butaca WHERE funcion_id = p_funcion_id;
  UPDATE public.lista_espera
     SET estado = 'cancelado'
   WHERE funcion_id = p_funcion_id
     AND estado IN ('esperando', 'notificado');

  -- e. Registrar la acción administrativa en audit_log
  INSERT INTO public.audit_log (actor_id, actor_rol, accion, entidad, entidad_id, datos_antes, datos_despues)
  VALUES (
    v_admin_id,
    'admin',
    'cancelar_funcion',
    'funciones',
    p_funcion_id::text,
    jsonb_build_object('estado', v_funcion.estado, 'pelicula_id', v_funcion.pelicula_id, 'inicio', v_funcion.inicio),
    jsonb_build_object(
      'estado', 'cancelada',
      'ordenes_afectadas', v_ordenes_afectadas,
      'usuarios_acreditados', v_usuarios_acreditados,
      'monto_total_acreditado', v_monto_total,
      'ordenes_manuales', v_ordenes_manuales
    )
  );

  -- f. Devolver resumen de impacto de la cancelación
  RETURN jsonb_build_object(
    'ordenes_afectadas', v_ordenes_afectadas,
    'usuarios_acreditados', v_usuarios_acreditados,
    'monto_total_acreditado', v_monto_total,
    'ordenes_manuales', v_ordenes_manuales
  );
END;
$$;


ALTER FUNCTION "public"."cancelar_funcion"("p_funcion_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancelar_orden"("p_orden_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    AS $$
declare
  v_uid uuid := auth.uid();
  v_orden record;
  v_horas_lim numeric;
  v_primer_inicio timestamptz;
  v_monto_cred numeric;
  v_pts_rev integer;
begin
  -- a. Verificar usuario autenticado y pertenencia/estado de la orden
  if v_uid is null then raise exception 'Debe iniciar sesión para cancelar una orden'; end if;
  select * into v_orden from public.ordenes where id = p_orden_id and user_id = v_uid for update;
  if not found or v_orden.estado <> 'pagada' then raise exception 'Orden inexistente, ajena o no pagada'; end if;

  -- b. Verificar que ninguna entrada fue usada ni el candy fue entregado
  if v_orden.candy_estado = 'entregado' or exists (select 1 from public.entradas where orden_id = p_orden_id and estado = 'usada') then
    raise exception 'No se puede cancelar: entrada ya utilizada o candy entregado';
  end if;

  -- c. Validar ventana horaria contra configuracion.horas_limite_cancelacion
  select coalesce((valor::text)::numeric, 2) into v_horas_lim from public.configuracion where clave = 'horas_limite_cancelacion';
  select min(f.inicio) into v_primer_inicio from public.entradas e join public.funciones f on f.id = e.funcion_id where e.orden_id = p_orden_id;
  if v_primer_inicio is not null and v_primer_inicio <= now() + make_interval(hours => v_horas_lim::int) then
    raise exception 'Fuera de plazo: faltan menos de % horas para la función', v_horas_lim;
  end if;

  -- d. Marcar entradas y orden como canceladas
  update public.entradas set estado = 'cancelada' where orden_id = p_orden_id and estado = 'valida';
  update public.ordenes set estado = 'cancelada', cancelada_at = now() where id = p_orden_id;

  -- e. Acreditar total pagado más crédito previo aplicado
  v_monto_cred := coalesce(v_orden.total, 0) + coalesce(v_orden.credito_aplicado, 0);
  if v_monto_cred > 0 then
    insert into public.creditos_movimientos (user_id, orden_id, tipo, monto, descripcion)
    values (v_uid, p_orden_id, 'acreditacion', v_monto_cred, 'Crédito por cancelación de orden');
  end if;

  -- f. Revertir puntos ganados en esa orden mediante movimiento ajuste negativo
  select coalesce(sum(puntos), 0) into v_pts_rev from public.puntos_movimientos where orden_id = p_orden_id and user_id = v_uid;
  if v_pts_rev > 0 then
    insert into public.puntos_movimientos (user_id, orden_id, tipo, puntos, descripcion)
    values (v_uid, p_orden_id, 'ajuste', -v_pts_rev, 'Reversión de puntos por cancelación de orden');
  end if;

  -- g y h. Registrar cancelación y notificar al usuario
  insert into public.cancelaciones (orden_id, user_id, monto_acreditado) values (p_orden_id, v_uid, v_monto_cred);
  insert into public.notificaciones (user_id, tipo, mensaje, datos)
  values (v_uid, 'orden_cancelada', 'Tu orden fue cancelada y se acreditó el saldo en tu cuenta.', jsonb_build_object('orden_id', p_orden_id, 'monto_acreditado', v_monto_cred));

  return jsonb_build_object('orden_id', p_orden_id, 'monto_acreditado', v_monto_cred, 'puntos_revertidos', v_pts_rev);
end;
$$;


ALTER FUNCTION "public"."cancelar_orden"("p_orden_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."canjear_puntos"("p_recompensa_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    AS $$
declare
  v_uid uuid := auth.uid();
  v_costo integer;
  v_saldo integer;
  v_canje_id uuid;
begin
  -- a. Verificar sesión y existencia de recompensa activa
  if v_uid is null then raise exception 'Debe iniciar sesión para canjear puntos'; end if;
  select costo_puntos into v_costo from public.recompensas where id = p_recompensa_id and activa = true;
  if not found then raise exception 'Recompensa inexistente o inactiva'; end if;

  -- b. Calcular saldo actual de puntos del usuario y validar suficiencia
  select coalesce(sum(puntos), 0) into v_saldo from public.puntos_movimientos where user_id = v_uid;
  if v_saldo < v_costo then raise exception 'Saldo de puntos insuficiente (% disponibles, % requeridos)', v_saldo, v_costo; end if;

  -- c. Descontar puntos con movimiento negativo tipo canje
  insert into public.puntos_movimientos (user_id, tipo, puntos, descripcion)
  values (v_uid, 'canje', -v_costo, 'Canje de recompensa');

  -- d. Registrar vale en canjes con orden_id NULL para usar en checkout
  insert into public.canjes (user_id, recompensa_id, costo_puntos, orden_id)
  values (v_uid, p_recompensa_id, v_costo, null)
  returning id into v_canje_id;

  return jsonb_build_object('canje_id', v_canje_id, 'saldo_restante', v_saldo - v_costo);
end;
$$;


ALTER FUNCTION "public"."canjear_puntos"("p_recompensa_id" "uuid") OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."alertas_estreno" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "pelicula_id" "uuid" NOT NULL,
    "notificada" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."alertas_estreno" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."audit_log" (
    "id" bigint NOT NULL,
    "actor_id" "uuid",
    "actor_rol" "text",
    "accion" "text" NOT NULL,
    "entidad" "text" NOT NULL,
    "entidad_id" "text",
    "datos_antes" "jsonb",
    "datos_despues" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."audit_log" OWNER TO "postgres";


COMMENT ON TABLE "public"."audit_log" IS 'Antes esto se llenaba solo con triggers. Ahora cada acción administrativa
   sensible (crear/editar función, cambiar un precio, validar un QR) hace
   DOS inserts desde Angular en la misma operación: uno en la tabla de
   negocio y uno acá. Es más código repetido que un trigger, pero es
   explícito y fácil de señalar en la defensa: "esta línea es la que
   registra la auditoría".';



ALTER TABLE "public"."audit_log" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."audit_log_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."butacas" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "sala_id" "uuid" NOT NULL,
    "fila" character(1) NOT NULL,
    "columna" "text" NOT NULL,
    "numero" smallint NOT NULL,
    "tipo" "text" NOT NULL,
    "activa" boolean DEFAULT true NOT NULL,
    CONSTRAINT "butacas_columna_check" CHECK (("columna" = ANY (ARRAY['izquierda'::"text", 'centro'::"text", 'derecha'::"text"]))),
    CONSTRAINT "butacas_fila_check" CHECK ((("fila" >= 'A'::"bpchar") AND ("fila" <= 'T'::"bpchar"))),
    CONSTRAINT "butacas_numero_check" CHECK (("numero" > 0)),
    CONSTRAINT "butacas_tipo_check" CHECK (("tipo" = ANY (ARRAY['estandar'::"text", 'accesible'::"text", 'vip'::"text"])))
);


ALTER TABLE "public"."butacas" OWNER TO "postgres";


COMMENT ON TABLE "public"."butacas" IS 'Pendiente en Angular: un script de siembra (seed) en TypeScript que, al
   crear una sala nueva, genere sus 532 butacas con un for anidado (20 filas
   x 3 columnas) aplicando RN-01/02/03. No hay función de base de datos que
   lo haga: es un script que se corre una vez por sala, o un botón de admin
   que hace varios inserts seguidos desde el service de Angular.';



CREATE TABLE IF NOT EXISTS "public"."cancelaciones" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "orden_id" "uuid" NOT NULL,
    "user_id" "uuid",
    "monto_acreditado" numeric(10,2) NOT NULL,
    "motivo" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "cancelaciones_monto_acreditado_check" CHECK (("monto_acreditado" >= (0)::numeric))
);


ALTER TABLE "public"."cancelaciones" OWNER TO "postgres";


COMMENT ON TABLE "public"."cancelaciones" IS 'RN-15 (cancelable hasta 2 h antes) se valida en Angular: antes de permitir
   cancelar, el service compara now() contra el inicio de la función de esa
   orden. Al cancelar: (1) marcar las entradas de esa orden con estado =
   "cancelada", (2) insertar un movimiento en creditos_movimientos, (3)
   insertar la fila acá, (4) revertir los puntos ganados por esa orden con
   un movimiento de tipo "ajuste" en puntos_movimientos. Los cuatro pasos los
   hace el service de Angular en secuencia (no hay transacción SQL explícita
   agrupándolos — riesgo aceptado y documentado para el alcance del TP).';



CREATE TABLE IF NOT EXISTS "public"."canjes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "recompensa_id" "uuid" NOT NULL,
    "costo_puntos" integer NOT NULL,
    "orden_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."canjes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."categorias_producto" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "nombre" "text" NOT NULL,
    "orden" smallint DEFAULT 0 NOT NULL,
    "activa" boolean DEFAULT true NOT NULL
);


ALTER TABLE "public"."categorias_producto" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."combo_items" (
    "combo_id" "uuid" NOT NULL,
    "producto_id" "uuid" NOT NULL,
    "cantidad" smallint DEFAULT 1 NOT NULL,
    CONSTRAINT "combo_items_cantidad_check" CHECK (("cantidad" > 0))
);


ALTER TABLE "public"."combo_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."combos" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "nombre" "text" NOT NULL,
    "descripcion" "text",
    "imagen_url" "text",
    "precio" numeric(10,2) NOT NULL,
    "incluye_entradas" smallint DEFAULT 0 NOT NULL,
    "destacado" boolean DEFAULT true NOT NULL,
    "activo" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "combos_incluye_entradas_check" CHECK (("incluye_entradas" >= 0)),
    CONSTRAINT "combos_precio_check" CHECK (("precio" >= (0)::numeric))
);


ALTER TABLE "public"."combos" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."configuracion" (
    "clave" "text" NOT NULL,
    "valor" "jsonb" NOT NULL,
    "descripcion" "text",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_by" "uuid"
);


ALTER TABLE "public"."configuracion" OWNER TO "postgres";


COMMENT ON TABLE "public"."configuracion" IS 'Angular lee estos valores al arrancar (o los cachea) en vez de tener
   constantes fijas en el código, para que el admin los pueda cambiar sin
   redeploy. Es sólo una tabla clave-valor, se lee con un select normal.';



CREATE TABLE IF NOT EXISTS "public"."creditos_movimientos" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "tipo" "text" NOT NULL,
    "monto" numeric(10,2) NOT NULL,
    "orden_id" "uuid",
    "descripcion" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "creditos_movimientos_monto_check" CHECK (("monto" <> (0)::numeric)),
    CONSTRAINT "creditos_movimientos_tipo_check" CHECK (("tipo" = ANY (ARRAY['acreditacion'::"text", 'uso'::"text", 'ajuste'::"text"])))
);


ALTER TABLE "public"."creditos_movimientos" OWNER TO "postgres";


COMMENT ON TABLE "public"."creditos_movimientos" IS 'Mismo criterio que puntos_movimientos: es un ledger, el saldo se calcula
   con sum(monto) desde Angular, no con una función de base de datos.';



CREATE TABLE IF NOT EXISTS "public"."cupon_usos" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cupon_id" "uuid" NOT NULL,
    "user_id" "uuid",
    "orden_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."cupon_usos" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."cupones" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "codigo" "text" NOT NULL,
    "descripcion" "text",
    "tipo" "text" NOT NULL,
    "porcentaje" numeric(5,2) NOT NULL,
    "edad_minima" smallint,
    "vigencia_desde" timestamp with time zone DEFAULT "now"() NOT NULL,
    "vigencia_hasta" timestamp with time zone,
    "usos_maximos" integer,
    "usos_por_usuario" integer DEFAULT 1 NOT NULL,
    "activo" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "cupon_edad_coherente" CHECK (((("tipo" = 'edad_minima'::"text") AND ("edad_minima" IS NOT NULL)) OR (("tipo" <> 'edad_minima'::"text") AND ("edad_minima" IS NULL)))),
    CONSTRAINT "cupones_porcentaje_check" CHECK ((("porcentaje" > (0)::numeric) AND ("porcentaje" <= (100)::numeric))),
    CONSTRAINT "cupones_tipo_check" CHECK (("tipo" = ANY (ARRAY['primera_compra'::"text", 'edad_minima'::"text", 'general'::"text"])))
);


ALTER TABLE "public"."cupones" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."entradas" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "orden_id" "uuid" NOT NULL,
    "funcion_id" "uuid" NOT NULL,
    "butaca_id" "uuid" NOT NULL,
    "precio" numeric(10,2) NOT NULL,
    "tipo_butaca" "text" NOT NULL,
    "es_preventa" boolean DEFAULT false NOT NULL,
    "requiere_adulto" boolean DEFAULT false NOT NULL,
    "codigo_qr" "text" NOT NULL,
    "estado" "text" DEFAULT 'valida'::"text" NOT NULL,
    "validada_at" timestamp with time zone,
    "validada_por" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "entradas_estado_check" CHECK (("estado" = ANY (ARRAY['valida'::"text", 'usada'::"text", 'cancelada'::"text"]))),
    CONSTRAINT "entradas_precio_check" CHECK (("precio" >= (0)::numeric)),
    CONSTRAINT "entradas_tipo_butaca_check" CHECK (("tipo_butaca" = ANY (ARRAY['estandar'::"text", 'accesible'::"text", 'vip'::"text"])))
);


ALTER TABLE "public"."entradas" OWNER TO "postgres";


COMMENT ON TABLE "public"."entradas" IS 'RN-10 (no vender dos veces la misma butaca): a propósito NO tiene un UNIQUE
   sobre (funcion_id, butaca_id) — ver el comentario de "reservas_butaca" más
   abajo, que es donde realmente se resuelve la carrera de concurrencia.
   Acá, antes de crear la entrada definitiva, Angular hace una última
   verificación simple: "¿ya existe una entrada valida/usada para esta
   función y esta butaca?" y si existe, aborta.
   El código QR (codigo_qr) también lo genera Angular al confirmar la compra,
   no un default de la base.';



CREATE TABLE IF NOT EXISTS "public"."entradas_precio" (
    "id" bigint NOT NULL,
    "tipo" "text" NOT NULL,
    "precio" bigint,
    "update_at" timestamp without time zone
);


ALTER TABLE "public"."entradas_precio" OWNER TO "postgres";


ALTER TABLE "public"."entradas_precio" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."entradas_precio_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."funciones" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "pelicula_id" "uuid" NOT NULL,
    "sala_id" "uuid" NOT NULL,
    "inicio" timestamp with time zone NOT NULL,
    "fin" timestamp with time zone NOT NULL,
    "formato" "text" NOT NULL,
    "idioma" "text" NOT NULL,
    "precio_base" numeric(10,2) NOT NULL,
    "estado" "text" DEFAULT 'programada'::"text" NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "fn_rango_valido" CHECK (("fin" > "inicio")),
    CONSTRAINT "funciones_estado_check" CHECK (("estado" = ANY (ARRAY['programada'::"text", 'cancelada'::"text", 'finalizada'::"text"]))),
    CONSTRAINT "funciones_formato_check" CHECK (("formato" = ANY (ARRAY['2D'::"text", '3D'::"text", '4D'::"text", '5D'::"text"]))),
    CONSTRAINT "funciones_idioma_check" CHECK (("idioma" = ANY (ARRAY['castellano'::"text", 'subtitulada'::"text"]))),
    CONSTRAINT "funciones_precio_base_check" CHECK (("precio_base" > (0)::numeric))
);


ALTER TABLE "public"."funciones" OWNER TO "postgres";


COMMENT ON TABLE "public"."funciones" IS 'RN-04/05/06 (30 min de margen, sin solapar, asignación automática de sala)
   se validan en Angular, no en la base:
     1) FuncionesService.hayConflicto(sala_id, inicio, fin) hace un select de
        funciones de esa sala con estado != cancelada y chequea superposición
        con el margen de 30 min (configuracion.minutos_limpieza_sala).
     2) FuncionesService.asignarSalaAutomatica(...) recorre las salas activas
        y usa hayConflicto() hasta encontrar una libre, o informa que no hay.
   Esto no es atómico frente a alta concurrencia (dos admins guardando en el
   mismo milisegundo podrían, en teoría, chocar) — se documenta como
   limitación conocida y aceptable para el alcance de este TP.';



CREATE TABLE IF NOT EXISTS "public"."generos" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "nombre" "text" NOT NULL,
    "slug" "text" NOT NULL
);


ALTER TABLE "public"."generos" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."lista_espera" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "funcion_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "estado" "text" DEFAULT 'esperando'::"text" NOT NULL,
    "notificado_at" timestamp with time zone,
    "expira_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "lista_espera_estado_check" CHECK (("estado" = ANY (ARRAY['esperando'::"text", 'notificado'::"text", 'comprado'::"text", 'vencido'::"text", 'cancelado'::"text"])))
);


ALTER TABLE "public"."lista_espera" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."notificaciones" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "tipo" "text" NOT NULL,
    "mensaje" "text" NOT NULL,
    "datos" "jsonb" DEFAULT '{}'::"jsonb",
    "leida" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "notificaciones_tipo_check" CHECK (("tipo" = ANY (ARRAY['orden_cancelada'::"text", 'venta_abierta'::"text", 'funcion_cancelada'::"text", 'turno_lista_espera'::"text", 'general'::"text"])))
);


ALTER TABLE "public"."notificaciones" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."orden_productos" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "orden_id" "uuid" NOT NULL,
    "producto_id" "uuid",
    "combo_id" "uuid",
    "cantidad" smallint DEFAULT 1 NOT NULL,
    "precio_unitario" numeric(10,2) NOT NULL,
    CONSTRAINT "item_es_producto_o_combo" CHECK (((("producto_id" IS NOT NULL) AND ("combo_id" IS NULL)) OR (("producto_id" IS NULL) AND ("combo_id" IS NOT NULL)))),
    CONSTRAINT "orden_productos_cantidad_check" CHECK (("cantidad" > 0)),
    CONSTRAINT "orden_productos_precio_unitario_check" CHECK (("precio_unitario" >= (0)::numeric))
);


ALTER TABLE "public"."orden_productos" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ordenes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "numero" bigint NOT NULL,
    "user_id" "uuid",
    "email_invitado" "text",
    "nombre_invitado" "text",
    "subtotal" numeric(10,2) DEFAULT 0 NOT NULL,
    "descuento_cupon" numeric(10,2) DEFAULT 0 NOT NULL,
    "credito_aplicado" numeric(10,2) DEFAULT 0 NOT NULL,
    "puntos_aplicados" integer DEFAULT 0 NOT NULL,
    "total" numeric(10,2) DEFAULT 0 NOT NULL,
    "cupon_id" "uuid",
    "metodo_pago" "text",
    "estado" "text" DEFAULT 'pendiente'::"text" NOT NULL,
    "codigo_candy" "text",
    "candy_estado" "text",
    "candy_entregado_at" timestamp with time zone,
    "candy_entregado_por" "uuid",
    "pagada_at" timestamp with time zone,
    "cancelada_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "reembolso_manual" boolean DEFAULT false NOT NULL,
    CONSTRAINT "orden_tiene_dueno" CHECK ((("user_id" IS NOT NULL) OR ("email_invitado" IS NOT NULL))),
    CONSTRAINT "ordenes_candy_estado_check" CHECK (("candy_estado" = ANY (ARRAY['pendiente'::"text", 'entregado'::"text", 'cancelado'::"text"]))),
    CONSTRAINT "ordenes_estado_check" CHECK (("estado" = ANY (ARRAY['pendiente'::"text", 'pagada'::"text", 'cancelada'::"text", 'expirada'::"text"]))),
    CONSTRAINT "ordenes_total_check" CHECK (("total" >= (0)::numeric))
);


ALTER TABLE "public"."ordenes" OWNER TO "postgres";


COMMENT ON COLUMN "public"."ordenes"."codigo_candy" IS 'Generado en Angular (ej. crypto.randomUUID() o una librería de nanoid) al
   confirmar la orden, no con una expresión default en la base. Así el mismo
   servicio que arma el PDF/QR es dueño de ese valor.';



ALTER TABLE "public"."ordenes" ALTER COLUMN "numero" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."ordenes_numero_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."pelicula_generos" (
    "pelicula_id" "uuid" NOT NULL,
    "genero_id" "uuid" NOT NULL
);


ALTER TABLE "public"."pelicula_generos" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."peliculas" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "titulo" "text" NOT NULL,
    "sinopsis" "text" NOT NULL,
    "duracion_min" smallint NOT NULL,
    "poster_url" "text",
    "clasificacion" "text" DEFAULT 'atp'::"text" NOT NULL,
    "fecha_estreno" "date" NOT NULL,
    "estado" "text" DEFAULT 'proximamente'::"text" NOT NULL,
    "destacada" boolean DEFAULT false NOT NULL,
    "orden_destacada" smallint,
    "preventa_habilitada" boolean DEFAULT false NOT NULL,
    "preventa_dias" smallint DEFAULT 7 NOT NULL,
    "preventa_pct" numeric(5,2),
    "activa" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "peliculas_clasificacion_check" CHECK (("clasificacion" = ANY (ARRAY['atp'::"text", '13'::"text", '18'::"text"]))),
    CONSTRAINT "peliculas_duracion_min_check" CHECK ((("duracion_min" >= 1) AND ("duracion_min" <= 600))),
    CONSTRAINT "peliculas_estado_check" CHECK (("estado" = ANY (ARRAY['proximamente'::"text", 'en_cartelera'::"text", 'finalizada'::"text"]))),
    CONSTRAINT "peliculas_preventa_dias_check" CHECK ((("preventa_dias" >= 0) AND ("preventa_dias" <= 60))),
    CONSTRAINT "peliculas_preventa_pct_check" CHECK ((("preventa_pct" > (0)::numeric) AND ("preventa_pct" <= (100)::numeric)))
);


ALTER TABLE "public"."peliculas" OWNER TO "postgres";


COMMENT ON TABLE "public"."peliculas" IS 'No se guarda un promedio de puntaje denormalizado (eso se hacía antes con
   un trigger). El promedio y la cantidad de reseñas se calculan al vuelo con
   una consulta de agregación cuando se necesitan: select avg(puntaje),
   count(*) from resenias where pelicula_id = ... — RF-RES-03.';



CREATE TABLE IF NOT EXISTS "public"."productos" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "categoria_id" "uuid" NOT NULL,
    "nombre" "text" NOT NULL,
    "descripcion" "text",
    "imagen_url" "text",
    "precio" numeric(10,2) NOT NULL,
    "activo" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "productos_precio_check" CHECK (("precio" >= (0)::numeric))
);


ALTER TABLE "public"."productos" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "nombre" "text" NOT NULL,
    "apellido" "text" NOT NULL,
    "fecha_nacimiento" "date" NOT NULL,
    "tipo_sangre" "text",
    "color_ojos" "text",
    "dias_vacaciones" smallint,
    "rol" "text" DEFAULT 'cliente'::"text" NOT NULL,
    "avatar_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "rol_id" "uuid",
    CONSTRAINT "profiles_dias_vacaciones_check" CHECK ((("dias_vacaciones" >= 0) AND ("dias_vacaciones" <= 365))),
    CONSTRAINT "profiles_fecha_nacimiento_check" CHECK (("fecha_nacimiento" <= CURRENT_DATE)),
    CONSTRAINT "profiles_rol_check" CHECK (("rol" = ANY (ARRAY['cliente'::"text", 'empleado'::"text", 'admin'::"text"]))),
    CONSTRAINT "profiles_tipo_sangre_check" CHECK (("tipo_sangre" = ANY (ARRAY['A+'::"text", 'A-'::"text", 'B+'::"text", 'B-'::"text", 'AB+'::"text", 'AB-'::"text", 'O+'::"text", 'O-'::"text"])))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


COMMENT ON TABLE "public"."profiles" IS 'Pendiente en Angular: al hacer supabase.auth.signUp(), justo después insertar
   la fila correspondiente en profiles desde el mismo servicio de registro
   (no hay trigger que lo haga automáticamente). También calcular la edad
   (para RN-07, RN-12) con JS: new Date() - fecha_nacimiento, no con SQL.';



COMMENT ON COLUMN "public"."profiles"."rol" IS 'La app nunca deja que un usuario común se autoasigne admin/empleado (ver RLS).
   Elevar a alguien a admin o empleado es una tarea manual, hecha una vez desde
   el editor de tablas de Supabase, no un flujo dentro de la aplicación.';



CREATE TABLE IF NOT EXISTS "public"."propuestas_pelicula" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "titulo" "text" NOT NULL,
    "descripcion" "text",
    "motivo" "text" NOT NULL,
    "estado" "text" DEFAULT 'pendiente'::"text" NOT NULL,
    "resuelta_por" "uuid",
    "resuelta_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "propuestas_pelicula_estado_check" CHECK (("estado" = ANY (ARRAY['pendiente'::"text", 'aceptada'::"text", 'rechazada'::"text"])))
);


ALTER TABLE "public"."propuestas_pelicula" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."puntos_movimientos" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "tipo" "text" NOT NULL,
    "puntos" integer NOT NULL,
    "orden_id" "uuid",
    "descripcion" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "puntos_movimientos_puntos_check" CHECK (("puntos" <> 0)),
    CONSTRAINT "puntos_movimientos_tipo_check" CHECK (("tipo" = ANY (ARRAY['acumulacion'::"text", 'canje'::"text", 'ajuste'::"text"])))
);


ALTER TABLE "public"."puntos_movimientos" OWNER TO "postgres";


COMMENT ON TABLE "public"."puntos_movimientos" IS 'Es un libro mayor (ledger): el saldo de un usuario NO es una columna, es
   la suma de sus movimientos. Se calcula en Angular con una consulta de
   agregación: select sum(puntos) from puntos_movimientos where user_id = ...
   No hay una función saldo_puntos() en la base — es un método del service
   de Angular (ej. PuntosService.saldoDe(userId)).';



CREATE TABLE IF NOT EXISTS "public"."push_subscriptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "endpoint" "text" NOT NULL,
    "p256dh" "text" NOT NULL,
    "auth" "text" NOT NULL,
    "user_agent" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."push_subscriptions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."recompensas" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tipo" "text" NOT NULL,
    "producto_id" "uuid",
    "descripcion" "text" NOT NULL,
    "costo_puntos" integer NOT NULL,
    "activa" boolean DEFAULT true NOT NULL,
    CONSTRAINT "recompensa_producto_coherente" CHECK (((("tipo" = 'producto'::"text") AND ("producto_id" IS NOT NULL)) OR (("tipo" = 'entrada'::"text") AND ("producto_id" IS NULL)))),
    CONSTRAINT "recompensas_costo_puntos_check" CHECK (("costo_puntos" > 0)),
    CONSTRAINT "recompensas_tipo_check" CHECK (("tipo" = ANY (ARRAY['entrada'::"text", 'producto'::"text"])))
);


ALTER TABLE "public"."recompensas" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."resenias" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "pelicula_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "puntaje" smallint NOT NULL,
    "comentario" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "resenias_comentario_check" CHECK (("char_length"("comentario") <= 280)),
    CONSTRAINT "resenias_puntaje_check" CHECK ((("puntaje" >= 1) AND ("puntaje" <= 5)))
);


ALTER TABLE "public"."resenias" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."reservas_butaca" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "funcion_id" "uuid" NOT NULL,
    "butaca_id" "uuid" NOT NULL,
    "user_id" "uuid",
    "session_id" "text" NOT NULL,
    "expira_at" timestamp with time zone DEFAULT ("now"() + '00:10:00'::interval) NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE ONLY "public"."reservas_butaca" REPLICA IDENTITY FULL;


ALTER TABLE "public"."reservas_butaca" OWNER TO "postgres";


COMMENT ON TABLE "public"."reservas_butaca" IS 'El UNIQUE(funcion_id, butaca_id) es la restricción dura: si dos usuarios
   intentan reservar la misma butaca al mismo tiempo, el segundo insert falla
   con un error de violación de unicidad y Angular lo atrapa (try/catch en el
   service) y muestra "esa butaca ya fue tomada, elegí otra". Es exactamente
   lo que pediste: un UNIQUE simple como respaldo de concurrencia.
   Los holds vencidos (expira_at < now()) se limpian con Angular haciendo un
   delete simple con ese filtro (por ejemplo, cada vez que se abre el mapa de
   butacas) — no hay un cron ni una función programada en la base.
   La actualización en vivo del mapa (RF-COM-02) se resuelve suscribiéndose
   por Realtime a esta tabla y a "entradas".';



CREATE TABLE IF NOT EXISTS "public"."rol_permisos" (
    "rol_id" "uuid" NOT NULL,
    "permiso" "text" NOT NULL,
    CONSTRAINT "rol_permisos_permiso_check" CHECK (("permiso" = ANY (ARRAY['reportes'::"text", 'funciones'::"text", 'peliculas'::"text", 'generos'::"text", 'salas'::"text", 'productos'::"text", 'cupones'::"text", 'recompensas'::"text", 'auditoria'::"text", 'config'::"text", 'propuestas'::"text", 'espera'::"text"])))
);


ALTER TABLE "public"."rol_permisos" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."roles" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "nombre" "text" NOT NULL,
    "descripcion" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."roles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."salas" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "nombre" "text" NOT NULL,
    "numero" smallint NOT NULL,
    "activa" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."salas" OWNER TO "postgres";


ALTER TABLE ONLY "public"."alertas_estreno"
    ADD CONSTRAINT "alertas_estreno_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."alertas_estreno"
    ADD CONSTRAINT "alertas_estreno_user_id_pelicula_id_key" UNIQUE ("user_id", "pelicula_id");



ALTER TABLE ONLY "public"."alertas_estreno"
    ADD CONSTRAINT "alertas_estreno_user_pelicula_unique" UNIQUE ("user_id", "pelicula_id");



ALTER TABLE ONLY "public"."audit_log"
    ADD CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."butacas"
    ADD CONSTRAINT "butacas_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."butacas"
    ADD CONSTRAINT "butacas_sala_id_fila_numero_key" UNIQUE ("sala_id", "fila", "numero");



ALTER TABLE ONLY "public"."cancelaciones"
    ADD CONSTRAINT "cancelaciones_orden_id_key" UNIQUE ("orden_id");



ALTER TABLE ONLY "public"."cancelaciones"
    ADD CONSTRAINT "cancelaciones_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."canjes"
    ADD CONSTRAINT "canjes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."categorias_producto"
    ADD CONSTRAINT "categorias_producto_nombre_key" UNIQUE ("nombre");



ALTER TABLE ONLY "public"."categorias_producto"
    ADD CONSTRAINT "categorias_producto_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."combo_items"
    ADD CONSTRAINT "combo_items_pkey" PRIMARY KEY ("combo_id", "producto_id");



ALTER TABLE ONLY "public"."combos"
    ADD CONSTRAINT "combos_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."configuracion"
    ADD CONSTRAINT "configuracion_pkey" PRIMARY KEY ("clave");



ALTER TABLE ONLY "public"."creditos_movimientos"
    ADD CONSTRAINT "creditos_movimientos_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cupon_usos"
    ADD CONSTRAINT "cupon_usos_cupon_id_orden_id_key" UNIQUE ("cupon_id", "orden_id");



ALTER TABLE ONLY "public"."cupon_usos"
    ADD CONSTRAINT "cupon_usos_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cupones"
    ADD CONSTRAINT "cupones_codigo_key" UNIQUE ("codigo");



ALTER TABLE ONLY "public"."cupones"
    ADD CONSTRAINT "cupones_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."entradas"
    ADD CONSTRAINT "entradas_codigo_qr_key" UNIQUE ("codigo_qr");



ALTER TABLE ONLY "public"."entradas"
    ADD CONSTRAINT "entradas_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."entradas_precio"
    ADD CONSTRAINT "entradas_precio_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."funciones"
    ADD CONSTRAINT "funciones_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."generos"
    ADD CONSTRAINT "generos_nombre_key" UNIQUE ("nombre");



ALTER TABLE ONLY "public"."generos"
    ADD CONSTRAINT "generos_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."generos"
    ADD CONSTRAINT "generos_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."lista_espera"
    ADD CONSTRAINT "lista_espera_funcion_id_user_id_key" UNIQUE ("funcion_id", "user_id");



ALTER TABLE ONLY "public"."lista_espera"
    ADD CONSTRAINT "lista_espera_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."notificaciones"
    ADD CONSTRAINT "notificaciones_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."orden_productos"
    ADD CONSTRAINT "orden_productos_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ordenes"
    ADD CONSTRAINT "ordenes_codigo_candy_key" UNIQUE ("codigo_candy");



ALTER TABLE ONLY "public"."ordenes"
    ADD CONSTRAINT "ordenes_numero_key" UNIQUE ("numero");



ALTER TABLE ONLY "public"."ordenes"
    ADD CONSTRAINT "ordenes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."pelicula_generos"
    ADD CONSTRAINT "pelicula_generos_pkey" PRIMARY KEY ("pelicula_id", "genero_id");



ALTER TABLE ONLY "public"."peliculas"
    ADD CONSTRAINT "peliculas_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."productos"
    ADD CONSTRAINT "productos_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_email_key" UNIQUE ("email");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."propuestas_pelicula"
    ADD CONSTRAINT "propuestas_pelicula_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."puntos_movimientos"
    ADD CONSTRAINT "puntos_movimientos_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_endpoint_key" UNIQUE ("endpoint");



ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."recompensas"
    ADD CONSTRAINT "recompensas_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."resenias"
    ADD CONSTRAINT "resenias_pelicula_id_user_id_key" UNIQUE ("pelicula_id", "user_id");



ALTER TABLE ONLY "public"."resenias"
    ADD CONSTRAINT "resenias_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."resenias"
    ADD CONSTRAINT "resenias_user_pelicula_unique" UNIQUE ("user_id", "pelicula_id");



ALTER TABLE ONLY "public"."reservas_butaca"
    ADD CONSTRAINT "reservas_butaca_funcion_id_butaca_id_key" UNIQUE ("funcion_id", "butaca_id");



ALTER TABLE ONLY "public"."reservas_butaca"
    ADD CONSTRAINT "reservas_butaca_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."rol_permisos"
    ADD CONSTRAINT "rol_permisos_pkey" PRIMARY KEY ("rol_id", "permiso");



ALTER TABLE ONLY "public"."roles"
    ADD CONSTRAINT "roles_nombre_key" UNIQUE ("nombre");



ALTER TABLE ONLY "public"."roles"
    ADD CONSTRAINT "roles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."salas"
    ADD CONSTRAINT "salas_nombre_key" UNIQUE ("nombre");



ALTER TABLE ONLY "public"."salas"
    ADD CONSTRAINT "salas_numero_key" UNIQUE ("numero");



ALTER TABLE ONLY "public"."salas"
    ADD CONSTRAINT "salas_pkey" PRIMARY KEY ("id");



CREATE INDEX "idx_lista_espera_funcion_created" ON "public"."lista_espera" USING "btree" ("funcion_id", "created_at");



CREATE INDEX "idx_notificaciones_user_leida" ON "public"."notificaciones" USING "btree" ("user_id", "leida", "created_at" DESC);



CREATE UNIQUE INDEX "uq_entradas_funcion_butaca_activa" ON "public"."entradas" USING "btree" ("funcion_id", "butaca_id") WHERE ("estado" = ANY (ARRAY['valida'::"text", 'usada'::"text"]));



CREATE UNIQUE INDEX "uq_propuestas_pelicula_user_pendiente" ON "public"."propuestas_pelicula" USING "btree" ("user_id") WHERE ("estado" = 'pendiente'::"text");



ALTER TABLE ONLY "public"."alertas_estreno"
    ADD CONSTRAINT "alertas_estreno_pelicula_id_fkey" FOREIGN KEY ("pelicula_id") REFERENCES "public"."peliculas"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."alertas_estreno"
    ADD CONSTRAINT "alertas_estreno_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."audit_log"
    ADD CONSTRAINT "audit_log_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."butacas"
    ADD CONSTRAINT "butacas_sala_id_fkey" FOREIGN KEY ("sala_id") REFERENCES "public"."salas"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."cancelaciones"
    ADD CONSTRAINT "cancelaciones_orden_id_fkey" FOREIGN KEY ("orden_id") REFERENCES "public"."ordenes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."cancelaciones"
    ADD CONSTRAINT "cancelaciones_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."canjes"
    ADD CONSTRAINT "canjes_orden_id_fkey" FOREIGN KEY ("orden_id") REFERENCES "public"."ordenes"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."canjes"
    ADD CONSTRAINT "canjes_recompensa_id_fkey" FOREIGN KEY ("recompensa_id") REFERENCES "public"."recompensas"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."canjes"
    ADD CONSTRAINT "canjes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."combo_items"
    ADD CONSTRAINT "combo_items_combo_id_fkey" FOREIGN KEY ("combo_id") REFERENCES "public"."combos"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."combo_items"
    ADD CONSTRAINT "combo_items_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."configuracion"
    ADD CONSTRAINT "configuracion_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."creditos_movimientos"
    ADD CONSTRAINT "creditos_movimientos_orden_id_fkey" FOREIGN KEY ("orden_id") REFERENCES "public"."ordenes"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."creditos_movimientos"
    ADD CONSTRAINT "creditos_movimientos_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."cupon_usos"
    ADD CONSTRAINT "cupon_usos_cupon_id_fkey" FOREIGN KEY ("cupon_id") REFERENCES "public"."cupones"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."cupon_usos"
    ADD CONSTRAINT "cupon_usos_orden_fk" FOREIGN KEY ("orden_id") REFERENCES "public"."ordenes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."cupon_usos"
    ADD CONSTRAINT "cupon_usos_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."entradas"
    ADD CONSTRAINT "entradas_butaca_id_fkey" FOREIGN KEY ("butaca_id") REFERENCES "public"."butacas"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."entradas"
    ADD CONSTRAINT "entradas_funcion_id_fkey" FOREIGN KEY ("funcion_id") REFERENCES "public"."funciones"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."entradas"
    ADD CONSTRAINT "entradas_orden_id_fkey" FOREIGN KEY ("orden_id") REFERENCES "public"."ordenes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."entradas"
    ADD CONSTRAINT "entradas_validada_por_fkey" FOREIGN KEY ("validada_por") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."funciones"
    ADD CONSTRAINT "funciones_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."funciones"
    ADD CONSTRAINT "funciones_pelicula_id_fkey" FOREIGN KEY ("pelicula_id") REFERENCES "public"."peliculas"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."funciones"
    ADD CONSTRAINT "funciones_sala_id_fkey" FOREIGN KEY ("sala_id") REFERENCES "public"."salas"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."lista_espera"
    ADD CONSTRAINT "lista_espera_funcion_id_fkey" FOREIGN KEY ("funcion_id") REFERENCES "public"."funciones"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lista_espera"
    ADD CONSTRAINT "lista_espera_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notificaciones"
    ADD CONSTRAINT "notificaciones_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."orden_productos"
    ADD CONSTRAINT "orden_productos_combo_id_fkey" FOREIGN KEY ("combo_id") REFERENCES "public"."combos"("id");



ALTER TABLE ONLY "public"."orden_productos"
    ADD CONSTRAINT "orden_productos_orden_id_fkey" FOREIGN KEY ("orden_id") REFERENCES "public"."ordenes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."orden_productos"
    ADD CONSTRAINT "orden_productos_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id");



ALTER TABLE ONLY "public"."ordenes"
    ADD CONSTRAINT "ordenes_candy_entregado_por_fkey" FOREIGN KEY ("candy_entregado_por") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."ordenes"
    ADD CONSTRAINT "ordenes_cupon_id_fkey" FOREIGN KEY ("cupon_id") REFERENCES "public"."cupones"("id");



ALTER TABLE ONLY "public"."ordenes"
    ADD CONSTRAINT "ordenes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."pelicula_generos"
    ADD CONSTRAINT "pelicula_generos_genero_id_fkey" FOREIGN KEY ("genero_id") REFERENCES "public"."generos"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."pelicula_generos"
    ADD CONSTRAINT "pelicula_generos_pelicula_id_fkey" FOREIGN KEY ("pelicula_id") REFERENCES "public"."peliculas"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."productos"
    ADD CONSTRAINT "productos_categoria_id_fkey" FOREIGN KEY ("categoria_id") REFERENCES "public"."categorias_producto"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_rol_id_fkey" FOREIGN KEY ("rol_id") REFERENCES "public"."roles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."propuestas_pelicula"
    ADD CONSTRAINT "propuestas_pelicula_resuelta_por_fkey" FOREIGN KEY ("resuelta_por") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."propuestas_pelicula"
    ADD CONSTRAINT "propuestas_pelicula_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."puntos_movimientos"
    ADD CONSTRAINT "puntos_movimientos_orden_id_fkey" FOREIGN KEY ("orden_id") REFERENCES "public"."ordenes"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."puntos_movimientos"
    ADD CONSTRAINT "puntos_movimientos_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."recompensas"
    ADD CONSTRAINT "recompensas_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id");



ALTER TABLE ONLY "public"."resenias"
    ADD CONSTRAINT "resenias_pelicula_id_fkey" FOREIGN KEY ("pelicula_id") REFERENCES "public"."peliculas"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."resenias"
    ADD CONSTRAINT "resenias_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reservas_butaca"
    ADD CONSTRAINT "reservas_butaca_butaca_id_fkey" FOREIGN KEY ("butaca_id") REFERENCES "public"."butacas"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reservas_butaca"
    ADD CONSTRAINT "reservas_butaca_funcion_id_fkey" FOREIGN KEY ("funcion_id") REFERENCES "public"."funciones"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reservas_butaca"
    ADD CONSTRAINT "reservas_butaca_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."rol_permisos"
    ADD CONSTRAINT "rol_permisos_rol_id_fkey" FOREIGN KEY ("rol_id") REFERENCES "public"."roles"("id") ON DELETE CASCADE;



ALTER TABLE "public"."alertas_estreno" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "alertas_propio" ON "public"."alertas_estreno" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "audit_insertar" ON "public"."audit_log" FOR INSERT WITH CHECK (("actor_id" = "auth"."uid"()));



CREATE POLICY "audit_lectura_admin" ON "public"."audit_log" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "audit_lectura_permiso_auditoria" ON "public"."audit_log" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM ("public"."profiles" "p"
     JOIN "public"."rol_permisos" "rp" ON (("rp"."rol_id" = "p"."rol_id")))
  WHERE (("p"."id" = "auth"."uid"()) AND ("rp"."permiso" = 'auditoria'::"text")))));



ALTER TABLE "public"."audit_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."butacas" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "butacas_admin" ON "public"."butacas" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "butacas_lectura" ON "public"."butacas" FOR SELECT USING (true);



ALTER TABLE "public"."cancelaciones" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cancelaciones_propio" ON "public"."cancelaciones" USING ((("user_id" = "auth"."uid"()) OR (EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text"))))));



ALTER TABLE "public"."canjes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "canjes_admin_actualizar" ON "public"."canjes" FOR UPDATE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "canjes_propio" ON "public"."canjes" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "categorias_admin" ON "public"."categorias_producto" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "categorias_lectura" ON "public"."categorias_producto" FOR SELECT USING (true);



ALTER TABLE "public"."categorias_producto" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."combo_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "combo_items_admin" ON "public"."combo_items" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "combo_items_lectura" ON "public"."combo_items" FOR SELECT USING (true);



ALTER TABLE "public"."combos" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "combos_admin" ON "public"."combos" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "combos_lectura" ON "public"."combos" FOR SELECT USING (true);



ALTER TABLE "public"."configuracion" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "configuracion_admin" ON "public"."configuracion" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "configuracion_lectura" ON "public"."configuracion" FOR SELECT USING (true);



CREATE POLICY "creditos_admin_insertar" ON "public"."creditos_movimientos" FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "creditos_insertar" ON "public"."creditos_movimientos" FOR INSERT WITH CHECK (("user_id" = "auth"."uid"()));



ALTER TABLE "public"."creditos_movimientos" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "creditos_propio" ON "public"."creditos_movimientos" FOR SELECT USING ((("user_id" = "auth"."uid"()) OR (EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text"))))));



ALTER TABLE "public"."cupon_usos" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cupon_usos_insert" ON "public"."cupon_usos" FOR INSERT WITH CHECK ((("user_id" = "auth"."uid"()) OR ("user_id" IS NULL)));



CREATE POLICY "cupon_usos_propio" ON "public"."cupon_usos" FOR SELECT USING (("user_id" = "auth"."uid"()));



ALTER TABLE "public"."cupones" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cupones_admin" ON "public"."cupones" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "cupones_vigentes" ON "public"."cupones" FOR SELECT USING (("activo" AND (("now"() >= "vigencia_desde") AND ("now"() <= COALESCE("vigencia_hasta", 'infinity'::timestamp with time zone)))));



ALTER TABLE "public"."entradas" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "entradas_crear" ON "public"."entradas" FOR INSERT WITH CHECK (true);



CREATE POLICY "entradas_dueno_cancela" ON "public"."entradas" FOR UPDATE USING ((("estado" = 'valida'::"text") AND (EXISTS ( SELECT 1
   FROM "public"."ordenes" "o"
  WHERE (("o"."id" = "entradas"."orden_id") AND ("o"."user_id" = "auth"."uid"())))))) WITH CHECK (("estado" = 'cancelada'::"text"));



CREATE POLICY "entradas_lectura_por_orden" ON "public"."entradas" FOR SELECT USING (true);



ALTER TABLE "public"."entradas_precio" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "entradas_staff_actualiza" ON "public"."entradas" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = ANY (ARRAY['empleado'::"text", 'admin'::"text"]))))));



ALTER TABLE "public"."funciones" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "funciones_admin" ON "public"."funciones" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "funciones_lectura" ON "public"."funciones" FOR SELECT USING (true);



ALTER TABLE "public"."generos" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "generos_admin" ON "public"."generos" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "generos_lectura" ON "public"."generos" FOR SELECT USING (true);



ALTER TABLE "public"."lista_espera" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "lista_espera_admin_todo" ON "public"."lista_espera" TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "lista_espera_propio_delete" ON "public"."lista_espera" FOR DELETE TO "authenticated" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "lista_espera_propio_insert" ON "public"."lista_espera" FOR INSERT TO "authenticated" WITH CHECK (("user_id" = "auth"."uid"()));



CREATE POLICY "lista_espera_propio_update" ON "public"."lista_espera" FOR UPDATE TO "authenticated" USING (("user_id" = "auth"."uid"())) WITH CHECK (("user_id" = "auth"."uid"()));



CREATE POLICY "lista_espera_select" ON "public"."lista_espera" FOR SELECT TO "authenticated" USING ((("user_id" = "auth"."uid"()) OR ("estado" = ANY (ARRAY['esperando'::"text", 'notificado'::"text"])) OR (EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text"))))));



ALTER TABLE "public"."notificaciones" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "notificaciones_insert_propia_o_admin" ON "public"."notificaciones" FOR INSERT WITH CHECK ((("user_id" = "auth"."uid"()) OR (COALESCE((("auth"."jwt"() -> 'app_metadata'::"text") ->> 'rol'::"text"), ''::"text") = 'admin'::"text")));



CREATE POLICY "notificaciones_select_propias" ON "public"."notificaciones" FOR SELECT USING (("user_id" = "auth"."uid"()));



CREATE POLICY "notificaciones_update_propias" ON "public"."notificaciones" FOR UPDATE USING (("user_id" = "auth"."uid"())) WITH CHECK (("user_id" = "auth"."uid"()));



ALTER TABLE "public"."orden_productos" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "orden_productos_crear" ON "public"."orden_productos" FOR INSERT WITH CHECK (true);



CREATE POLICY "orden_productos_lectura" ON "public"."orden_productos" FOR SELECT USING (true);



ALTER TABLE "public"."ordenes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "ordenes_crear" ON "public"."ordenes" FOR INSERT WITH CHECK ((("user_id" = "auth"."uid"()) OR ("user_id" IS NULL)));



CREATE POLICY "ordenes_lectura_permiso_reportes" ON "public"."ordenes" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM ("public"."profiles" "p"
     JOIN "public"."rol_permisos" "rp" ON (("rp"."rol_id" = "p"."rol_id")))
  WHERE (("p"."id" = "auth"."uid"()) AND ("rp"."permiso" = 'reportes'::"text")))));



CREATE POLICY "ordenes_propias" ON "public"."ordenes" FOR SELECT USING ((("user_id" = "auth"."uid"()) OR ("user_id" IS NULL) OR (EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = ANY (ARRAY['empleado'::"text", 'admin'::"text"])))))));



CREATE POLICY "ordenes_propietario_actualiza" ON "public"."ordenes" FOR UPDATE USING (("user_id" = "auth"."uid"()));



CREATE POLICY "ordenes_staff_actualiza" ON "public"."ordenes" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = ANY (ARRAY['empleado'::"text", 'admin'::"text"]))))));



ALTER TABLE "public"."pelicula_generos" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "pelicula_generos_admin" ON "public"."pelicula_generos" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "pelicula_generos_lectura" ON "public"."pelicula_generos" FOR SELECT USING (true);



ALTER TABLE "public"."peliculas" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "peliculas_admin" ON "public"."peliculas" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "peliculas_lectura" ON "public"."peliculas" FOR SELECT USING (true);



CREATE POLICY "perfil_admin_todo" ON "public"."profiles" USING (((("auth"."jwt"() -> 'app_metadata'::"text") ->> 'rol'::"text") = 'admin'::"text"));



CREATE POLICY "perfil_propio_insert" ON "public"."profiles" FOR INSERT WITH CHECK ((("id" = "auth"."uid"()) AND ("rol" = COALESCE((("auth"."jwt"() -> 'app_metadata'::"text") ->> 'rol'::"text"), 'cliente'::"text"))));



CREATE POLICY "perfil_propio_select" ON "public"."profiles" FOR SELECT USING (("id" = "auth"."uid"()));



CREATE POLICY "perfil_propio_update" ON "public"."profiles" FOR UPDATE USING (("id" = "auth"."uid"())) WITH CHECK ((("id" = "auth"."uid"()) AND ("rol" = COALESCE((("auth"."jwt"() -> 'app_metadata'::"text") ->> 'rol'::"text"), 'cliente'::"text"))));



CREATE POLICY "perfil_staff_select_todos" ON "public"."profiles" FOR SELECT USING (((("auth"."jwt"() -> 'app_metadata'::"text") ->> 'rol'::"text") = ANY (ARRAY['empleado'::"text", 'admin'::"text"])));



ALTER TABLE "public"."productos" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "productos_admin" ON "public"."productos" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "productos_lectura" ON "public"."productos" FOR SELECT USING (true);



ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "propuestas_admin_todo" ON "public"."propuestas_pelicula" TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



ALTER TABLE "public"."propuestas_pelicula" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "propuestas_propio_insert" ON "public"."propuestas_pelicula" FOR INSERT TO "authenticated" WITH CHECK ((("user_id" = "auth"."uid"()) AND ("estado" = 'pendiente'::"text")));



CREATE POLICY "propuestas_propio_select" ON "public"."propuestas_pelicula" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "puntos_admin_insertar" ON "public"."puntos_movimientos" FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "puntos_insertar" ON "public"."puntos_movimientos" FOR INSERT WITH CHECK (("user_id" = "auth"."uid"()));



ALTER TABLE "public"."puntos_movimientos" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "puntos_propio" ON "public"."puntos_movimientos" FOR SELECT USING ((("user_id" = "auth"."uid"()) OR (EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text"))))));



CREATE POLICY "push_propio" ON "public"."push_subscriptions" USING (("user_id" = "auth"."uid"()));



ALTER TABLE "public"."push_subscriptions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."recompensas" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "recompensas_admin" ON "public"."recompensas" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "recompensas_lectura" ON "public"."recompensas" FOR SELECT USING (true);



ALTER TABLE "public"."resenias" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "resenias_lectura" ON "public"."resenias" FOR SELECT USING (true);



CREATE POLICY "resenias_propias" ON "public"."resenias" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "reservas_admin_borrar" ON "public"."reservas_butaca" FOR DELETE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "reservas_borrar_propias" ON "public"."reservas_butaca" FOR DELETE USING ((("user_id" = "auth"."uid"()) OR ("user_id" IS NULL)));



ALTER TABLE "public"."reservas_butaca" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "reservas_insertar" ON "public"."reservas_butaca" FOR INSERT WITH CHECK (true);



CREATE POLICY "reservas_lectura" ON "public"."reservas_butaca" FOR SELECT USING (true);



ALTER TABLE "public"."rol_permisos" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "rol_permisos_admin_todo" ON "public"."rol_permisos" TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "rol_permisos_lectura_autenticados" ON "public"."rol_permisos" FOR SELECT TO "authenticated" USING (true);



ALTER TABLE "public"."roles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "roles_admin_todo" ON "public"."roles" TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "roles_lectura_autenticados" ON "public"."roles" FOR SELECT TO "authenticated" USING (true);



ALTER TABLE "public"."salas" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "salas_admin" ON "public"."salas" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."rol" = 'admin'::"text")))));



CREATE POLICY "salas_lectura" ON "public"."salas" FOR SELECT USING (true);





ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";






ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."entradas";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."entradas_precio";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."funciones";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."lista_espera";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."notificaciones";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."reservas_butaca";



GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";






















































































































































REVOKE ALL ON FUNCTION "public"."cancelar_funcion"("p_funcion_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancelar_funcion"("p_funcion_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."cancelar_funcion"("p_funcion_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."cancelar_funcion"("p_funcion_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."cancelar_orden"("p_orden_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."cancelar_orden"("p_orden_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."cancelar_orden"("p_orden_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."canjear_puntos"("p_recompensa_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."canjear_puntos"("p_recompensa_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."canjear_puntos"("p_recompensa_id" "uuid") TO "service_role";


















GRANT ALL ON TABLE "public"."alertas_estreno" TO "anon";
GRANT ALL ON TABLE "public"."alertas_estreno" TO "authenticated";
GRANT ALL ON TABLE "public"."alertas_estreno" TO "service_role";



GRANT ALL ON TABLE "public"."audit_log" TO "anon";
GRANT ALL ON TABLE "public"."audit_log" TO "authenticated";
GRANT ALL ON TABLE "public"."audit_log" TO "service_role";



GRANT ALL ON SEQUENCE "public"."audit_log_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."audit_log_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."audit_log_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."butacas" TO "anon";
GRANT ALL ON TABLE "public"."butacas" TO "authenticated";
GRANT ALL ON TABLE "public"."butacas" TO "service_role";



GRANT ALL ON TABLE "public"."cancelaciones" TO "anon";
GRANT ALL ON TABLE "public"."cancelaciones" TO "authenticated";
GRANT ALL ON TABLE "public"."cancelaciones" TO "service_role";



GRANT ALL ON TABLE "public"."canjes" TO "anon";
GRANT ALL ON TABLE "public"."canjes" TO "authenticated";
GRANT ALL ON TABLE "public"."canjes" TO "service_role";



GRANT ALL ON TABLE "public"."categorias_producto" TO "anon";
GRANT ALL ON TABLE "public"."categorias_producto" TO "authenticated";
GRANT ALL ON TABLE "public"."categorias_producto" TO "service_role";



GRANT ALL ON TABLE "public"."combo_items" TO "anon";
GRANT ALL ON TABLE "public"."combo_items" TO "authenticated";
GRANT ALL ON TABLE "public"."combo_items" TO "service_role";



GRANT ALL ON TABLE "public"."combos" TO "anon";
GRANT ALL ON TABLE "public"."combos" TO "authenticated";
GRANT ALL ON TABLE "public"."combos" TO "service_role";



GRANT ALL ON TABLE "public"."configuracion" TO "anon";
GRANT ALL ON TABLE "public"."configuracion" TO "authenticated";
GRANT ALL ON TABLE "public"."configuracion" TO "service_role";



GRANT ALL ON TABLE "public"."creditos_movimientos" TO "anon";
GRANT ALL ON TABLE "public"."creditos_movimientos" TO "authenticated";
GRANT ALL ON TABLE "public"."creditos_movimientos" TO "service_role";



GRANT ALL ON TABLE "public"."cupon_usos" TO "anon";
GRANT ALL ON TABLE "public"."cupon_usos" TO "authenticated";
GRANT ALL ON TABLE "public"."cupon_usos" TO "service_role";



GRANT ALL ON TABLE "public"."cupones" TO "anon";
GRANT ALL ON TABLE "public"."cupones" TO "authenticated";
GRANT ALL ON TABLE "public"."cupones" TO "service_role";



GRANT ALL ON TABLE "public"."entradas" TO "anon";
GRANT ALL ON TABLE "public"."entradas" TO "authenticated";
GRANT ALL ON TABLE "public"."entradas" TO "service_role";



GRANT ALL ON TABLE "public"."entradas_precio" TO "anon";
GRANT ALL ON TABLE "public"."entradas_precio" TO "authenticated";
GRANT ALL ON TABLE "public"."entradas_precio" TO "service_role";



GRANT ALL ON SEQUENCE "public"."entradas_precio_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."entradas_precio_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."entradas_precio_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."funciones" TO "anon";
GRANT ALL ON TABLE "public"."funciones" TO "authenticated";
GRANT ALL ON TABLE "public"."funciones" TO "service_role";



GRANT ALL ON TABLE "public"."generos" TO "anon";
GRANT ALL ON TABLE "public"."generos" TO "authenticated";
GRANT ALL ON TABLE "public"."generos" TO "service_role";



GRANT ALL ON TABLE "public"."lista_espera" TO "anon";
GRANT ALL ON TABLE "public"."lista_espera" TO "authenticated";
GRANT ALL ON TABLE "public"."lista_espera" TO "service_role";



GRANT ALL ON TABLE "public"."notificaciones" TO "anon";
GRANT ALL ON TABLE "public"."notificaciones" TO "authenticated";
GRANT ALL ON TABLE "public"."notificaciones" TO "service_role";



GRANT ALL ON TABLE "public"."orden_productos" TO "anon";
GRANT ALL ON TABLE "public"."orden_productos" TO "authenticated";
GRANT ALL ON TABLE "public"."orden_productos" TO "service_role";



GRANT ALL ON TABLE "public"."ordenes" TO "anon";
GRANT ALL ON TABLE "public"."ordenes" TO "authenticated";
GRANT ALL ON TABLE "public"."ordenes" TO "service_role";



GRANT ALL ON SEQUENCE "public"."ordenes_numero_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."ordenes_numero_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."ordenes_numero_seq" TO "service_role";



GRANT ALL ON TABLE "public"."pelicula_generos" TO "anon";
GRANT ALL ON TABLE "public"."pelicula_generos" TO "authenticated";
GRANT ALL ON TABLE "public"."pelicula_generos" TO "service_role";



GRANT ALL ON TABLE "public"."peliculas" TO "anon";
GRANT ALL ON TABLE "public"."peliculas" TO "authenticated";
GRANT ALL ON TABLE "public"."peliculas" TO "service_role";



GRANT ALL ON TABLE "public"."productos" TO "anon";
GRANT ALL ON TABLE "public"."productos" TO "authenticated";
GRANT ALL ON TABLE "public"."productos" TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."propuestas_pelicula" TO "anon";
GRANT ALL ON TABLE "public"."propuestas_pelicula" TO "authenticated";
GRANT ALL ON TABLE "public"."propuestas_pelicula" TO "service_role";



GRANT ALL ON TABLE "public"."puntos_movimientos" TO "anon";
GRANT ALL ON TABLE "public"."puntos_movimientos" TO "authenticated";
GRANT ALL ON TABLE "public"."puntos_movimientos" TO "service_role";



GRANT ALL ON TABLE "public"."push_subscriptions" TO "anon";
GRANT ALL ON TABLE "public"."push_subscriptions" TO "authenticated";
GRANT ALL ON TABLE "public"."push_subscriptions" TO "service_role";



GRANT ALL ON TABLE "public"."recompensas" TO "anon";
GRANT ALL ON TABLE "public"."recompensas" TO "authenticated";
GRANT ALL ON TABLE "public"."recompensas" TO "service_role";



GRANT ALL ON TABLE "public"."resenias" TO "anon";
GRANT ALL ON TABLE "public"."resenias" TO "authenticated";
GRANT ALL ON TABLE "public"."resenias" TO "service_role";



GRANT ALL ON TABLE "public"."reservas_butaca" TO "anon";
GRANT ALL ON TABLE "public"."reservas_butaca" TO "authenticated";
GRANT ALL ON TABLE "public"."reservas_butaca" TO "service_role";



GRANT ALL ON TABLE "public"."rol_permisos" TO "anon";
GRANT ALL ON TABLE "public"."rol_permisos" TO "authenticated";
GRANT ALL ON TABLE "public"."rol_permisos" TO "service_role";



GRANT ALL ON TABLE "public"."roles" TO "anon";
GRANT ALL ON TABLE "public"."roles" TO "authenticated";
GRANT ALL ON TABLE "public"."roles" TO "service_role";



GRANT ALL ON TABLE "public"."salas" TO "anon";
GRANT ALL ON TABLE "public"."salas" TO "authenticated";
GRANT ALL ON TABLE "public"."salas" TO "service_role";









ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";































