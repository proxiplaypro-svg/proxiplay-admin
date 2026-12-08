// Import de prospects depuis un fichier CSV. Fonctions pures : aucune écriture ici.
// L'écriture passe par l'action "import" existante, qui plafonne à 50 par appel,
// écarte les doublons (email, téléphone, domaine, adresse) et les clients Proxiplay.

export type CsvRow = Record<string, string>;
export type CsvProspect = Record<string, string>;
export type CsvIssue = { line: number; name: string; reason: string };

export const CSV_MAX_ROWS = 2000;
export const CSV_CHUNK = 50;

// Accepte « ; » ou « , », champs entre guillemets, guillemets doublés, BOM, fins de ligne Windows.
export function parseCsv(input: string): string[][] {
  const textValue = input.replace(/^﻿/, "");
  const firstLine = textValue.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < textValue.length; i++) {
    const char = textValue[i];
    if (quoted) {
      if (char === '"') {
        if (textValue[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && textValue[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some(value => value.trim())) rows.push(row);
      row = [];
    } else field += char;
  }
  row.push(field);
  if (row.some(value => value.trim())) rows.push(row);
  return rows;
}

const slug = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
// Noms de colonnes acceptés (export du CSV de la CUD, fichier préparé, ou saisie libre).
const ALIASES: Record<string, string[]> = {
  name: ["enseigne", "name", "nom", "entreprise", "raison_sociale"],
  email: ["email", "mail", "e_mail", "courriel"],
  city: ["ville", "city", "commune"],
  category: ["secteur", "category", "categorie", "activite"],
  phone: ["telephone", "phone", "tel", "telephone_1"],
  website: ["site_web", "website", "site", "url"],
  address: ["adresse", "address", "adresse_complete"],
  segment: ["segment"],
};
// Partie locale usuelle, domaine en labels alphanumeriques, extension alphabetique.
const EMAIL = /^[a-z0-9](?:[a-z0-9._%+'-]{0,62}[a-z0-9_%+'-])?@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
export function isImportableEmail(value: string): boolean {
  return value.length <= 254 && EMAIL.test(value) && !value.includes("..");
}

function website(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !url.hostname.includes(".")) return "";
    return url.href;
  } catch { return ""; }
}

export type CsvPreview = { prospects: CsvProspect[]; issues: CsvIssue[]; total: number; missingColumns: string[] };

// Segments à importer : par défaut tout. `segments` filtre sur la colonne « segment » si elle existe.
export function csvToProspects(rows: string[][], options: { segments?: string[]; source?: string } = {}): CsvPreview {
  if (!rows.length) return { prospects: [], issues: [], total: 0, missingColumns: ["email", "enseigne"] };
  const header = rows[0].map(slug);
  const column = (key: string) => header.findIndex(name => ALIASES[key].includes(name));
  const index = Object.fromEntries(Object.keys(ALIASES).map(key => [key, column(key)])) as Record<string, number>;
  const missingColumns = ["name", "email"].filter(key => index[key] < 0).map(key => (key === "name" ? "enseigne" : "email"));
  if (missingColumns.length) return { prospects: [], issues: [], total: rows.length - 1, missingColumns };
  const cell = (row: string[], key: string) => (index[key] >= 0 ? (row[index[key]] ?? "").trim() : "");
  const prospects: CsvProspect[] = []; const issues: CsvIssue[] = []; const seen = new Set<string>();
  rows.slice(1).forEach((row, position) => {
    const line = position + 2; const name = cell(row, "name");
    const segment = cell(row, "segment");
    if (options.segments?.length && segment && !options.segments.includes(segment)) return;
    const email = cell(row, "email").toLowerCase();
    if (!name) { issues.push({ line, name: "(sans nom)", reason: "Nom manquant" }); return; }
    if (name.length > 500) { issues.push({ line, name, reason: "Nom trop long" }); return; }
    if (!isImportableEmail(email)) { issues.push({ line, name, reason: "Email invalide ou manquant" }); return; }
    if (seen.has(email)) { issues.push({ line, name, reason: "Email en double dans le fichier" }); return; }
    seen.add(email);
    const address = cell(row, "address");
    const postal = address.match(/\b(\d{5})\b/)?.[1] ?? "";
    prospects.push({
      name, email, city: cell(row, "city").slice(0, 500), category: cell(row, "category").slice(0, 500), phone: cell(row, "phone").slice(0, 500),
      website: website(cell(row, "website")), address: address.slice(0, 500), postal_code: postal, source: options.source ?? "csv_import",
    });
  });
  return { prospects, issues, total: rows.length - 1, missingColumns: [] };
}

export function chunks<T>(items: T[], size = CSV_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
