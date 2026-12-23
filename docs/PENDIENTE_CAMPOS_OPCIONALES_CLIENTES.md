# Pendiente: campos opcionales en el mantenedor de clientes

**Estado:** decisión abierta, se está consultando con el cliente. **No implementar todavía.**
**Fecha:** 2026-11-09 · **Responsable:** Jesús

## Qué pide el cliente

Poder agregar campos opcionales a la ficha de cliente según los vaya necesitando, editar el
nombre del campo y su valor. Ejemplo: agrega el campo «Ciudad» y en un cliente pone «Lima».
No quiere que se definan todos los campos ahora.

## Cómo está hoy

La tabla `clients` tiene `name, ruc, email, phone, address, notes`, más `id`, `created_at`,
`updated_at` y `deleted_at`. Las pantallas son `src/app/dashboard/clientes/` (`ClientModal.tsx`,
`ClientTable.tsx` y `[id]/`). La ruta `src/app/api/client/quotations/route.ts:245` hace `upsert`
de clientes: cualquier solución debe comprobar que ese upsert no borre los campos nuevos.

## Opciones planteadas

| Opción | Cómo se ve | A favor | En contra |
|---|---|---|---|
| **A. Campos ya creados** (propuesta de Jesús) | Se crean, por ejemplo, 5 campos extra con nombre editable («Campo 1»…). El cliente les pone nombre cuando los necesita | Lo más simple de construir y de usar. Cada campo es una columna: se filtra y se exporta sin trabajo extra | El número de campos es fijo; si necesita más, hay que desarrollar |
| **B. El cliente crea los campos** | Un mantenedor «Campos de cliente»: agrega «Ciudad» y aparece en todas las fichas | No tiene tope y el nombre es uno solo para todos | Construirlo cuesta más, y filtrar o exportar exige trabajo adicional |
| **C. Campos libres por ficha** | Cada cliente tiene su propia lista «nombre: valor» | Lo más flexible | El mismo dato termina con nombres distintos («Ciudad», «ciudad», «Cuidad»), y no se puede filtrar ni exportar ordenadamente |

## Riesgo a resolver con cualquier opción

**Renombrar un campo que ya tiene datos.** Si «Ciudad» tiene «Lima» en 40 clientes y se renombra
«Rubro», esas fichas pasan a decir «Rubro: Lima». Regla sugerida: el nombre se edita libremente
mientras ningún cliente tenga un valor en ese campo; después, solo se corrige, y la pantalla
avisa cuántos clientes se verían afectados. Igual que categorías y unidades (ver
`INSTRUCCIONES_MANTENEDOR_CATEGORIAS_UNIDADES.md`), los campos **no se eliminan, se desactivan**.

## Preguntas para el cliente

1. ¿Cuántos campos cree que llegaría a usar? Si son menos de 10, la opción A alcanza.
2. ¿Necesita filtrar o exportar por esos campos (por ejemplo, «todos los clientes de Lima»)?
3. ¿Quién les pone nombre: solo el administrador o también su equipo?

## Siguiente paso

Con la respuesta del cliente, escribir las instrucciones para el agente desarrollador, con el
mismo formato que `INSTRUCCIONES_MANTENEDOR_CATEGORIAS_UNIDADES.md`.
