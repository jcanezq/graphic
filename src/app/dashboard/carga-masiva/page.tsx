import BulkImportPanel from "./BulkImportPanel";

export const dynamic = "force-dynamic";

export default function BulkImportPage() {
  return (
    <div className="animate-fadeIn">
      <div className="page-header">
        <div>
          <h1>Carga masiva</h1>
          <p className="subtitle">
            Crea y actualiza productos, servicios y materiales desde un archivo Excel
          </p>
        </div>
      </div>
      <div className="page-body">
        <BulkImportPanel />
      </div>
    </div>
  );
}
