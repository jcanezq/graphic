import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/auth/guards";
import {
  MAX_IMPORT_FILE_BYTES,
  PRODUCT_TYPE_MAINTAINER,
  isProductType,
  planProductImport,
  type CatalogSnapshot,
  type CategorySnapshot,
  type ExistingProductSnapshot,
  type ProductType,
  type UnitSnapshot,
} from "@/lib/product-import";
import {
  buildCatalogExcelBuffer,
  parseProductExcelBuffer,
} from "@/lib/product-excel";
import type { Json } from "@/types/supabase";

export const dynamic = "force-dynamic";

async function fetchAllProducts(supabase: ReturnType<typeof createClient>) {
  const pageSize = 1000;
  let from = 0;
  const all: Array<{
    id: string;
    code: string;
    name: string;
    type: string;
    category_id: string | null;
    unit: string;
    description: string | null;
    manual_unit_cost: number | null;
    default_margin: number | null;
    is_active: boolean;
    deleted_at: string | null;
  }> = [];

  while (true) {
    const { data, error } = await supabase
      .from("products")
      .select(
        "id, code, name, type, category_id, unit, description, manual_unit_cost, default_margin, is_active, deleted_at"
      )
      .order("type", { ascending: true })
      .order("code", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) throw new Error(`Error leyendo productos: ${error.message}`);
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }

  return all;
}

type RecipeTable = "product_materials" | "product_labor" | "product_indirect_costs";

// PostgREST corta cada respuesta en 1000 filas por defecto: se pagina para no perder recetas.
async function fetchRecipeIdsFrom(
  supabase: ReturnType<typeof createClient>,
  table: RecipeTable,
  label: string,
  into: Set<string>
) {
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from(table)
      .select("id, product_id")
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`Error leyendo ${label} de receta: ${error.message}`);
    for (const r of data ?? []) into.add(r.product_id);
    if (!data || data.length < pageSize) break;
  }
}

async function fetchRecipeProductIds(supabase: ReturnType<typeof createClient>): Promise<Set<string>> {
  const ids = new Set<string>();
  await Promise.all([
    fetchRecipeIdsFrom(supabase, "product_materials", "materiales", ids),
    fetchRecipeIdsFrom(supabase, "product_labor", "mano de obra", ids),
    fetchRecipeIdsFrom(supabase, "product_indirect_costs", "indirectos", ids),
  ]);
  return ids;
}

async function loadCatalogSnapshot(
  supabase: ReturnType<typeof createClient>,
  includeRecipeFlags: boolean
): Promise<CatalogSnapshot> {
  const [rawProducts, catRes, unitRes, recipeIds] = await Promise.all([
    fetchAllProducts(supabase),
    supabase
      .from("categories")
      .select("id, name, is_active, deleted_at")
      .is("deleted_at", null)
      .order("name", { ascending: true }),
    supabase
      .from("units")
      .select("code, label, is_active")
      .order("label", { ascending: true }),
    includeRecipeFlags ? fetchRecipeProductIds(supabase) : Promise.resolve(new Set<string>()),
  ]);

  if (catRes.error) throw new Error(`Error leyendo categorías: ${catRes.error.message}`);
  if (unitRes.error) throw new Error(`Error leyendo unidades: ${unitRes.error.message}`);

  const products: ExistingProductSnapshot[] = rawProducts.map((p) => ({
    id: p.id,
    code: p.code,
    name: p.name,
    type: p.type as ProductType,
    category_id: p.category_id,
    unit: p.unit,
    description: p.description,
    manual_unit_cost: p.manual_unit_cost !== null ? Number(p.manual_unit_cost) : null,
    default_margin: p.default_margin !== null ? Number(p.default_margin) : null,
    is_active: p.is_active,
    deleted_at: p.deleted_at,
    hasRecipe: recipeIds.has(p.id),
  }));

  return {
    products,
    categories: (catRes.data ?? []) as CategorySnapshot[],
    units: (unitRes.data ?? []) as UnitSnapshot[],
  };
}

const INVALID_TYPE_ERROR =
  'Falta el tipo del mantenedor o no es válido: debe ser "Producto", "Servicio" o "Material".';

export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  try {
    const { searchParams } = new URL(request.url);
    const kind = searchParams.get("kind") === "export" ? "export" : "template";
    const scopeType = searchParams.get("tipo");
    if (!isProductType(scopeType)) {
      return NextResponse.json({ error: INVALID_TYPE_ERROR }, { status: 400 });
    }

    const supabase = createClient();
    const catalog = await loadCatalogSnapshot(supabase, false);

    const buffer = await buildCatalogExcelBuffer({
      scopeType,
      categories: catalog.categories,
      units: catalog.units,
      products:
        kind === "export" ? catalog.products.filter((p) => p.type === scopeType) : [],
    });

    const slug = PRODUCT_TYPE_MAINTAINER[scopeType].toLowerCase();
    const filename =
      kind === "export"
        ? `${slug}-cotigrafix-${new Date().toISOString().slice(0, 10)}.xlsx`
        : `plantilla-${slug}-cotigrafix.xlsx`;

    return new NextResponse(Buffer.from(buffer), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error generando archivo Excel";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  try {
    const formData = await request.formData();
    const modeRaw = formData.get("mode");
    const mode = modeRaw === "apply" ? "apply" : modeRaw === "preview" ? "preview" : null;

    if (!mode) {
      return NextResponse.json(
        { error: 'Modo inválido. Debe ser "preview" o "apply".' },
        { status: 400 }
      );
    }

    const scopeType = formData.get("tipo");
    if (!isProductType(scopeType)) {
      return NextResponse.json({ error: INVALID_TYPE_ERROR }, { status: 400 });
    }

    const file = formData.get("file");
    if (!file || !(file instanceof Blob)) {
      return NextResponse.json(
        { error: "Debes adjuntar un archivo Excel (.xlsx)." },
        { status: 400 }
      );
    }

    const fileName = "name" in file && typeof file.name === "string" ? file.name : "";
    if (fileName && !fileName.toLowerCase().endsWith(".xlsx")) {
      return NextResponse.json(
        { error: "Formato no permitido. Solo se aceptan archivos Excel (.xlsx); no se acepta CSV." },
        { status: 400 }
      );
    }

    if (file.size === 0) {
      return NextResponse.json({ error: "El archivo está vacío." }, { status: 400 });
    }

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      return NextResponse.json(
        { error: "El archivo supera el tamaño máximo permitido de 2 MB." },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const rawRows = await parseProductExcelBuffer(arrayBuffer);

    if (rawRows.length === 0) {
      return NextResponse.json(
        { error: "El archivo no contiene filas con datos para procesar." },
        { status: 400 }
      );
    }

    const supabase = createClient();
    const catalog = await loadCatalogSnapshot(supabase, true);
    const plan = planProductImport(rawRows, catalog, scopeType);

    const previewRows = plan.rows.map(({ payload: _payload, ...rest }) => rest);

    if (mode === "preview") {
      return NextResponse.json(
        {
          mode: "preview",
          summary: plan.summary,
          rows: previewRows,
        },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    // mode === "apply" -> revalidado contra el catálogo actual antes de ejecutar
    if (plan.summary.errors > 0) {
      return NextResponse.json(
        {
          error:
            "El archivo contiene errores y no se aplicó ningún cambio. Corrige las filas señaladas e intenta nuevamente.",
          summary: plan.summary,
          rows: previewRows,
        },
        { status: 400 }
      );
    }

    if (plan.payloadRows.length === 0) {
      return NextResponse.json(
        {
          mode: "apply",
          created: 0,
          updated: 0,
          summary: plan.summary,
          rows: previewRows,
        },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    const { data: rpcResult, error: rpcError } = await supabase.rpc(
      "bulk_upsert_products",
      { p_rows: plan.payloadRows as unknown as Json, p_type: scopeType }
    );

    if (rpcError) {
      const status = rpcError.code === "42501" ? 403 : 400;
      return NextResponse.json(
        { error: rpcError.message || "Error al aplicar la carga masiva." },
        { status }
      );
    }

    const counts = (rpcResult ?? {}) as { created?: number; updated?: number };

    return NextResponse.json(
      {
        mode: "apply",
        created: counts.created ?? 0,
        updated: counts.updated ?? 0,
        summary: plan.summary,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error procesando el archivo.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
