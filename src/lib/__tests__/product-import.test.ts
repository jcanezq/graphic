import { describe, it, expect } from "vitest";
import {
  planProductImport,
  parseImportNumber,
  parseImportBoolean,
  normalizeLookupText,
  type CatalogSnapshot,
  type RawImportRow,
} from "../product-import";
import { buildCatalogExcelBuffer, parseProductExcelBuffer } from "../product-excel";

function makeCatalog(): CatalogSnapshot {
  return {
    categories: [
      { id: "cat-1", name: "Publicidad Impresa", is_active: true, deleted_at: null },
      { id: "cat-2", name: "Señaléticas y Letreros", is_active: true, deleted_at: null },
      { id: "cat-inact", name: "Categoría Antigua", is_active: false, deleted_at: null },
      { id: "cat-del", name: "Categoría Borrada", is_active: true, deleted_at: "2026-01-01T00:00:00Z" },
    ],
    units: [
      { code: "m²", label: "Metro cuadrado (m²)", is_active: true },
      { code: "unidad", label: "Unidad", is_active: true },
      { code: "hora-técnico / visita", label: "hora-técnico / visita", is_active: true },
      { code: "ml", label: "Metro lineal (ml)", is_active: false },
    ],
    products: [
      {
        id: "p-1",
        code: "PROD-001",
        name: "Banner Roll Screen",
        type: "Producto",
        category_id: "cat-1",
        unit: "unidad",
        description: "Estructura aluminio",
        manual_unit_cost: 80,
        default_margin: 35,
        is_active: true,
        deleted_at: null,
        hasRecipe: false,
      },
      {
        id: "p-2",
        code: "SRV-001",
        name: "Instalación Vinil",
        type: "Servicio",
        category_id: "cat-2",
        unit: "m²",
        description: null,
        manual_unit_cost: null,
        default_margin: 40,
        is_active: true,
        deleted_at: null,
        hasRecipe: true,
      },
      {
        id: "p-3",
        code: "MAT-001",
        name: "Lona 13oz",
        type: "Material",
        category_id: null,
        unit: "m²",
        description: "Rollo lona",
        manual_unit_cost: 15,
        default_margin: 30,
        is_active: true,
        deleted_at: null,
        hasRecipe: false,
      },
      {
        id: "p-del",
        code: "DEL-999",
        name: "Artículo Eliminado",
        type: "Producto",
        category_id: "cat-1",
        unit: "unidad",
        description: null,
        manual_unit_cost: 10,
        default_margin: 30,
        is_active: false,
        deleted_at: "2026-05-01T00:00:00Z",
        hasRecipe: false,
      },
      {
        id: "p-legacy-inact",
        code: "LEG-001",
        name: "Producto Unidad Inactiva",
        type: "Producto",
        category_id: "cat-inact",
        unit: "ml",
        description: null,
        manual_unit_cost: 25,
        default_margin: 30,
        is_active: true,
        deleted_at: null,
        hasRecipe: false,
      },
    ],
  };
}

describe("product-import: parseImportNumber", () => {
  it("acepta números y texto con S/, espacios y coma decimal", () => {
    expect(parseImportNumber(12.5, "Costo")).toEqual({ kind: "value", value: 12.5 });
    expect(parseImportNumber("12,50", "Costo")).toEqual({ kind: "value", value: 12.5 });
    expect(parseImportNumber("S/ 12,50", "Costo")).toEqual({ kind: "value", value: 12.5 });
    expect(parseImportNumber("s/100.456", "Costo")).toEqual({ kind: "value", value: 100.46 });
    expect(parseImportNumber("  ", "Costo")).toEqual({ kind: "empty" });
  });

  it("rechaza texto ambiguo con punto y coma a la vez y números negativos", () => {
    const amb = parseImportNumber("1.234,50", "Costo");
    expect(amb.kind).toBe("error");
    if (amb.kind === "error") {
      expect(amb.message).toContain("punto y coma");
    }

    const neg = parseImportNumber("-10,5", "Costo");
    expect(neg.kind).toBe("error");
    if (neg.kind === "error") {
      expect(neg.message).toContain("negativo");
    }
  });
});

describe("product-import: parseImportBoolean y normalizeLookupText", () => {
  it("normaliza tildes y mayúsculas en categorías", () => {
    expect(normalizeLookupText("  Señaléticas   y Letreros ")).toBe("senaleticas y letreros");
  });

  it("interpreta Sí / No correctamente", () => {
    expect(parseImportBoolean("Sí")).toEqual({ kind: "value", value: true });
    expect(parseImportBoolean("si")).toEqual({ kind: "value", value: true });
    expect(parseImportBoolean("No")).toEqual({ kind: "value", value: false });
    expect(parseImportBoolean("")).toEqual({ kind: "empty" });
    expect(parseImportBoolean("tal vez").kind).toBe("error");
  });
});

describe("product-import: planProductImport", () => {
  it("crea Producto, Servicio y Material con defaults y normaliza código a mayúsculas", () => {
    const rows: RawImportRow[] = [
      {
        rowNumber: 2,
        code: " prod-new ",
        name: "Volantes A5",
        type: "Producto",
        category: "senaleticas y letreros", // sin tildes ni mayúsculas
        unit: "unidad",
        manual_unit_cost: "", // vacío -> aviso no bloqueante
      },
      {
        rowNumber: 3,
        code: "srv-new",
        name: "Instalación nocturna",
        type: "Servicio",
        unit: "hora-técnico / visita",
        manual_unit_cost: "S/ 45,50",
        default_margin: "50",
        is_active: "No",
      },
      {
        rowNumber: 4,
        code: "mat-new",
        name: "Acrílico 3mm",
        type: "Material",
        unit: "m²",
        manual_unit_cost: "120,00",
      },
    ];

    // Cada fila se carga desde su propio mantenedor
    const prod = planProductImport([rows[0]], makeCatalog(), "Producto");
    const srv = planProductImport([rows[1]], makeCatalog(), "Servicio");
    const mat = planProductImport([rows[2]], makeCatalog(), "Material");

    for (const plan of [prod, srv, mat]) {
      expect(plan.summary.errors).toBe(0);
      expect(plan.summary.toCreate).toBe(1);
      expect(plan.summary.canApply).toBe(true);
    }
    expect(prod.rows[0].code).toBe("PROD-NEW");
    expect(prod.rows[0].payload?.category_id).toBe("cat-2");
    expect(prod.rows[0].payload?.default_margin).toBe(30);
    expect(prod.rows[0].payload?.is_active).toBe(true);
    expect(prod.rows[0].warnings).toHaveLength(1); // sin costo ni receta
    expect(srv.rows[0].payload?.manual_unit_cost).toBe(45.5);
    expect(srv.rows[0].payload?.is_active).toBe(false);
    expect(mat.rows[0].payload?.manual_unit_cost).toBe(120);
  });

  describe("alcance por mantenedor (Jesús, 2026-12-03)", () => {
    it("rechaza un código existente de otro tipo e indica desde dónde cargarlo", () => {
      const plan = planProductImport(
        [{ rowNumber: 2, code: "PROD-001", default_margin: 50 }],
        makeCatalog(),
        "Material"
      );
      expect(plan.summary.errors).toBe(1);
      expect(plan.summary.canApply).toBe(false);
      expect(plan.rows[0].errors[0]).toContain("es un Producto");
      expect(plan.rows[0].errors[0]).toContain("cárgalo desde Productos");
      expect(plan.payloadRows).toHaveLength(0);
    });

    it("rechaza una fila nueva cuyo Tipo no es el del mantenedor", () => {
      const plan = planProductImport(
        [{ rowNumber: 2, code: "NEW-X", name: "Afiche", type: "Producto", unit: "unidad", manual_unit_cost: 5 }],
        makeCatalog(),
        "Material"
      );
      expect(plan.summary.errors).toBe(1);
      expect(plan.rows[0].errors[0]).toContain("solo se cargan artículos de tipo Material");
    });

    it("una fila nueva con Tipo vacío toma el tipo del mantenedor", () => {
      const plan = planProductImport(
        [{ rowNumber: 2, code: "MAT-NEW", name: "Vinil", unit: "m²", manual_unit_cost: 9 }],
        makeCatalog(),
        "Material"
      );
      expect(plan.summary.errors).toBe(0);
      expect(plan.rows[0].action).toBe("create");
      expect(plan.rows[0].payload?.type).toBe("Material");
    });

    it("la exportación de un mantenedor subida en otro marca error en todas las filas", async () => {
      const catalog = makeCatalog();
      const buffer = await buildCatalogExcelBuffer({
        scopeType: "Material",
        categories: catalog.categories,
        units: catalog.units,
        products: catalog.products,
      });
      const parsed = await parseProductExcelBuffer(buffer);
      expect(parsed.length).toBeGreaterThan(0);
      expect(parsed.every((r) => r.type === "Material")).toBe(true); // solo exporta su tipo

      const plan = planProductImport(parsed, catalog, "Producto");
      expect(plan.summary.errors).toBe(parsed.length);
      expect(plan.summary.canApply).toBe(false);
    });
  });

  it("exige costo manual mayor a 0 para un Material nuevo", () => {
    const plan = planProductImport(
      [{ rowNumber: 2, code: "MAT-ZERO", name: "Tinta", type: "Material", unit: "unidad", manual_unit_cost: 0 }],
      makeCatalog(),
      "Material"
    );
    expect(plan.summary.errors).toBe(1);
    expect(plan.summary.canApply).toBe(false);
    expect(plan.rows[0].errors[0]).toContain("Material nuevo requiere un costo manual mayor a 0");
  });

  it("con celda vacía al actualizar solo modifica las columnas presentes (ej. solo Código y Margen)", () => {
    const plan = planProductImport(
      [{ rowNumber: 2, code: "prod-001", default_margin: "42,5" }],
      makeCatalog(),
      "Producto"
    );

    expect(plan.summary.errors).toBe(0);
    expect(plan.summary.toUpdate).toBe(1);
    expect(plan.summary.canApply).toBe(true);

    const row = plan.rows[0];
    expect(row.action).toBe("update");
    expect(row.changes).toEqual([
      { field: "default_margin", label: "Margen (%)", before: "35%", after: "42.5%" },
    ]);
    expect(row.payload).toEqual({ code: "PROD-001", default_margin: 42.5 });
  });

  it("marca sin cambios cuando el archivo coincide exactamente con el catálogo exportado", () => {
    const plan = planProductImport(
      [
        {
          rowNumber: 2,
          code: "PROD-001",
          name: "Banner Roll Screen",
          type: "Producto",
          category: "Publicidad Impresa",
          unit: "unidad",
          description: "Estructura aluminio",
          manual_unit_cost: 80,
          default_margin: 35,
          is_active: "Sí",
        },
      ],
      makeCatalog(),
      "Producto"
    );

    expect(plan.summary.unchanged).toBe(1);
    expect(plan.summary.toUpdate).toBe(0);
    expect(plan.summary.errors).toBe(0);
    expect(plan.rows[0].action).toBe("unchanged");
    expect(plan.summary.canApply).toBe(false);
  });

  it("rechaza cambio de tipo en un artículo existente", () => {
    const plan = planProductImport(
      [{ rowNumber: 2, code: "MAT-001", type: "Producto" }],
      makeCatalog(),
      "Material"
    );
    expect(plan.summary.errors).toBe(1);
    expect(plan.rows[0].action).toBe("error");
    expect(plan.rows[0].errors[0]).toContain("No se puede cambiar el tipo");
  });

  it("rechaza categoría ambigua cuando dos categorías coinciden tras normalizar y lista cuáles son", () => {
    const catalog = makeCatalog();
    catalog.categories.push({ id: "cat-dup", name: "Publicidad  Imprésa", is_active: true, deleted_at: null });

    const plan = planProductImport(
      [
        {
          rowNumber: 2,
          code: "NEW-AMB",
          name: "Afiches",
          type: "Producto",
          category: "publicidad impresa",
          unit: "unidad",
          manual_unit_cost: 10,
        },
      ],
      catalog,
      "Producto"
    );

    expect(plan.summary.errors).toBe(1);
    expect(plan.rows[0].errors[0]).toContain("ambigua");
    expect(plan.rows[0].errors[0]).toContain("Publicidad Impresa");
    expect(plan.rows[0].errors[0]).toContain("Publicidad  Imprésa");
  });

  it("no marca ambigua la categoría que el artículo ya tiene, aunque otra comparta su nombre", () => {
    const catalog = makeCatalog();
    catalog.categories.push({ id: "cat-dup", name: "Publicidad  Imprésa", is_active: true, deleted_at: null });

    // PROD-001 ya está en cat-1 ("Publicidad Impresa"): reimportar su nombre no pide cambio
    const keep = planProductImport(
      [{ rowNumber: 2, code: "PROD-001", category: "Publicidad Impresa" }],
      catalog,
      "Producto"
    );
    expect(keep.summary.errors).toBe(0);
    expect(keep.rows[0].action).toBe("unchanged");

    // SRV-001 está en cat-2: moverlo a un nombre duplicado sí es ambiguo
    const move = planProductImport(
      [{ rowNumber: 2, code: "SRV-001", category: "Publicidad Impresa" }],
      catalog,
      "Servicio"
    );
    expect(move.summary.errors).toBe(1);
    expect(move.rows[0].errors[0]).toContain("ambigua");
  });

  it("rechaza unidad o categoría inactiva al crear o cambiar, pero permite conservarla si ya la tenía (§7.16)", () => {
    const catalog = makeCatalog();
    const plan = planProductImport(
      [
        {
          rowNumber: 2,
          code: "NEW-INACT-U",
          name: "Nuevo",
          type: "Producto",
          unit: "ml",
          manual_unit_cost: 10,
        },
        {
          rowNumber: 3,
          code: "PROD-001",
          unit: "ml", // cambia de unidad -> ml está inactiva -> error
        },
        {
          rowNumber: 4,
          code: "LEG-001",
          name: "Producto Unidad Inactiva Editado",
          category: "Categoría Antigua", // misma categoría inactiva
          unit: "ml", // misma unidad inactiva
        },
      ],
      catalog,
      "Producto"
    );

    expect(plan.rows[0].action).toBe("error");
    expect(plan.rows[0].errors[0]).toContain("inactiva");
    expect(plan.rows[1].action).toBe("error");
    expect(plan.rows[1].errors[0]).toContain("inactiva");
    expect(plan.rows[2].action).toBe("update");
    expect(plan.rows[2].changes).toHaveLength(1);
  });

  it("marca error en ambas filas cuando un código se repite en el mismo archivo", () => {
    const plan = planProductImport(
      [
        { rowNumber: 2, code: "DUP-1", name: "Uno", type: "Producto", unit: "unidad", manual_unit_cost: 5 },
        { rowNumber: 3, code: " dup-1 ", name: "Dos", type: "Producto", unit: "unidad", manual_unit_cost: 8 },
      ],
      makeCatalog(),
      "Producto"
    );

    expect(plan.summary.errors).toBe(2);
    expect(plan.rows[0].action).toBe("error");
    expect(plan.rows[1].action).toBe("error");
    expect(plan.rows[0].errors[0]).toContain("repetido");
    expect(plan.rows[1].errors[0]).toContain("repetido");
  });

  it("rechaza código perteneciente a un artículo eliminado sin resucitarlo", () => {
    const plan = planProductImport(
      [{ rowNumber: 2, code: "DEL-999", name: "Revivir" }],
      makeCatalog(),
      "Producto"
    );

    expect(plan.summary.errors).toBe(1);
    expect(plan.rows[0].action).toBe("error");
    expect(plan.rows[0].errors[0]).toContain("pertenece a un artículo eliminado");
  });

  it("avisa sin bloquear cuando se asigna costo manual a un artículo que ya tiene receta", () => {
    const plan = planProductImport(
      [{ rowNumber: 2, code: "SRV-001", manual_unit_cost: "150,00" }],
      makeCatalog(),
      "Servicio"
    );

    expect(plan.summary.errors).toBe(0);
    expect(plan.summary.toUpdate).toBe(1);
    expect(plan.rows[0].warnings).toHaveLength(1);
    expect(plan.rows[0].warnings[0]).toContain("reemplaza materiales e indirectos");
  });

  it("rechaza códigos mayores a 20 caracteres", () => {
    const plan = planProductImport(
      [{ rowNumber: 2, code: "CODIGO-DEMASIADO-LARGO-21", name: "X", type: "Producto", unit: "unidad" }],
      makeCatalog(),
      "Producto"
    );
    expect(plan.summary.errors).toBe(1);
    expect(plan.rows[0].errors[0]).toContain("20 caracteres");
  });

  it.each(["Producto", "Servicio", "Material"] as const)(
    "exportación de ida y vuelta con ExcelJS en %s produce sin cambios en todas las filas",
    async (scopeType) => {
      const catalog = makeCatalog();
      const exportProducts = catalog.products.filter(
        (p) => p.deleted_at === null && p.type === scopeType
      );
      expect(exportProducts.length).toBeGreaterThan(0);

      const buffer = await buildCatalogExcelBuffer({
        scopeType,
        categories: catalog.categories,
        units: catalog.units,
        products: catalog.products, // el constructor filtra por tipo y por borrados
      });

      const parsedRows = await parseProductExcelBuffer(buffer);
      expect(parsedRows).toHaveLength(exportProducts.length);

      const plan = planProductImport(parsedRows, catalog, scopeType);
      expect(plan.summary.errors).toBe(0);
      expect(plan.summary.toCreate).toBe(0);
      expect(plan.summary.toUpdate).toBe(0);
      expect(plan.summary.unchanged).toBe(exportProducts.length);
      expect(plan.rows.every((r) => r.action === "unchanged")).toBe(true);
    }
  );
});
