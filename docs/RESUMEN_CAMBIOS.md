# Resumen de Cambios y Actualizaciones del Sistema

A continuación se resumen las grandes etapas de desarrollo implementadas en CotiGrafix.

---

## 📥 Carga Masiva de Productos, Servicios y Materiales
*(Implementado el 1 de Diciembre de 2026)*

> [!TIP]
> **Excel de ida y vuelta**
> - Nueva opción **Carga masiva** en el panel, con un botón en los listados de productos, servicios y materiales (no va en la barra lateral, por decisión de Jesús, 2026-12-03).
> - **Cada mantenedor carga solo su tipo**: desde Materiales solo se crean y actualizan materiales, y lo mismo con Productos y Servicios. Una fila de otro tipo se marca como error.
> - **Descargar plantilla** para dar de alta artículos nuevos, o **Exportar** los del mantenedor para corregir precios, márgenes o nombres y volver a subir el mismo archivo.
> - Listas desplegables en Tipo, Categoría, Unidad y Activo, con solo las categorías y unidades activas.

> [!IMPORTANT]
> **Previsualizar antes de guardar, y todo o nada**
> - Al subir el archivo se muestra qué pasará con cada fila: crear, actualizar (con el antes y el después de cada campo), sin cambios o error.
> - Si una sola fila tiene error no se guarda nada; al confirmar, todo se aplica de una vez o nada.
> - El código decide si la fila crea o actualiza. Una celda vacía no cambia el dato existente.

> [!NOTE]
> **Lo que la carga no toca**
> - La receta (materiales, mano de obra e indirectos), las imágenes y los artículos que no vienen en el archivo.
> - No revive artículos eliminados ni cambia el tipo de un artículo existente.
> - Avisa, sin bloquear, cuando un producto queda sin costo (no saldrá en el catálogo público) o cuando el costo manual reemplazará una receta ya cargada.

---

## 🧩 Todos los Subcomponentes son Opcionales (SUBC)
*(Implementado el 21 de Septiembre de 2026)*

Se reestructuró por completo el modelo de componentes de las cotizaciones para que los clientes tengan control granular sobre cada uno de los subcomponentes que conforman un producto (materiales, mano de obra, producción, otros).

> [!TIP]
> **Control Granular y Transparente**
> - Ahora los clientes pueden ver exactamente de qué está compuesto un producto (precios de venta, nunca costos) y elegir qué componentes incluir o excluir de su compra.
> - La UI agrupa dinámicamente los subcomponentes bajo categorías claras: MATERIALES, MANO DE OBRA, PRODUCCIÓN, OTROS.

> [!IMPORTANT]
> **Nuevo Motor de Cotización y Base de Datos**
> - Se creó la tabla `quotation_item_components` para almacenar cada subcomponente asociado a un ítem de cotización, persistiendo su estado de inclusión (`is_included`), costo, margen y alcance.
> - El motor de cálculo (`pricing.ts` y `calculations.ts`) fue reescrito para soportar esta nueva estructura, manteniendo **compatibilidad total hacia atrás** con cotizaciones antiguas (fallback al sistema legado de tres filas fijas).
> - La API valida estrictamente que el cliente solo envíe qué componentes desea incluir, calculando siempre los precios en el servidor de forma segura.

> [!NOTE]
> **Mejoras UX Adicionales**
> - El campo de descripción libre u observación ("Notas") fue movido al inicio de cada ítem, por encima de los componentes, dándole mayor visibilidad.
> - La interfaz de administrador (`/dashboard/cotizaciones/[id]`) fue actualizada para soportar la carga, edición y guardado de esta nueva estructura dinámica, comportándose idénticamente a la vista del cliente pero mostrando márgenes y costos.

---

## 🎨 Rediseño UX/UI del Flujo de Cotización (Inspiración AliExpress)
*(Implementado el 14 de Septiembre de 2026)*

Se reestructuró la experiencia del usuario para enfocarse en la conversión, minimizando la fricción y dándole máxima visibilidad a los productos y precios.

> [!TIP]
> **Catálogo Inmediato (Hero Optimizado)**
> - Se comprimió la cabecera (Hero) reduciendo drásticamente su altura (~230px).
> - Se movió la sección explicativa "¿Cómo funciona?" a la parte inferior del catálogo.
> - **Resultado:** El usuario ve los productos inmediatamente al entrar sin tener que hacer scroll, y solo hay un botón condicional de "Ver mi cotización" si tiene ítems guardados.

> [!IMPORTANT]
> **Carrito Lateral Persistente (Landing Page)**
> - Se implementó un panel lateral derecho fijo a partir de `1000px` de ancho.
> - Al ir agregando productos, estos aparecen de inmediato en el panel lateral mostrando miniaturas, subtotal y total.
> - En móviles, se transformó en una "Bottom Bar" fija en la parte inferior de la pantalla.
> - Los ítems de precio cero (S/ 0.00) fueron ocultados del catálogo público.

> [!NOTE]
> **Cotizador Detallado (Pantalla `/cotizar`)**
> - **Inversión de Roles:** Ahora el detalle de los productos (con sus miniaturas de 80px) y el desglose de componentes de los servicios viven en la columna izquierda.
> - **Resumen Limpio:** El panel derecho pasó a ser exclusivamente un resumen transaccional (Total, advertencias, y botón de Generar Cotización) sin imágenes repetidas.
> - Se centralizó la lógica de las fotos en el componente `ProductThumbnail` para ser reutilizado de manera óptima por ambas pantallas sin duplicar esfuerzo de renderizado.

---

## 🛠 Unificación del Catálogo (Admin y Cliente)
*(Implementado el 14 de Septiembre de 2026)*

Se unificó la interfaz de selección de productos para que la experiencia de los administradores sea idéntica a la de los clientes, sin comprometer la seguridad de los datos.

> [!TIP]
> **Componente Reutilizable (`CatalogBrowser`)**
> - Se extrajo toda la lógica de filtrado (búsqueda de texto, chips de tipo de producto y chips de categorías) y la grilla de productos desde la pantalla principal hacia un componente compartido `CatalogBrowser`.
> - La barra de búsqueda ahora vive dentro del componente, manteniendo un estado interno limpio y acoplado visualmente.

> [!IMPORTANT]
> **Privilegios de Administrador Intactos**
> - El administrador **conserva su consulta privilegiada** (Server Component / Supabase directo) que incluye costos y márgenes (datos ocultos en el API público).
> - Se habilitó la prop `showCost` para que los administradores vean el costo unitario de los productos directamente en las tarjetas del catálogo.

> [!NOTE]
> **Limpieza y Optimización de Datos**
> - Se eliminó el bloque duplicado que cargaba `materials` por separado en la vista administrativa. Tras la migración de unificación, los materiales ya vienen en la tabla `products`, por lo que se purgó la lógica antigua que los insertaba dos veces en la grilla.

---

## ⚙️ Refinamiento del Administrador y Catálogo (ADM2)
*(Implementado el 14 de Septiembre de 2026)*

Se resolvieron errores de visualización y precios en el panel de administrador para asegurar consistencia y usabilidad con el nuevo componente de catálogo unificado.

> [!TIP]
> **Precios Reales en el Administrador**
> - Se implementó `buildCatalogPricing` para que el catálogo interno del admin refleje el precio de venta final exacto en base a los costos y márgenes de los productos, en lugar de mostrar `S/ 0.00`.

> [!IMPORTANT]
> **Ocultamiento de Productos sin Costo**
> - Ahora los productos cuyo costo unitario (`manual_unit_cost`) sea 0 o nulo se ocultan del catálogo en todas las pantallas (tanto para el cliente como para el admin).
> - Se integró una alerta exclusiva para el administrador que contabiliza de forma transparente cuántos productos se están ocultando por falta de costo.

> [!NOTE]
> **Mejoras Visuales de Grilla**
> - Se solucionó un defecto en CSS Grid que empujaba el carrito fuera de la pantalla en dispositivos pequeños (se configuró `min-width: 0` y apilamiento bajo 1000px).
> - Se incrementó el espaciado y el tamaño de las tarjetas a un `minmax(200px, 1fr)` en el grid, favoreciendo su legibilidad a zoom 100%.

---

## 🖼 Panel Interactivo con Miniaturas en Administrador (ADM3)
*(Implementado el 14 de Septiembre de 2026)*

Se trasladó la rica experiencia de las miniaturas visuales al panel lateral de creación de cotizaciones.

> [!TIP]
> **Consistencia Visual con el Cliente**
> - El resumen de costos del administrador fue rediseñado, ubicando el monto Total destacado arriba y habilitando el botón de Guardar como principal CTA (Call-to-Action).
> - Se reutilizó `QuoteItemThumb` para mostrar los productos seleccionados en una cuadrícula ilustrada.

> [!IMPORTANT]
> **Mantenimiento Seguro de Integridad (Error 42703 prevenido)**
> - Las fotos viajan al frontend (estado temporal) pero se omiten con precisión láser al interactuar con el backend, evitando estallar el motor de base de datos con columnas ajenas a la tabla transaccional.
> - La sincronización numérica está resguardada: los incrementos/decrementos hechos desde las nuevas miniaturas reescriben los componentes y márgenes técnicos con el mismo flujo sagrado que utiliza la tabla administrativa de precios.

---

## 👥 Módulo de Clientes (Mini-CRM)
*(Implementación previa)*

> [!TIP]
> **Base de Datos Protegida y Segura**
> - Se formalizó la tabla `clients` en `supabase/schema.sql` con una política de seguridad RLS (`auth_all_clients`).
> - Se creó un script de migración SQL (`supabase/migrations/clients_table.sql`) listo para asegurar que la tabla existe en cualquier entorno sin corromper datos.
> - Se actualizó TypeScript (`src/types/index.ts`) para incluir el tipo `Client`.

> [!IMPORTANT]
> **Directorio Centralizado de Clientes**
> - Se añadió un nuevo ícono 👥 **Clientes** a la barra lateral de navegación (Sidebar).
> - Se creó la vista `/dashboard/clientes`, un Server Component con un subcomponente cliente interactivo. 
> - Incluye un buscador en tiempo real para encontrar clientes rápidamente por nombre, RUC o correo, además de paginación para manejar cientos de registros sin lentitud.

> [!NOTE]
> **Perfil del Cliente (Vista Detallada 360°)**
> - Al hacer clic en un cliente, entras a `/dashboard/clientes/[id]`.
> - **Contacto:** Muestra su teléfono, dirección, correo y RUC de forma clara.
> - **Métricas de Venta:** Calcula automáticamente el **LTV (Monto Aprobado)** sumando todas sus cotizaciones con estado "Aceptada". También calcula su **Win Rate** (porcentaje de éxito).
> - **Histórico:** Incluye una tabla interactiva con todas las cotizaciones creadas para este cliente, permitiendo saltar directamente a ver cualquier cotización.

---

## ✨ Detalles Visuales, Portada y Accesibilidad (Sep 2026)
*(Afinando la experiencia de usuario y presentación pública)*

> [!TIP]
> **Carrusel de Banners Mejorado**
> - Se corrigió el problema del texto superpuesto con los controles de navegación. El texto descriptivo del banner ahora respeta el espacio del botón.
> - Se reemplazaron los chevrons predeterminados por versiones SVG dibujadas a mano, aumentando drásticamente su legibilidad y grosor, y se incrementó el tamaño del área interactiva (52px).

> [!IMPORTANT]
> **Accesos y Utilidad**
> - Se agregó un botón de acceso directo al "Panel" en la barra de navegación pública que solo se muestra a los administradores autenticados, permitiéndoles saltar rápidamente a la gestión interna.
> - Se redujo sutilmente (25%) el tamaño del botón de agregar al carrito en la tarjeta del producto público, engrosando y reduciendo al mismo tiempo su símbolo `+` para máxima nitidez visual.

