import { AuditResult, AuditResultsInput, computeAuditResults } from './auditResults';
import { BONUS_RULES, bonusRuleForCategory } from './bonusRules';

// Alternative calculation: a separate what-if score for review. It does not change the live results,
// the official certificate or the pass mark (AUDIT_PASS_THRESHOLD, 85).
export const ALTERNATIVE_CERTIFICATE_LABEL = 'Alternative calculation';

// Department weightage for the alternative calculation. Must total 100.
export const ALTERNATIVE_WEIGHTS: { department: string; weight: number }[] = [
    { department: 'Branding & Marketing', weight: 70 },
    { department: 'Online Reputation', weight: 20 },
    { department: 'CRM & Loyalty', weight: 10 },
];

// Per passed bonus item, the same rate as the official bonus. Digital Marketing is not in this calculation, so its bonus is dropped.
export const ALTERNATIVE_BONUS_RATES: { department: string; rate: number }[] = BONUS_RULES
    .filter(rule => ALTERNATIVE_WEIGHTS.some(w => w.department === rule.department))
    .map(rule => ({ department: rule.department, rate: rule.rate }));

// Runs the same engine as the live results, with the alternative weights and bonus rates
export const computeAlternativeResults = (
    input: AuditResultsInput,
    weights: { department: string; weight: number }[],
): AuditResult[] => computeAuditResults({ ...input, weights, bonusRates: ALTERNATIVE_BONUS_RATES });

// Drill-down: department > category > audit item. "Passed" at every level counts audit item results (item-hotel pairs).
// At item level it also shows how many hotels scored above zero on the item.
export interface AltItemSummary {
    itemId: string;
    name: string;
    isBonus: boolean;
    hotels: number;
    passedHotels: number;
    earned: number;
    max: number;
}

export interface AltCategorySummary {
    categoryId: string;
    name: string;
    isBonus: boolean;
    itemsPassed: number;
    itemsTotal: number;
    earned: number;
    max: number;
    items: AltItemSummary[];
}

export interface AltDepartmentSummary {
    department: string;
    weight: number;
    itemsPassed: number;
    itemsTotal: number;
    earned: number;
    max: number;
    // Average of each audited hotel's percentage for this department (only hotels with points in it)
    averagePercentage: number | null;
    categories: AltCategorySummary[];
}

export interface AltSummary {
    audited: number;
    passed: number;
    failed: number;
    // Hotels whose pass status differs from the official result
    gainedVersusOfficial: number;
    lostVersusOfficial: number;
    departments: AltDepartmentSummary[];
}

const round2 = (v: number) => Math.round(v * 100) / 100;

export const summariseAlternative = (
    alternative: AuditResult[],
    official: AuditResult[],
    input: AuditResultsInput,
    weights: { department: string; weight: number }[],
): AltSummary => {
    const departmentNameById = new Map(input.departments.map(d => [String(d.id), d.name]));
    const categoryById = new Map(input.categories.map(c => [String(c.id), c]));
    const includedDepartments = new Set(weights.map(w => w.department));
    const officialStatus = new Map(official.map(r => [r.hotelId, r.status]));

    // Department each item belongs to. A bonus item belongs to the department of its bonus category.
    const departmentOf = (row: AuditResult['items'][number]): string | null => {
        if (row.isBonus) return bonusRuleForCategory(categoryById.get(row.categoryId)?.name ?? '')?.department ?? null;
        return departmentNameById.get(row.departmentId) ?? null;
    };

    type ItemAcc = { name: string; isBonus: boolean; hotels: number; passedHotels: number; earned: number; max: number };
    type CategoryAcc = { name: string; isBonus: boolean; items: Map<string, ItemAcc> };
    type DepartmentAcc = { categories: Map<string, CategoryAcc>; percentages: number[] };
    const departments = new Map<string, DepartmentAcc>(weights.map(w => [w.department, { categories: new Map(), percentages: [] }]));

    let audited = 0;
    let passed = 0;
    let failed = 0;
    let gained = 0;
    let lost = 0;

    alternative.forEach(result => {
        if (result.status === 'not_audited') return;
        audited += 1;
        if (result.status === 'passed') passed += 1;
        if (result.status === 'failed') failed += 1;
        const was = officialStatus.get(result.hotelId);
        if (was === 'failed' && result.status === 'passed') gained += 1;
        if (was === 'passed' && result.status === 'failed') lost += 1;

        const perDepartment = new Map<string, { earned: number; max: number }>();
        result.items.forEach(row => {
            const department = departmentOf(row);
            if (!department || !includedDepartments.has(department)) return;
            // A reduced-scheme hotel leaves its excluded department out of the score, so its items are not counted
            if (result.reducedExcludedDepartment === department) return;
            const dept = departments.get(department);
            if (!dept) return;

            const categoryName = categoryById.get(row.categoryId)?.name ?? 'Uncategorised';
            const category = dept.categories.get(row.categoryId) ?? { name: categoryName, isBonus: row.isBonus, items: new Map<string, ItemAcc>() };
            dept.categories.set(row.categoryId, category);
            const item = category.items.get(row.itemId) ?? { name: row.name, isBonus: row.isBonus, hotels: 0, passedHotels: 0, earned: 0, max: 0 };
            item.hotels += 1;
            if (row.passed) item.passedHotels += 1;
            item.earned += row.earned;
            item.max += row.max;
            category.items.set(row.itemId, item);

            const totals = perDepartment.get(department) ?? { earned: 0, max: 0 };
            totals.earned += row.earned;
            totals.max += row.max;
            perDepartment.set(department, totals);
        });
        perDepartment.forEach((totals, department) => {
            if (totals.max > 0) departments.get(department)?.percentages.push((totals.earned / totals.max) * 100);
        });
    });

    const summaries: AltDepartmentSummary[] = weights.map(w => {
        const dept = departments.get(w.department)!;
        const categories: AltCategorySummary[] = Array.from(dept.categories.entries()).map(([categoryId, cat]) => {
            const items: AltItemSummary[] = Array.from(cat.items.entries())
                .map(([itemId, item]) => ({ itemId, name: item.name, isBonus: item.isBonus, hotels: item.hotels, passedHotels: item.passedHotels, earned: round2(item.earned), max: round2(item.max) }))
                .sort((a, b) => a.name.localeCompare(b.name));
            return {
                categoryId,
                name: cat.name,
                isBonus: cat.isBonus,
                itemsPassed: items.reduce((s, i) => s + i.passedHotels, 0),
                itemsTotal: items.reduce((s, i) => s + i.hotels, 0),
                earned: round2(items.reduce((s, i) => s + i.earned, 0)),
                max: round2(items.reduce((s, i) => s + i.max, 0)),
                items,
            };
        }).sort((a, b) => Number(a.isBonus) - Number(b.isBonus) || a.name.localeCompare(b.name));
        const avg = dept.percentages.length ? dept.percentages.reduce((s, v) => s + v, 0) / dept.percentages.length : null;
        return {
            department: w.department,
            weight: w.weight,
            itemsPassed: categories.reduce((s, c) => s + c.itemsPassed, 0),
            itemsTotal: categories.reduce((s, c) => s + c.itemsTotal, 0),
            earned: round2(categories.reduce((s, c) => s + c.earned, 0)),
            max: round2(categories.reduce((s, c) => s + c.max, 0)),
            averagePercentage: avg === null ? null : round2(avg),
            categories,
        };
    });

    return { audited, passed, failed, gainedVersusOfficial: gained, lostVersusOfficial: lost, departments: summaries };
};
