import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import BulkImportPanel from "./BulkImportPanel";
import { PRODUCT_TYPE_MAINTAINER, isProductType, type ProductType } from "@/lib/product-import";

export const dynamic = "force-dynamic";

// Cada mantenedor carga solo su propio tipo (decisión de Jesús, 2026-12-03)
const LIST_PATH: Record<ProductType, string> = {
  Producto: "/dashboard/productos",
  Servicio: "/dashboard/servicios",
  Material: "/dashboard/materiales",
};

export default function BulkImportPage({
  searchParams,
}: {
  searchParams: { tipo?: string | string[] };
}) {
  const raw = Array.isArray(searchParams.tipo) ? searchParams.tipo[0] : searchParams.tipo;

  if (!isProductType(raw)) {
    return (
      <div className="animate-fadeIn">
        <div className="page-header">
          <div>
            <h1>Carga masiva</h1>
            <p className="subtitle">Elige desde qué mantenedor quieres cargar</p>
          </div>
        </div>
        <div className="page-body">
          <div className="card bulk-import-step">
            <p className="bulk-import-help">
              La carga masiva se abre desde cada mantenedor y solo crea o actualiza artículos de
              ese tipo.
            </p>
            <div className="page-header-actions">
              {(Object.keys(LIST_PATH) as ProductType[]).map((t) => (
                <Link key={t} href={`/dashboard/carga-masiva?tipo=${t}`} className="btn btn-secondary">
                  {PRODUCT_TYPE_MAINTAINER[t]}
                </Link>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const label = PRODUCT_TYPE_MAINTAINER[raw];

  return (
    <div className="animate-fadeIn">
      <div className="page-header">
        <div>
          <h1>Carga masiva de {label}</h1>
          <p className="subtitle">
            Crea y actualiza solo artículos de tipo {raw} desde un archivo Excel
          </p>
        </div>
        <div className="page-header-actions">
          <Link href={LIST_PATH[raw]} className="btn btn-ghost">
            <ArrowLeft size={18} />
            Volver a {label}
          </Link>
        </div>
      </div>
      <div className="page-body">
        {/* key: al cambiar de mantenedor se descarta el archivo y la previsualización anteriores */}
        <BulkImportPanel key={raw} scopeType={raw} />
      </div>
    </div>
  );
}
