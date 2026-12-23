// ============================================================
// CotiGrafix — Lógica pura de validación y plan de carga masiva
// Sin dependencias de IO, ExcelJS ni Supabase para probarse con Vitest.
// ============================================================

export type ProductType = "Producto" | "Servicio" | "Material";

export const PRODUCT_TYPES: readonly ProductType[] = ["Producto", "Servicio", "Material"];
export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_PRODUCT_CODE_LENGTH = 20; // VARCHAR(20) en products.code
export const MAX_MARGIN_PERCENT = 999.99; // NUMERIC(5,2)
export const MAX_UNIT_COST = 9999999999.99; // NUMERIC(12,2)

export const PRODUCT_IMPORT_HEADERS = [
  "Código",
  "Nombre",
  "Tipo",
  "Categoría",
  "Unidad",
  "Descripción",
  "Costo manual (S/)",
  "Margen (%)",
  "Activo",
] as const;

export interface RawImportRow {
  rowNumber: number;
  code?: unknown;
  name?: unknown;
  type?: unknown;
  category?: unknown;
  unit?: unknown;
  description?: unknown;
  manual_unit_cost?: unknown;
  default_margin?: unknown;
  is_active?: unknown;
}

export interface ExistingProductSnapshot {
  id: string;
  code: string;
  name: string;
  type: ProductType;
  category_id: string | null;
  unit: string;
  description: string | null;
  manual_unit_cost: number | null;
  default_margin: number | null;
  is_active: boolean;
  deleted_at: string | null;
  hasRecipe: boolean;
}

export interface CategorySnapshot {
  id: string;
  name: string;
  is_active: boolean;
  deleted_at: string | null;
}

export interface UnitSnapshot {
  code: string;
  label: string;
  is_active: boolean;
}

export interface CatalogSnapshot {
  products: ExistingProductSnapshot[];
  categories: CategorySnapshot[];
  units: UnitSnapshot[];
}

export interface FieldChange {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface UpsertProductPayload {
  code: string;
  name?: string;
  type?: ProductType;
  category_id?: string | null;
  unit?: string;
  description?: string | null;
  manual_unit_cost?: number | null;
  default_margin?: number;
  is_active?: boolean;
}

export type PlannedRowAction = "create" | "update" | "unchanged" | "error";

export interface PlannedImportRow {
  rowNumber: number;
  code: string;
  name: string;
  type: ProductType | string;
  action: PlannedRowAction;
  changes: FieldChange[];
  errors: string[];
  warnings: string[];
  payload?: UpsertProductPayload;
}

export interface ProductImportPlan {
  rows: PlannedImportRow[];
  summary: {
    total: number;
    toCreate: number;
    toUpdate: number;
    unchanged: number;
    errors: number;
    warnings: number;
    canApply: boolean;
  };
  payloadRows: UpsertProductPayload[];
}

/** Normaliza texto para comparar nombres de categoría sin distinguir mayúsculas ni tildes. */
export function normalizeLookupText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function asTrimmedString(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "string") return raw.trim();
  if (typeof raw === "number" || typeof raw === "boolean") return String(raw).trim();
  return String(raw).trim();
}

export function isBlankImportRow(row: RawImportRow): boolean {
  return (
    asTrimmedString(row.code) === "" &&
    asTrimmedString(row.name) === "" &&
    asTrimmedString(row.type) === "" &&
    asTrimmedString(row.category) === "" &&
    asTrimmedString(row.unit) === "" &&
    asTrimmedString(row.description) === "" &&
    asTrimmedString(row.manual_unit_cost) === "" &&
    asTrimmedString(row.default_margin) === "" &&
    asTrimmedString(row.is_active) === ""
  );
}

type NumberParseResult =
  | { kind: "empty" }
  | { kind: "value"; value: number }
  | { kind: "error"; message: string };

export function parseImportNumber(raw: unknown, fieldLabel: string): NumberParseResult {
  if (raw === null || raw === undefined) return { kind: "empty" };

  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      return { kind: "error", message: `${fieldLabel} no es un número válido` };
    }
    if (raw < 0) {
      return { kind: "error", message: `${fieldLabel} no puede ser negativo` };
    }
    return { kind: "value", value: Math.round(raw * 100) / 100 };
  }

  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return { kind: "empty" };

    // Quitar prefijo S/ y espacios (incluidos espacios no separables)
    const stripped = trimmed.replace(/s\//gi, "").replace(/[\s\u00a0]+/g, "");
    if (!stripped) return { kind: "empty" };

    // Rechazar mezcla de punto y coma (ej: 1.234,50 o 1,234.50) por ambigua
    if (stripped.includes(".") && stripped.includes(",")) {
      return {
        kind: "error",
        message: `${fieldLabel} ("${trimmed}") mezcla punto y coma y resulta ambiguo; usa solo coma o solo punto decimal`,
      };
    }

    const normalized = stripped.replace(",", ".");
    if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
      return {
        kind: "error",
        message: `${fieldLabel} ("${trimmed}") no tiene un formato numérico válido`,
      };
    }

    const num = Number(normalized);
    if (!Number.isFinite(num)) {
      return { kind: "error", message: `${fieldLabel} ("${trimmed}") no es un número válido` };
    }
    if (num < 0) {
      return { kind: "error", message: `${fieldLabel} no puede ser negativo` };
    }
    return { kind: "value", value: Math.round(num * 100) / 100 };
  }

  return { kind: "error", message: `${fieldLabel} tiene un tipo de celda inválido` };
}

type BooleanParseResult =
  | { kind: "empty" }
  | { kind: "value"; value: boolean }
  | { kind: "error"; message: string };

export function parseImportBoolean(raw: unknown): BooleanParseResult {
  if (raw === null || raw === undefined) return { kind: "empty" };
  if (typeof raw === "boolean") return { kind: "value", value: raw };

  const normalized = normalizeLookupText(asTrimmedString(raw));
  if (!normalized) return { kind: "empty" };

  if (["si", "true", "1", "activo", "activa", "yes"].includes(normalized)) {
    return { kind: "value", value: true };
  }
  if (["no", "false", "0", "inactivo", "inactiva"].includes(normalized)) {
    return { kind: "value", value: false };
  }

  return {
    kind: "error",
    message: `Valor inválido en Activo ("${asTrimmedString(raw)}"); usa "Sí" o "No"`,
  };
}

function parseProductType(raw: unknown): { kind: "empty" } | { kind: "value"; value: ProductType } | { kind: "error"; message: string } {
  const s = asTrimmedString(raw);
  if (!s) return { kind: "empty" };

  const norm = normalizeLookupText(s);
  if (norm === "producto") return { kind: "value", value: "Producto" };
  if (norm === "servicio") return { kind: "value", value: "Servicio" };
  if (norm === "material") return { kind: "value", value: "Material" };

  return {
    kind: "error",
    message: `Tipo inválido ("${s}"); debe ser Producto, Servicio o Material`,
  };
}

function formatNumberForDiff(val: number | null | undefined): string {
  if (val === null || val === undefined) return "(vacío)";
  return Number(val).toFixed(2);
}

/**
 * Evalúa todas las filas contra el catálogo vigente y genera el plan completo
 * de previsualización/aplicación sin mutar nada.
 */
/** Nombre del mantenedor de cada tipo, para los mensajes que mandan a cargar desde otro lado. */
export const PRODUCT_TYPE_MAINTAINER: Record<ProductType, string> = {
  Producto: "Productos",
  Servicio: "Servicios",
  Material: "Materiales",
};

export function isProductType(value: unknown): value is ProductType {
  return typeof value === "string" && (PRODUCT_TYPES as readonly string[]).includes(value);
}

/**
 * `scopeType` es el tipo del mantenedor desde el que se carga (decisión de Jesús, 2026-12-03):
 * cada mantenedor solo crea y actualiza artículos de su propio tipo.
 */
export function planProductImport(
  rawRows: RawImportRow[],
  catalog: CatalogSnapshot,
  scopeType: ProductType
): ProductImportPlan {
  const nonBlankRows = rawRows.filter((r) => !isBlankImportRow(r));

  // Índices de consulta rápida sobre el catálogo
  const productByCode = new Map<string, ExistingProductSnapshot>();
  for (const prod of catalog.products) {
    productByCode.set(prod.code.trim().toUpperCase(), prod);
  }

  const categoriesById = new Map<string, CategorySnapshot>();
  const categoriesByNormName = new Map<string, CategorySnapshot[]>();
  for (const cat of catalog.categories) {
    if (cat.deleted_at !== null) continue;
    categoriesById.set(cat.id, cat);
    const key = normalizeLookupText(cat.name);
    const list = categoriesByNormName.get(key) ?? [];
    list.push(cat);
    categoriesByNormName.set(key, list);
  }

  const unitsByCode = new Map<string, UnitSnapshot>();
  for (const u of catalog.units) {
    unitsByCode.set(u.code.trim(), u);
  }

  // Contar códigos normalizados para marcar repetidos en TODAS las filas afectadas
  const codeCount = new Map<string, number>();
  for (const r of nonBlankRows) {
    const code = asTrimmedString(r.code).toUpperCase();
    if (code) {
      codeCount.set(code, (codeCount.get(code) ?? 0) + 1);
    }
  }

  const plannedRows: PlannedImportRow[] = [];

  for (const raw of nonBlankRows) {
    const errors: string[] = [];
    const warnings: string[] = [];
    const changes: FieldChange[] = [];

    const code = asTrimmedString(raw.code).toUpperCase();
    if (!code) {
      errors.push("El código es obligatorio");
    } else {
      if (code.length > MAX_PRODUCT_CODE_LENGTH) {
        errors.push(`El código "${code}" supera el máximo de ${MAX_PRODUCT_CODE_LENGTH} caracteres (${code.length})`);
      }
      if ((codeCount.get(code) ?? 0) > 1) {
        errors.push(`El código ${code} está repetido dentro del archivo`);
      }
    }

    const existing = code ? productByCode.get(code) : undefined;

    if (existing && existing.deleted_at !== null) {
      errors.push(`El código ${code} pertenece a un artículo eliminado`);
    }

    const rawName = asTrimmedString(raw.name);
    const parsedType = parseProductType(raw.type);
    const rawCategory = asTrimmedString(raw.category);
    const rawUnit = asTrimmedString(raw.unit);
    const rawDescription = asTrimmedString(raw.description);
    const parsedCost = parseImportNumber(raw.manual_unit_cost, "Costo manual (S/)");
    const parsedMargin = parseImportNumber(raw.default_margin, "Margen (%)");
    const parsedActive = parseImportBoolean(raw.is_active);

    if (parsedType.kind === "error") errors.push(parsedType.message);

    // Alcance del mantenedor: solo artículos del mismo tipo
    const scopeLabel = PRODUCT_TYPE_MAINTAINER[scopeType];
    const outOfScopeExisting = existing && existing.deleted_at === null && existing.type !== scopeType;
    if (outOfScopeExisting) {
      errors.push(
        `El código ${code} es un ${existing.type}: cárgalo desde ${PRODUCT_TYPE_MAINTAINER[existing.type]}`
      );
    } else if (!existing && parsedType.kind === "value" && parsedType.value !== scopeType) {
      // (en un artículo existente del mismo tipo, un Tipo distinto ya es «cambio de tipo»)
      errors.push(
        `Tipo "${parsedType.value}" no permitido aquí: en ${scopeLabel} solo se cargan artículos de tipo ${scopeType}`
      );
    }
    if (parsedCost.kind === "error") errors.push(parsedCost.message);
    if (parsedMargin.kind === "error") errors.push(parsedMargin.message);
    if (parsedActive.kind === "error") errors.push(parsedActive.message);

    // Validar rango de números si se parsearon bien
    if (parsedCost.kind === "value" && parsedCost.value > MAX_UNIT_COST) {
      errors.push(`El costo manual (${parsedCost.value}) supera el máximo permitido`);
    }
    if (parsedMargin.kind === "value" && parsedMargin.value > MAX_MARGIN_PERCENT) {
      errors.push(`El margen (${parsedMargin.value}%) debe estar entre 0 y ${MAX_MARGIN_PERCENT}`);
    }

    if (existing && existing.deleted_at === null) {
      // ── ACTUALIZACIÓN ─────────────────────────────────────────
      if (!outOfScopeExisting && parsedType.kind === "value" && parsedType.value !== existing.type) {
        errors.push(
          `No se puede cambiar el tipo de ${code} (actual: ${existing.type}, archivo: ${parsedType.value})`
        );
      }

      const effectiveType = existing.type;

      // Nombre
      let nextName = existing.name;
      if (rawName && rawName !== existing.name.trim()) {
        nextName = rawName;
        changes.push({
          field: "name",
          label: "Nombre",
          before: existing.name,
          after: rawName,
        });
      }

      // Categoría
      let nextCategoryId = existing.category_id;
      if (rawCategory) {
        const matches = categoriesByNormName.get(normalizeLookupText(rawCategory)) ?? [];
        // Si una de las coincidencias es la categoría que ya tiene el artículo, el nombre
        // no pide ningún cambio: no es ambiguo (la exportación de ida y vuelta debe pasar
        // aunque dos categorías compartan nombre, porque categories.name no es único).
        const keepsCurrent = matches.some((m) => m.id === existing.category_id);
        if (matches.length === 0) {
          errors.push(`Categoría "${rawCategory}" no encontrada`);
        } else if (keepsCurrent) {
          // sin cambio de categoría
        } else if (matches.length > 1) {
          const namesList = matches
            .map((m) => `"${m.name}"${m.is_active ? "" : " (inactiva)"}`)
            .join(", ");
          errors.push(`Categoría "${rawCategory}" es ambigua; coincide con: ${namesList}`);
        } else {
          const matchedCat = matches[0];
          if (matchedCat.id !== existing.category_id) {
            if (!matchedCat.is_active) {
              errors.push(`La categoría "${matchedCat.name}" está inactiva`);
            } else {
              const prevCatName = existing.category_id
                ? categoriesById.get(existing.category_id)?.name ?? "(sin nombre)"
                : "(sin categoría)";
              nextCategoryId = matchedCat.id;
              changes.push({
                field: "category_id",
                label: "Categoría",
                before: prevCatName,
                after: matchedCat.name,
              });
            }
          }
        }
      }

      // Unidad
      let nextUnit = existing.unit;
      if (rawUnit) {
        const matchedUnit = unitsByCode.get(rawUnit);
        if (!matchedUnit) {
          errors.push(`Unidad "${rawUnit}" no existe en el catálogo`);
        } else if (matchedUnit.code !== existing.unit) {
          if (!matchedUnit.is_active) {
            errors.push(`La unidad "${matchedUnit.code}" está inactiva`);
          } else {
            nextUnit = matchedUnit.code;
            changes.push({
              field: "unit",
              label: "Unidad",
              before: existing.unit,
              after: matchedUnit.code,
            });
          }
        }
      }

      // Descripción
      let nextDescription = existing.description;
      if (rawDescription && rawDescription !== (existing.description ?? "").trim()) {
        nextDescription = rawDescription;
        changes.push({
          field: "description",
          label: "Descripción",
          before: existing.description?.trim() || "(vacío)",
          after: rawDescription,
        });
      }

      // Costo manual
      let nextCost = existing.manual_unit_cost !== null ? Number(existing.manual_unit_cost) : null;
      if (parsedCost.kind === "value") {
        if (effectiveType === "Material" && parsedCost.value <= 0) {
          errors.push("El costo manual de un Material debe ser mayor a 0");
        } else {
          const prevCost =
            existing.manual_unit_cost !== null ? Math.round(Number(existing.manual_unit_cost) * 100) / 100 : null;
          if (prevCost === null || prevCost !== parsedCost.value) {
            nextCost = parsedCost.value;
            changes.push({
              field: "manual_unit_cost",
              label: "Costo manual (S/)",
              before: formatNumberForDiff(prevCost),
              after: formatNumberForDiff(parsedCost.value),
            });
          }
        }
      }

      // Margen
      let nextMargin = existing.default_margin !== null ? Number(existing.default_margin) : null;
      if (parsedMargin.kind === "value") {
        const prevMargin =
          existing.default_margin !== null ? Math.round(Number(existing.default_margin) * 100) / 100 : null;
        if (prevMargin === null || prevMargin !== parsedMargin.value) {
          nextMargin = parsedMargin.value;
          changes.push({
            field: "default_margin",
            label: "Margen (%)",
            before: prevMargin !== null ? `${prevMargin}%` : "(vacío)",
            after: `${parsedMargin.value}%`,
          });
        }
      }

      // Activo
      let nextActive = existing.is_active;
      if (parsedActive.kind === "value" && parsedActive.value !== existing.is_active) {
        nextActive = parsedActive.value;
        changes.push({
          field: "is_active",
          label: "Activo",
          before: existing.is_active ? "Sí" : "No",
          after: parsedActive.value ? "Sí" : "No",
        });
      }

      if (errors.length > 0) {
        plannedRows.push({
          rowNumber: raw.rowNumber,
          code,
          name: rawName || existing.name,
          type: parsedType.kind === "value" ? parsedType.value : existing.type,
          action: "error",
          changes,
          errors,
          warnings,
        });
        continue;
      }

      if (changes.length === 0) {
        plannedRows.push({
          rowNumber: raw.rowNumber,
          code,
          name: existing.name,
          type: existing.type,
          action: "unchanged",
          changes: [],
          errors: [],
          warnings: [],
        });
        continue;
      }

      // Avisos no bloqueantes al actualizar (§4.2 y §7.3)
      if (effectiveType !== "Material" && !existing.hasRecipe && (nextCost === null || nextCost <= 0)) {
        warnings.push(
          "Queda sin costo manual ni receta: cotizará a S/ 0 y no saldrá en el catálogo público."
        );
      }
      if (existing.hasRecipe && nextCost !== null && nextCost > 0) {
        warnings.push(
          "Tiene receta cargada: el costo manual reemplaza materiales e indirectos «otros» (mano de obra se sigue sumando)."
        );
      }

      const payload: UpsertProductPayload = { code };
      for (const ch of changes) {
        if (ch.field === "name") payload.name = nextName;
        if (ch.field === "category_id") payload.category_id = nextCategoryId;
        if (ch.field === "unit") payload.unit = nextUnit;
        if (ch.field === "description") payload.description = nextDescription;
        if (ch.field === "manual_unit_cost") payload.manual_unit_cost = nextCost;
        if (ch.field === "default_margin") payload.default_margin = nextMargin ?? 30;
        if (ch.field === "is_active") payload.is_active = nextActive;
      }

      plannedRows.push({
        rowNumber: raw.rowNumber,
        code,
        name: nextName,
        type: effectiveType,
        action: "update",
        changes,
        errors: [],
        warnings,
        payload,
      });
    } else if (!existing) {
      // ── CREACIÓN ──────────────────────────────────────────────
      if (!rawName) {
        errors.push("El nombre es obligatorio para crear un artículo");
      }

      // Tipo vacío = el del mantenedor; uno distinto ya se marcó como fuera de alcance
      const effectiveType: ProductType = parsedType.kind === "value" ? parsedType.value : scopeType;

      // Categoría (opcional)
      let categoryId: string | null = null;
      if (rawCategory) {
        const matches = categoriesByNormName.get(normalizeLookupText(rawCategory)) ?? [];
        if (matches.length === 0) {
          errors.push(`Categoría "${rawCategory}" no encontrada`);
        } else if (matches.length > 1) {
          const namesList = matches
            .map((m) => `"${m.name}"${m.is_active ? "" : " (inactiva)"}`)
            .join(", ");
          errors.push(`Categoría "${rawCategory}" es ambigua; coincide con: ${namesList}`);
        } else if (!matches[0].is_active) {
          errors.push(`La categoría "${matches[0].name}" está inactiva`);
        } else {
          categoryId = matches[0].id;
        }
      }

      // Unidad (obligatoria y activa)
      let unitCode = "";
      if (!rawUnit) {
        errors.push("La unidad es obligatoria");
      } else {
        const matchedUnit = unitsByCode.get(rawUnit);
        if (!matchedUnit) {
          errors.push(`Unidad "${rawUnit}" no existe en el catálogo`);
        } else if (!matchedUnit.is_active) {
          errors.push(`La unidad "${matchedUnit.code}" está inactiva`);
        } else {
          unitCode = matchedUnit.code;
        }
      }

      // Costo manual
      let costValue: number | null = null;
      if (parsedCost.kind === "value") {
        costValue = parsedCost.value;
      }
      if (effectiveType === "Material" && (costValue === null || costValue <= 0)) {
        errors.push("Un Material nuevo requiere un costo manual mayor a 0");
      }

      // Margen (default 30)
      const marginValue = parsedMargin.kind === "value" ? parsedMargin.value : 30;
      // Activo (default true)
      const activeValue = parsedActive.kind === "value" ? parsedActive.value : true;

      if (errors.length > 0) {
        plannedRows.push({
          rowNumber: raw.rowNumber,
          code: code || "(sin código)",
          name: rawName || "(sin nombre)",
          type: effectiveType,
          action: "error",
          changes: [],
          errors,
          warnings,
        });
        continue;
      }

      if (effectiveType !== "Material" && (costValue === null || costValue <= 0)) {
        warnings.push(
          "Se creará sin costo manual ni receta: cotizará a S/ 0 y no saldrá en el catálogo público."
        );
      }

      const payload: UpsertProductPayload = {
        code,
        name: rawName,
        type: effectiveType,
        category_id: categoryId,
        unit: unitCode,
        description: rawDescription || null,
        manual_unit_cost: costValue,
        default_margin: marginValue,
        is_active: activeValue,
      };

      plannedRows.push({
        rowNumber: raw.rowNumber,
        code,
        name: rawName,
        type: effectiveType,
        action: "create",
        changes: [],
        errors: [],
        warnings,
        payload,
      });
    } else {
      // existing && deleted_at !== null (ya se registró el error arriba)
      plannedRows.push({
        rowNumber: raw.rowNumber,
        code,
        name: rawName || existing.name,
        type: parsedType.kind === "value" ? parsedType.value : existing.type,
        action: "error",
        changes: [],
        errors,
        warnings,
      });
    }
  }

  let toCreate = 0;
  let toUpdate = 0;
  let unchanged = 0;
  let errorsCount = 0;
  let warningsCount = 0;
  const payloadRows: UpsertProductPayload[] = [];

  for (const r of plannedRows) {
    if (r.action === "create") {
      toCreate++;
      if (r.payload) payloadRows.push(r.payload);
    } else if (r.action === "update") {
      toUpdate++;
      if (r.payload) payloadRows.push(r.payload);
    } else if (r.action === "unchanged") {
      unchanged++;
    } else {
      errorsCount++;
    }
    if (r.warnings.length > 0) {
      warningsCount += r.warnings.length;
    }
  }

  return {
    rows: plannedRows,
    summary: {
      total: plannedRows.length,
      toCreate,
      toUpdate,
      unchanged,
      errors: errorsCount,
      warnings: warningsCount,
      canApply: plannedRows.length > 0 && errorsCount === 0 && (toCreate > 0 || toUpdate > 0),
    },
    payloadRows,
  };
}
