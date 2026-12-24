import { TransferService } from '../../src/services/transfer-service';
import { createFormData } from '../../src/utils/form-data';
import type { HttpClient } from '../../src/client/http-client';

jest.mock('../../src/utils/form-data');

const http = {
  get: jest.fn(),
  post: jest.fn(),
  delete: jest.fn(),
  request: jest.fn(),
  getUploadLimits: jest.fn(),
};

const blobOf = (text: string, type = 'application/zip') => new Blob([text], { type });

describe('TransferService', () => {
  let service: TransferService;

  beforeEach(() => {
    jest.clearAllMocks();
    http.getUploadLimits.mockReturnValue({ maxContentLength: 100, maxBodyLength: 100 });
    service = new TransferService(http as unknown as HttpClient);
  });

  describe('getExportDependencies', () => {
    it('gets /base/:id/export-dependencies and fills the missing lists', async () => {
      http.get.mockResolvedValue({ data: { tables: [{ id: 't1', title: 'T' }] } });
      const signal = new AbortController().signal;
      const out = await service.getExportDependencies('b1', { signal });
      expect(http.get).toHaveBeenCalledWith('/base/b1/export-dependencies', { signal });
      expect(out).toEqual({ tables: [{ id: 't1', title: 'T' }], dependencies: [] });
    });

    it('keeps what the server says of a link and of a lookup', async () => {
      const link = { id: 'f1', title: 'Customer', uidt: 'links', linked_table: 'Customers', linked_table_id: 't2', display_column_id: 'c9' };
      const lookup = { id: 'f2', title: 'Tags', uidt: 'lookup', lookup_of: 'Customers.Tags', lookup_type: 'multiSelect', options: ['A', 'B'] };
      http.get.mockResolvedValue({ data: { tables: [{ id: 't1', title: 'Orders', fields: [link, lookup] }], dependencies: [] } });
      const out = await service.getExportDependencies('b1');
      expect(out.tables[0]?.fields).toEqual([link, lookup]);
    });
  });

  describe('exportBase', () => {
    it('sends the options as a query and answers a direct file for status 200', async () => {
      http.request.mockResolvedValue({ status: 200, data: blobOf('zip'), headers: { 'content-disposition': 'attachment; filename="Base.sbase.zip"' } });
      const out = await service.exportBase('b1', { includeData: false, includeAttachments: true, format: 'csv', delimiter: 'tab', tables: ['a', 'b'] });
      const call = http.request.mock.calls[0][0];
      expect(call.method).toBe('GET');
      expect(call.responseType).toBe('blob');
      expect(call.url).toBe('/base/b1/export?include_data=false&include_attachments=true&format=csv&delimiter=tab&tables=a%2Cb');
      expect(out).toMatchObject({ kind: 'file', contentType: 'application/zip', fileName: 'Base.sbase.zip' });
    });

    it('does not send the format for sbase, and includes data by default', async () => {
      http.request.mockResolvedValue({ status: 200, data: blobOf('x'), headers: {} });
      await service.exportBase('b1', { format: 'sbase', delimiter: 'tab' });
      expect(http.request.mock.calls[0][0].url).toBe('/base/b1/export?include_data=true');
    });

    it('answers a job for status 202 (the job is read from the JSON body)', async () => {
      http.request.mockResolvedValue({ status: 202, data: blobOf(JSON.stringify({ data: { id: 'j1', status: 'queued', progress: 0 } }), 'application/json'), headers: {} });
      const out = await service.exportBase('b1');
      expect(out).toEqual({ kind: 'job', job: { id: 'j1', status: 'queued', progress: 0 } });
    });

    it('posts the filters in the body, leaving out tables with no condition', async () => {
      http.request.mockResolvedValue({ status: 202, data: blobOf('{"data":{"id":"j2"}}', 'application/json'), headers: {} });
      await service.exportBase('b1', {
        format: 'csv',
        delimiter: 'pipe',
        filters: { t1: [{ column: 'c', operator: 'eq', value: '1' }], t2: [] },
      });
      const call = http.request.mock.calls[0][0];
      expect(call.method).toBe('POST');
      expect(call.url).toBe('/base/b1/export');
      expect(call.data).toMatchObject({
        include_data: true,
        format: 'csv',
        delimiter: 'pipe',
        filters: { t1: { conditions: [{ column: 'c', operator: 'eq', value: '1' }] } },
      });
      expect(Object.keys(call.data.filters)).toEqual(['t1']);
    });

    it('sends the logic and the time zone of each condition', async () => {
      http.request.mockResolvedValue({ status: 202, data: blobOf('{"data":{"id":"j3"}}', 'application/json'), headers: {} });
      const conditions = [
        { column: 'd', operator: 'range', value: '{"from":"2026-02-01","to":""}', time_zone: 'Asia/Kolkata' },
        { column: 'l', operator: 'contains any of', value: '["Acme"]', logic: 'OR' as const, time_zone: 'Asia/Kolkata' },
      ];
      await service.exportBase('b1', { filters: { t1: conditions } });
      expect(http.request.mock.calls[0][0].data.filters).toEqual({ t1: { conditions } });
    });

    it('turns an error body that came as a Blob into the error the other calls give', async () => {
      http.request.mockRejectedValue({
        response: { status: 400, data: blobOf(JSON.stringify({ error: { code: 'E1', message: 'bad filter', details: { x: 1 } }, data: ['p1'] }), 'application/json') },
      });
      await expect(service.exportBase('b1')).rejects.toMatchObject({ message: 'bad filter', code: 'E1', details: { x: 1 }, data: ['p1'], status: 400 });
    });

    it('keeps an error that is not a Blob as it is', async () => {
      const error = new Error('network');
      http.request.mockRejectedValue(error);
      await expect(service.exportBase('b1')).rejects.toBe(error);
    });
  });

  describe('export jobs', () => {
    it('reads a job with GET /export-job/:id', async () => {
      http.get.mockResolvedValue({ data: { id: 'j1' } });
      await service.getExportJob('j1');
      expect(http.get).toHaveBeenCalledWith('/export-job/j1', { signal: undefined });
    });

    it('downloads the file of a job as a Blob with its name', async () => {
      http.request.mockResolvedValue({ data: blobOf('zip'), headers: { 'content-disposition': 'attachment; filename=Base.zip' } });
      const out = await service.downloadExportJob('j1');
      expect(http.request).toHaveBeenCalledWith({ method: 'GET', url: '/export-job/j1/download', responseType: 'blob', signal: undefined });
      expect(out.fileName).toBe('Base.zip');
      expect(out.blob).toBeInstanceOf(Blob);
    });
  });

  describe('importBase', () => {
    const makeForm = () => {
      const form = { append: jest.fn() };
      (createFormData as jest.Mock).mockReturnValue(form);
      return form;
    };

    it('posts one file with the options, and no format for sbase', async () => {
      const form = makeForm();
      const file = { name: 'a.sbase.zip' } as unknown as File;
      await service.importBase('w1', file, { title: ' New ', includeAutomations: true, includeSystemColumns: true });
      expect(form.append).toHaveBeenCalledWith('file', file);
      expect(form.append).toHaveBeenCalledWith('title', 'New');
      expect(form.append).toHaveBeenCalledWith('include_data', 'true');
      expect(form.append).toHaveBeenCalledWith('include_automations', 'true');
      expect(form.append).toHaveBeenCalledWith('include_system_columns', 'true');
      expect(form.append).not.toHaveBeenCalledWith('format', expect.anything());
      expect(http.post).toHaveBeenCalledWith('/workspace/w1/import-base', form, expect.objectContaining({ headers: { 'Content-Type': 'multipart/form-data' }, maxBodyLength: 100 }));
    });

    it('sends every csv file as its own file part, with the format and without automations', async () => {
      const form = makeForm();
      const files = [{ name: 'a.csv' }, { name: 'b.csv' }] as unknown as File[];
      await service.importBase('w1', files, { format: 'csv', includeAutomations: true });
      expect(form.append.mock.calls.filter(([k]) => k === 'file')).toHaveLength(2);
      expect(form.append).toHaveBeenCalledWith('format', 'csv');
      expect(form.append).not.toHaveBeenCalledWith('include_automations', expect.anything());
      expect(form.append).not.toHaveBeenCalledWith('title', expect.anything());
    });

    it('sends the config of a review as a JSON text, when there is one', async () => {
      const config = { tables: { 'a.csv': { columns: [{ column_name: 'x', title: 'X', uidt: 'number' }] } } };
      let form = makeForm();
      await service.importBase('w1', { name: 'a.csv' } as unknown as File, { format: 'csv', config });
      expect(form.append).toHaveBeenCalledWith('config', JSON.stringify(config));

      form = makeForm();
      await service.importBase('w1', { name: 'a.zip' } as unknown as File, { format: 'csv' });
      expect(form.append).not.toHaveBeenCalledWith('config', expect.anything());

      form = makeForm();
      await service.importBase('w1', { name: 'book.xlsx' } as unknown as File, { format: 'xlsx', config });
      expect(form.append).toHaveBeenCalledWith('config', JSON.stringify(config));

      form = makeForm();
      await service.importBase('w1', { name: 'a.json' } as unknown as File, { format: 'json', config });
      expect(form.append).toHaveBeenCalledWith('config', JSON.stringify(config));

      form = makeForm();
      const selection = { tables: { t_orders: { include: false } } };
      await service.importBase('w1', { name: 'a.zip' } as unknown as File, { format: 'sbase', config: selection });
      expect(form.append).toHaveBeenCalledWith('config', JSON.stringify(selection));

      form = makeForm();
      await service.importBase('w1', { name: 'a.zip' } as unknown as File, { format: 'sbase' });
      expect(form.append).not.toHaveBeenCalledWith('config', expect.anything());
    });

    it('does not ask for system columns without data', async () => {
      const form = makeForm();
      await service.importBase('w1', { name: 'a.zip' } as unknown as File, { includeData: false, includeSystemColumns: true });
      expect(form.append).toHaveBeenCalledWith('include_system_columns', 'false');
    });
  });

  describe('import jobs', () => {
    it('reads a job with GET /import-job/:id', async () => {
      await service.getImportJob('j1');
      expect(http.get).toHaveBeenCalledWith('/import-job/j1', { signal: undefined });
    });

    it('downloads the error log as text with its name', async () => {
      http.request.mockResolvedValue({ data: 'row 3: bad', headers: { 'content-disposition': 'attachment; filename="Base_import_error_rows_report.txt"' } });
      const out = await service.downloadImportLog('j1');
      expect(http.request).toHaveBeenCalledWith({ method: 'GET', url: '/import-job/j1/log', responseType: 'text', signal: undefined });
      expect(out).toEqual({ text: 'row 3: bad', fileName: 'Base_import_error_rows_report.txt' });
    });
  });

  describe('listJobs and deleteJob', () => {
    it('lists the jobs of a workspace and answers an empty list for no data', async () => {
      http.get.mockResolvedValueOnce({ data: [{ id: 'a' }] });
      expect(await service.listJobs('w1')).toEqual([{ id: 'a' }]);
      expect(http.get).toHaveBeenCalledWith('/workspace/w1/transfer-jobs', { signal: undefined });
      http.get.mockResolvedValueOnce({ data: null });
      expect(await service.listJobs('w1')).toEqual([]);
    });

    it('deletes by the type of the job', async () => {
      await service.deleteJob({ id: 'j1', type: 'export' });
      await service.deleteJob({ id: 'j2', type: 'import' });
      expect(http.delete).toHaveBeenNthCalledWith(1, '/export-job/j1', { signal: undefined });
      expect(http.delete).toHaveBeenNthCalledWith(2, '/import-job/j2', { signal: undefined });
    });
  });
});
