"use client";
import { useMemo, useState } from "react";
import { prospectRequest } from "@/lib/prospection/client";
import { CSV_MAX_ROWS, chunks, csvToProspects, parseCsv, type CsvIssue } from "@/lib/prospection/csvImport";
import s from "@/app/admin/prospection/prospection.module.css";

type ImportResponse = { created: string[]; skipped: { name: string; duplicate: { kind: string; reason: string } }[] };
type Summary = { created: number; duplicates: number; failed: CsvIssue[] };

export function ProspectCsvImport({ onImported }: { onImported: () => Promise<void> | void }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<string[][]>([]);
  const [fileName, setFileName] = useState("");
  const [segments, setSegments] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);

  const available = useMemo(() => {
    const header = rows[0]?.map(value => value.trim().toLowerCase()) ?? [];
    const column = header.indexOf("segment");
    return column < 0 ? [] : [...new Set(rows.slice(1).map(row => (row[column] ?? "").trim()).filter(Boolean))];
  }, [rows]);
  const preview = useMemo(() => csvToProspects(rows, { segments: available.length ? segments : undefined, source: "csv_import" }), [rows, segments, available]);

  async function load(file: File | undefined) {
    setError(""); setSummary(null); setRows([]);
    if (!file) return;
    if (file.size > 3_000_000) { setError("Fichier trop volumineux (3 Mo maximum)."); return; }
    const parsed = parseCsv(await file.text());
    if (parsed.length - 1 > CSV_MAX_ROWS) { setError(`Trop de lignes : ${CSV_MAX_ROWS} maximum par import.`); return; }
    setFileName(file.name); setRows(parsed);
    const header = parsed[0]?.map(value => value.trim().toLowerCase()) ?? []; const column = header.indexOf("segment");
    const found = column < 0 ? [] : [...new Set(parsed.slice(1).map(row => (row[column] ?? "").trim()).filter(Boolean))];
    // Par défaut : uniquement les adresses sur domaine propre quand le fichier est segmenté.
    setSegments(found.filter(value => value.startsWith("A_")).length ? found.filter(value => value.startsWith("A_")) : found);
  }

  async function run() {
    setBusy(true); setError(""); setSummary(null);
    const result: Summary = { created: 0, duplicates: 0, failed: [] };
    try {
      const batches = chunks(preview.prospects);
      for (const [number, batch] of batches.entries()) {
        setProgress(`Lot ${number + 1} sur ${batches.length}…`);
        try {
          const response = await prospectRequest<ImportResponse>("POST", { action: "import", selection: batch });
          result.created += response.created.length; result.duplicates += response.skipped.length;
        } catch {
          // Une ligne rejetée ne doit pas bloquer les 49 autres : on isole la fautive.
          for (const prospect of batch) {
            try {
              const response = await prospectRequest<ImportResponse>("POST", { action: "import", selection: [prospect] });
              result.created += response.created.length; result.duplicates += response.skipped.length;
            } catch (cause) { result.failed.push({ line: 0, name: prospect.name, reason: cause instanceof Error ? cause.message : "Refusé" }); }
          }
        }
      }
      setSummary(result);
      await onImported();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "L’import a échoué."); }
    finally { setBusy(false); setProgress(""); }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(value => !value)}>Importer un CSV</button>
      {open && (
        <section className={s.panel} style={{ flexBasis: "100%" }}>
          <h2>Importer des prospects depuis un CSV</h2>
          <p className={s.muted}>
            Colonnes reconnues : enseigne, email, ville, secteur, telephone, site_web, adresse (et segment). Les doublons, les clients Proxiplay
            et les prospects déjà présents sont écartés automatiquement. Les prospects importés arrivent avec le statut « Nouveau » ; aucun
            email n’est envoyé par l’import.
          </p>
          <input type="file" accept=".csv,text/csv" disabled={busy} onChange={event => void load(event.target.files?.[0])} />
          {error && <p role="alert">{error}</p>}
          {rows.length > 0 && (
            <div>
              <p><strong>{fileName}</strong> : {preview.total} lignes lues.</p>
              {preview.missingColumns.length > 0 ? (
                <p role="alert">Colonne(s) obligatoire(s) introuvable(s) : {preview.missingColumns.join(", ")}.</p>
              ) : (
                <>
                  {available.length > 0 && (
                    <fieldset disabled={busy}>
                      <legend>Segments à importer</legend>
                      {available.map(segment => (
                        <label key={segment} style={{ display: "block" }}>
                          <input
                            type="checkbox"
                            checked={segments.includes(segment)}
                            onChange={event => setSegments(event.target.checked ? [...segments, segment] : segments.filter(value => value !== segment))}
                          />{" "}
                          {segment}
                        </label>
                      ))}
                    </fieldset>
                  )}
                  <p>{preview.prospects.length} prospects prêts à importer, {preview.issues.length} ligne(s) ignorée(s).</p>
                  {preview.issues.length > 0 && (
                    <ul>
                      {preview.issues.slice(0, 5).map(issue => <li key={issue.line}>Ligne {issue.line} ({issue.name}) : {issue.reason}</li>)}
                      {preview.issues.length > 5 && <li>… et {preview.issues.length - 5} autre(s).</li>}
                    </ul>
                  )}
                  <button type="button" className={s.primary} disabled={busy || !preview.prospects.length} onClick={() => void run()}>
                    {busy ? progress || "Import…" : `Importer ${preview.prospects.length} prospects`}
                  </button>
                </>
              )}
            </div>
          )}
          {summary && (
            <p role="status">
              {summary.created} prospect(s) créé(s), {summary.duplicates} doublon(s) écarté(s)
              {summary.failed.length ? `, ${summary.failed.length} refusé(s) (${summary.failed.slice(0, 3).map(item => `${item.name} : ${item.reason}`).join(" ; ")})` : ""}.
            </p>
          )}
        </section>
      )}
    </>
  );
}
