import * as XLSX from 'xlsx';
import { AUDIT_PASS_THRESHOLD, AuditResult, AuditResultsInput, AuditStatus, computeAuditResults } from './auditResults';
import { BONUS_RULES } from './bonusRules';
import { AltSummary, summariseAlternative } from './alternativeCalculation';

// Two alternative certificates for review. Each has its own department weightage and the bonus of its own departments.
// Neither changes the live results, the official certificate or the pass mark (AUDIT_PASS_THRESHOLD).
export type CertificateId = 'cert1' | 'cert2';

export interface CertificateDefinition {
    id: CertificateId;
    label: string;
    weights: { department: string; weight: number }[];
}

export const CERTIFICATES: CertificateDefinition[] = [
    {
        id: 'cert1',
        label: 'Certificate 1',
        weights: [
            { department: 'Branding & Marketing', weight: 70 },
            { department: 'Online Reputation', weight: 30 },
        ],
    },
    {
        id: 'cert2',
        label: 'Certificate 2',
        weights: [
            { department: 'Digital Marketing', weight: 70 },
            { department: 'CRM & Loyalty', weight: 30 },
        ],
    },
];

// Official per-item bonus rates for the departments in this certificate. Other departments' bonus is not counted.
export const certificateBonusRates = (weights: { department: string; weight: number }[]) =>
    BONUS_RULES
        .filter(rule => weights.some(w => w.department === rule.department))
        .map(rule => ({ department: rule.department, rate: rule.rate }));

export const computeCertificateResults = (
    input: AuditResultsInput,
    weights: { department: string; weight: number }[],
): AuditResult[] => computeAuditResults({ ...input, weights, bonusRates: certificateBonusRates(weights) });

export type CrossOutcome = 'both_passed' | 'cert1_only' | 'cert2_only' | 'both_failed' | 'incomplete';

export const OUTCOME_LABEL: Record<CrossOutcome, string> = {
    both_passed: 'Passed both',
    cert1_only: 'Certificate 1 only',
    cert2_only: 'Certificate 2 only',
    both_failed: 'Failed both',
    incomplete: 'Not audited for one',
};

export interface CrossRow {
    hotelId: string;
    name: string;
    code: string;
    brand: string;
    cert1: { percentage: number | null; status: AuditStatus };
    cert2: { percentage: number | null; status: AuditStatus };
    outcome: CrossOutcome;
}

// Each hotel's result on both certificates, and which certificates it passed
export const crossReport = (cert1: AuditResult[], cert2: AuditResult[]): CrossRow[] => {
    const second = new Map(cert2.map(r => [r.hotelId, r]));
    return cert1
        .map(a => {
            const b = second.get(a.hotelId);
            const bStatus: AuditStatus = b?.status ?? 'not_audited';
            const outcome: CrossOutcome =
                a.status === 'not_audited' || bStatus === 'not_audited' ? 'incomplete'
                : a.status === 'passed' && bStatus === 'passed' ? 'both_passed'
                : a.status === 'passed' ? 'cert1_only'
                : bStatus === 'passed' ? 'cert2_only'
                : 'both_failed';
            return {
                hotelId: a.hotelId,
                name: a.name,
                code: a.code,
                brand: a.brand,
                cert1: { percentage: a.percentage, status: a.status },
                cert2: { percentage: b?.percentage ?? null, status: bStatus },
                outcome,
            };
        })
        .sort((x, y) => x.name.localeCompare(y.name));
};

export const outcomeCounts = (rows: CrossRow[]): Record<CrossOutcome, number> => {
    const counts: Record<CrossOutcome, number> = { both_passed: 0, cert1_only: 0, cert2_only: 0, both_failed: 0, incomplete: 0 };
    rows.forEach(r => { counts[r.outcome] += 1; });
    return counts;
};

const statusLabel = (s: AuditStatus) => (s === 'passed' ? 'Passed' : s === 'failed' ? 'Failed' : 'Not audited');
const num = (v: number | null) => (v === null ? '' : Math.round(v * 100) / 100);

// Excel report: summary, one sheet per certificate, the cross result, and a drill-down sheet per certificate
export const buildCertificatesWorkbook = (
    input: AuditResultsInput,
    results: Record<CertificateId, AuditResult[]>,
    summaries: Record<CertificateId, AltSummary>,
): XLSX.WorkBook => {
    const workbook = XLSX.utils.book_new();
    const cross = crossReport(results.cert1, results.cert2);
    const counts = outcomeCounts(cross);
    const [c1, c2] = CERTIFICATES;

    const summaryRows: (string | number)[][] = [
        ['', c1.label, c2.label],
        ['Department weightage', c1.weights.map(w => `${w.department} ${w.weight}%`).join(', '), c2.weights.map(w => `${w.department} ${w.weight}%`).join(', ')],
        ['Pass mark (%)', AUDIT_PASS_THRESHOLD, AUDIT_PASS_THRESHOLD],
        ['Audited hotels', summaries.cert1.audited, summaries.cert2.audited],
        ['Passed', summaries.cert1.passed, summaries.cert2.passed],
        ['Failed', summaries.cert1.failed, summaries.cert2.failed],
        [],
        ['Cross result', 'Hotels'],
        ['Passed both', counts.both_passed],
        ['Certificate 1 only', counts.cert1_only],
        ['Certificate 2 only', counts.cert2_only],
        ['Failed both', counts.both_failed],
        ['Not audited for one certificate', counts.incomplete],
    ];
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(summaryRows), 'Summary');

    CERTIFICATES.forEach(c => {
        const rows = results[c.id]
            .filter(r => r.status !== 'not_audited')
            .sort((a, b) => (b.percentage ?? -1) - (a.percentage ?? -1))
            .map(r => [r.name, r.code, r.brand, num(r.basePercentage), r.bonusTotal, r.deductionTotal, num(r.percentage), statusLabel(r.status)]);
        XLSX.utils.book_append_sheet(
            workbook,
            XLSX.utils.aoa_to_sheet([['Hotel', 'Code', 'Brand', 'Audit score %', 'Bonus', 'Deductions', 'Final score %', 'Status'], ...rows]),
            c.label
        );
    });

    const crossRows = cross.map(r => [
        r.name, r.code, r.brand, num(r.cert1.percentage), statusLabel(r.cert1.status), num(r.cert2.percentage), statusLabel(r.cert2.status), OUTCOME_LABEL[r.outcome],
    ]);
    XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.aoa_to_sheet([['Hotel', 'Code', 'Brand', 'Certificate 1 %', 'Certificate 1', 'Certificate 2 %', 'Certificate 2', 'Outcome'], ...crossRows]),
        'Cross result'
    );

    CERTIFICATES.forEach(c => {
        const drillRows: (string | number)[][] = [];
        summaries[c.id].departments.forEach(d => d.categories.forEach(cat => cat.items.forEach(item => {
            drillRows.push([d.department, cat.name, item.name, cat.isBonus ? 'Bonus' : 'Scored', item.hotels, item.passedHotels, item.hotels ? Math.round((item.passedHotels / item.hotels) * 100) : '', cat.isBonus ? '' : num(item.earned), cat.isBonus ? '' : num(item.max)]);
        })));
        XLSX.utils.book_append_sheet(
            workbook,
            XLSX.utils.aoa_to_sheet([['Department', 'Category', 'Audit item', 'Type', 'Hotels scored', 'Hotels passed', 'Pass rate %', 'Points earned', 'Points max'], ...drillRows]),
            `${c.label} drill-down`
        );
    });

    return workbook;
};

export const downloadCertificatesWorkbook = (
    input: AuditResultsInput,
    results: Record<CertificateId, AuditResult[]>,
    summaries: Record<CertificateId, AltSummary>,
) => {
    const workbook = buildCertificatesWorkbook(input, results, summaries);
    const date = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(workbook, `Certificates 1 and 2 ${date}.xlsx`);
};
