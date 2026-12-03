// ============================================================
// CotiGrafix — Generación y lectura de Excel (.xlsx) para catálogo
// Usa exceljs (^4.4). Sin librerías externas adicionales.
// ============================================================

import ExcelJS from "exceljs";
import {
  MAX_IMPORT_ROWS,
  PRODUCT_IMPORT_HEADERS,
  isBlankImportRow,
  normalizeLookupText,
  type CategorySnapshot,
  type ExistingProductSnapshot,
  type ProductType,
  type RawImportRow,
  type UnitSnapshot,
} from "./product-import";

export interface BuildCatalogExcelOptions {
  /** Tipo del mantenedor: la lista de Tipo solo lo ofrece a él y solo se exportan filas suyas. */
  scopeType: ProductType;
  categories: CategorySnapshot[];
  units: UnitSnapshot[];
  products?: ExistingProductSnapshot[];
}

function unwrapExcelCellValue(value: ExcelJS.CellValue): unknown {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "object") {
    if ("result" in value && value.result !== undefined) {
      return unwrapExcelCellValue(value.result as ExcelJS.CellValue);
    }
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("");
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text;
    }
    if ("error" in value) {
      return "";
    }
  }
  return String(value);
}

/**
 * Construye el libro .xlsx de plantilla (sin filas) o exportación de catálogo (con filas).
 * Incluye hoja oculta `Listas` y validaciones de datos desplegables en Tipo, Categoría, Unidad y Activo.
 */
export async function buildCatalogExcelBuffer({
  scopeType,
  categories,
  units,
  products = [],
}: BuildCatalogExcelOptions): Promise<Uint8Array> {
  const scopeTypes: readonly ProductType[] = [scopeType];
  const wb = new ExcelJS.Workbook();
  wb.creator = "CotiGrafix";
  wb.created = new Date();

  const ws = wb.addWorksheet("Productos", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  // Encabezados
  const headerRow = ws.addRow([...PRODUCT_IMPORT_HEADERS]);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.eachCell((cell) => {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF191919" },
    };
    cell.alignment = { vertical: "middle", horizontal: "left" };
  });
  headerRow.height = 24;

  // Mapa de categorías por id (incluye inactivas para exportar fielmente artículos existentes)
  const categoryNameById = new Map<string, string>();
  for (const c of categories) {
    if (c.deleted_at === null) {
      categoryNameById.set(c.id, c.name);
    }
  }

  // Filas de productos (solo en modo exportación)
  const activeProducts = products.filter((p) => p.deleted_at === null && p.type === scopeType);
  for (const p of activeProducts) {
    ws.addRow([
      p.code,
      p.name,
      p.type,
      p.category_id ? categoryNameById.get(p.category_id) ?? "" : "",
      p.unit,
      p.description ?? "",
      p.manual_unit_cost !== null && p.manual_unit_cost !== undefined ? Number(p.manual_unit_cost) : "",
      p.default_margin !== null && p.default_margin !== undefined ? Number(p.default_margin) : "",
      p.is_active ? "Sí" : "No",
    ]);
  }

  ws.columns = [
    { width: 18 }, // Código
    { width: 38 }, // Nombre
    { width: 14 }, // Tipo
    { width: 28 }, // Categoría
    { width: 24 }, // Unidad
    { width: 42 }, // Descripción
    { width: 18 }, // Costo manual (S/)
    { width: 14 }, // Margen (%)
    { width: 12 }, // Activo
  ];

  // Hoja oculta `Listas` con opciones activas
  const listsWs = wb.addWorksheet("Listas", { state: "hidden" });
  listsWs.addRow(["Tipos", "Categorías", "Unidades", "Activo"]);

  const activeCategories = categories
    .filter((c) => c.deleted_at === null && c.is_active)
    .map((c) => c.name)
    .sort((a, b) => a.localeCompare(b, "es"));

  const activeUnits = units
    .filter((u) => u.is_active)
    .map((u) => u.code)
    .sort((a, b) => a.localeCompare(b, "es"));

  const activeFlags = ["Sí", "No"];
  const maxListLen = Math.max(
    scopeTypes.length,
    activeCategories.length,
    activeUnits.length,
    activeFlags.length
  );

  for (let i = 0; i < maxListLen; i++) {
    listsWs.addRow([
      scopeTypes[i] ?? "",
      activeCategories[i] ?? "",
      activeUnits[i] ?? "",
      activeFlags[i] ?? "",
    ]);
  }

  // Validaciones desplegables en las filas de datos (al menos hasta la fila 500 o +200 extra)
  const validationEndRow = Math.max(501, activeProducts.length + 201);
  const typeRange = `=Listas!$A$2:$A$${scopeTypes.length + 1}`;
  const flagRange = `=Listas!$D$2:$D$3`;

  for (let rowIdx = 2; rowIdx <= validationEndRow; rowIdx++) {
    ws.getCell(`C${rowIdx}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: [typeRange],
      showErrorMessage: true,
      errorTitle: "Tipo inválido",
      error: `En este mantenedor solo se cargan artículos de tipo ${scopeType}.`,
    };

    if (activeCategories.length > 0) {
      ws.getCell(`D${rowIdx}`).dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [`=Listas!$B$2:$B$${activeCategories.length + 1}`],
        showErrorMessage: false,
      };
    }

    if (activeUnits.length > 0) {
      ws.getCell(`E${rowIdx}`).dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [`=Listas!$C$2:$C$${activeUnits.length + 1}`],
        showErrorMessage: true,
        errorTitle: "Unidad inválida",
        error: "Selecciona un código de unidad válido de la lista.",
      };
    }

    ws.getCell(`I${rowIdx}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: [flagRange],
      showErrorMessage: true,
      errorTitle: "Valor inválido",
      error: "Selecciona Sí o No.",
    };
  }

  const out = await wb.xlsx.writeBuffer();
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}

const HEADER_TO_FIELD: Record<string, keyof Omit<RawImportRow, "rowNumber">> = {
  codigo: "code",
  nombre: "name",
  tipo: "type",
  categoria: "category",
  unidad: "unit",
  descripcion: "description",
  "costo manual (s/)": "manual_unit_cost",
  "costo manual": "manual_unit_cost",
  "margen (%)": "default_margin",
  margen: "default_margin",
  activo: "is_active",
};

/**
 * Lee un buffer .xlsx, valida la estructura de encabezados y extrae las filas no vacías.
 */
export async function parseProductExcelBuffer(
  buffer: ArrayBuffer | Uint8Array
): Promise<RawImportRow[]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new Error("No se pudo leer el archivo Excel (.xlsx). Verifica que no esté dañado ni protegido.");
  }

  // Buscar hoja "Productos" (sin distinguir mayúsculas) o usar la primera si no se renombró
  const ws =
    wb.worksheets.find((s) => normalizeLookupText(s.name) === "productos") ?? wb.worksheets[0];

  if (!ws) {
    throw new Error("El archivo Excel no contiene hojas.");
  }

  const headerRow = ws.getRow(1);
  const colToField = new Map<number, keyof Omit<RawImportRow, "rowNumber">>();

  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const rawHeader = unwrapExcelCellValue(cell.value);
    const norm = normalizeLookupText(String(rawHeader ?? ""));
    const field = HEADER_TO_FIELD[norm];
    if (field) {
      colToField.set(colNumber, field);
    }
  });

  const hasCodeCol = Array.from(colToField.values()).includes("code");
  if (!hasCodeCol) {
    throw new Error(
      'El archivo no coincide con la plantilla: falta la columna "Código" en la primera fila de la hoja "Productos".'
    );
  }

  const rows: RawImportRow[] = [];

  for (let rowNum = 2; rowNum <= ws.rowCount; rowNum++) {
    const row = ws.getRow(rowNum);
    const parsed: RawImportRow = { rowNumber: rowNum };

    colToField.forEach((field, colNumber) => {
      const cell = row.getCell(colNumber);
      parsed[field] = unwrapExcelCellValue(cell.value);
    });

    if (isBlankImportRow(parsed)) continue;

    rows.push(parsed);
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new Error(`El archivo supera el máximo permitido de ${MAX_IMPORT_ROWS} filas.`);
    }
  }

  return rows;
}
