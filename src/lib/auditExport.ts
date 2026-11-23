import * as XLSX from 'xlsx';
import { supabase } from './supabase';
import type { AuditResult } from './auditResults';
import { AUDIT_DEPARTMENT_NAMES } from './passFailBreakdown';
import type { AuditCategory, AuditItem, Department } from '../types';

// Excel export of audit results: one tab per selected audit department.
// Top table: one row per hotel (sorted by code). Columns are the department's audit items, grouped under their category.
// Each cell is Pass / Fail / N/A. Lower table: one row per audited item with its result, auditor notes, evidence and audit record.

export interface AuditRecord {
    hotel_id: string;
    item_id: string;
    score: number | null;
    is_na: boolean | null;
    auditor_notes: string | null;
    evidence_urls: string[] | string | null;
    submitted_by_name: string | null;
    submitted_by: string | null;
    updated_at: string | null;
}

export interface AuditExportInput {
    results: AuditResult[];
    items: AuditItem[];
    categories: AuditCategory[];
    departments: Department[];
    records: AuditRecord[];
    // Every identifier a hotel's records may be stored under, as used by computeAuditResults
    idsForHotel: (hotelId: string) => string[];
}

type ItemResult = 'Pass' | 'Fail' | 'N/A';

const isBonusCategory = (name: string) => /^bonus/i.test((name || '').trim());

// Fetches every audit record in pages, so no rows are cut off
export const fetchAuditRecords = async (): Promise<AuditRecord[]> => {
    const pageSize = 1000;
    const all: AuditRecord[] = [];
    let from = 0;
    for (;;) {
        const { data, error } = await supabase
            .from('audit_submissions')
            .select('hotel_id,item_id,score,is_na,auditor_notes,evidence_urls,submitted_by_name,submitted_by,updated_at')
            .order('id', { ascending: true })
            .range(from, from + pageSize - 1);
        if (error) throw error;
        const rows = (data ?? []) as AuditRecord[];
        all.push(...rows);
        if (rows.length < pageSize) break;
        from += pageSize;
    }
    return all;
};

const naturalSort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

// Evidence links are exported as they are. Images stored inside the record (data: links) are too large for a
// spreadsheet cell, so they are replaced by a note.
const EXCEL_CELL_LIMIT = 32767;

const evidenceText = (evidence: AuditRecord['evidence_urls']) => {
    if (!evidence) return '';
    const list = Array.isArray(evidence) ? evidence : [evidence];
    return list
        .map(entry => {
            const text = String(entry);
            return text.startsWith('data:') ? '[embedded file – not exported]' : text;
        })
        .join('\n');
};

// Excel rejects any cell longer than its limit, so longer text is cut short
const fitCell = (value: string | number) =>
    typeof value === 'string' && value.length > EXCEL_CELL_LIMIT
        ? `${value.slice(0, EXCEL_CELL_LIMIT - 20)} [truncated]`
        : value;

const recordedBy = (record: AuditRecord) => {
    const who = record.submitted_by_name || record.submitted_by || '';
    const when = record.updated_at ? new Date(record.updated_at).toLocaleString() : '';
    return [who, when].filter(Boolean).join(' – ') || '—';
};

// Pass when the score reaches the item's points, Fail when below, N/A when marked not applicable. Null when there is no result.
const itemResult = (record: AuditRecord, maxPoints: number): ItemResult | null => {
    if (record.is_na === true || String(record.is_na) === 'true') return 'N/A';
    if (record.score === null || record.score === undefined) return null;
    return Number(record.score) >= maxPoints ? 'Pass' : 'Fail';
};

// Builds the workbook in memory: one sheet per selected audit department
export const buildAuditExportWorkbook = (input: AuditExportInput, departmentNames: string[]): XLSX.WorkBook => {
    const categoryById = new Map(input.categories.map(cat => [String(cat.id), cat]));
    const departmentByName = new Map(input.departments.map(d => [d.name, String(d.id)]));

    // Records grouped by lower-cased hotel key
    const recordsByHotel = new Map<string, AuditRecord[]>();
    input.records.forEach(record => {
        if (!record.hotel_id || record.item_id === undefined || record.item_id === null) return;
        const key = String(record.hotel_id).trim().toLowerCase();
        const list = recordsByHotel.get(key) ?? [];
        list.push(record);
        recordsByHotel.set(key, list);
    });

    // The record used for each item of a hotel: a scored record wins over an unscored one (as in computeAuditResults)
    const chosenRecords = (result: AuditResult): Map<string, AuditRecord> => {
        const ids = input.idsForHotel(result.hotelId);
        const possibleIds = ids.length > 0 ? ids : [result.hotelId.trim().toLowerCase()];
        const chosen = new Map<string, AuditRecord>();
        possibleIds.forEach(pid => {
            (recordsByHotel.get(pid) ?? []).forEach(record => {
                const itemKey = String(record.item_id);
                const existing = chosen.get(itemKey);
                if (!existing || (existing.score === null && record.score !== null)) {
                    chosen.set(itemKey, record);
                }
            });
        });
        return chosen;
    };

    const workbook = XLSX.utils.book_new();
    const selected = AUDIT_DEPARTMENT_NAMES.filter(name => departmentNames.includes(name));

    selected.forEach(departmentName => {
        const departmentId = departmentByName.get(departmentName);
        if (!departmentId) return;

        // Columns: each scored category in name order, with its audit items in their checklist order
        const categories = input.categories
            .filter(cat => String(cat.departmentId) === departmentId && !isBonusCategory(cat.name))
            .sort((a, b) => naturalSort(a.name, b.name));
        const columns: { category: AuditCategory; item: AuditItem }[] = [];
        categories.forEach(category => {
            input.items
                .filter(item => String(item.categoryId) === String(category.id))
                .sort((a, b) => ((a as any).sort_order ?? 0) - ((b as any).sort_order ?? 0) || naturalSort(a.name, b.name))
                .forEach(item => columns.push({ category, item }));
        });
        const departmentItems = columns.map(column => column.item);

        const results = [...input.results].sort((a, b) => naturalSort(a.code || '', b.code || ''));
        const infoHeader = ['Hotel', 'Code', 'Region', 'Country', 'Brand', 'Stars'];
        const trailingHeader = ['Department score (%)', 'Department bonus (pts)'];
        const infoWidth = infoHeader.length;

        // Row 0: category name above its items. Row 1: column headers. Rows after: one per hotel.
        const groupRow: (string | number)[] = Array(infoWidth).fill('');
        const headerRow: (string | number)[] = [...infoHeader];
        const merges: XLSX.Range[] = [];
        let groupStart = -1;
        columns.forEach((column, index) => {
            const isFirstOfGroup = index === 0 || columns[index - 1].category.id !== column.category.id;
            groupRow.push(isFirstOfGroup ? column.category.name : '');
            headerRow.push(column.item.name);
            if (isFirstOfGroup) groupStart = infoWidth + index;
            const isLastOfGroup = index === columns.length - 1 || columns[index + 1].category.id !== column.category.id;
            if (isLastOfGroup && groupStart !== infoWidth + index) {
                merges.push({ s: { r: 0, c: groupStart }, e: { r: 0, c: infoWidth + index } });
            }
        });
        groupRow.push('', '');
        headerRow.push(...trailingHeader);

        const rows: (string | number)[][] = [groupRow, headerRow];
        const detailRows: (string | number)[][] = [];

        results.forEach(result => {
            const reducedOut = result.reducedExcludedDepartment === departmentName;
            const chosen = chosenRecords(result);

            // Item cells
            const cells = departmentItems.map(item => {
                if (reducedOut) return 'N/A';
                const record = chosen.get(String(item.id));
                if (!record) return '—';
                return itemResult(record, item.points ?? 5) ?? '—';
            });

            // Department score, from the same earned and maximum points as the results table
            let departmentScore: string | number = '—';
            if (reducedOut) {
                departmentScore = 'N/A';
            } else {
                const scored = result.categories.filter(c => !c.isBonus && c.departmentId === departmentId);
                const earned = scored.reduce((sum, c) => sum + c.earned, 0);
                const max = scored.reduce((sum, c) => sum + c.max, 0);
                if (max > 0) departmentScore = Math.round((earned / max) * 100);
            }
            const bonus = result.bonusRows.find(row => row.label === departmentName)?.points ?? 0;

            rows.push([result.name, result.code, result.region, result.country, result.brand, result.stars ?? '', ...cells, departmentScore, bonus]);

            // Lower table: one row per item with a result
            departmentItems.forEach(item => {
                const record = chosen.get(String(item.id));
                if (!record) return;
                const outcome: ItemResult | null = reducedOut ? 'N/A' : itemResult(record, item.points ?? 5);
                if (!outcome) return;
                const category = categoryById.get(String(item.categoryId));
                detailRows.push([
                    result.name,
                    result.code,
                    category?.name ?? '',
                    item.name,
                    outcome,
                    outcome === 'N/A' ? '' : Number(record.score),
                    item.points ?? 5,
                    record.auditor_notes ?? '',
                    evidenceText(record.evidence_urls),
                    recordedBy(record)
                ]);
            });
        });

        // Lower table starts two rows below the top table
        const detailHeader = ['Hotel', 'Code', 'Category', 'Item', 'Result', 'Score', 'Max points', 'Auditor notes', 'Evidence', 'Audit record'];
        rows.push([], ['Audit item records'], detailHeader, ...detailRows);

        const sheet = XLSX.utils.aoa_to_sheet(rows.map(row => row.map(fitCell)));
        sheet['!merges'] = merges;
        sheet['!cols'] = [
            { wch: 36 }, { wch: 10 }, { wch: 16 }, { wch: 16 }, { wch: 18 }, { wch: 8 },
            ...departmentItems.map(() => ({ wch: 20 })),
            { wch: 20 }, { wch: 22 }
        ];
        XLSX.utils.book_append_sheet(workbook, sheet, departmentName.slice(0, 31));
    });

    return workbook;
};

// Downloads the workbook as an .xlsx file, with only the selected departments
export const downloadAuditExport = (input: AuditExportInput, departmentNames: string[]) => {
    if (departmentNames.length === 0) return;
    const workbook = buildAuditExportWorkbook(input, departmentNames);
    const date = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(workbook, `Audit Results by Department ${date}.xlsx`);
};
