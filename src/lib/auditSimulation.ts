import type { AuditCategory, AuditGroup, AuditItem, Department } from '../types';
import { AuditResult, AuditResultsInput, computeAuditResults } from './auditResults';

// Audit score simulation (what-if). The admin sets new maximum points for each section, per scheme:
// - Digital Marketing: per brand (Swiss-Belhotel, Zest)
// - CRM & Loyalty: per facility (hotels with / without Spa and/or Room Service, from the checklist groups)
// Each hotel keeps its percentage in every section, so only the section's weight changes. Nothing here writes to the database.

export type BrandKey = 'swiss' | 'zest';
export type FacilityKey = 'spa' | 'nospa';
export type SchemeKey = BrandKey | FacilityKey;
export type DepartmentName = 'Digital Marketing' | 'CRM & Loyalty';
export type SectionKey = 'website' | 'social' | 'paid' | 'edm' | 'direct' | 'review' | 'voucher' | 'guest';
export type SectionTargets = Record<SectionKey, number>;
export type SchemeTargets = Record<SchemeKey, SectionTargets>;

// The audit input plus the checklist groups, which hold the spa / room service assignment
export type SimulationInput = AuditResultsInput & { groups: AuditGroup[] };

export const BRAND_KEYS: BrandKey[] = ['swiss', 'zest'];
export const FACILITY_KEYS: FacilityKey[] = ['spa', 'nospa'];
export const SCHEME_KEYS: SchemeKey[] = [...BRAND_KEYS, ...FACILITY_KEYS];
export const DEPARTMENTS: DepartmentName[] = ['Digital Marketing', 'CRM & Loyalty'];

export const BRAND_LABEL: Record<BrandKey, string> = { swiss: 'Swiss-Belhotel', zest: 'Zest' };
export const FACILITY_LABEL: Record<FacilityKey, string> = {
    spa: 'Hotels with Spa / Room Service',
    nospa: 'Hotels without Spa / Room Service',
};

export const schemeDepartment = (scheme: SchemeKey): DepartmentName =>
    (BRAND_KEYS as SchemeKey[]).includes(scheme) ? 'Digital Marketing' : 'CRM & Loyalty';

// Sections, in the order they are shown. Each is a category of one department, matched by its number in the name.
export const SECTIONS: { key: SectionKey; label: string; department: DepartmentName; pattern: RegExp }[] = [
    { key: 'website', label: 'Website Performance', department: 'Digital Marketing', pattern: /^1\./ },
    { key: 'social', label: 'Social Media', department: 'Digital Marketing', pattern: /^2\./ },
    { key: 'paid', label: 'Paid Media', department: 'Digital Marketing', pattern: /^3\./ },
    { key: 'edm', label: 'Electronic Direct Mail (EDM)', department: 'Digital Marketing', pattern: /^4\./ },
    { key: 'direct', label: 'Direct Revenue Generated', department: 'Digital Marketing', pattern: /^5\./ },
    { key: 'review', label: 'Review Score', department: 'Digital Marketing', pattern: /^6\./ },
    { key: 'voucher', label: 'Voucher', department: 'CRM & Loyalty', pattern: /^1\./ },
    { key: 'guest', label: 'Guest List', department: 'CRM & Loyalty', pattern: /^2\./ },
];

export const sectionsOfScheme = (scheme: SchemeKey) =>
    SECTIONS.filter(s => s.department === schemeDepartment(scheme));

const norm = (name: string | null | undefined) => String(name ?? '').trim().toLowerCase();

// Brand items not taking part, matched by exact name (from the Digital Marketing scheme sheets)
export const BRAND_EXCLUDED_ITEM_NAMES: Record<BrandKey, string[]> = {
    swiss: [
        'Special Offers available',
        'Active Google Ads',
        'All EDM content has followed brand templates and had website hyperlinks.',
    ],
    zest: [
        'Special Offers available minimum 3 Offers',
        'Minimum 1 Room Offer on Special Offers Section',
        'Active Google Ads with monthly funding of minimum USD150 per month over a minimum period of 3 months in 2026.',
        'Metasearch Participation',
        'All EDM content in 2026 has followed brand templates and had website hyperlinks.',
    ],
};

// Facility items not taking part, matched by exact name (from the checklist groups):
// "Hotels with Spa/Room Service" answer Voucher Min. 8, "Hotels without" answer Voucher Min. 5.
export const FACILITY_EXCLUDED_ITEM_NAMES: Record<FacilityKey, string[]> = {
    spa: ['Voucher Min. 5'],
    nospa: ['Voucher Min. 8'],
};

// Points an item counts for when it has none set. Must match computeAuditResults.
export const DEFAULT_ITEM_POINTS = 5;

export interface HotelComparison {
    hotelId: string;
    name: string;
    code: string;
    brand: BrandKey;
    facility: FacilityKey | null;
    before: { status: 'passed' | 'failed' | 'not_audited'; percentage: number | null };
    after: { status: 'passed' | 'failed' | 'not_audited'; percentage: number | null };
    // Hotels that change pass/fail status between the current and the simulated result
    flip: 'failed_to_passed' | 'passed_to_failed' | null;
}

export interface ComparisonTotals {
    passedBefore: number;
    failedBefore: number;
    passedAfter: number;
    failedAfter: number;
    failedToPassed: number;
    passedToFailed: number;
}

export const effectivePoints = (item: AuditItem): number => item.points ?? DEFAULT_ITEM_POINTS;

export const brandOfHotel = (hotel: { brandClass?: string | null }): BrandKey =>
    String(hotel.brandClass ?? '').trim().toLowerCase() === 'zest' ? 'zest' : 'swiss';

// The facility a hotel is assigned to in the checklist groups. Null when it is in neither group (it answers no CRM items).
export const facilityOf = (hotel: { id?: string | null }, groups: AuditGroup[]): FacilityKey | null => {
    const id = String(hotel.id ?? '').trim();
    if (groups.find(g => /hotels without spa/i.test(g.name))?.hotelIds?.includes(id)) return 'nospa';
    if (groups.find(g => /hotels with spa/i.test(g.name))?.hotelIds?.includes(id)) return 'spa';
    return null;
};

// Category id -> section, for categories of the sections' departments only
export const sectionsByCategory = (categories: AuditCategory[], departments: Department[]): Map<string, SectionKey> => {
    const out = new Map<string, SectionKey>();
    categories.forEach(c => {
        const dept = departments.find(d => String(d.id) === String(c.departmentId ?? ''));
        if (!dept) return;
        const section = SECTIONS.find(s => s.department === dept.name && s.pattern.test(String(c.name ?? '').trim()));
        if (section) out.set(String(c.id), section.key);
    });
    return out;
};

// Items a brand and facility take part in: every item except their exclusions
export const itemsForCombo = (items: AuditItem[], brand: BrandKey, facility: FacilityKey): AuditItem[] => {
    const excluded = new Set([
        ...BRAND_EXCLUDED_ITEM_NAMES[brand].map(norm),
        ...FACILITY_EXCLUDED_ITEM_NAMES[facility].map(norm),
    ]);
    return items.filter(item => !excluded.has(norm(item.name)));
};

const zeroTargets = (): SectionTargets => ({ website: 0, social: 0, paid: 0, edm: 0, direct: 0, review: 0, voucher: 0, guest: 0 });

// Maximum points per section for one brand and facility combination (the scheme as it is today)
const comboSectionMax = (input: SimulationInput, brand: BrandKey, facility: FacilityKey): SectionTargets => {
    const out = zeroTargets();
    const sections = sectionsByCategory(input.categories, input.departments);
    itemsForCombo(input.items, brand, facility).forEach(item => {
        const section = sections.get(String(item.categoryId));
        if (section) out[section] += effectivePoints(item);
    });
    return out;
};

// Keeps only the sections of one scheme, the rest are zero
const sliceForScheme = (max: SectionTargets, scheme: SchemeKey): SectionTargets => {
    const out = zeroTargets();
    sectionsOfScheme(scheme).forEach(s => { out[s.key] = max[s.key]; });
    return out;
};

// Current maximum points per section for every scheme
export const currentSchemeTargets = (input: SimulationInput): SchemeTargets => ({
    swiss: sliceForScheme(comboSectionMax(input, 'swiss', 'spa'), 'swiss'),
    zest: sliceForScheme(comboSectionMax(input, 'zest', 'spa'), 'zest'),
    spa: sliceForScheme(comboSectionMax(input, 'swiss', 'spa'), 'spa'),
    nospa: sliceForScheme(comboSectionMax(input, 'swiss', 'nospa'), 'nospa'),
});

// Total maximum of one scheme's sections
export const schemeTotal = (targets: SectionTargets, scheme: SchemeKey): number =>
    sectionsOfScheme(scheme).reduce((sum, s) => sum + (Number(targets[s.key]) || 0), 0);

// Rescales one scheme's sections so they add up to a new total, keeping each section's share.
// Rounding differences go to the largest section, so the total is exact.
export const scaleToTotal = (values: SectionTargets, scheme: SchemeKey, newTotal: number): SectionTargets => {
    const out: SectionTargets = { ...values };
    const keys = sectionsOfScheme(scheme).map(s => s.key);
    const total = schemeTotal(values, scheme);
    const goal = Math.round(Number(newTotal));
    if (total <= 0 || !Number.isFinite(goal) || goal < 0 || keys.length === 0) return out;
    keys.forEach(k => { out[k] = Math.round((Number(values[k]) * goal) / total); });
    const diff = goal - keys.reduce((sum, k) => sum + out[k], 0);
    const largest = keys.reduce((a, b) => (Number(values[b]) > Number(values[a]) ? b : a));
    out[largest] = Math.max(0, out[largest] + diff);
    return out;
};

// Saved scenarios may predate a scheme or section: fill any missing values from the current scheme
export const mergeTargets = (
    current: SchemeTargets,
    saved: Partial<Record<SchemeKey, Partial<SectionTargets>>> | null | undefined
): SchemeTargets => {
    const out = {} as SchemeTargets;
    SCHEME_KEYS.forEach(k => { out[k] = { ...current[k], ...(saved?.[k] ?? {}) }; });
    return out;
};

// Percent-preserving scenario for one brand and facility. Every item in a section is scaled by target / current section maximum.
// The awarded points of every hotel on those items are scaled by the same factor, so each hotel keeps its percentage.
export const buildComboScenario = (input: SimulationInput, brand: BrandKey, facility: FacilityKey, targets: SchemeTargets) => {
    const current = comboSectionMax(input, brand, facility);
    const sectionByCategory = sectionsByCategory(input.categories, input.departments);
    const factorBySection = {} as Record<SectionKey, number>;
    SECTIONS.forEach(s => {
        const scheme: SchemeKey = s.department === 'Digital Marketing' ? brand : facility;
        const from = current[s.key];
        const to = Number(targets[scheme]?.[s.key]);
        factorBySection[s.key] = from > 0 && Number.isFinite(to) && to >= 0 ? to / from : 1;
    });
    const factorByItem = new Map<string, number>();
    const items = itemsForCombo(input.items, brand, facility).map(item => {
        const section = sectionByCategory.get(String(item.categoryId));
        if (!section) return item;
        const factor = factorBySection[section];
        factorByItem.set(String(item.id), factor);
        return { ...item, points: effectivePoints(item) * factor };
    });
    const submissions = input.submissions.map(sub => {
        const factor = factorByItem.get(String(sub.item_id));
        const isNa = sub.is_na === true || String(sub.is_na) === 'true';
        if (factor === undefined || isNa || sub.score === null || sub.score === undefined) return sub;
        return { ...sub, score: Number(sub.score) * factor };
    });
    return { items, submissions };
};

// Recalculates every hotel under its brand and facility scheme, with the same rules as the real Audit Results.
export const simulateScheme = (input: SimulationInput, targets: SchemeTargets): AuditResult[] => {
    const results: AuditResult[] = [];
    BRAND_KEYS.forEach(brand => {
        FACILITY_KEYS.forEach(facility => {
            // Hotels in neither group have no CRM answers, so they are simulated under the "with" facility (no CRM effect)
            const hotels = input.hotels.filter(h => brandOfHotel(h) === brand && (facilityOf(h, input.groups) ?? 'spa') === facility);
            if (hotels.length === 0) return;
            const scenario = buildComboScenario(input, brand, facility, targets);
            results.push(...computeAuditResults({ ...input, hotels, items: scenario.items, submissions: scenario.submissions }));
        });
    });
    return results;
};

// Number of hotels under each scheme (brand for Digital Marketing, facility for CRM & Loyalty)
export const hotelCountsByScheme = (input: SimulationInput): Record<SchemeKey, number> => {
    const counts: Record<SchemeKey, number> = { swiss: 0, zest: 0, spa: 0, nospa: 0 };
    input.hotels.forEach(h => {
        counts[brandOfHotel(h)] += 1;
        const facility = facilityOf(h, input.groups);
        if (facility) counts[facility] += 1;
    });
    return counts;
};

// Hotels whose status or percentage differ between two result sets (used to check the no-change baseline)
export const countDifferences = (a: AuditResult[], b: AuditResult[]): number => {
    const byId = new Map(b.map(r => [r.hotelId, r]));
    let diff = 0;
    a.forEach(x => {
        const y = byId.get(x.hotelId);
        if (!y || x.status !== y.status || x.percentage !== y.percentage) diff += 1;
    });
    return diff;
};

// Compares two result sets hotel by hotel. Hotels not audited in either result are left out.
export const compareResults = (
    before: AuditResult[],
    after: AuditResult[],
    facilityById: Map<string, FacilityKey | null>
): HotelComparison[] => {
    const afterById = new Map(after.map(r => [r.hotelId, r]));
    const rows: HotelComparison[] = [];
    before.forEach(b => {
        const a = afterById.get(b.hotelId);
        if (!a) return;
        if (b.status === 'not_audited' && a.status === 'not_audited') return;
        const flip: HotelComparison['flip'] =
            b.status === 'failed' && a.status === 'passed' ? 'failed_to_passed'
            : b.status === 'passed' && a.status === 'failed' ? 'passed_to_failed'
            : null;
        rows.push({
            hotelId: b.hotelId,
            name: b.name,
            code: b.code,
            brand: brandOfHotel({ brandClass: b.brand }),
            facility: facilityById.get(b.hotelId) ?? null,
            before: { status: b.status, percentage: b.percentage },
            after: { status: a.status, percentage: a.percentage },
            flip,
        });
    });
    return rows.sort((x, y) => x.name.localeCompare(y.name));
};

export const comparisonTotals = (rows: HotelComparison[]): ComparisonTotals => {
    const totals: ComparisonTotals = { passedBefore: 0, failedBefore: 0, passedAfter: 0, failedAfter: 0, failedToPassed: 0, passedToFailed: 0 };
    rows.forEach(row => {
        if (row.before.status === 'passed') totals.passedBefore += 1;
        if (row.before.status === 'failed') totals.failedBefore += 1;
        if (row.after.status === 'passed') totals.passedAfter += 1;
        if (row.after.status === 'failed') totals.failedAfter += 1;
        if (row.flip === 'failed_to_passed') totals.failedToPassed += 1;
        if (row.flip === 'passed_to_failed') totals.passedToFailed += 1;
    });
    return totals;
};

export interface PercentageStats {
    count: number;
    average: number | null;
    min: number | null;
    max: number | null;
}

// Average, minimum and maximum final percentage for the hotels with a given status on one side of the comparison
export const percentageStats = (rows: HotelComparison[], side: 'before' | 'after', status: 'passed' | 'failed'): PercentageStats => {
    const values = rows
        .filter(r => r[side].status === status && r[side].percentage !== null)
        .map(r => Number(r[side].percentage));
    if (values.length === 0) return { count: 0, average: null, min: null, max: null };
    const sum = values.reduce((s, v) => s + v, 0);
    return {
        count: values.length,
        average: Math.round((sum / values.length) * 100) / 100,
        min: Math.min(...values),
        max: Math.max(...values),
    };
};
