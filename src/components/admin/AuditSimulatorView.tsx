import React from 'react';
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, Download, Minus, RotateCcw, Save, Scale, Trash2 } from 'lucide-react';
import type { AuditGroup, Department } from '../../types';
import { AUDIT_PASS_THRESHOLD, type AuditResult, type AuditResultsInput } from '../../lib/auditResults';
import {
    BONUS_DEPARTMENTS, BRAND_KEYS, BRAND_LABEL, BonusRateSet, BonusWeightSet, ComparisonTotals, bonusMaxima, bonusRatesFromWeights, bonusWeightsAreValid, bonusWeightTotal, currentBonusWeights, scaleBonusWeightsTo100, FACILITY_KEYS, FACILITY_LABEL, FacilityKey, HotelComparison,
    SchemeKey, SchemeTargets, SectionKey, SectionTargets, SimulationInput, WEIGHT_DEPARTMENTS, WeightSet,     comparisonTotals, compareResults, passBasisOf, restatusRows, countDifferences, currentSchemeTargets, currentWeights, departmentPercentages,
    facilityOf, hotelCountsByScheme, mergeTargets, scaleToTotal, scaleWeightsTo100, schemeTotal, sectionsOfScheme, simulateCombined,
    weightTotal, weightsAreValid, WEIGHT_TOTAL,
} from '../../lib/auditSimulation';
import { exportSimulationPdf } from '../../lib/simulationPdf';
import { ScoringVersion, activateScoringVersion, applyScoringVersion } from '../../lib/scoringVersionStore';
import {
    AuditSimulation, SavedPayload, ScenarioState, fetchSavedSimulations, isCombinedPayload, isWeightagePayload, removeSimulation, saveSimulation, scenarioFromPayload, SimulationSnapshot,
} from '../../lib/auditSimulationStore';

// Admin-only what-if. Two tabs: section maxima (per brand and facility) and department weightage. Nothing here changes real scores.
export interface AuditSimulatorViewProps {
    auditInput: AuditResultsInput;
    groups: AuditGroup[];
    liveResults: AuditResult[];
    adminName: string;
    onBackToDashboard: () => void;
    // The live scoring configuration (section maxima, department weights, bonus shares) and its history
    activeScoring: ScenarioState;
    scoringVersions: ScoringVersion[];
    onScoringChanged: () => Promise<void>;
}

type Tab = 'maxima' | 'weightage';
const NEAR_PASS_MARGIN = 5;
const SCHEME_KEYS_ALL: SchemeKey[] = [...BRAND_KEYS, ...FACILITY_KEYS];
const WEIGHT_LABEL: Record<string, string> = {
    'Branding & Marketing': 'Branding & Marketing',
    'Digital Marketing': 'Digital Marketing',
    'Online Reputation': 'Online Reputation (ReviewPro)',
    'CRM & Loyalty': 'CRM & Loyalty',
};

const formatDate = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};

const round2 = (v: number) => Math.round(v * 100) / 100;
const pct = (v: number | null) => (v === null ? '-' : `${v.toFixed(2)}%`);

// Arrow and colour for a change: green up, red down, grey when unchanged
const Delta: React.FC<{ from: number | null; to: number | null; unit?: string; decimals?: number; className?: string }> = ({
    from, to, unit = '', decimals = 0, className = '',
}) => {
    if (from === null || to === null) return <span className={`text-slate-400 ${className}`}>-</span>;
    const factor = 10 ** decimals;
    const diff = Math.round((to - from) * factor) / factor;
    if (diff === 0) {
        return (
            <span className={`inline-flex items-center gap-0.5 tabular-nums text-slate-400 ${className}`}>
                <Minus size={12} /> 0{unit}
            </span>
        );
    }
    const up = diff > 0;
    return (
        <span className={`inline-flex items-center gap-0.5 tabular-nums font-black ${up ? 'text-emerald-600' : 'text-rose-600'} ${className}`}>
            {up ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
            {up ? '+' : '−'}{Math.abs(diff).toFixed(decimals)}{unit}
        </span>
    );
};

// Hotel counts or averages from the rows, on one side of the comparison
const aggregate = (list: HotelComparison[], side: 'before' | 'after') => {
    const values = list.map(r => r[side].percentage).filter((v): v is number => v !== null);
    const sum = values.reduce((s, v) => s + v, 0);
    return { count: values.length, average: values.length ? round2(sum / values.length) : null };
};

const StatTile: React.FC<{ label: string; value: React.ReactNode; tone: string; sub?: React.ReactNode }> = ({ label, value, tone, sub }) => (
    <div className={`bg-white p-5 rounded-[20px] border shadow-sm ${tone}`}>
        <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">{label}</p>
        <p className="text-2xl font-black text-slate-900 mt-1 tabular-nums">{value}</p>
        {sub && <div className="mt-1 text-xs">{sub}</div>}
    </div>
);

const FacilityTag: React.FC<{ facility: FacilityKey | null }> = ({ facility }) => (
    <span className="text-slate-500">{facility === 'spa' ? 'With' : facility === 'nospa' ? 'Without' : '-'}</span>
);

// One scheme's section table: current, simulated, change and share, with a total row
const SchemeCard: React.FC<{
    title: string;
    subtitle: string;
    scheme: SchemeKey;
    hotelCount: number;
    current: SectionTargets;
    targets: SectionTargets;
    onChange: (section: SectionKey, value: number) => void;
    onReset: () => void;
    onScale: (newTotal: number) => void;
}> = ({ title, subtitle, scheme, hotelCount, current, targets, onChange, onReset, onScale }) => {
    const [goal, setGoal] = React.useState('');
    const total = schemeTotal(targets, scheme);
    const curTotal = schemeTotal(current, scheme);
    const changedSections = sectionsOfScheme(scheme).filter(s => targets[s.key] !== current[s.key]).length;
    const applyScale = () => {
        const n = Number(goal);
        if (goal.trim() === '' || !Number.isFinite(n) || n < 0) return;
        onScale(n);
        setGoal('');
    };
    return (
        <div className="rounded-2xl border border-slate-150/80 overflow-hidden shadow-sm">
            <div className="px-4 py-3 bg-slate-50 flex items-start justify-between gap-3 flex-wrap">
                <div>
                    <p className="text-sm font-black text-slate-800">{title}</p>
                    <p className="text-[11px] text-slate-500">
                        {subtitle} · {hotelCount} hotel{hotelCount === 1 ? '' : 's'}
                        {changedSections > 0 && <span className="ml-2 font-black text-indigo-600">{changedSections} changed</span>}
                    </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                    <div className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white pl-3 pr-1 py-1">
                        <Scale size={12} className="text-slate-400" />
                        <span className="text-[11px] font-bold text-slate-500">Scale total to</span>
                        <input
                            type="number"
                            min={0}
                            step={1}
                            value={goal}
                            onChange={e => setGoal(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') applyScale(); }}
                            placeholder={String(curTotal)}
                            className="w-16 text-right text-xs border-0 focus:outline-none tabular-nums bg-transparent"
                        />
                        <button type="button" onClick={applyScale} className="text-[11px] font-black text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-full transition-all outline-none">
                            Apply
                        </button>
                    </div>
                    <button
                        type="button"
                        onClick={onReset}
                        disabled={changedSections === 0}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 bg-white hover:bg-slate-100 disabled:opacity-40 px-2.5 py-1 rounded-full border border-slate-200 transition-all outline-none"
                    >
                        <RotateCcw size={11} /> Reset
                    </button>
                </div>
            </div>
            <table className="w-full text-sm">
                <thead>
                    <tr className="text-left text-[10px] font-black uppercase tracking-widest text-slate-400">
                        <th className="px-4 py-2">Section</th>
                        <th className="px-4 py-2 text-right">Current</th>
                        <th className="px-4 py-2 text-right">Simulated</th>
                        <th className="px-4 py-2 text-right">Change</th>
                        <th className="px-4 py-2 text-right">Share</th>
                    </tr>
                </thead>
                <tbody>
                    {sectionsOfScheme(scheme).map(s => {
                        const changed = targets[s.key] !== current[s.key];
                        return (
                            <tr key={s.key} className="border-t border-slate-100">
                                <td className="px-4 py-2 font-bold text-slate-700">{s.label}</td>
                                <td className="px-4 py-2 text-right tabular-nums text-slate-500">{current[s.key]}</td>
                                <td className="px-4 py-2 text-right">
                                    <input
                                        type="number"
                                        min={0}
                                        step={1}
                                        value={targets[s.key]}
                                        onChange={e => onChange(s.key, Number(e.target.value))}
                                        className={`w-24 text-right rounded-lg px-2 py-1 tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-300 border ${changed ? 'bg-indigo-50 border-indigo-300 font-black text-indigo-700' : 'border-slate-200'}`}
                                    />
                                </td>
                                <td className="px-4 py-2 text-right"><Delta from={current[s.key]} to={targets[s.key]} /></td>
                                <td className="px-4 py-2 text-right tabular-nums text-slate-500">
                                    {total > 0 ? `${Math.round((targets[s.key] / total) * 1000) / 10}%` : '-'}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
                <tfoot>
                    <tr className="border-t-2 border-slate-300 bg-slate-50 font-black text-slate-800">
                        <td className="px-4 py-2 text-xs uppercase tracking-widest">Total</td>
                        <td className="px-4 py-2 text-right tabular-nums">{curTotal}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{total}</td>
                        <td className="px-4 py-2 text-right"><Delta from={curTotal} to={total} /></td>
                        <td className="px-4 py-2 text-right tabular-nums">{total > 0 ? '100%' : '-'}</td>
                    </tr>
                </tfoot>
            </table>
        </div>
    );
};

// Department weightage editor: one row per department, with a total row that must reach 100
const WeightageEditor: React.FC<{
    current: WeightSet;
    weights: WeightSet;
    changedCount: number;
    onChange: (department: string, value: number) => void;
    onReset: () => void;
    onScale: () => void;
}> = ({ current, weights, changedCount, onChange, onReset, onScale }) => {
    const total = weightTotal(weights);
    const curTotal = weightTotal(current);
    const valid = weightsAreValid(weights);
    return (
        <div className="rounded-2xl border border-slate-150/80 overflow-hidden shadow-sm">
            <div className="px-4 py-3 bg-slate-50 flex items-center justify-between gap-3 flex-wrap">
                <div>
                    <p className="text-sm font-black text-slate-800">Department weightage</p>
                    <p className="text-[11px] text-slate-500">Weights are decimals and must add up to {WEIGHT_TOTAL}.</p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                    <button
                        type="button"
                        onClick={onScale}
                        disabled={valid}
                        className="inline-flex items-center gap-1 text-[11px] font-black text-indigo-600 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-40 px-2.5 py-1 rounded-full transition-all outline-none"
                    >
                        <Scale size={11} /> Scale to {WEIGHT_TOTAL}
                    </button>
                    <button
                        type="button"
                        onClick={onReset}
                        disabled={changedCount === 0}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 bg-white hover:bg-slate-100 disabled:opacity-40 px-2.5 py-1 rounded-full border border-slate-200 transition-all outline-none"
                    >
                        <RotateCcw size={11} /> Reset
                    </button>
                </div>
            </div>
            {!valid && (
                <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 text-xs font-bold text-rose-700">
                    Weights must add up to {WEIGHT_TOTAL}. They add up to {total} now. Results are paused until they do.
                </div>
            )}
            <table className="w-full text-sm">
                <thead>
                    <tr className="text-left text-[10px] font-black uppercase tracking-widest text-slate-400">
                        <th className="px-4 py-2">Department</th>
                        <th className="px-4 py-2 text-right">Current weight</th>
                        <th className="px-4 py-2 text-right">Simulated weight</th>
                        <th className="px-4 py-2 text-right">Change</th>
                    </tr>
                </thead>
                <tbody>
                    {WEIGHT_DEPARTMENTS.map(d => {
                        const changed = Number(weights[d]) !== Number(current[d]);
                        return (
                            <tr key={d} className="border-t border-slate-100">
                                <td className="px-4 py-2 font-bold text-slate-700">{WEIGHT_LABEL[d] ?? d}</td>
                                <td className="px-4 py-2 text-right tabular-nums text-slate-500">{current[d]}</td>
                                <td className="px-4 py-2 text-right">
                                    <input
                                        type="number"
                                        min={0}
                                        step={0.5}
                                        value={weights[d]}
                                        onChange={e => onChange(d, Number(e.target.value))}
                                        className={`w-24 text-right rounded-lg px-2 py-1 tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-300 border ${changed ? 'bg-indigo-50 border-indigo-300 font-black text-indigo-700' : 'border-slate-200'}`}
                                    />
                                </td>
                                <td className="px-4 py-2 text-right"><Delta from={current[d]} to={weights[d]} decimals={2} /></td>
                            </tr>
                        );
                    })}
                </tbody>
                <tfoot>
                    <tr className={`border-t-2 border-slate-300 bg-slate-50 font-black ${valid ? 'text-slate-800' : 'text-rose-700'}`}>
                        <td className="px-4 py-2 text-xs uppercase tracking-widest">Total</td>
                        <td className="px-4 py-2 text-right tabular-nums">{curTotal}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{total}</td>
                        <td className="px-4 py-2 text-right"><Delta from={curTotal} to={total} decimals={2} /></td>
                    </tr>
                </tfoot>
            </table>
        </div>
    );
};

// Bonus weightage editor: each department's share of the bonus pool (totals 100). Shares set the maximum bonus and points per item.
const BonusEditor: React.FC<{
    current: BonusWeightSet;
    weights: BonusWeightSet;
    currentMax: Record<string, number>;
    simMax: Record<string, number>;
    currentRates: BonusRateSet;
    simRates: BonusRateSet;
    changedCount: number;
    avgBonus: { before: number | null; after: number | null };
    avgByDepartment: { before: Record<string, number | null>; after: Record<string, number | null> };
    onChange: (department: string, value: number) => void;
    onScale: () => void;
    onReset: () => void;
}> = ({ current, weights, currentMax, simMax, currentRates, simRates, changedCount, avgBonus, avgByDepartment, onChange, onScale, onReset }) => {
    const total = bonusWeightTotal(weights);
    const curTotal = bonusWeightTotal(current);
    const valid = bonusWeightsAreValid(weights);
    const curPool = Math.round(BONUS_DEPARTMENTS.reduce((sum, d) => sum + (currentMax[d] ?? 0), 0) * 100) / 100;
    const simPool = Math.round(BONUS_DEPARTMENTS.reduce((sum, d) => sum + (simMax[d] ?? 0), 0) * 100) / 100;
    const fmt = (v: number | null) => (v === null ? '-' : v.toFixed(2));
    return (
        <div className="rounded-2xl border border-slate-150/80 overflow-hidden shadow-sm">
            <div className="px-4 py-3 bg-slate-50 flex items-start justify-between gap-3 flex-wrap">
                <div>
                    <p className="text-sm font-black text-slate-800">Bonus weightage</p>
                    <p className="text-[11px] text-slate-500">
                        Each department's share of the 100% bonus. Maximum bonus = share × {fmt(curPool)}% pool. The final score is still capped at 100 (110 for reduced-scheme hotels).
                    </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                    <button
                        type="button"
                        onClick={onScale}
                        disabled={valid}
                        className="inline-flex items-center gap-1 text-[11px] font-black text-indigo-600 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-40 px-2.5 py-1 rounded-full transition-all outline-none"
                    >
                        <Scale size={11} /> Scale to 100
                    </button>
                    <button
                        type="button"
                        onClick={onReset}
                        disabled={changedCount === 0}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 bg-white hover:bg-slate-100 disabled:opacity-40 px-2.5 py-1 rounded-full border border-slate-200 transition-all outline-none"
                    >
                        <RotateCcw size={11} /> Reset
                    </button>
                </div>
            </div>
            {!valid && (
                <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 text-xs font-bold text-rose-700">
                    Bonus weightage must add up to 100. It adds up to {total} now. Results are paused until it does.
                </div>
            )}
            <table className="w-full text-sm">
                <thead>
                    <tr className="text-left text-[10px] font-black uppercase tracking-widest text-slate-400">
                        <th className="px-4 py-2">Department</th>
                        <th className="px-4 py-2 text-right">Share now</th>
                        <th className="px-4 py-2 text-right">Share simulated</th>
                        <th className="px-4 py-2 text-right">Max bonus</th>
                        <th className="px-4 py-2 text-right">Pts / item</th>
                        <th className="px-4 py-2 text-right">Avg bonus score / hotel</th>
                    </tr>
                </thead>
                <tbody>
                    {WEIGHT_DEPARTMENTS.map(d => {
                        const changed = Number(weights[d]) !== Number(current[d]);
                        const before = avgByDepartment.before[d] ?? null;
                        const after = avgByDepartment.after[d] ?? null;
                        return (
                            <tr key={d} className="border-t border-slate-100">
                                <td className="px-4 py-2 font-bold text-slate-700">{d}</td>
                                <td className="px-4 py-2 text-right tabular-nums text-slate-500">{current[d]}%</td>
                                <td className="px-4 py-2 text-right">
                                    <input
                                        type="number"
                                        min={0}
                                        step={0.5}
                                        value={weights[d]}
                                        onChange={e => onChange(d, Number(e.target.value))}
                                        className={`w-24 text-right rounded-lg px-2 py-1 tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-300 border ${changed ? 'bg-indigo-50 border-indigo-300 font-black text-indigo-700' : 'border-slate-200'}`}
                                    />
                                </td>
                                <td className="px-4 py-2 text-right tabular-nums">
                                    {fmt(currentMax[d] ?? null)}% → {fmt(simMax[d] ?? null)}%{' '}
                                    <Delta from={currentMax[d] ?? null} to={simMax[d] ?? null} unit="%" decimals={2} />
                                </td>
                                <td className="px-4 py-2 text-right tabular-nums text-slate-500">
                                    {fmt(currentRates[d] ?? null)} → {fmt(simRates[d] ?? null)}
                                </td>
                                <td className="px-4 py-2 text-right tabular-nums">
                                    +{fmt(before)}% → +{fmt(after)}%
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
                <tfoot>
                    <tr className={`border-t-2 border-slate-300 bg-slate-50 font-black ${valid ? 'text-slate-800' : 'text-rose-700'}`}>
                        <td className="px-4 py-2 text-xs uppercase tracking-widest">Total</td>
                        <td className="px-4 py-2 text-right tabular-nums">{curTotal}%</td>
                        <td className="px-4 py-2 text-right tabular-nums">{total}%</td>
                        <td className="px-4 py-2 text-right tabular-nums">
                            {fmt(curPool)}% → {fmt(simPool)}%
                        </td>
                        <td className="px-4 py-2"></td>
                        <td className="px-4 py-2 text-right tabular-nums">
                            +{fmt(avgBonus.before)}% → +{fmt(avgBonus.after)}%
                        </td>
                    </tr>
                </tfoot>
            </table>
        </div>
    );
};

// Average bonus points over the audited hotels of one result set
const averageBonus = (results: AuditResult[]): number | null => {
    const audited = results.filter(r => r.status !== 'not_audited');
    if (audited.length === 0) return null;
    return round2(audited.reduce((sum, r) => sum + r.bonusTotal, 0) / audited.length);
};

// One hotel's bonus score for a department: passed bonus items times the department's points per item (as on the certificate)
const bonusScoreOf = (result: AuditResult | undefined, department: string): number =>
    result?.bonusRows.find(row => row.label === department)?.points ?? 0;

// Average bonus score per department over the audited hotels of one result set
const averageBonusByDepartment = (results: AuditResult[]): Record<string, number | null> => {
    const audited = results.filter(r => r.status !== 'not_audited');
    const out: Record<string, number | null> = {};
    BONUS_DEPARTMENTS.forEach(d => {
        out[d] = audited.length === 0 ? null : round2(audited.reduce((sum, r) => sum + bonusScoreOf(r, d), 0) / audited.length);
    });
    return out;
};

// Pass/fail and average results, shared by both tabs
const ResultsSection: React.FC<{
    title: string;
    openedSimulation: AuditSimulation | null;
    frozen: boolean;
    setFrozen: (v: boolean) => void;
    rows: HotelComparison[];
    totals: ComparisonTotals;
    paused: string | null;
}> = ({ title, openedSimulation, frozen, setFrozen, rows, totals, paused }) => {
    const flips = rows.filter(r => r.flip !== null);
    const nearPass = rows
        .filter(r => r.after.status === 'failed' && passBasisOf(r.after) !== null && Number(passBasisOf(r.after)) >= AUDIT_PASS_THRESHOLD - NEAR_PASS_MARGIN)
        .sort((a, b) => Number(passBasisOf(b.after)) - Number(passBasisOf(a.after)));
    const groupRows = [
        { label: 'Passed', before: aggregate(rows.filter(r => r.before.status === 'passed'), 'before'), after: aggregate(rows.filter(r => r.after.status === 'passed'), 'after') },
        { label: 'Failed', before: aggregate(rows.filter(r => r.before.status === 'failed'), 'before'), after: aggregate(rows.filter(r => r.after.status === 'failed'), 'after') },
    ];
    const allBefore = aggregate(rows.filter(r => r.before.status !== 'not_audited'), 'before');
    const allAfter = aggregate(rows.filter(r => r.after.status !== 'not_audited'), 'after');
    const netFlips = totals.failedToPassed - totals.passedToFailed;
    const showingFrozen = !!openedSimulation && frozen;

    if (paused) {
        return (
            <section className="space-y-4">
                <h3 className="text-lg font-bold text-slate-900 tracking-tight">{title}</h3>
                <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">{paused}</div>
            </section>
        );
    }

    return (
        <section className="space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
                <h3 className="text-lg font-bold text-slate-900 tracking-tight">
                    {showingFrozen ? `Saved: ${openedSimulation!.name}` : title}
                </h3>
                {openedSimulation && (
                    <div className="inline-flex rounded-full border border-slate-200 bg-white p-1 text-xs font-bold">
                        <button type="button" onClick={() => setFrozen(true)} className={`px-3 py-1 rounded-full ${frozen ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}>Frozen at save</button>
                        <button type="button" onClick={() => setFrozen(false)} className={`px-3 py-1 rounded-full ${!frozen ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}>Recalculate now</button>
                    </div>
                )}
            </div>
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
                <StatTile label="Passed" value={`${totals.passedBefore} → ${totals.passedAfter}`} tone="border-emerald-200/70" sub={<Delta from={totals.passedBefore} to={totals.passedAfter} />} />
                <StatTile label="Failed → Passed" value={totals.failedToPassed} tone="border-emerald-200/70" sub={<span className="text-slate-500">hotels gaining a pass</span>} />
                <StatTile label="Passed → Failed" value={totals.passedToFailed} tone="border-rose-200/70" sub={<span className="text-slate-500">hotels losing a pass</span>} />
                <StatTile label="Net pass change" value={<Delta from={0} to={netFlips} />} tone="border-indigo-200/70" sub={<span className="text-slate-500">gains minus losses</span>} />
            </div>

            <div className="bg-white p-6 rounded-[24px] border border-slate-150/80 shadow-sm">
                <p className="text-xs font-bold text-slate-500 mb-3">Final percentage (audited hotels)</p>
                <table className="w-full">
                    <thead>
                        <tr className="text-left text-[10px] font-black uppercase tracking-widest text-slate-400">
                            <th className="pb-2 pr-4">Group</th>
                            <th className="pb-2 pr-4 text-right">Hotels</th>
                            <th className="pb-2 pr-4 text-right">Average before</th>
                            <th className="pb-2 pr-4 text-right">Average after</th>
                            <th className="pb-2 text-right">Change</th>
                        </tr>
                    </thead>
                    <tbody>
                        {groupRows.map(g => (
                            <tr key={g.label} className="border-t border-slate-100 text-sm">
                                <td className="py-2 pr-4 font-bold text-slate-700">{g.label}</td>
                                <td className="py-2 pr-4 text-right tabular-nums">{g.before.count} → {g.after.count}</td>
                                <td className="py-2 pr-4 text-right tabular-nums">{pct(g.before.average)}</td>
                                <td className="py-2 pr-4 text-right tabular-nums">{pct(g.after.average)}</td>
                                <td className="py-2 text-right"><Delta from={g.before.average} to={g.after.average} unit="%" decimals={2} /></td>
                            </tr>
                        ))}
                    </tbody>
                    <tfoot>
                        <tr className="border-t-2 border-slate-300 bg-slate-50 font-black text-slate-800 text-sm">
                            <td className="py-2 pr-4 text-xs uppercase tracking-widest">All audited</td>
                            <td className="py-2 pr-4 text-right tabular-nums">{allBefore.count} → {allAfter.count}</td>
                            <td className="py-2 pr-4 text-right tabular-nums">{pct(allBefore.average)}</td>
                            <td className="py-2 pr-4 text-right tabular-nums">{pct(allAfter.average)}</td>
                            <td className="py-2 text-right"><Delta from={allBefore.average} to={allAfter.average} unit="%" decimals={2} /></td>
                        </tr>
                    </tfoot>
                </table>
            </div>

            <div className="bg-white p-6 rounded-[24px] border border-slate-150/80 shadow-sm">
                <p className="text-xs font-bold text-slate-500 mb-3">Hotels that change pass/fail status ({flips.length})</p>
                {flips.length === 0 ? (
                    <p className="text-sm text-slate-400">No hotels change status with these settings.</p>
                ) : (
                    <table className="w-full">
                        <thead>
                            <tr className="text-left text-[10px] font-black uppercase tracking-widest text-slate-400">
                                <th className="pb-2 pr-4">Hotel</th><th className="pb-2 pr-4">Code</th><th className="pb-2 pr-4">Brand</th><th className="pb-2 pr-4">Spa / Room Service</th><th className="pb-2 pr-4 text-right">Before</th><th className="pb-2 pr-4 text-right">After</th><th className="pb-2 text-right">Change</th>
                            </tr>
                        </thead>
                        <tbody>
                            {flips.map(r => (
                                <tr key={r.hotelId} className="border-t border-slate-100 text-sm">
                                    <td className="py-2 pr-4 font-bold text-slate-800">{r.name}</td>
                                    <td className="py-2 pr-4 tabular-nums text-slate-500">{r.code}</td>
                                    <td className="py-2 pr-4 text-slate-500">{BRAND_LABEL[r.brand]}</td>
                                    <td className="py-2 pr-4"><FacilityTag facility={r.facility} /></td>
                                    <td className="py-2 pr-4 text-right tabular-nums">{pct(r.before.percentage)}</td>
                                    <td className="py-2 pr-4 text-right tabular-nums">{pct(r.after.percentage)}</td>
                                    <td className={`py-2 text-right text-xs font-black ${r.flip === 'failed_to_passed' ? 'text-emerald-700' : 'text-rose-700'}`}>
                                        {r.flip === 'failed_to_passed' ? '▲ Failed → Passed' : '▼ Passed → Failed'}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                        <tfoot>
                            <tr className="border-t-2 border-slate-300 bg-slate-50 font-black text-slate-800 text-sm">
                                <td className="py-2 pr-4 text-xs uppercase tracking-widest" colSpan={6}>Total ({flips.length} hotel{flips.length === 1 ? '' : 's'})</td>
                                <td className="py-2 text-right text-xs">
                                    <span className="text-emerald-700">▲ {totals.failedToPassed}</span>
                                    <span className="mx-2 text-slate-400">/</span>
                                    <span className="text-rose-700">▼ {totals.passedToFailed}</span>
                                </td>
                            </tr>
                        </tfoot>
                    </table>
                )}
            </div>

            <div className="bg-white p-6 rounded-[24px] border border-slate-150/80 shadow-sm">
                <p className="text-xs font-bold text-slate-500 mb-1">Closest to passing (failed, within {NEAR_PASS_MARGIN} points of the {AUDIT_PASS_THRESHOLD}% pass mark)</p>
                <p className="text-[11px] text-slate-400 mb-3">Good candidates for the next tweak: a small change may be enough.</p>
                {nearPass.length === 0 ? (
                    <p className="text-sm text-slate-400">No failed hotels are within {NEAR_PASS_MARGIN} points of the pass mark.</p>
                ) : (
                    <table className="w-full">
                        <thead>
                            <tr className="text-left text-[10px] font-black uppercase tracking-widest text-slate-400">
                                <th className="pb-2 pr-4">Hotel</th><th className="pb-2 pr-4">Code</th><th className="pb-2 pr-4">Brand</th><th className="pb-2 pr-4">Spa / Room Service</th><th className="pb-2 pr-4 text-right">Score now</th><th className="pb-2 text-right">Points to pass</th>
                            </tr>
                        </thead>
                        <tbody>
                            {nearPass.map(r => (
                                <tr key={r.hotelId} className="border-t border-slate-100 text-sm">
                                    <td className="py-2 pr-4 font-bold text-slate-800">{r.name}</td>
                                    <td className="py-2 pr-4 tabular-nums text-slate-500">{r.code}</td>
                                    <td className="py-2 pr-4 text-slate-500">{BRAND_LABEL[r.brand]}</td>
                                    <td className="py-2 pr-4"><FacilityTag facility={r.facility} /></td>
                                    <td className="py-2 pr-4 text-right tabular-nums">{pct(r.after.percentage)}</td>
                                    <td className="py-2 text-right tabular-nums font-black text-amber-700">{round2(AUDIT_PASS_THRESHOLD - Number(passBasisOf(r.after))).toFixed(2)} pts</td>
                                </tr>
                            ))}
                        </tbody>
                        <tfoot>
                            <tr className="border-t-2 border-slate-300 bg-slate-50 font-black text-slate-800 text-sm">
                                <td className="py-2 pr-4 text-xs uppercase tracking-widest" colSpan={5}>Total hotels close to passing</td>
                                <td className="py-2 text-right tabular-nums">{nearPass.length}</td>
                            </tr>
                        </tfoot>
                    </table>
                )}
            </div>
        </section>
    );
};

// Per-hotel department percentages with the score change. Averages in the total row.
const BreakdownTable: React.FC<{ rows: HotelComparison[]; results: AuditResult[]; departments: Department[] }> = ({ rows, results, departments }) => {
    const resultById = new Map(results.map(r => [r.hotelId, r]));
    const audited = rows
        .filter(r => r.after.status !== 'not_audited')
        .sort((a, b) => Number(b.after.percentage ?? -1) - Number(a.after.percentage ?? -1));
    const deptPct = new Map(audited.map(r => {
        const res = resultById.get(r.hotelId);
        return [r.hotelId, res ? departmentPercentages(res, departments) : {}] as const;
    }));
    const deptAverage = (name: string) => {
        const values = audited.map(r => deptPct.get(r.hotelId)?.[name]).filter((v): v is number => typeof v === 'number');
        return values.length ? round2(values.reduce((s, v) => s + v, 0) / values.length) : null;
    };
    const scoreBefore = aggregate(audited, 'before');
    const scoreAfter = aggregate(audited, 'after');
    return (
        <div className="bg-white p-6 rounded-[24px] border border-slate-150/80 shadow-sm">
            <p className="text-xs font-bold text-slate-500 mb-1">Hotel breakdown ({audited.length})</p>
            <p className="text-[11px] text-slate-400 mb-3">Each department's percentage is the hotel's own result, so it does not change with the weights. Only the overall score moves.</p>
            <div className="overflow-x-auto">
                <table className="w-full text-sm">
                    <thead>
                        <tr className="text-left text-[10px] font-black uppercase tracking-widest text-slate-400">
                            <th className="pb-2 pr-4">Hotel</th><th className="pb-2 pr-4">Code</th><th className="pb-2 pr-4">Brand</th>
                            {WEIGHT_DEPARTMENTS.map(d => <th key={d} className="pb-2 pr-4 text-right">{WEIGHT_LABEL[d] ?? d}</th>)}
                            {BONUS_DEPARTMENTS.map(d => <th key={d} className="pb-2 pr-4 text-right">{d} bonus</th>)}
                            <th className="pb-2 pr-4 text-right">Bonus total</th>
                            <th className="pb-2 pr-4 text-right">Score before</th><th className="pb-2 pr-4 text-right">Score after</th><th className="pb-2 pr-4 text-right">Change</th><th className="pb-2 text-right">Status after</th>
                        </tr>
                    </thead>
                    <tbody>
                        {audited.map(r => (
                            <tr key={r.hotelId} className="border-t border-slate-100">
                                <td className="py-2 pr-4 font-bold text-slate-800 whitespace-nowrap">{r.name}</td>
                                <td className="py-2 pr-4 tabular-nums text-slate-500">{r.code}</td>
                                <td className="py-2 pr-4 text-slate-500">{BRAND_LABEL[r.brand]}</td>
                                {WEIGHT_DEPARTMENTS.map(d => (
                                    <td key={d} className="py-2 pr-4 text-right tabular-nums">{pct(deptPct.get(r.hotelId)?.[d] ?? null)}</td>
                                ))}
                                {BONUS_DEPARTMENTS.map(d => (
                                    <td key={d} className="py-2 pr-4 text-right tabular-nums">+{bonusScoreOf(resultById.get(r.hotelId), d)}%</td>
                                ))}
                                <td className="py-2 pr-4 text-right tabular-nums font-bold">+{round2(resultById.get(r.hotelId)?.bonusTotal ?? 0)}%</td>
                                <td className="py-2 pr-4 text-right tabular-nums">{pct(r.before.percentage)}</td>
                                <td className="py-2 pr-4 text-right tabular-nums font-bold">{pct(r.after.percentage)}</td>
                                <td className="py-2 pr-4 text-right"><Delta from={r.before.percentage} to={r.after.percentage} unit="%" decimals={2} /></td>
                                <td className="py-2 text-right">
                                    <span className={`text-[10px] font-black uppercase tracking-widest px-2 py-1 rounded-full ${r.after.status === 'passed' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                                        {r.after.status}
                                    </span>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                    <tfoot>
                        <tr className="border-t-2 border-slate-300 bg-slate-50 font-black text-slate-800">
                            <td className="py-2 pr-4 text-xs uppercase tracking-widest" colSpan={3}>Average ({audited.length} hotels)</td>
                            {WEIGHT_DEPARTMENTS.map(d => <td key={d} className="py-2 pr-4 text-right tabular-nums">{pct(deptAverage(d))}</td>)}
                            {BONUS_DEPARTMENTS.map(d => {
                                const values = audited.map(r => resultById.get(r.hotelId)).filter((x): x is AuditResult => !!x);
                                return <td key={d} className="py-2 pr-4 text-right tabular-nums">{values.length ? `+${averageBonusByDepartment(values)[d]?.toFixed(2)}%` : '-'}</td>;
                            })}
                            <td className="py-2 pr-4 text-right tabular-nums">{averageBonus(audited.map(r => resultById.get(r.hotelId)).filter((x): x is AuditResult => !!x)) !== null ? `+${averageBonus(audited.map(r => resultById.get(r.hotelId)).filter((x): x is AuditResult => !!x))!.toFixed(2)}%` : '-'}</td>
                            <td className="py-2 pr-4 text-right tabular-nums">{pct(scoreBefore.average)}</td>
                            <td className="py-2 pr-4 text-right tabular-nums">{pct(scoreAfter.average)}</td>
                            <td className="py-2 pr-4 text-right"><Delta from={scoreBefore.average} to={scoreAfter.average} unit="%" decimals={2} /></td>
                            <td className="py-2 text-right text-xs tabular-nums">{audited.filter(r => r.after.status === 'passed').length} passed</td>
                        </tr>
                    </tfoot>
                </table>
            </div>
        </div>
    );
};

export const AuditSimulatorView: React.FC<AuditSimulatorViewProps> = ({ auditInput, groups, liveResults, adminName, onBackToDashboard, activeScoring, scoringVersions, onScoringChanged }) => {
    const input = React.useMemo<SimulationInput>(() => ({ ...auditInput, groups }), [auditInput, groups]);
    // "Now" is the live scoring configuration, so every comparison is against what hotels see today
    const currentMax = activeScoring.maxima;
    const currentW = activeScoring.weights;
    const currentB = activeScoring.bonusWeights;
    const liveVersion = scoringVersions.find(v => v.is_active) ?? null;
    const hotelCounts = React.useMemo(() => hotelCountsByScheme(input), [input]);
    const facilityById = React.useMemo(() => {
        const map = new Map<string, FacilityKey | null>();
        input.hotels.forEach(h => map.set(String(h.id), facilityOf(h, groups)));
        return map;
    }, [input, groups]);

    const [tab, setTab] = React.useState<Tab>('maxima');
    const [edited, setEdited] = React.useState<SchemeTargets | null>(null);
    const [editedW, setEditedW] = React.useState<WeightSet | null>(null);
    const [editedB, setEditedB] = React.useState<BonusWeightSet | null>(null);
    const targets: SchemeTargets = edited ?? currentMax;
    const weights: WeightSet = editedW ?? currentW;
    const bonusWeights: BonusWeightSet = editedB ?? currentB;
    const weightsValid = weightsAreValid(weights) && bonusWeightsAreValid(bonusWeights);
    const changedMaxCount = React.useMemo(
        () => SCHEME_KEYS_ALL.reduce((n, scheme) => n + sectionsOfScheme(scheme).filter(s => targets[scheme][s.key] !== currentMax[scheme][s.key]).length, 0),
        [targets, currentMax]
    );
    const changedWeightCount = WEIGHT_DEPARTMENTS.filter(d => Number(weights[d]) !== Number(currentW[d])).length
        + BONUS_DEPARTMENTS.filter(d => Number(bonusWeights[d]) !== Number(currentB[d])).length;
    const changedCount = tab === 'maxima' ? changedMaxCount : changedWeightCount;
    // Both tabs edit one scenario, so the total across them is what gets saved
    const scenarioChanges = changedMaxCount + changedWeightCount;

    // Saved scenarios
    const [saved, setSaved] = React.useState<AuditSimulation[]>([]);
    const [openedId, setOpenedId] = React.useState<string | null>(null);
    const [frozen, setFrozen] = React.useState(true);
    const [scenarioName, setScenarioName] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [message, setMessage] = React.useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

    const reloadSaved = React.useCallback(async () => {
        try {
            setSaved(await fetchSavedSimulations());
        } catch (err: any) {
            setMessage({ tone: 'error', text: `Could not load saved simulations: ${err?.message || 'request failed'}` });
        }
    }, []);
    React.useEffect(() => { reloadSaved(); }, [reloadSaved]);

    // One scenario for both tabs: the no-change baseline is the "before", the edited maxima and weights are the "after"
    const baseline = React.useMemo(
        () => simulateCombined(input, currentMax, currentW, currentB),
        [input, currentMax, currentW, currentB]
    );
    const activeLive = React.useMemo(
        () => (weightsValid ? simulateCombined(input, targets, weights, bonusWeights) : null),
        [input, targets, weights, bonusWeights, weightsValid]
    );
    const baselineDifferences = React.useMemo(() => countDifferences(liveResults, baseline), [liveResults, baseline]);
    const liveRows = React.useMemo(
        () => (activeLive ? compareResults(baseline, activeLive, facilityById) : []),
        [baseline, activeLive, facilityById]
    );

    const openedSimulation = openedId ? saved.find(s => s.id === openedId) ?? null : null;
    const showingFrozen = !!openedSimulation && frozen;
    const rows: HotelComparison[] = showingFrozen ? restatusRows(openedSimulation!.snapshot.rows) : liveRows;
    const totals = comparisonTotals(rows);

    const switchTab = (next: Tab) => {
        setTab(next);
        setOpenedId(null);
        setMessage(null);
    };

    const setSection = (scheme: SchemeKey, section: SectionKey, value: number) => {
        setOpenedId(null);
        setEdited(prev => {
            const base = prev ?? currentMax;
            return { ...base, [scheme]: { ...base[scheme], [section]: Number.isFinite(value) && value >= 0 ? value : 0 } };
        });
    };
    const resetScheme = (scheme: SchemeKey) => {
        setOpenedId(null);
        setEdited(prev => ({ ...(prev ?? currentMax), [scheme]: currentMax[scheme] }));
    };
    const scaleScheme = (scheme: SchemeKey, newTotal: number) => {
        setOpenedId(null);
        setEdited(prev => {
            const base = prev ?? currentMax;
            return { ...base, [scheme]: scaleToTotal(base[scheme], scheme, newTotal) };
        });
    };
    const setBonusRate = (department: string, value: number) => {
        setOpenedId(null);
        setEditedB(prev => ({ ...(prev ?? currentB), [department]: Number.isFinite(value) && value >= 0 ? value : 0 }));
    };
    const setWeight = (department: string, value: number) => {
        setOpenedId(null);
        setEditedW(prev => ({ ...(prev ?? currentW), [department]: Number.isFinite(value) && value >= 0 ? value : 0 }));
    };
    const scaleWeights = () => {
        setOpenedId(null);
        setEditedW(prev => scaleWeightsTo100(prev ?? currentW));
    };
    const resetActive = () => {
        setOpenedId(null);
        if (tab === 'maxima') setEdited(null);
        else { setEditedW(null); setEditedB(null); }
    };

    const openSaved = (s: AuditSimulation) => {
        setOpenedId(s.id);
        setFrozen(true);
        setMessage(null);
        // Older scenarios hold only maxima or only weights. Whatever they do not hold is filled from the current settings.
        const state = scenarioFromPayload(s.overrides, { maxima: currentMax, weights: currentW, bonusWeights: currentB });
        setEdited(state.maxima);
        setEditedW(state.weights);
        setEditedB(state.bonusWeights);
    };

    const handleSave = async () => {
        const name = scenarioName.trim();
        if (!name) { setMessage({ tone: 'error', text: 'Enter a name for this simulation.' }); return; }
        if (!weightsValid) { setMessage({ tone: 'error', text: `Weights must add up to ${WEIGHT_TOTAL}, and bonus points cannot be negative, before saving.` }); return; }
        const snapshot: SimulationSnapshot = { savedAt: new Date().toISOString(), totals: comparisonTotals(liveRows), rows: liveRows };
        const overrides: SavedPayload = { kind: 'combined', maxima: targets, weights, bonusWeights };
        const changes: SavedPayload = { kind: 'combined', maxima: currentMax, weights: currentW, bonusWeights: currentB };
        setBusy(true);
        try {
            await saveSimulation({ name, targets: overrides, current: changes, snapshot, createdBy: adminName });
            setScenarioName('');
            setMessage({ tone: 'ok', text: `Saved "${name}".` });
            await reloadSaved();
        } catch (err: any) {
            setMessage({ tone: 'error', text: `Save failed: ${err?.message || 'request failed'}` });
        } finally {
            setBusy(false);
        }
    };

    const handleDelete = async (s: AuditSimulation) => {
        if (!window.confirm(`Delete the saved simulation "${s.name}"?`)) return;
        setBusy(true);
        try {
            await removeSimulation(s.id, adminName);
            if (openedId === s.id) setOpenedId(null);
            setMessage({ tone: 'ok', text: `Deleted "${s.name}".` });
            await reloadSaved();
        } catch (err: any) {
            setMessage({ tone: 'error', text: `Delete failed: ${err?.message || 'request failed'}` });
        } finally {
            setBusy(false);
        }
    };

    // Makes a saved scenario live. The replaced configuration is saved as a snapshot in the database first.
    const handleApply = async (s: AuditSimulation) => {
        const scenario = scenarioFromPayload(s.overrides, activeScoring);
        if (!weightsAreValid(scenario.weights) || !bonusWeightsAreValid(scenario.bonusWeights)) {
            setMessage({ tone: 'error', text: `"${s.name}" has weights that do not total ${WEIGHT_TOTAL}. Fix it before applying.` });
            return;
        }
        if (!window.confirm(`Apply "${s.name}" to live scoring?\n\nReal audit results, pass/fail status and certificates generated from now on will use this scenario. The pass mark stays at ${AUDIT_PASS_THRESHOLD}%. The current configuration is saved as a snapshot first, so it can be reverted.`)) return;
        setBusy(true);
        try {
            await applyScoringVersion(s.name, scenario, adminName);
            setOpenedId(null);
            setEdited(null);
            setEditedW(null);
            setEditedB(null);
            setMessage({ tone: 'ok', text: `"${s.name}" is now the live scoring. The previous configuration is saved in the scoring history.` });
            await onScoringChanged();
        } catch (err: any) {
            setMessage({ tone: 'error', text: `Apply failed: ${err?.message || 'request failed'}` });
        } finally {
            setBusy(false);
        }
    };

    // Makes an earlier version live again. The version being replaced is saved as a snapshot first.
    const handleRevert = async (v: ScoringVersion) => {
        if (!window.confirm(`Make "${v.name}" the live scoring again?\n\nReal audit results and certificates generated from now on will use it. The current configuration is saved as a snapshot first.`)) return;
        setBusy(true);
        try {
            await activateScoringVersion(v.id, adminName);
            setOpenedId(null);
            setEdited(null);
            setEditedW(null);
            setEditedB(null);
            setMessage({ tone: 'ok', text: `"${v.name}" is live again.` });
            await onScoringChanged();
        } catch (err: any) {
            setMessage({ tone: 'error', text: `Revert failed: ${err?.message || 'request failed'}` });
        } finally {
            setBusy(false);
        }
    };

    const tabButton = (value: Tab, label: string) => (
        <button
            type="button"
            onClick={() => switchTab(value)}
            className={`px-4 py-2 rounded-full text-sm font-black transition-all outline-none ${tab === value ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'}`}
        >
            {label}
        </button>
    );

    return (
        <div className="space-y-6 animate-fadeIn">
            <div>
                <button
                    type="button"
                    onClick={onBackToDashboard}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 bg-indigo-50/50 hover:bg-indigo-100/60 px-3.5 py-1.5 rounded-full border border-indigo-100/50 mb-3 hover:shadow-sm active:scale-95 transition-all outline-none"
                >
                    <ArrowLeft size={12} /> Back to Audit Report & Inspection
                </button>
                <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">Audit Score Simulator</h2>
                <div className="mt-2 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-800">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    Saving a simulation changes no real scores. Only "Apply live" changes them, and every change is kept in the live scoring history so it can be reverted. Audit items and submissions are never changed.
                </div>
                {baselineDifferences > 0 && (
                    <p className="mt-2 text-xs font-bold text-rose-700">
                        Check: {baselineDifferences} hotel{baselineDifferences === 1 ? '' : 's'} differ between the live results and the no-change baseline. Review before using these numbers.
                    </p>
                )}
            </div>

            {message && (
                <div className={`rounded-2xl px-4 py-3 text-xs font-bold border ${message.tone === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
                    {message.text}
                </div>
            )}

            <p className="text-xs font-bold text-slate-700">
                Live scoring: <span className="text-indigo-700">{liveVersion ? liveVersion.name : 'Original'}</span>. Real audit results and certificates use this configuration.
            </p>
            <p className="text-xs font-bold text-slate-600">
                One scenario: both tabs edit the same scenario, and the result below uses the section maxima and the department weightage together.
                {scenarioChanges > 0 ? ` ${scenarioChanges} change${scenarioChanges === 1 ? '' : 's'} so far.` : ''}
            </p>
            <div className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white p-1">
                {tabButton('maxima', 'Section maxima')}
                {tabButton('weightage', 'Department weightage')}
            </div>

            <section className="bg-white p-6 sm:p-8 rounded-[28px] border border-slate-150/80 shadow-sm space-y-6">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div>
                        <h3 className="text-lg font-bold text-slate-900 tracking-tight">
                            {tab === 'maxima' ? 'Section maxima' : 'Department weightage'}
                        </h3>
                        <p className="text-xs text-slate-500 mt-1">
                            {tab === 'maxima'
                                ? "Each hotel keeps its percentage in every section. Only the section's weight changes."
                                : 'Each hotel keeps its percentage in every department. The department weights and bonus points change the overall score.'}
                        </p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-xs font-black px-3 py-1.5 rounded-full border ${changedCount > 0 ? 'bg-indigo-50 border-indigo-200 text-indigo-700' : 'bg-slate-50 border-slate-200 text-slate-400'}`}>
                            {changedCount > 0
                                ? `${changedCount} ${tab === 'maxima' ? 'section' : 'weight'}${changedCount === 1 ? '' : 's'} changed`
                                : 'No changes'}
                        </span>
                        <button
                            type="button"
                            onClick={resetActive}
                            disabled={changedCount === 0}
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 px-3.5 py-1.5 rounded-full border border-slate-200 transition-all outline-none"
                        >
                            <RotateCcw size={12} /> Reset this tab
                        </button>
                    </div>
                </div>

                {tab === 'maxima' ? (
                    <>
                        <div>
                            <p className="text-[11px] font-black uppercase tracking-widest text-slate-500 mb-3">Digital Marketing, by brand</p>
                            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                                {BRAND_KEYS.map(brand => (
                                    <SchemeCard
                                        key={brand}
                                        title={BRAND_LABEL[brand]}
                                        subtitle="Digital Marketing"
                                        scheme={brand}
                                        hotelCount={hotelCounts[brand]}
                                        current={currentMax[brand]}
                                        targets={targets[brand]}
                                        onChange={(section, value) => setSection(brand, section, value)}
                                        onReset={() => resetScheme(brand)}
                                        onScale={newTotal => scaleScheme(brand, newTotal)}
                                    />
                                ))}
                            </div>
                        </div>
                        <div>
                            <p className="text-[11px] font-black uppercase tracking-widest text-slate-500 mb-3">CRM &amp; Loyalty, by Spa / Room Service</p>
                            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                                {FACILITY_KEYS.map(facility => (
                                    <SchemeCard
                                        key={facility}
                                        title={FACILITY_LABEL[facility]}
                                        subtitle="CRM & Loyalty"
                                        scheme={facility}
                                        hotelCount={hotelCounts[facility]}
                                        current={currentMax[facility]}
                                        targets={targets[facility]}
                                        onChange={(section, value) => setSection(facility, section, value)}
                                        onReset={() => resetScheme(facility)}
                                        onScale={newTotal => scaleScheme(facility, newTotal)}
                                    />
                                ))}
                            </div>
                        </div>
                    </>
                ) : (
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
                        <WeightageEditor
                            current={currentW}
                            weights={weights}
                            changedCount={WEIGHT_DEPARTMENTS.filter(d => Number(weights[d]) !== Number(currentW[d])).length}
                            onChange={setWeight}
                            onReset={() => setEditedW(null)}
                            onScale={scaleWeights}
                        />
                        <BonusEditor
                            current={currentB}
                            weights={bonusWeights}
                            currentMax={bonusMaxima(currentB, input)}
                            simMax={bonusMaxima(bonusWeights, input)}
                            currentRates={bonusRatesFromWeights(currentB, input)}
                            simRates={bonusRatesFromWeights(bonusWeights, input)}
                            changedCount={BONUS_DEPARTMENTS.filter(d => Number(bonusWeights[d]) !== Number(currentB[d])).length}
                            avgBonus={{ before: averageBonus(baseline), after: activeLive ? averageBonus(activeLive) : null }}
                            avgByDepartment={{ before: averageBonusByDepartment(baseline), after: activeLive ? averageBonusByDepartment(activeLive) : {} }}
                            onChange={setBonusRate}
                            onScale={() => setEditedB(prev => scaleBonusWeightsTo100(prev ?? currentB))}
                            onReset={() => setEditedB(null)}
                        />
                    </div>
                )}
            </section>

            <ResultsSection
                title="Live result"
                openedSimulation={openedSimulation}
                frozen={frozen}
                setFrozen={setFrozen}
                rows={rows}
                totals={totals}
                paused={!weightsValid && !showingFrozen ? `Weights must add up to ${WEIGHT_TOTAL} (now ${weightTotal(weights)}) and bonus points cannot be negative. Fix them to see the results.` : null}
            />

            {activeLive && !showingFrozen && (
                <BreakdownTable rows={liveRows} results={activeLive} departments={input.departments} />
            )}

            {/* Live scoring history: every apply and revert keeps the replaced configuration */}
            <section className="bg-white p-6 sm:p-8 rounded-[28px] border border-slate-150/80 shadow-sm">
                <h3 className="text-lg font-bold text-slate-900 tracking-tight mb-1">Live scoring history</h3>
                <p className="text-xs text-slate-500 mb-4">
                    Every apply and revert keeps a copy of the configuration it replaced. Revert makes any earlier version live again. Pass mark stays at {AUDIT_PASS_THRESHOLD}%.
                </p>
                {scoringVersions.length === 0 ? (
                    <p className="text-sm text-slate-400">Loading scoring history…</p>
                ) : (
                    <ul className="divide-y divide-slate-100">
                        {scoringVersions.map(v => (
                            <li key={v.id} className="py-3 flex items-center justify-between gap-3 flex-wrap">
                                <div className="min-w-0">
                                    <p className="text-sm font-bold text-slate-800">
                                        {v.name}{' '}
                                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                                            {v.kind === 'original' ? 'Original' : v.kind === 'applied' ? 'Applied scenario' : 'Snapshot'}
                                        </span>
                                    </p>
                                    <p className="text-xs text-slate-500">{v.created_by ?? 'Admin'} · {formatDate(v.created_at)}</p>
                                </div>
                                {v.is_active ? (
                                    <span className="text-xs font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-full">Live now</span>
                                ) : (
                                    <button type="button" onClick={() => handleRevert(v)} disabled={busy} className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 px-3 py-1.5 rounded-full border border-amber-200 transition-all outline-none">
                                        <RotateCcw size={12} /> Revert to this
                                    </button>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </section>

            {/* Save and saved list */}
            <section className="bg-white p-6 sm:p-8 rounded-[28px] border border-slate-150/80 shadow-sm">
                <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
                    <h3 className="text-lg font-bold text-slate-900 tracking-tight">Save for management</h3>
                    {scenarioChanges > 0 && !openedSimulation && (
                        <span className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1 rounded-full">Unsaved changes</span>
                    )}
                </div>
                <div className="flex flex-col sm:flex-row gap-3 mb-6">
                    <input
                        type="text"
                        value={scenarioName}
                        onChange={e => setScenarioName(e.target.value)}
                        placeholder="Name, e.g. DM and CRM rebalance with weights 35/35/15/15"
                        className="flex-1 border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                    />
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={busy}
                        className="inline-flex items-center justify-center gap-1.5 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-5 py-2 rounded-xl transition-all outline-none"
                    >
                        <Save size={14} /> Save simulation
                    </button>
                </div>
                {saved.length === 0 ? (
                    <p className="text-sm text-slate-400">No saved simulations yet.</p>
                ) : (
                    <ul className="divide-y divide-slate-100">
                        {saved.map(s => (
                            <li key={s.id} className="py-3 flex items-center justify-between gap-3 flex-wrap">
                                <div className="min-w-0">
                                    <p className="text-sm font-bold text-slate-800">
                                        {s.name}{' '}
                                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                                            {isCombinedPayload(s.overrides) ? 'Maxima + weightage' : isWeightagePayload(s.overrides) ? 'Weightage' : 'Section maxima'}
                                        </span>
                                    </p>
                                    <p className="text-xs text-slate-500">
                                        {s.created_by ?? 'Admin'} · saved {formatDate(s.created_at)} · {comparisonTotals(restatusRows(s.snapshot.rows)).passedAfter} passed after, {comparisonTotals(restatusRows(s.snapshot.rows)).failedToPassed} failed → passed
                                    </p>
                                </div>
                                <div className="flex items-center gap-2">
                                    <button type="button" onClick={() => openSaved(s)} className="text-xs font-bold text-indigo-600 bg-indigo-50/60 hover:bg-indigo-100 px-3 py-1.5 rounded-full border border-indigo-100 transition-all outline-none">
                                        Open
                                    </button>
                                    <button type="button" onClick={() => handleApply(s)} disabled={busy} className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 px-3 py-1.5 rounded-full border border-emerald-200 transition-all outline-none">
                                        Apply live
                                    </button>
                                    <button type="button" onClick={() => exportSimulationPdf(s)} className="inline-flex items-center gap-1 text-xs font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 rounded-full border border-slate-200 transition-all outline-none">
                                        <Download size={12} /> PDF
                                    </button>
                                    <button type="button" onClick={() => handleDelete(s)} disabled={busy} className="inline-flex items-center gap-1 text-xs font-bold text-rose-600 bg-rose-50/60 hover:bg-rose-100 disabled:opacity-50 px-3 py-1.5 rounded-full border border-rose-100 transition-all outline-none">
                                        <Trash2 size={12} /> Delete
                                    </button>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </section>
        </div>
    );
};
