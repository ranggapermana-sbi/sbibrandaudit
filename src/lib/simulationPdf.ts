import { jsPDF } from 'jspdf';
import { AUDIT_PASS_THRESHOLD } from './auditResults';
import {
    BRAND_LABEL, FACILITY_LABEL, HotelComparison, SCHEME_KEYS, SchemeTargets, SchemeKey, SectionKey, WEIGHT_DEPARTMENTS, comparisonTotals, passBasisOf, restatusRows, sectionsOfScheme,
} from './auditSimulation';
import { AuditSimulation, SavedPayload, isCombinedPayload, isWeightagePayload } from './auditSimulationStore';

// PDF export of one saved simulation. It uses the frozen snapshot saved with the simulation, so the PDF matches what was saved.
// Saving a scenario changes no real scores. The PDF says whether it was applied live (see the scoring history).

const WEIGHT_LABEL: Record<string, string> = {
    'Branding & Marketing': 'Branding & Marketing',
    'Digital Marketing': 'Digital Marketing',
    'Online Reputation': 'Online Reputation (ReviewPro)',
    'CRM & Loyalty': 'CRM & Loyalty',
};

type RGB = [number, number, number];
const INDIGO: RGB = [67, 56, 202];
const SLATE_900: RGB = [15, 23, 42];
const SLATE_600: RGB = [71, 85, 105];
const SLATE_400: RGB = [148, 163, 184];
const SLATE_200: RGB = [226, 232, 240];
const SLATE_50: RGB = [248, 250, 252];
const GREEN: RGB = [4, 120, 87];
const ROSE: RGB = [190, 18, 60];
const AMBER_BG: RGB = [255, 251, 235];
const AMBER_TEXT: RGB = [146, 64, 14];

const PAGE_LEFT = 14;
const PAGE_RIGHT = 196;
const PAGE_BOTTOM = 277;

const round2 = (v: number) => Math.round(v * 100) / 100;
const fmtPct = (v: number | null) => (v === null ? '-' : `${v.toFixed(2)}%`);
const fmtDate = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};

interface Column { label: string; width: number; align?: 'left' | 'right' }
interface Cell { text: string; color?: RGB; bold?: boolean; arrow?: 'up' | 'down' }
interface Row { cells: (string | Cell)[]; total?: boolean }

// Layout helper: headings, notes, summary tiles and tables with page breaks and arrows
class SimulationPdf {
    doc = new jsPDF({ unit: 'mm', format: 'a4' });
    y = 16;

    constructor() {
        this.doc.setFont('helvetica', 'normal');
    }

    ensure(height: number) {
        if (this.y + height > PAGE_BOTTOM) {
            this.doc.addPage();
            this.y = 16;
        }
    }

    text(value: string, x: number, size: number, style: 'normal' | 'bold' = 'normal', color: RGB = SLATE_900) {
        this.doc.setFont('helvetica', style);
        this.doc.setFontSize(size);
        this.doc.setTextColor(...color);
        this.doc.text(value, x, this.y);
    }

    heading(value: string) {
        this.ensure(16);
        this.y += 4;
        this.text(value, PAGE_LEFT, 12, 'bold', INDIGO);
        this.y += 2;
        this.doc.setDrawColor(...SLATE_200);
        this.doc.setLineWidth(0.3);
        this.doc.line(PAGE_LEFT, this.y, PAGE_RIGHT, this.y);
        this.y += 5;
    }

    note(value: string, color: RGB = SLATE_600) {
        this.ensure(8);
        this.doc.setFont('helvetica', 'italic');
        this.doc.setFontSize(8.5);
        this.doc.setTextColor(...color);
        const lines = this.doc.splitTextToSize(value, PAGE_RIGHT - PAGE_LEFT) as string[];
        lines.forEach(line => { this.doc.text(line, PAGE_LEFT, this.y); this.y += 4; });
        this.y += 1;
    }

    // A small filled triangle pointing up (green) or down (rose)
    arrow(x: number, y: number, dir: 'up' | 'down') {
        this.doc.setFillColor(...(dir === 'up' ? GREEN : ROSE));
        if (dir === 'up') this.doc.lines([[1.4, -3], [1.4, 3]], x, y + 1.6, [1, 1], 'F', true);
        else this.doc.lines([[1.4, 3], [1.4, -3]], x, y - 1.6, [1, 1], 'F', true);
    }

    // Splits text into lines that fit maxWidth at the given font. Nothing is cut: long text wraps.
    wrap(text: string, maxWidth: number, size: number, bold = false): string[] {
        this.doc.setFont('helvetica', bold ? 'bold' : 'normal');
        this.doc.setFontSize(size);
        const lines = this.doc.splitTextToSize(text && text.length ? text : ' ', maxWidth) as string[];
        return lines.length ? lines : [' '];
    }

    // Writes wrapped text from the current y and leaves y on the last line's baseline
    paragraph(value: string, size: number, style: 'normal' | 'bold', color: RGB, lineHeight: number, maxWidth = PAGE_RIGHT - PAGE_LEFT) {
        const lines = this.wrap(value, maxWidth, size, style === 'bold');
        this.doc.setTextColor(...color);
        lines.forEach((line, i) => {
            if (i > 0) this.y += lineHeight;
            this.doc.text(line, PAGE_LEFT, this.y);
        });
    }

    table(columns: Column[], rows: Row[]) {
        const width = columns.reduce((s, c) => s + c.width, 0);
        const base = 6.2; // height of a one-line row
        const LINE = 3.4; // extra height per wrapped line
        const SIZE = 8;

        // Height of a row: as tall as its tallest wrapped cell
        const cellsOf = (row: Row) => columns.map((c, i) => {
            const raw = row.cells[i] ?? '';
            const cell: Cell = typeof raw === 'string' ? { text: raw } : raw;
            return { cell, column: c };
        });
        const layoutOf = (row: Row) => cellsOf(row).map(({ cell, column }) => {
            const bold = !!row.total || !!cell.bold;
            const inner = column.width - 4 - (cell.arrow ? 5 : 0);
            return { cell, column, bold, lines: this.wrap(cell.text, inner, SIZE, bold) };
        });
        const heightOf = (lines: number) => base + (lines - 1) * LINE;

        const drawHeader = () => {
            const labels = columns.map(c => this.wrap(c.label.toUpperCase(), c.width - 4, 7.5, true));
            const h = heightOf(Math.max(...labels.map(l => l.length)));
            this.doc.setFillColor(...SLATE_50);
            this.doc.rect(PAGE_LEFT, this.y - 4.2, width, h, 'F');
            let x = PAGE_LEFT;
            columns.forEach((c, i) => {
                this.doc.setFont('helvetica', 'bold');
                this.doc.setFontSize(7.5);
                this.doc.setTextColor(...SLATE_600);
                labels[i].forEach((line, k) => {
                    this.doc.text(line, c.align === 'right' ? x + c.width - 2 : x + 2, this.y + k * LINE, { align: c.align === 'right' ? 'right' : 'left' });
                });
                x += c.width;
            });
            this.y += h;
        };

        this.ensure(base * 2);
        drawHeader();
        rows.forEach(row => {
            const layout = layoutOf(row);
            const h = heightOf(Math.max(...layout.map(l => l.lines.length)));
            if (this.y - 4.2 + h > PAGE_BOTTOM) {
                this.doc.addPage();
                this.y = 16;
                drawHeader();
            }
            const top = this.y - 4.2;
            if (row.total) {
                this.doc.setFillColor(...SLATE_50);
                this.doc.rect(PAGE_LEFT, top, width, h, 'F');
                this.doc.setDrawColor(...SLATE_400);
                this.doc.setLineWidth(0.4);
                this.doc.line(PAGE_LEFT, top, PAGE_LEFT + width, top);
            } else {
                this.doc.setDrawColor(...SLATE_200);
                this.doc.setLineWidth(0.2);
                this.doc.line(PAGE_LEFT, top + h - 0.2, PAGE_LEFT + width, top + h - 0.2);
            }
            let x = PAGE_LEFT;
            layout.forEach(({ cell, column, bold, lines }) => {
                this.doc.setFont('helvetica', bold ? 'bold' : 'normal');
                this.doc.setFontSize(SIZE);
                this.doc.setTextColor(...(cell.color ?? SLATE_900));
                const textX = column.align === 'right' ? x + column.width - 2 : x + 2 + (cell.arrow ? 4 : 0);
                lines.forEach((line, k) => {
                    this.doc.text(line, textX, this.y + k * LINE, { align: column.align === 'right' ? 'right' : 'left' });
                });
                if (cell.arrow) {
                    const firstWidth = this.doc.getTextWidth(lines[0]);
                    const ax = column.align === 'right' ? textX - firstWidth - 4.2 : x + 2;
                    this.arrow(ax, this.y - 1.4, cell.arrow);
                }
                x += column.width;
            });
            this.y += h;
        });
        this.y += 3;
    }

    // Summary boxes in one row
    tiles(items: { label: string; value: string; sub: string; arrow?: 'up' | 'down'; subColor?: RGB }[]) {
        this.ensure(24);
        const gap = 4;
        const w = (PAGE_RIGHT - PAGE_LEFT - gap * (items.length - 1)) / items.length;
        items.forEach((item, i) => {
            const x = PAGE_LEFT + i * (w + gap);
            this.doc.setFillColor(...SLATE_50);
            this.doc.setDrawColor(...SLATE_200);
            this.doc.roundedRect(x, this.y, w, 20, 2, 2, 'FD');
            this.doc.setFont('helvetica', 'bold');
            this.doc.setFontSize(7);
            this.doc.setTextColor(...SLATE_600);
            this.doc.text(item.label.toUpperCase(), x + 3, this.y + 5);
            this.doc.setFontSize(13);
            this.doc.setTextColor(...SLATE_900);
            this.doc.text(item.value, x + 3, this.y + 12.5);
            this.doc.setFont('helvetica', 'normal');
            this.doc.setFontSize(7.5);
            this.doc.setTextColor(...(item.subColor ?? SLATE_600));
            if (item.arrow) this.arrow(x + 3, this.y + 16.4, item.arrow);
            this.doc.text(item.sub, x + 3 + (item.arrow ? 4 : 0), this.y + 17.5);
        });
        this.y += 26;
    }

    footers(meta: string) {
        const pages = this.doc.getNumberOfPages();
        for (let p = 1; p <= pages; p++) {
            this.doc.setPage(p);
            this.doc.setDrawColor(...SLATE_200);
            this.doc.setLineWidth(0.2);
            this.doc.line(PAGE_LEFT, 286, PAGE_RIGHT, 286);
            this.doc.setFont('helvetica', 'normal');
            this.doc.setFontSize(7.5);
            this.doc.setTextColor(...SLATE_400);
            const metaLines = this.wrap(meta, PAGE_RIGHT - PAGE_LEFT - 30, 7.5);
            metaLines.forEach((line, k) => this.doc.text(line, PAGE_LEFT, 290 + k * 3.2));
            this.doc.text(`Page ${p} of ${pages}`, PAGE_RIGHT, 290, { align: 'right' });
        }
    }
}

// Change cell: signed number with an arrow and colour. No change shows a plain zero.
const changeCell = (from: number | null, to: number | null, unit = '', decimals = 0): Cell => {
    if (from === null || to === null) return { text: '-', color: SLATE_400 };
    const factor = 10 ** decimals;
    const diff = Math.round((to - from) * factor) / factor;
    if (diff === 0) return { text: `0${unit}`, color: SLATE_400 };
    const up = diff > 0;
    return {
        text: `${up ? '+' : '-'}${Math.abs(diff).toFixed(decimals)}${unit}`,
        color: up ? GREEN : ROSE,
        bold: true,
        arrow: up ? 'up' : 'down',
    };
};

const aggregate = (list: HotelComparison[], side: 'before' | 'after') => {
    const values = list.map(r => r[side].percentage).filter((v): v is number => v !== null);
    const sum = values.reduce((s, v) => s + v, 0);
    return { count: values.length, average: values.length ? round2(sum / values.length) : null };
};

const readValue = (target: unknown, scheme: string, key: string): number => {
    const section = (target as Record<string, Record<string, unknown>> | null | undefined)?.[scheme];
    return Number(section?.[key] ?? 0);
};

const spaText = (facility: HotelComparison['facility']) => (facility === 'spa' ? 'With' : facility === 'nospa' ? 'Without' : '-');

// Builds the PDF document for one saved simulation
export const buildSimulationPdf = (sim: AuditSimulation): jsPDF => {
    const pdf = new SimulationPdf();
    const { doc } = pdf;
    // Each side of the scenario: section maxima and department weightage. Older scenarios hold only one of the two.
    const maximaOf = (p: SavedPayload): SchemeTargets | null => (isCombinedPayload(p) ? p.maxima : isWeightagePayload(p) ? null : (p as SchemeTargets));
    const weightsOf = (p: SavedPayload): { weights: Record<string, number>; bonusWeights: Record<string, number> | null } | null =>
        isCombinedPayload(p) || isWeightagePayload(p)
            ? { weights: p.weights as Record<string, number>, bonusWeights: (p.bonusWeights ?? null) as Record<string, number> | null }
            : null;
    const beforeMax = maximaOf(sim.changes);
    const afterMax = maximaOf(sim.overrides);
    const beforeW = weightsOf(sim.changes);
    const afterW = weightsOf(sim.overrides);
    const rows: HotelComparison[] = restatusRows(sim.snapshot.rows ?? []);
    const totals = comparisonTotals(rows);
    const passedBefore = aggregate(rows.filter(r => r.before.status === 'passed'), 'before');
    const passedAfter = aggregate(rows.filter(r => r.after.status === 'passed'), 'after');
    const failedBefore = aggregate(rows.filter(r => r.before.status === 'failed'), 'before');
    const failedAfter = aggregate(rows.filter(r => r.after.status === 'failed'), 'after');
    const net = totals.failedToPassed - totals.passedToFailed;
    const passDelta = totals.passedAfter - totals.passedBefore;

    // Title block
    pdf.y = 12;
    pdf.text('AUDIT SCORE SIMULATION', PAGE_LEFT, 9, 'bold', INDIGO);
    pdf.y = 22;
    pdf.paragraph(sim.name, 16, 'bold', SLATE_900, 7);
    pdf.y += 7;
    pdf.paragraph(`Section maxima and department weightage  |  Saved by ${sim.created_by ?? 'Admin'} on ${fmtDate(sim.created_at)}`, 9, 'normal', SLATE_600, 4.5);
    pdf.y += 7;
    doc.setFillColor(...AMBER_BG);
    doc.roundedRect(PAGE_LEFT, pdf.y - 4.5, PAGE_RIGHT - PAGE_LEFT, 9, 1.5, 1.5, 'F');
    pdf.note('Saved scenario. Saving changes no real scores. Only Apply live does, and it is logged in the scoring history.', AMBER_TEXT);

    // Summary
    pdf.heading('Summary');
    pdf.tiles([
        {
            label: 'Passed',
            value: `${totals.passedBefore} to ${totals.passedAfter}`,
            sub: passDelta === 0 ? `No change from ${totals.passedBefore} before` : `${passDelta > 0 ? '+' : '-'}${Math.abs(passDelta)} against ${totals.passedBefore} before`,
            arrow: passDelta === 0 ? undefined : passDelta > 0 ? 'up' : 'down',
            subColor: passDelta >= 0 ? GREEN : ROSE,
        },
        { label: 'Failed to passed', value: String(totals.failedToPassed), sub: 'hotels gaining a pass', arrow: totals.failedToPassed > 0 ? 'up' : undefined, subColor: GREEN },
        { label: 'Passed to failed', value: String(totals.passedToFailed), sub: 'hotels losing a pass', arrow: totals.passedToFailed > 0 ? 'down' : undefined, subColor: ROSE },
        { label: 'Net pass change', value: net === 0 ? '0' : `${net > 0 ? '+' : '-'}${Math.abs(net)}`, sub: 'gains minus losses' },
    ]);
    pdf.table(
        [
            { label: 'Group', width: 50 },
            { label: 'Hotels before', width: 26, align: 'right' },
            { label: 'Hotels after', width: 26, align: 'right' },
            { label: 'Average before', width: 30, align: 'right' },
            { label: 'Average after', width: 30, align: 'right' },
            { label: 'Change', width: 20, align: 'right' },
        ],
        [
            { cells: ['Passed', String(passedBefore.count), String(passedAfter.count), fmtPct(passedBefore.average), fmtPct(passedAfter.average), changeCell(passedBefore.average, passedAfter.average, '%', 2)] },
            { cells: ['Failed', String(failedBefore.count), String(failedAfter.count), fmtPct(failedBefore.average), fmtPct(failedAfter.average), changeCell(failedBefore.average, failedAfter.average, '%', 2)] },
        ]
    );

    // Settings: section maxima and department weightage, one scenario
    pdf.heading('Section maxima');
    if (beforeMax && afterMax) {
        SCHEME_KEYS.forEach((scheme: SchemeKey) => {
            const sections = sectionsOfScheme(scheme);
            const label = scheme === 'swiss' || scheme === 'zest' ? `Digital Marketing: ${BRAND_LABEL[scheme]}` : `CRM & Loyalty: ${FACILITY_LABEL[scheme]}`;
            const sectionRows: Row[] = sections.map(sec => {
                const from = readValue(beforeMax, scheme, sec.key as SectionKey);
                const to = readValue(afterMax, scheme, sec.key as SectionKey);
                return { cells: [sec.label, String(from), String(to), changeCell(from, to)] };
            });
            const curTotal = sections.reduce((sum, sec) => sum + readValue(beforeMax, scheme, sec.key), 0);
            const simTotal = sections.reduce((sum, sec) => sum + readValue(afterMax, scheme, sec.key), 0);
            sectionRows.push({ total: true, cells: ['Total', String(curTotal), String(simTotal), changeCell(curTotal, simTotal)] });
            pdf.ensure(24);
            pdf.note(label, SLATE_900);
            pdf.table(
                [
                    { label: 'Section', width: 80 },
                    { label: 'Max now', width: 32, align: 'right' },
                    { label: 'Max simulated', width: 38, align: 'right' },
                    { label: 'Change', width: 32, align: 'right' },
                ],
                sectionRows
            );
        });
    } else {
        pdf.note('Section maxima were not changed in this scenario.');
    }

    pdf.heading('Department weightage');
    if (beforeW && afterW) {
        const from = beforeW.weights;
        const to = afterW.weights;
        const weightRows: Row[] = WEIGHT_DEPARTMENTS.map(d => ({
            cells: [WEIGHT_LABEL[d] ?? d, `${Number(from[d] ?? 0)}`, `${Number(to[d] ?? 0)}`, changeCell(Number(from[d] ?? 0), Number(to[d] ?? 0), '', 2)],
        }));
        const sumFrom = WEIGHT_DEPARTMENTS.reduce((sum, d) => sum + Number(from[d] ?? 0), 0);
        const sumTo = WEIGHT_DEPARTMENTS.reduce((sum, d) => sum + Number(to[d] ?? 0), 0);
        weightRows.push({ total: true, cells: ['Total', String(round2(sumFrom)), String(round2(sumTo)), changeCell(sumFrom, sumTo, '', 2)] });
        pdf.table(
            [
                { label: 'Department', width: 80 },
                { label: 'Weight now', width: 32, align: 'right' },
                { label: 'Weight simulated', width: 38, align: 'right' },
                { label: 'Change', width: 32, align: 'right' },
            ],
            weightRows
        );

        const bonusFrom = beforeW.bonusWeights;
        const bonusTo = afterW.bonusWeights;
        if (bonusFrom && bonusTo) {
            const departments = Object.keys(bonusTo);
            const bonusRows: Row[] = departments.map(d => ({
                cells: [d, `${Number(bonusFrom[d] ?? 0)}%`, `${Number(bonusTo[d] ?? 0)}%`, changeCell(Number(bonusFrom[d] ?? 0), Number(bonusTo[d] ?? 0), '%', 2)],
            }));
            const bFrom = departments.reduce((sum, d) => sum + Number(bonusFrom[d] ?? 0), 0);
            const bTo = departments.reduce((sum, d) => sum + Number(bonusTo[d] ?? 0), 0);
            bonusRows.push({ total: true, cells: ['Total', `${round2(bFrom)}%`, `${round2(bTo)}%`, changeCell(bFrom, bTo, '%', 2)] });
            pdf.note("Bonus weightage: each department's share of the 100% bonus. Maximum bonus = share x bonus pool.");
            pdf.table(
                [
                    { label: 'Bonus department', width: 80 },
                    { label: 'Share now', width: 32, align: 'right' },
                    { label: 'Share simulated', width: 38, align: 'right' },
                    { label: 'Change', width: 32, align: 'right' },
                ],
                bonusRows
            );
        }
    } else {
        pdf.note('Department weightage was not changed in this scenario.');
    }

    // Flips
    const flips = rows.filter(r => r.flip !== null);
    pdf.heading(`Hotels that change pass/fail status (${flips.length})`);
    if (flips.length === 0) {
        pdf.note('No hotels change status with these settings.');
    } else {
        pdf.table(
            [
                { label: 'Hotel', width: 42 },
                { label: 'Code', width: 14 },
                { label: 'Brand', width: 24 },
                { label: 'Spa / Room Svc', width: 24 },
                { label: 'Before', width: 22, align: 'right' },
                { label: 'After', width: 22, align: 'right' },
                { label: 'Change', width: 34 },
            ],
            [
                ...flips.map(r => {
                    const gained = r.flip === 'failed_to_passed';
                    return {
                        cells: [
                            r.name, r.code, BRAND_LABEL[r.brand], spaText(r.facility), fmtPct(r.before.percentage), fmtPct(r.after.percentage),
                            { text: gained ? 'Failed to passed' : 'Passed to failed', color: gained ? GREEN : ROSE, bold: true, arrow: gained ? 'up' as const : 'down' as const },
                        ],
                    };
                }),
                { total: true, cells: [`Total (${flips.length})`, '', '', '', '', '', { text: `+${totals.failedToPassed} / -${totals.passedToFailed}`, bold: true }] },
            ]
        );
    }

    // Closest to passing
    const nearPass = rows
        .filter(r => r.after.status === 'failed' && passBasisOf(r.after) !== null && Number(passBasisOf(r.after)) >= AUDIT_PASS_THRESHOLD - 5)
        .sort((a, b) => Number(passBasisOf(b.after)) - Number(passBasisOf(a.after)));
    pdf.heading(`Closest to passing (within 5 points of ${AUDIT_PASS_THRESHOLD}%)`);
    if (nearPass.length === 0) {
        pdf.note('No failed hotels are within 5 points of the pass mark.');
    } else {
        pdf.table(
            [
                { label: 'Hotel', width: 54 },
                { label: 'Code', width: 16 },
                { label: 'Brand', width: 30 },
                { label: 'Spa / Room Svc', width: 28 },
                { label: 'Score after', width: 27, align: 'right' },
                { label: 'Points to pass', width: 27, align: 'right' },
            ],
            [
                ...nearPass.map(r => ({
                    cells: [
                        r.name, r.code, BRAND_LABEL[r.brand], spaText(r.facility), fmtPct(r.after.percentage),
                        { text: `${round2(AUDIT_PASS_THRESHOLD - Number(passBasisOf(r.after))).toFixed(2)} pts`, bold: true, color: AMBER_TEXT },
                    ],
                })),
                { total: true, cells: [`Total (${nearPass.length})`, '', '', '', '', ''] },
            ]
        );
    }

    // Full hotel list
    const audited = rows
        .filter(r => r.after.status !== 'not_audited')
        .sort((a, b) => Number(b.after.percentage ?? -1) - Number(a.after.percentage ?? -1));
    const auditedBefore = aggregate(audited, 'before');
    const auditedAfter = aggregate(audited, 'after');
    pdf.heading(`All audited hotels (${audited.length})`);
    pdf.note(`Sorted by score after the simulation. Pass mark is ${AUDIT_PASS_THRESHOLD}%.`);
    pdf.table(
        [
            { label: 'Hotel', width: 40 },
            { label: 'Code', width: 14 },
            { label: 'Brand', width: 24 },
            { label: 'Spa / Room Svc', width: 24 },
            { label: 'Before', width: 22, align: 'right' },
            { label: 'After', width: 22, align: 'right' },
            { label: 'Change', width: 22, align: 'right' },
            { label: 'Status', width: 14 },
        ],
        [
            ...audited.map(r => {
                const passed = r.after.status === 'passed';
                return {
                    cells: [
                        r.name, r.code, BRAND_LABEL[r.brand], spaText(r.facility), fmtPct(r.before.percentage), fmtPct(r.after.percentage),
                        changeCell(r.before.percentage, r.after.percentage, '%', 2),
                        { text: passed ? 'Pass' : 'Fail', bold: true, color: passed ? GREEN : ROSE },
                    ],
                };
            }),
            {
                total: true,
                cells: [
                    `Average (${audited.length} hotels)`, '', '', '', fmtPct(auditedBefore.average), fmtPct(auditedAfter.average),
                    changeCell(auditedBefore.average, auditedAfter.average, '%', 2),
                    { text: `${audited.filter(r => r.after.status === 'passed').length} pass`, bold: true },
                ],
            },
        ]
    );

    pdf.footers(`${sim.name}  |  Generated ${fmtDate(new Date().toISOString())}  |  Saved scenario`);
    return doc;
};

const safeFileName = (name: string) => name.replace(/[^a-z0-9 _-]+/gi, '').trim().replace(/\s+/g, '_') || 'simulation';

// Downloads the PDF for one saved simulation
export const exportSimulationPdf = (sim: AuditSimulation) => {
    const doc = buildSimulationPdf(sim);
    const date = new Date(sim.created_at);
    const stamp = Number.isNaN(date.getTime()) ? '' : `_${date.toISOString().slice(0, 10)}`;
    doc.save(`Simulation_${safeFileName(sim.name)}${stamp}.pdf`);
};
