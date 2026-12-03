-- ============================================================
-- Carga masiva de productos, servicios y materiales (2026-12-01)
-- RPC transaccional: bulk_upsert_products(p_rows jsonb)
-- - SECURITY INVOKER + SET search_path = public, pg_temp
-- - Guarda explícita public.is_admin()
-- - Todo o nada: un error en cualquier fila revierte todo el lote
-- - Celda vacía/omitida al actualizar no sobreescribe columnas existentes
-- - No resucita artículos con deleted_at no nulo
-- - No permite cambiar type al actualizar
-- - Exige categoría/unidad activa cuando se crea o cambia de valor
-- - p_type: tipo del mantenedor desde el que se carga; solo crea y actualiza
--   artículos de ese tipo (decisión de Jesús, 2026-12-03)
-- ============================================================

CREATE OR REPLACE FUNCTION public.bulk_upsert_products(p_rows JSONB, p_type TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_created         INT := 0;
  v_updated         INT := 0;
  v_row             RECORD;
  v_elem            JSONB;
  v_existing        public.products%ROWTYPE;
  v_code            TEXT;
  v_type            TEXT;
  v_name            TEXT;
  v_category_id     UUID;
  v_cat_active      BOOLEAN;
  v_unit            TEXT;
  v_unit_active     BOOLEAN;
  v_description     TEXT;
  v_raw_cost        NUMERIC;
  v_cost            NUMERIC(12,2);
  v_raw_margin      NUMERIC;
  v_margin          NUMERIC(5,2);
  v_is_active       BOOLEAN;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'No autorizado: solo administradores pueden ejecutar la carga masiva'
      USING ERRCODE = '42501';
  END IF;

  IF p_type IS NULL OR p_type NOT IN ('Producto', 'Servicio', 'Material') THEN
    RAISE EXCEPTION 'p_type debe ser Producto, Servicio o Material (recibido: %)',
      COALESCE(p_type, 'null')
      USING ERRCODE = '22023';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'p_rows debe ser un arreglo JSON (recibido: %)',
      COALESCE(jsonb_typeof(p_rows), 'null')
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_rows) = 0 THEN
    RETURN jsonb_build_object('created', 0, 'updated', 0);
  END IF;

  IF jsonb_array_length(p_rows) > 2000 THEN
    RAISE EXCEPTION 'El lote supera el máximo permitido de 2000 filas'
      USING ERRCODE = '22023';
  END IF;

  -- Evitar códigos repetidos dentro del mismo lote
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_rows) AS e
    GROUP BY UPPER(TRIM(COALESCE(e->>'code', '')))
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'El lote contiene códigos repetidos'
      USING ERRCODE = '22023';
  END IF;

  FOR v_row IN
    SELECT elem, ord
    FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS t(elem, ord)
  LOOP
    v_elem := v_row.elem;

    IF jsonb_typeof(v_elem) <> 'object' THEN
      RAISE EXCEPTION 'Fila %: cada elemento debe ser un objeto JSON', v_row.ord
        USING ERRCODE = '22023';
    END IF;

    v_code := UPPER(TRIM(COALESCE(v_elem->>'code', '')));
    IF v_code = '' THEN
      RAISE EXCEPTION 'Fila %: el código es obligatorio', v_row.ord
        USING ERRCODE = '22023';
    END IF;
    IF char_length(v_code) > 20 THEN
      RAISE EXCEPTION 'Fila %: el código "%" supera el máximo de 20 caracteres', v_row.ord, v_code
        USING ERRCODE = '22023';
    END IF;

    SELECT *
      INTO v_existing
      FROM public.products
     WHERE UPPER(TRIM(code)) = v_code
     LIMIT 1;

    IF FOUND THEN
      -- Regla: un código borrado no se resucita
      IF v_existing.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Fila %: el código % pertenece a un artículo eliminado', v_row.ord, v_code
          USING ERRCODE = '22023';
      END IF;

      -- Regla: cada mantenedor solo actualiza artículos de su propio tipo
      IF v_existing.type <> p_type THEN
        RAISE EXCEPTION 'Fila %: el código % es un %; no se puede cargar como %',
          v_row.ord, v_code, v_existing.type, p_type
          USING ERRCODE = '22023';
      END IF;

      -- Regla: el tipo no cambia al actualizar
      IF v_elem ? 'type' AND NULLIF(TRIM(v_elem->>'type'), '') IS NOT NULL THEN
        v_type := TRIM(v_elem->>'type');
        IF v_type <> v_existing.type THEN
          RAISE EXCEPTION 'Fila %: no se puede cambiar el tipo del código % (% -> %)',
            v_row.ord, v_code, v_existing.type, v_type
            USING ERRCODE = '22023';
        END IF;
      END IF;

      -- Nombre (opcional en update; si viene vacío no cambia)
      IF v_elem ? 'name' AND NULLIF(TRIM(v_elem->>'name'), '') IS NOT NULL THEN
        v_name := TRIM(v_elem->>'name');
      ELSE
        v_name := v_existing.name;
      END IF;

      -- Categoría (opcional en update; si cambia, la nueva debe estar activa)
      IF v_elem ? 'category_id' AND NULLIF(TRIM(v_elem->>'category_id'), '') IS NOT NULL THEN
        v_category_id := TRIM(v_elem->>'category_id')::UUID;
        SELECT is_active
          INTO v_cat_active
          FROM public.categories
         WHERE id = v_category_id
           AND deleted_at IS NULL;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Fila %: categoría no encontrada (%)', v_row.ord, v_category_id
            USING ERRCODE = '22023';
        END IF;
        IF v_category_id IS DISTINCT FROM v_existing.category_id AND NOT v_cat_active THEN
          RAISE EXCEPTION 'Fila %: no se puede asignar una categoría inactiva', v_row.ord
            USING ERRCODE = '22023';
        END IF;
      ELSE
        v_category_id := v_existing.category_id;
      END IF;

      -- Unidad (opcional en update; si cambia, la nueva debe estar activa)
      IF v_elem ? 'unit' AND NULLIF(TRIM(v_elem->>'unit'), '') IS NOT NULL THEN
        v_unit := TRIM(v_elem->>'unit');
        SELECT is_active
          INTO v_unit_active
          FROM public.units
         WHERE code = v_unit;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Fila %: unidad "%" no encontrada', v_row.ord, v_unit
            USING ERRCODE = '22023';
        END IF;
        IF v_unit IS DISTINCT FROM v_existing.unit AND NOT v_unit_active THEN
          RAISE EXCEPTION 'Fila %: la unidad "%" está inactiva', v_row.ord, v_unit
            USING ERRCODE = '22023';
        END IF;
      ELSE
        v_unit := v_existing.unit;
      END IF;

      -- Descripción (opcional en update)
      IF v_elem ? 'description' AND NULLIF(TRIM(v_elem->>'description'), '') IS NOT NULL THEN
        v_description := TRIM(v_elem->>'description');
      ELSE
        v_description := v_existing.description;
      END IF;

      -- Costo manual (opcional en update; negativo error; Material debe quedar > 0)
      IF v_elem ? 'manual_unit_cost'
         AND v_elem->'manual_unit_cost' IS NOT NULL
         AND jsonb_typeof(v_elem->'manual_unit_cost') <> 'null' THEN
        v_raw_cost := (v_elem->>'manual_unit_cost')::NUMERIC;
        IF v_raw_cost < 0 OR v_raw_cost > 9999999999.99 THEN
          RAISE EXCEPTION 'Fila %: costo manual fuera de rango (%)', v_row.ord, v_raw_cost
            USING ERRCODE = '22023';
        END IF;
        v_cost := ROUND(v_raw_cost, 2);
        IF v_existing.type = 'Material' AND v_cost <= 0 THEN
          RAISE EXCEPTION 'Fila %: el costo manual de un Material debe ser mayor a 0', v_row.ord
            USING ERRCODE = '22023';
        END IF;
      ELSE
        v_cost := v_existing.manual_unit_cost;
      END IF;

      -- Margen (opcional en update; rango 0..999.99)
      IF v_elem ? 'default_margin'
         AND v_elem->'default_margin' IS NOT NULL
         AND jsonb_typeof(v_elem->'default_margin') <> 'null' THEN
        v_raw_margin := (v_elem->>'default_margin')::NUMERIC;
        IF v_raw_margin < 0 OR v_raw_margin > 999.99 THEN
          RAISE EXCEPTION 'Fila %: margen fuera de rango (0 a 999.99)', v_row.ord
            USING ERRCODE = '22023';
        END IF;
        v_margin := ROUND(v_raw_margin, 2);
      ELSE
        v_margin := v_existing.default_margin;
      END IF;

      -- Estado activo (opcional en update)
      IF v_elem ? 'is_active'
         AND v_elem->'is_active' IS NOT NULL
         AND jsonb_typeof(v_elem->'is_active') <> 'null' THEN
        v_is_active := (v_elem->>'is_active')::BOOLEAN;
      ELSE
        v_is_active := v_existing.is_active;
      END IF;

      UPDATE public.products
         SET name             = v_name,
             category_id      = v_category_id,
             unit             = v_unit,
             description      = v_description,
             manual_unit_cost = v_cost,
             default_margin   = v_margin,
             is_active        = v_is_active,
             updated_at       = NOW()
       WHERE id = v_existing.id;

      v_updated := v_updated + 1;
    ELSE
      -- Creación: validar campos obligatorios
      v_name := NULLIF(TRIM(COALESCE(v_elem->>'name', '')), '');
      IF v_name IS NULL THEN
        RAISE EXCEPTION 'Fila %: el nombre es obligatorio para crear %', v_row.ord, v_code
          USING ERRCODE = '22023';
      END IF;

      -- Tipo vacío = el del mantenedor; cualquier otro se rechaza
      v_type := COALESCE(NULLIF(TRIM(COALESCE(v_elem->>'type', '')), ''), p_type);
      IF v_type <> p_type THEN
        RAISE EXCEPTION 'Fila %: tipo "%" no permitido para %; este mantenedor solo carga %',
          v_row.ord, v_type, v_code, p_type
          USING ERRCODE = '22023';
      END IF;

      v_unit := NULLIF(TRIM(COALESCE(v_elem->>'unit', '')), '');
      IF v_unit IS NULL THEN
        RAISE EXCEPTION 'Fila %: la unidad es obligatoria para crear %', v_row.ord, v_code
          USING ERRCODE = '22023';
      END IF;
      SELECT is_active
        INTO v_unit_active
        FROM public.units
       WHERE code = v_unit;
      IF NOT FOUND OR NOT v_unit_active THEN
        RAISE EXCEPTION 'Fila %: la unidad "%" no existe o está inactiva', v_row.ord, v_unit
          USING ERRCODE = '22023';
      END IF;

      IF v_elem ? 'category_id' AND NULLIF(TRIM(v_elem->>'category_id'), '') IS NOT NULL THEN
        v_category_id := TRIM(v_elem->>'category_id')::UUID;
        SELECT is_active
          INTO v_cat_active
          FROM public.categories
         WHERE id = v_category_id
           AND deleted_at IS NULL;
        IF NOT FOUND OR NOT v_cat_active THEN
          RAISE EXCEPTION 'Fila %: categoría no encontrada o inactiva', v_row.ord
            USING ERRCODE = '22023';
        END IF;
      ELSE
        v_category_id := NULL;
      END IF;

      v_description := NULLIF(TRIM(COALESCE(v_elem->>'description', '')), '');

      IF v_elem ? 'manual_unit_cost'
         AND v_elem->'manual_unit_cost' IS NOT NULL
         AND jsonb_typeof(v_elem->'manual_unit_cost') <> 'null' THEN
        v_raw_cost := (v_elem->>'manual_unit_cost')::NUMERIC;
        IF v_raw_cost < 0 OR v_raw_cost > 9999999999.99 THEN
          RAISE EXCEPTION 'Fila %: costo manual fuera de rango (%)', v_row.ord, v_raw_cost
            USING ERRCODE = '22023';
        END IF;
        v_cost := ROUND(v_raw_cost, 2);
      ELSE
        v_cost := NULL;
      END IF;

      IF v_type = 'Material' AND (v_cost IS NULL OR v_cost <= 0) THEN
        RAISE EXCEPTION 'Fila %: un Material nuevo requiere costo manual mayor a 0', v_row.ord
          USING ERRCODE = '22023';
      END IF;

      IF v_elem ? 'default_margin'
         AND v_elem->'default_margin' IS NOT NULL
         AND jsonb_typeof(v_elem->'default_margin') <> 'null' THEN
        v_raw_margin := (v_elem->>'default_margin')::NUMERIC;
        IF v_raw_margin < 0 OR v_raw_margin > 999.99 THEN
          RAISE EXCEPTION 'Fila %: margen fuera de rango (0 a 999.99)', v_row.ord
            USING ERRCODE = '22023';
        END IF;
        v_margin := ROUND(v_raw_margin, 2);
      ELSE
        v_margin := 30.00;
      END IF;

      IF v_elem ? 'is_active'
         AND v_elem->'is_active' IS NOT NULL
         AND jsonb_typeof(v_elem->'is_active') <> 'null' THEN
        v_is_active := (v_elem->>'is_active')::BOOLEAN;
      ELSE
        v_is_active := TRUE;
      END IF;

      INSERT INTO public.products (
        code, name, type, category_id, unit, description,
        manual_unit_cost, default_margin, is_active
      ) VALUES (
        v_code, v_name, v_type, v_category_id, v_unit, v_description,
        v_cost, v_margin, v_is_active
      );

      v_created := v_created + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('created', v_created, 'updated', v_updated);
END;
$$;

REVOKE ALL     ON FUNCTION public.bulk_upsert_products(JSONB, TEXT) FROM PUBLIC;
REVOKE ALL     ON FUNCTION public.bulk_upsert_products(JSONB, TEXT) FROM anon;
GRANT  EXECUTE ON FUNCTION public.bulk_upsert_products(JSONB, TEXT) TO authenticated;
