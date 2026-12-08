// Copyright 2026-2030 Aptlogica Technologies Pvt Ltd
// Licensed under the Apache License, Version 2.0
// Websites: https://www.aptlogica.com | https://www.serenibase.com
// Support: support@aptlogica.com | support@serenibase.com

/** The file format of a base export or import */
export type TransferFormat = 'sbase' | 'csv' | 'xlsx' | 'json';

/** The field separator of a csv export (the text is always UTF-8) */
export type CsvDelimiter = 'comma' | 'semicolon' | 'tab' | 'pipe';

export type TransferJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'expired';

/** One condition of a row filter. `column` is the id of the field. */
export interface ExportFilterCondition {
  column: string;
  operator: string;
  value: string;
  /** Joins this condition to the ones before it; the first condition has none */
  logic?: 'AND' | 'OR';
}

export interface ExportBaseOptions {
  includeData?: boolean;
  includeAttachments?: boolean;
  includeAutomations?: boolean;
  /** Writes the source columns (id, created / modified time and user) of every row. Needs includeData. */
  includeSystemColumns?: boolean;
  /** sbase (default), csv, xlsx or json */
  format?: TransferFormat;
  /** The field separator of a csv: comma (default), semicolon, tab or pipe */
  delimiter?: CsvDelimiter;
  /** Table ids to export; all tables when empty */
  tables?: string[];
  /** Keeps only the rows that match, per table id. Needs includeData. A request with filters is sent as a POST. */
  filters?: Record<string, ExportFilterCondition[]>;
}

/** A field of a table that a row filter can use */
export interface ExportFieldInfo {
  id: string;
  title: string;
  uidt: string;
  options?: string[];
}

export interface ExportTableInfo {
  id: string;
  title: string;
  fields?: ExportFieldInfo[];
}

export interface ExportDependency {
  table_id: string;
  table_title: string;
  depends_on_id: string;
  depends_on_title: string;
  kind: 'link' | 'lookup' | 'trigger';
  /** title of the field, trigger or function */
  item: string;
}

export interface ExportDependencies {
  tables: ExportTableInfo[];
  dependencies: ExportDependency[];
}

export interface ExportJob {
  id: string;
  status: TransferJobStatus;
  progress: number;
  file_name?: string;
  download_url?: string;
  error?: string;
}

export interface ImportJob {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress: number;
  base_id?: string;
  base_title?: string;
  error?: string;
  /** True when the import has an error log to download */
  has_log?: boolean;
  skipped_rows?: number;
  warning_count?: number;
  result?: {
    tables?: number;
    fields?: number;
    views?: number;
    rows?: number;
    attachments?: number;
    warnings?: string[];
    problems?: string[];
    skipped_rows?: number;
    empty_rows?: number;
    duplicate_rows?: number;
    error_log?: string;
  };
}

/** One column chosen in the review of a csv import: the same fields the Single CSV import sends */
export interface ImportCsvColumn {
  /** The header of the column in the file */
  column_name: string;
  /** The title of the field; the header when empty */
  title: string;
  /** The field type: text, longText, number, decimal, boolean, currency, percent, year, email, phoneNumber, url, rating or json */
  uidt: string;
  /** The settings of the field (as the Single import sends them) */
  meta?: Record<string, unknown>;
}

/**
 * What the review of a csv import chose, by the name of each uploaded file. A file that is named imports only the columns
 * listed (the ones left out were unchecked), with those titles and types; a file that is not named imports whole.
 */
export interface ImportCsvConfig {
  /** By file name (csv) or sheet name (xlsx) */
  tables: Record<string, { columns: ImportCsvColumn[]; settings?: ImportCsvSettings }>;
}

/** The same settings for a csv or an xlsx review */
export type ImportReviewConfig = ImportCsvConfig;

/** The cleaning switches of one file, the same three the Single CSV import has */
export interface ImportCsvSettings {
  remove_duplicate_records: boolean;
  trim_extra_spaces: boolean;
  remove_empty_rows: boolean;
}

/**
 * What the review of a Sereni Base import chose, by the keys of the file: tables and fields left out (include false) and
 * their new titles, types (uidt: one of the types of the other reviews) and column defaults. What is not named is imported as
 * it is in the file; a field that needs something left out goes too.
 */
export interface SbaseImportConfig {
  tables: Record<string, { include?: boolean; title?: string; fields?: Record<string, { include?: boolean; title?: string; uidt?: string; default_value?: string }> }>;
  /** A row with a value that does not fit the new type of a field is skipped (and logged) instead of stopping the import */
  skip_failed_rows?: boolean;
}

export interface ImportBaseOptions {
  /** The title of the new base; the name of the file when empty (several loose csv files: "Imported CSV") */
  title?: string;
  includeData?: boolean;
  includeAttachments?: boolean;
  /** sbase only. Needs the automations permission. */
  includeAutomations?: boolean;
  /** sbase only. Needs includeData. */
  includeSystemColumns?: boolean;
  /** sbase (default), csv, xlsx or json */
  format?: TransferFormat;
  /** csv, xlsx and json: what a review chose, per file (csv, json) or per sheet (xlsx). sbase: the tables and fields chosen (SbaseImportConfig) */
  config?: ImportCsvConfig | SbaseImportConfig;
}

/** An export or an import of a base, as the server lists it for a workspace */
export interface TransferJob {
  id: string;
  type: 'export' | 'import';
  format?: TransferFormat;
  base_id?: string;
  base_title?: string;
  workspace_id?: string;
  status: TransferJobStatus;
  progress: number;
  file_name?: string;
  size_bytes?: number;
  error?: string;
  result?: {
    tables?: number;
    fields?: number;
    rows?: number;
    problems?: string[];
    warnings?: string[];
  };
  expires_at?: string | null;
  created_at: string;
  download_url?: string;
  has_log?: boolean;
  skipped_rows?: number;
  warning_count?: number;
}

/** What starting an export answers: the file itself (a direct export, status 200) or a background job (status 202) */
export type ExportBaseResult =
  | { kind: 'file'; blob: Blob; contentType: string; fileName?: string }
  | { kind: 'job'; job: ExportJob };

/** A downloaded file */
export interface DownloadedFile {
  blob: Blob;
  contentType: string;
  /** The name from the Content-Disposition header, when the browser lets the client read it */
  fileName?: string;
}

/** The error log of an import, as text */
export interface DownloadedLog {
  text: string;
  fileName?: string;
}

/** Cancels a request in flight */
export interface TransferRequestOptions {
  signal?: AbortSignal;
}
