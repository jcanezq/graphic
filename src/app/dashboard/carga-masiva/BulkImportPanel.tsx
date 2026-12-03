"use client";

import { useMemo, useRef, useState } from "react";
import { Download, FileSpreadsheet, Upload, CheckCircle2, AlertTriangle, XCircle } from "lucide-react";
import { useToast } from "@/components/ToastProvider";
import {
  PRODUCT_TYPE_MAINTAINER,
  type PlannedImportRow,
  type ProductImportPlan,
  type ProductType,
} from "@/lib/product-import";

const ENDPOINT = "/api/admin/products/import";

type PreviewRow = Omit<PlannedImportRow, "payload">;
type Summary = ProductImportPlan["summary"];
type Filter = "all" | "changes" | "errors" | "warnings";

const ACTION_LABEL: Record<PreviewRow["action"], { text: string; badge: string }> = {
  create: { text: "Crear", badge: "badge-success" },
  update: { text: "Actualizar", badge: "badge-info" },
  unchanged: { text: "Sin cambios", badge: "badge-muted" },
  error: { text: "Error", badge: "badge-error" },
};

async function readJson(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

export default function BulkImportPanel({ scopeType }: { scopeType: ProductType }) {
  const { showToast } = useToast();
  const label = PRODUCT_TYPE_MAINTAINER[scopeType];
  const downloadQuery = `tipo=${encodeURIComponent(scopeType)}`;
  const inputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [result, setResult] = useState<{ created: number; updated: number } | null>(null);

  function reset() {
    setFile(null);
    setSummary(null);
    setRows([]);
    setFilter("all");
    setFatal(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function send(mode: "preview" | "apply", target: File) {
    const fd = new FormData();
    fd.append("mode", mode);
    fd.append("tipo", scopeType);
    fd.append("file", target);
    const res = await fetch(ENDPOINT, { method: "POST", body: fd });
    return { res, body: await readJson(res) };
  }

  async function handleFile(selected: File | null) {
    setResult(null);
    setFatal(null);
    setSummary(null);
    setRows([]);
    setFilter("all");
    setFile(selected);
    if (!selected) return;

    setBusy("preview");
    try {
      const { res, body } = await send("preview", selected);
      if (!res.ok) {
        setFatal(body.error || `Error ${res.status} al leer el archivo.`);
        return;
      }
      setSummary(body.summary);
      setRows(body.rows ?? []);
      if (body.summary?.errors > 0) setFilter("errors");
    } catch {
      setFatal("No se pudo contactar al servidor. Revisa tu conexión e intenta de nuevo.");
    } finally {
      setBusy(null);
    }
  }

  async function handleApply() {
    if (!file || !summary?.canApply) return;
    const confirmed = window.confirm(
      `${label}: se crearán ${summary.toCreate} y se actualizarán ${summary.toUpdate}.\n` +
        `La receta, las imágenes y los artículos que no están en el archivo no se tocan.\n\n` +
        `¿Aplicar la carga?`
    );
    if (!confirmed) return;

    setBusy("apply");
    try {
      const { res, body } = await send("apply", file);
      if (!res.ok) {
        // El servidor revalida: si el catálogo cambió, devuelve la nueva previsualización
        if (body.summary) {
          setSummary(body.summary);
          setRows(body.rows ?? []);
          setFilter("errors");
        }
        showToast(body.error || "No se aplicó ningún cambio.", "error");
        return;
      }
      setResult({ created: body.created ?? 0, updated: body.updated ?? 0 });
      showToast(
        `Carga aplicada: ${body.created ?? 0} creado(s), ${body.updated ?? 0} actualizado(s).`,
        "success"
      );
      reset();
    } catch {
      showToast("No se pudo contactar al servidor. No se aplicó ningún cambio.", "error");
    } finally {
      setBusy(null);
    }
  }

  const visibleRows = useMemo(() => {
    switch (filter) {
      case "changes":
        return rows.filter((r) => r.action === "create" || r.action === "update");
      case "errors":
        return rows.filter((r) => r.action === "error");
      case "warnings":
        return rows.filter((r) => r.warnings.length > 0);
      default:
        return rows;
    }
  }, [rows, filter]);

  return (
    <div className="bulk-import">
      {/* Paso 1: descargas */}
      <div className="card bulk-import-step">
        <h3 className="card-title">1. Descarga el formato</h3>
        <p className="bulk-import-help">
          Aquí solo se cargan <strong>{label.toLowerCase()}</strong>. Usa la{" "}
          <strong>plantilla</strong> para dar de alta nuevos, o <strong>exporta</strong> los
          existentes para corregir precios, márgenes o nombres y volver a subirlos. El{" "}
          <strong>Código</strong> decide: si ya existe, la fila actualiza; si no, crea. Una celda
          vacía no cambia nada, y un Tipo vacío se toma como {scopeType}.
        </p>
        <div className="page-header-actions">
          <a className="btn btn-secondary" href={`${ENDPOINT}?kind=template&${downloadQuery}`}>
            <Download size={18} />
            Descargar plantilla
          </a>
          <a className="btn btn-secondary" href={`${ENDPOINT}?kind=export&${downloadQuery}`}>
            <FileSpreadsheet size={18} />
            Exportar {label.toLowerCase()}
          </a>
        </div>
      </div>

      {/* Paso 2: subir */}
      <div className="card bulk-import-step">
        <h3 className="card-title">2. Sube el archivo</h3>
        <p className="bulk-import-help">
          Solo Excel (.xlsx), hasta 2 MB y 2000 filas. Primero verás qué se va a hacer con cada
          fila; nada se guarda hasta que confirmes.
        </p>
        <div className="page-header-actions">
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="bulk-import-file"
            disabled={busy !== null}
            onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
          />
          {file && (
            <button className="btn btn-ghost btn-sm" onClick={reset} disabled={busy !== null}>
              Quitar archivo
            </button>
          )}
        </div>
        {busy === "preview" && <p className="bulk-import-help">Leyendo y validando el archivo…</p>}
        {fatal && (
          <p className="form-error bulk-import-fatal">
            <XCircle size={16} /> {fatal}
          </p>
        )}
        {result && (
          <p className="bulk-import-ok">
            <CheckCircle2 size={16} /> Última carga aplicada: {result.created} creado(s),{" "}
            {result.updated} actualizado(s).
          </p>
        )}
      </div>

      {/* Paso 3: previsualización */}
      {summary && (
        <div className="card bulk-import-step">
          <h3 className="card-title">3. Revisa y aplica</h3>

          <div className="bulk-import-summary">
            <span className="badge badge-success">{summary.toCreate} a crear</span>
            <span className="badge badge-info">{summary.toUpdate} a actualizar</span>
            <span className="badge badge-muted">{summary.unchanged} sin cambios</span>
            <span className={`badge ${summary.errors > 0 ? "badge-error" : "badge-muted"}`}>
              {summary.errors} con error
            </span>
            <span className={`badge ${summary.warnings > 0 ? "badge-warning" : "badge-muted"}`}>
              {summary.warnings} aviso(s)
            </span>
          </div>

          {summary.errors > 0 ? (
            <p className="form-error bulk-import-fatal">
              <XCircle size={16} /> Hay {summary.errors} fila(s) con error. La carga es todo o nada:
              corrige el archivo y vuelve a subirlo.
            </p>
          ) : !summary.canApply ? (
            <p className="bulk-import-help">El archivo no trae ningún cambio respecto del catálogo.</p>
          ) : null}

          <div className="bulk-import-toolbar">
            <div className="bulk-import-filters">
              {(
                [
                  ["all", `Todas (${rows.length})`],
                  ["changes", "Con cambios"],
                  ["errors", "Errores"],
                  ["warnings", "Avisos"],
                ] as [Filter, string][]
              ).map(([key, text]) => (
                <button
                  key={key}
                  className={`btn btn-sm ${filter === key ? "btn-primary" : "btn-ghost"}`}
                  onClick={() => setFilter(key)}
                >
                  {text}
                </button>
              ))}
            </div>
            <button
              className="btn btn-primary"
              onClick={handleApply}
              disabled={!summary.canApply || busy !== null}
            >
              <Upload size={18} />
              {busy === "apply" ? "Aplicando…" : "Aplicar carga"}
            </button>
          </div>

          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Fila</th>
                  <th>Código</th>
                  <th>Nombre</th>
                  <th>Tipo</th>
                  <th>Acción</th>
                  <th>Detalle</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="bulk-import-empty">
                      No hay filas en este filtro.
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((r) => (
                    <tr key={r.rowNumber}>
                      <td>{r.rowNumber}</td>
                      <td>
                        <code>{r.code}</code>
                      </td>
                      <td>{r.name}</td>
                      <td>{r.type}</td>
                      <td>
                        <span className={`badge ${ACTION_LABEL[r.action].badge}`}>
                          {ACTION_LABEL[r.action].text}
                        </span>
                      </td>
                      <td>
                        <ul className="bulk-import-detail">
                          {r.errors.map((e, i) => (
                            <li key={`e${i}`} className="is-error">
                              <XCircle size={14} /> {e}
                            </li>
                          ))}
                          {r.changes.map((c) => (
                            <li key={c.field}>
                              <strong>{c.label}:</strong> {c.before} → {c.after}
                            </li>
                          ))}
                          {r.warnings.map((w, i) => (
                            <li key={`w${i}`} className="is-warning">
                              <AlertTriangle size={14} /> {w}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
