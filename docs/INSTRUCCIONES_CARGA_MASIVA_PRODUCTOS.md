# Tarea: carga masiva de productos, servicios y materiales desde Excel — CotiGrafic

Repo: `D:\proyectos\graph` (Next.js 14 App Router + Supabase). Antes de tocar nada lee
`docs/ARQUITECTURA.md`: es la referencia vigente y su §7 lista las reglas que no se rompen.
Trabaja en una rama nueva (`feat/carga-masiva-productos`) y entrega por PR. **No hagas commits
directo en `main`**: la tarea anterior (mantenedores) se hizo en `main` aunque se pidió rama, y
eso no debe repetirse.

## Objetivo

Que el administrador pueda **crear y actualizar en bloque** productos, servicios y materiales
desde un archivo Excel, sin tocar código ni cargar uno por uno. Decisiones de Jesús
(2026-12-01):

1. **Crear y actualizar.** Una fila cuyo código no existe crea el artículo, y una cuyo código ya
   existe lo actualiza.
2. **Solo datos básicos.** El archivo **no** trae receta (materiales, mano de obra ni
   indirectos). La receta se sigue armando en el formulario.
3. **Excel con plantilla.** El panel ofrece descargar una plantilla `.xlsx`, se llena y se sube.
   No se acepta CSV.
4. **Las imágenes quedan fuera.** Se siguen subiendo una por una desde el formulario.

Las reglas de §2 y §3 también las aprobó Jesús el 2026-12-01: todo o nada, celda vacía no
cambia nada, un código borrado no se resucita, el tipo no cambia, exportación de ida y vuelta,
sin borrado masivo y categoría por nombre.

**Actualización 2026-12-03 (Jesús):** la carga ya no tiene entrada en la barra lateral y **cada
mantenedor carga solo su propio tipo** (Productos, Servicios o Materiales). Implementado con
`?tipo=` en la página, el parámetro `tipo` en la ruta y `p_type` en el RPC; ver ARQUITECTURA §7.20.

## Estado actual (verificado el 2026-12-01)

- **No existe** ni importación ni exportación de catálogo. `src/lib/excel-export.ts` exporta
  una sola cotización. `exceljs` (^4.4) y `zod` ya son dependencias: **no agregues otra librería
  de Excel**.
- `scripts/import-services.ts` y `scripts/import_excel_costs.js` están **obsoletos y son
  peligrosos**: el primero borra todos los Servicio y escribe en la tabla muerta `materials`, y
  el segundo usa la librería `xlsx`, que no está instalada. **No los reutilices ni los
  ejecutes.** Si quieres, toma la idea de lectura con exceljs y nada más.
- Columnas de `products` (`src/types/supabase.ts:285-350`): `code, name, type, category_id,
  description, unit, image_url, manual_unit_cost, default_margin, is_active, deleted_at`, más
  `id`, `created_at` y `updated_at`.
  - `code` es **UNIQUE global** (`supabase/legacy/schema.sql:39`): las filas con `deleted_at`
    **siguen ocupando su código**. Según ese esquema es `VARCHAR(20)` y ninguna migración lo
    cambia. **Confírmalo en producción** (`information_schema.columns`) antes de fijar el tope.
  - `name` no es único. CHECK `products_type_valid`: `Producto | Servicio | Material`.
  - FK `fk_products_unit` → `units(code)`. **No mira `is_active`**: la base acepta una unidad
    inactiva, así que la regla §7.16 la tiene que imponer la validación.
  - `default_margin NUMERIC(5,2)` (máximo 999.99) y `manual_unit_cost NUMERIC(12,2)`.
- El formulario guarda desde el navegador con supabase-js bajo RLS
  (`CatalogFormPage.tsx:133-241`), sin transacción. RLS: solo `is_admin()` escribe en
  `products` (`20260909101500_f1_rls_isolation.sql:67-68`).
- `categories.name` **no es único** (`slug` sí). `units.code` lleva tildes, espacios y barras
  (`m²`, `hora-técnico / visita`), y hay casi duplicados (`ml` / `m lineal`).

## Qué construir

### 1. Dos descargas desde el panel

- **«Descargar plantilla»**: un `.xlsx` vacío con la hoja `Productos` y los encabezados de
  abajo.
- **«Exportar catálogo»**: el mismo formato, lleno con todos los artículos no borrados
  (`deleted_at IS NULL`), activos e inactivos. **Es la vía para actualizar**: se exporta, se
  corrigen precios o márgenes y se vuelve a subir. Lo que se exporta tiene que poder subirse
  tal cual sin errores y sin cambios.
- Las dos llevan una hoja `Listas` (puede ir oculta) con las **categorías y unidades activas**,
  y **validación de datos** (lista desplegable) en las columnas Tipo, Categoría, Unidad y Activo.
  exceljs lo soporta con `dataValidations`.

Columnas, en este orden:

| Columna | Campo | Al crear | Notas |
|---|---|---|---|
| Código | `code` | obligatorio | Se normaliza con `trim` y MAYÚSCULAS. Es la llave: decide si se crea o se actualiza |
| Nombre | `name` | obligatorio | |
| Tipo | `type` | obligatorio | `Producto`, `Servicio` o `Material`. **No se cambia al actualizar** (ver §2) |
| Categoría | `category_id` | opcional | Se escribe el **nombre**, que se resuelve contra las categorías activas sin distinguir mayúsculas ni tildes |
| Unidad | `unit` | obligatorio | Se escribe el **código** de `units`, exacto, tal como sale en la lista |
| Descripción | `description` | opcional | |
| Costo manual (S/) | `manual_unit_cost` | obligatorio y > 0 si es Material | Ver §2 sobre el costo cero |
| Margen (%) | `default_margin` | opcional (30 si va vacío) | Entre 0 y 999.99 |
| Activo | `is_active` | opcional («Sí» si va vacío) | `Sí` / `No` |

Las columnas `image_url`, `deleted_at` y la receta **no están en el archivo y la carga nunca
las toca**.

### 2. Reglas de la carga

- **Celda vacía al actualizar = no cambia.** Para vaciar un campo se usa el formulario. Así una
  plantilla con solo Código y Margen sirve para un ajuste masivo de márgenes.
- **Código de un artículo borrado** (`deleted_at` no nulo): la fila es un **error**, con el
  mensaje «el código X pertenece a un artículo eliminado». **No se resucita en silencio.**
- **Código repetido dentro del mismo archivo**: error en las dos filas.
- **El tipo no cambia al actualizar.** Un Material puede estar referenciado por
  `product_materials.material_id`; convertirlo en Producto rompería esas recetas. Si el tipo del
  archivo difiere del guardado, la fila es error.
- **Categoría o unidad inactiva**: es error en una fila que crea, o que **cambia** a ese valor.
  Si la fila actualiza un artículo que ya la tenía y no la cambia, pasa (igual que el formulario,
  §7.16). Una categoría con dos coincidencias por nombre también es error, y el mensaje dice
  cuáles son.
- **Números**: se aceptan las celdas numéricas. Si viene texto, se quita `S/` y los espacios,
  y la coma se toma como separador decimal (`12,50`). Texto con punto **y** coma a la vez
  (`1.234,50`) se rechaza por ambiguo, con el mensaje correspondiente. Negativos: error.
- **Avisos que no bloquean la carga** (§4.2 y §7.3):
  - Un Producto o Servicio que queda **sin costo manual y sin receta** cotiza a S/ 0 y
    **desaparece del catálogo público** hasta que tenga uno de los dos: se avisa por fila.
  - Poner costo manual a un artículo **que ya tiene receta** hace que ese costo **reemplace** a
    los materiales e indirectos «otros» (la mano de obra se sigue sumando): se avisa por fila.
- **La receta nunca se toca.** La carga no hace borrar-y-reinsertar sobre ninguna tabla de
  receta, así que el riesgo de §7.11 no aplica. Que siga así.

### 3. Flujo en dos pasos: previsualizar y confirmar

1. El admin sube el archivo. El **servidor** lo lee, lo valida entero y devuelve una
   previsualización fila por fila: **crear · actualizar (con los campos que cambian, antes →
   después) · sin cambios · error (con el motivo)**, más los avisos.
2. **Si hay un solo error, no se aplica nada**: el botón «Aplicar» queda deshabilitado hasta
   que se corrija el archivo y se suba de nuevo. Es todo o nada.
3. Al confirmar, el servidor **vuelve a validar** (el catálogo pudo cambiar entretanto) y aplica
   todo **en una sola transacción**. Al terminar muestra cuántos artículos creó y cuántos
   actualizó.

Una sola pantalla, `src/app/dashboard/carga-masiva/page.tsx`, con su enlace en
`src/components/Sidebar.tsx`. Pon también un botón hacia ella en los listados de productos,
servicios y materiales. Usa los estilos de `globals.css` y `ToastProvider`. **Sin Tailwind ni
librerías de componentes.**

### 4. Servidor y base

- **Ruta** `POST /api/admin/products/import` con dos modos, `preview` y `apply`, que reciba el
  archivo en `multipart/form-data`. Tope de **2 MB y 2000 filas**. Verifica que sea admin con
  `src/lib/auth/guards.ts`, como las rutas existentes. **Usa la sesión del usuario, no el
  service role**, para que siga mandando la RLS. Si por algún motivo necesitas el service role,
  declara `force-dynamic` (§7.14).
- **Las descargas** (plantilla y exportación) pueden generarse en el navegador con exceljs,
  porque el admin ya puede leer el catálogo, o en una ruta `GET` del mismo prefijo. Lo que te
  resulte más simple.
- **La lógica de lectura y validación va en una función pura**, `src/lib/product-import.ts`, que
  reciba filas y el catálogo vigente (códigos, categorías y unidades) y devuelva el plan. Así se
  prueba con Vitest sin base ni Excel.
- **La aplicación transaccional va en un RPC** nuevo, `bulk_upsert_products(p_rows jsonb)`, con
  su migración (`supabase migration new bulk_upsert_products`):
  - `SECURITY INVOKER`, `SET search_path = public`, y al inicio `IF NOT public.is_admin() THEN
    RAISE EXCEPTION`.
  - Vuelve a validar en SQL lo que la base puede imponer: tipo inmutable, código borrado,
    unidad activa. La regla vive en cada capa (§7.10).
  - `INSERT` de las nuevas y `UPDATE` de las existentes solo en las columnas que vengan. **No
    uses `INSERT … ON CONFLICT DO UPDATE` a ciegas**: pisaría con nulos los campos vacíos y
    revive los borrados.
  - Recuerda la lección de §6.3(b): si en algún momento redefines la función con
    `CREATE OR REPLACE`, arrastra el `SECURITY`, el `search_path` y la guarda.
- Regenera `src/types/supabase.ts` (`npm run db:types`) si tienes acceso. Si no, edítalo a mano
  y anótalo en el PR.

## Fuera de alcance

- La receta (materiales, mano de obra e indirectos) y las imágenes.
- Borrar o desactivar en bloque artículos que **no** vengan en el archivo. Lo que no está en el
  archivo no se toca.
- Crear categorías o unidades desde el archivo: se crean en sus mantenedores.
- El motor de precios (`buildCatalogPricing`, `calculations.ts`) y los scripts de `scripts/`.

## Criterios de aceptación

1. Con «Exportar catálogo» y sin editar nada, al subir el archivo la previsualización dice
   «sin cambios» en todas las filas.
2. Una plantilla con 3 filas nuevas (un Producto, un Servicio y un Material) las crea, y salen en
   sus listados con la categoría y la unidad correctas. El Material sin costo da error; el
   Producto sin costo da aviso y no sale en el catálogo público.
3. Un archivo con solo Código y Margen para 5 artículos existentes cambia solo esos márgenes:
   ni el nombre, ni la descripción, ni la imagen, ni la receta cambian (cuenta las filas de las
   tres tablas de receta antes y después).
4. Un archivo con 10 filas buenas y 1 mala (código de un artículo borrado, tipo cambiado,
   unidad inactiva o código repetido) no aplica **nada**, y la previsualización señala la fila
   mala con su motivo.
5. Si una fila falla en la base durante `apply`, ninguna queda aplicada (prueba la transacción
   forzando el fallo).
6. Un usuario autenticado que **no** es admin recibe rechazo en la ruta y en el RPC. Pruébalo con
   su sesión, no con el service role (§7.13).
7. `npm run typecheck`, `npm run lint`, `npm run test` y `npm run build` terminan en verde, con
   pruebas de Vitest para `product-import.ts`: números con coma, celda vacía al actualizar,
   tipo cambiado, categoría ambigua, unidad inactiva, código repetido y código borrado.
8. La migración aplica limpia sobre una base local (`supabase db reset`).

## Cómo entregar

- Haz commits chicos por paso: RPC, función de validación con pruebas, ruta, descargas,
  pantalla.
- Abre un PR contra `main` con los pasos para probar cada criterio y la salida de los cuatro
  comandos.
- **No apliques la migración en producción** sin el visto bueno de Jesús. Antes, comparte el
  largo real de `products.code` y cuántos artículos hay con `deleted_at` no nulo.
- Actualiza `docs/ARQUITECTURA.md`: §2 (la ruta y la pantalla nuevas), §7 (una regla nueva: la
  carga masiva es todo o nada, no resucita borrados, no cambia el tipo y no toca la receta) y §8
  (estado). Añade también una entrada en `docs/RESUMEN_CAMBIOS.md`.
