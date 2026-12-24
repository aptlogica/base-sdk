// Copyright 2026-2030 Aptlogica Technologies Pvt Ltd
// Licensed under the Apache License, Version 2.0
// Websites: https://www.aptlogica.com | https://www.serenibase.com
// Support: support@aptlogica.com | support@serenibase.com

import type { AxiosRequestConfig, AxiosResponse } from 'axios';
import { HttpClient } from '../client/http-client';
import { createFormData } from '../utils/form-data';
import type { StandardResponse } from '../types';
import type {
  DownloadedFile,
  DownloadedLog,
  ExportBaseOptions,
  ExportBaseResult,
  ExportDependencies,
  ExportFilterCondition,
  ExportJob,
  ImportBaseOptions,
  ImportJob,
  TransferJob,
  TransferRequestOptions,
} from '../types/transfer';

type ExportFilters = Record<string, ExportFilterCondition[]>;

/** The name in a Content-Disposition header, if there is one */
function fileNameOf(response: AxiosResponse): string | undefined {
  const disposition = response.headers?.['content-disposition'];
  return typeof disposition === 'string' ? /filename="?([^";]+)"?/.exec(disposition)?.[1] : undefined;
}

/** The format to send: sbase is the default, so it is not sent */
function sentFormat(options: ExportBaseOptions): ExportBaseOptions['format'] {
  return options.format && options.format !== 'sbase' ? options.format : undefined;
}

/** The row filters of an export without the tables that have no condition; undefined when none is left */
function activeFilters(options: ExportBaseOptions): ExportFilters | undefined {
  const entries = Object.entries(options.filters || {}).filter(([, conditions]) => conditions.length > 0);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** The options of an export as a query string (an export without filters) */
function exportQuery(options: ExportBaseOptions): string {
  const params = new URLSearchParams();
  params.set('include_data', String(options.includeData ?? true));
  const optional: [string, boolean | undefined][] = [
    ['include_attachments', options.includeAttachments],
    ['include_automations', options.includeAutomations],
    ['include_system_columns', options.includeSystemColumns],
  ];
  for (const [name, value] of optional) {
    if (value !== undefined) params.set(name, String(value));
  }
  const format = sentFormat(options);
  if (format) {
    params.set('format', format);
    if (options.delimiter) params.set('delimiter', options.delimiter);
  }
  if (options.tables && options.tables.length > 0) params.set('tables', options.tables.join(','));
  return params.toString();
}

/** The options of an export as the JSON body of a POST (an export with filters) */
function exportBody(options: ExportBaseOptions, filters: ExportFilters) {
  const format = sentFormat(options);
  return {
    include_data: options.includeData ?? true,
    include_attachments: options.includeAttachments,
    include_automations: options.includeAutomations,
    include_system_columns: options.includeSystemColumns,
    format,
    delimiter: format ? options.delimiter : undefined,
    tables: options.tables,
    filters: Object.fromEntries(Object.entries(filters).map(([table, conditions]) => [table, { conditions }])),
  };
}

/** A file reply is read as a Blob, so an error body comes as a Blob too: read it and make the error the other calls make */
async function blobError(error: any): Promise<Error> {
  const data = error?.response?.data;
  if (typeof Blob === 'undefined' || !(data instanceof Blob)) return error;
  try {
    const body = JSON.parse(await data.text());
    const info = body?.error || {};
    const err = new Error(info.message || body?.message || 'API Error');
    (err as any).code = info.code;
    (err as any).details = info.details;
    (err as any).data = body?.data;
    (err as any).status = error.response.status;
    return err;
  } catch {
    return error;
  }
}

/**
 * Exports and imports of a base, and the background jobs they run as.
 * A direct export or a download is answered as a file (Blob); the rest as the usual StandardResponse.
 */
export class TransferService {
  constructor(private readonly http: HttpClient) { }

  /**
   * The tables of a base and which table needs which (links, lookups, triggers)
   * GET /base/:id/export-dependencies
   */
  async getExportDependencies(baseId: string, options?: TransferRequestOptions): Promise<ExportDependencies> {
    const res = await this.http.get<Partial<ExportDependencies>>(`/base/${baseId}/export-dependencies`, { signal: options?.signal });
    const data = (res?.data ?? res) as Partial<ExportDependencies>;
    return { tables: data.tables || [], dependencies: data.dependencies || [] };
  }

  /**
   * Starts an export of a base. Without data the file comes back at once ({ kind: 'file' }); otherwise a background
   * job is started ({ kind: 'job' }) to follow with getExportJob and download with downloadExportJob.
   * GET /base/:id/export (query options), or POST /base/:id/export when there are row filters
   */
  async exportBase(baseId: string, options: ExportBaseOptions = {}, requestOptions?: TransferRequestOptions): Promise<ExportBaseResult> {
    const url = `/base/${baseId}/export`;
    const filters = activeFilters(options);
    // Filters are too long for a URL, so an export with filters is a POST with the options in a JSON body
    const request: AxiosRequestConfig = filters
      ? { method: 'POST', url, data: exportBody(options, filters) }
      : { method: 'GET', url: `${url}?${exportQuery(options)}` };

    let response: AxiosResponse<Blob>;
    try {
      response = await this.http.request<Blob>({ ...request, responseType: 'blob', signal: requestOptions?.signal });
    } catch (error) {
      throw await blobError(error);
    }

    // a direct file is answered with 200; a job is always answered with 202 and a JSON body
    if (response.status === 200) {
      return { kind: 'file', blob: response.data, contentType: response.data?.type || '', fileName: fileNameOf(response) };
    }
    const body = JSON.parse(await response.data.text());
    return { kind: 'job', job: (body?.data ?? body) as ExportJob };
  }

  /**
   * An export job
   * GET /export-job/:id
   */
  getExportJob(jobId: string, options?: TransferRequestOptions): Promise<StandardResponse<ExportJob>> {
    return this.http.get<ExportJob>(`/export-job/${jobId}`, { signal: options?.signal });
  }

  /**
   * The file of a completed export job
   * GET /export-job/:id/download
   */
  async downloadExportJob(jobId: string, options?: TransferRequestOptions): Promise<DownloadedFile> {
    try {
      const response = await this.http.request<Blob>({ method: 'GET', url: `/export-job/${jobId}/download`, responseType: 'blob', signal: options?.signal });
      return { blob: response.data, contentType: response.data?.type || '', fileName: fileNameOf(response) };
    } catch (error) {
      throw await blobError(error);
    }
  }

  /**
   * Imports a base into a workspace from a file: starts a background job to follow with getImportJob.
   * One file (a .sbase.zip, a zip, an .xlsx, a .json) or, for format csv, several .csv files.
   * POST /workspace/:id/import-base
   */
  importBase(workspaceId: string, files: File | File[], options: ImportBaseOptions = {}, requestOptions?: TransferRequestOptions): Promise<StandardResponse<ImportJob>> {
    const formData = createFormData();
    // several .csv files go as several file parts
    for (const file of Array.isArray(files) ? files : [files]) {
      formData.append('file', file);
    }
    if (options.title?.trim()) formData.append('title', options.title.trim());
    formData.append('include_data', String(options.includeData ?? true));
    formData.append('include_attachments', String(options.includeAttachments ?? true));
    if (options.format && options.format !== 'sbase') {
      // a csv, xlsx or json has no triggers and no system columns, so those options are not sent
      formData.append('format', options.format);
    } else {
      formData.append('include_automations', String(options.includeAutomations ?? false));
      formData.append('include_system_columns', String((options.includeSystemColumns ?? false) && (options.includeData ?? true)));
    }
    // what the review of the import chose: per file or sheet (csv, xlsx, json), or the tables and fields of a Sereni Base file
    if (options.config) {
      formData.append('config', JSON.stringify(options.config));
    }
    return this.http.post<ImportJob>(`/workspace/${workspaceId}/import-base`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      signal: requestOptions?.signal,
      ...this.http.getUploadLimits(false),
    });
  }

  /**
   * An import job
   * GET /import-job/:id
   */
  getImportJob(jobId: string, options?: TransferRequestOptions): Promise<StandardResponse<ImportJob>> {
    return this.http.get<ImportJob>(`/import-job/${jobId}`, { signal: options?.signal });
  }

  /**
   * The error log of an import: the rows that were left out and the warnings of a finished import, or what went wrong
   * in a failed one. A job with no log is refused (404).
   * GET /import-job/:id/log
   */
  async downloadImportLog(jobId: string, options?: TransferRequestOptions): Promise<DownloadedLog> {
    const response = await this.http.request<string>({ method: 'GET', url: `/import-job/${jobId}/log`, responseType: 'text', signal: options?.signal });
    return { text: response.data, fileName: fileNameOf(response) };
  }

  /**
   * The exports and imports of a workspace that belong to the logged-in user, newest first
   * GET /workspace/:id/transfer-jobs
   */
  async listJobs(workspaceId: string, options?: TransferRequestOptions): Promise<TransferJob[]> {
    const res = await this.http.get<TransferJob[]>(`/workspace/${workspaceId}/transfer-jobs`, { signal: options?.signal });
    const list = res?.data ?? res;
    return Array.isArray(list) ? list : [];
  }

  /**
   * Removes a finished job from the list (an export's file is deleted with it). A job that still works is refused.
   * DELETE /export-job/:id or /import-job/:id
   */
  deleteJob(job: Pick<TransferJob, 'id' | 'type'>, options?: TransferRequestOptions): Promise<StandardResponse> {
    return this.http.delete(`/${job.type}-job/${job.id}`, { signal: options?.signal });
  }
}
