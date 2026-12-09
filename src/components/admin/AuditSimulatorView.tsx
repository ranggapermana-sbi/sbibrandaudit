import React from 'react';
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, Minus, RotateCcw, Save, Scale, Trash2 } from 'lucide-react';
import type { AuditGroup } from '../../types';
import { AUDIT_PASS_THRESHOLD, type AuditResult, type AuditResultsInput } from '../../lib/auditResults';
import {
    BRAND_KEYS, BRAND_LABEL, FACILITY_KEYS, FACILITY_LABEL, FacilityKey, HotelComparison, SchemeKey, SchemeTargets,
    SectionKey, SectionTargets, SimulationInput, comparisonTotals, compareResults, countDifferences, currentSchemeTargets,
    facilityOf, hotelCountsByScheme, mergeTargets, scaleToTotal, schemeTotal, sectionsOfScheme, simulateScheme,
} from '../../lib/auditSimulation';
import { AuditSimulation, fetchSavedSimulations, removeSimulation, saveSimulation, SimulationSnapshot } from '../../lib/auditSimulationStore';

// Admin-only what-if on the section maxima (Digital Marketing per brand, CRM & Loyalty per facility). Nothing here changes real scores.
export interface AuditSimulatorViewProps {
    auditInput: AuditResultsInput;
    groups: AuditGroup[];
    liveResults: AuditResult[];
    adminName: string;
    onBackToDashboard: () => void;
}

const NEAR_PASS_MARGIN = 5;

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
                                <td className="px-4 py-2 text-right">
                                    <Delta from={current[s.key]} to={targets[s.key]} />
                                </td>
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

export const AuditSimulatorView: React.FC<AuditSimulatorViewProps> = ({ auditInput, groups, liveResults, adminName, onBackToDashboard }) => {
    const input = React.useMemo<SimulationInput>(() => ({ ...auditInput, groups }), [auditInput, groups]);
    const current = React.useMemo(() => currentSchemeTargets(input), [input]);
    const hotelCounts = React.useMemo(() => hotelCountsByScheme(input), [input]);
    const facilityById = React.useMemo(() => {
        const map = new Map<string, FacilityKey | null>();
        input.hotels.forEach(h => map.set(String(h.id), facilityOf(h, groups)));
        return map;
    }, [input, groups]);

    const [edited, setEdited] = React.useState<SchemeTargets | null>(null);
    const targets: SchemeTargets = edited ?? current;
    const changedSectionCount = React.useMemo(
        () => SCHEME_KEYS_ALL.reduce((n, scheme) => n + sectionsOfScheme(scheme).filter(s => targets[scheme][s.key] !== current[scheme][s.key]).length, 0),
        [targets, current]
    );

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

    // Live recalculation: the no-change baseline is the "before", the edited targets are the "after"
    const baseline = React.useMemo(() => simulateScheme(input, current), [input, current]);
    const liveSimulated = React.useMemo(() => simulateScheme(input, targets), [input, targets]);
    const baselineDifferences = React.useMemo(() => countDifferences(liveResults, baseline), [liveResults, baseline]);
    const liveRows = React.useMemo(() => compareResults(baseline, liveSimulated, facilityById), [baseline, liveSimulated, facilityById]);

    const openedSimulation = openedId ? saved.find(s => s.id === openedId) ?? null : null;
    const showingFrozen = !!openedSimulation && frozen;
    const rows: HotelComparison[] = showingFrozen ? openedSimulation!.snapshot.rows : liveRows;
    const totals = showingFrozen ? openedSimulation!.snapshot.totals : comparisonTotals(liveRows);
    const flips = rows.filter(r => r.flip !== null);
    const nearPass = rows
        .filter(r => r.after.status === 'failed' && r.after.percentage !== null && r.after.percentage >= AUDIT_PASS_THRESHOLD - NEAR_PASS_MARGIN)
        .sort((a, b) => Number(b.after.percentage) - Number(a.after.percentage));

    const setSection = (scheme: SchemeKey, section: SectionKey, value: number) => {
        setOpenedId(null);
        setEdited(prev => {
            const base = prev ?? current;
            return { ...base, [scheme]: { ...base[scheme], [section]: Number.isFinite(value) && value >= 0 ? value : 0 } };
        });
    };

    const resetScheme = (scheme: SchemeKey) => {
        setOpenedId(null);
        setEdited(prev => ({ ...(prev ?? current), [scheme]: current[scheme] }));
    };

    const scaleScheme = (scheme: SchemeKey, newTotal: number) => {
        setOpenedId(null);
        setEdited(prev => {
            const base = prev ?? current;
            return { ...base, [scheme]: scaleToTotal(base[scheme], scheme, newTotal) };
        });
    };

    const resetToCurrent = () => { setEdited(null); setOpenedId(null); };

    const openSaved = (s: AuditSimulation) => {
        setOpenedId(s.id);
        setFrozen(true);
        // Saved scenarios from before a scheme or section was added are filled from the current scheme
        setEdited(mergeTargets(current, s.overrides));
        setMessage(null);
    };

    const handleSave = async () => {
        const name = scenarioName.trim();
        if (!name) { setMessage({ tone: 'error', text: 'Enter a name for this simulation.' }); return; }
        const snapshot: SimulationSnapshot = { savedAt: new Date().toISOString(), totals: comparisonTotals(liveRows), rows: liveRows };
        setBusy(true);
        try {
            await saveSimulation({ name, targets, current, snapshot, createdBy: adminName });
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

    // Average table rows
    const beforeAll = rows.filter(r => r.before.status !== 'not_audited');
    const afterAll = rows.filter(r => r.after.status !== 'not_audited');
    const groupRows: { label: string; before: ReturnType<typeof aggregate>; after: ReturnType<typeof aggregate> }[] = [
        {
            label: 'Passed',
            before: aggregate(rows.filter(r => r.before.status === 'passed'), 'before'),
            after: aggregate(rows.filter(r => r.after.status === 'passed'), 'after'),
        },
        {
            label: 'Failed',
            before: aggregate(rows.filter(r => r.before.status === 'failed'), 'before'),
            after: aggregate(rows.filter(r => r.after.status === 'failed'), 'after'),
        },
    ];
    const allBefore = aggregate(beforeAll, 'before');
    const allAfter = aggregate(afterAll, 'after');
    const netFlips = totals.failedToPassed - totals.passedToFailed;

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
                    Simulation only. Real scores, points and submissions are not changed. Saved simulations are for review.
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

            {/* Scheme editor: Digital Marketing per brand, CRM & Loyalty per facility */}
            <section className="bg-white p-6 sm:p-8 rounded-[28px] border border-slate-150/80 shadow-sm space-y-6">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div>
                        <h3 className="text-lg font-bold text-slate-900 tracking-tight">Section maxima</h3>
                        <p className="text-xs text-slate-500 mt-1">Each hotel keeps its percentage in every section. Only the section's weight changes.</p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-xs font-black px-3 py-1.5 rounded-full border ${changedSectionCount > 0 ? 'bg-indigo-50 border-indigo-200 text-indigo-700' : 'bg-slate-50 border-slate-200 text-slate-400'}`}>
                            {changedSectionCount > 0 ? `${changedSectionCount} section${changedSectionCount === 1 ? '' : 's'} changed` : 'No changes'}
                        </span>
                        <button
                            type="button"
                            onClick={resetToCurrent}
                            disabled={changedSectionCount === 0}
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 px-3.5 py-1.5 rounded-full border border-slate-200 transition-all outline-none"
                        >
                            <RotateCcw size={12} /> Reset all to current scheme
                        </button>
                    </div>
                </div>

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
                                current={current[brand]}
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
                                current={current[facility]}
                                targets={targets[facility]}
                                onChange={(section, value) => setSection(facility, section, value)}
                                onReset={() => resetScheme(facility)}
                                onScale={newTotal => scaleScheme(facility, newTotal)}
                            />
                        ))}
                    </div>
                </div>
            </section>

            {/* Results */}
            <section className="space-y-4">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                    <h3 className="text-lg font-bold text-slate-900 tracking-tight">
                        {showingFrozen ? `Saved: ${openedSimulation!.name}` : 'Live result'}
                    </h3>
                    {openedSimulation && (
                        <div className="inline-flex rounded-full border border-slate-200 bg-white p-1 text-xs font-bold">
                            <button type="button" onClick={() => setFrozen(true)} className={`px-3 py-1 rounded-full ${frozen ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}>Frozen at save</button>
                            <button type="button" onClick={() => setFrozen(false)} className={`px-3 py-1 rounded-full ${!frozen ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}>Recalculate now</button>
                        </div>
                    )}
                </div>
                <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
                    <StatTile
                        label="Passed"
                        value={`${totals.passedBefore} → ${totals.passedAfter}`}
                        tone="border-emerald-200/70"
                        sub={<Delta from={totals.passedBefore} to={totals.passedAfter} />}
                    />
                    <StatTile label="Failed → Passed" value={totals.failedToPassed} tone="border-emerald-200/70" sub={<span className="text-slate-500">hotels gaining a pass</span>} />
                    <StatTile label="Passed → Failed" value={totals.passedToFailed} tone="border-rose-200/70" sub={<span className="text-slate-500">hotels losing a pass</span>} />
                    <StatTile
                        label="Net pass change"
                        value={<Delta from={0} to={netFlips} />}
                        tone="border-indigo-200/70"
                        sub={<span className="text-slate-500">gains minus losses</span>}
                    />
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
                        <p className="text-sm text-slate-400">No hotels change status with these maxima.</p>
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
                                        <td className="py-2 pr-4 text-slate-500">{r.facility === 'spa' ? 'With' : r.facility === 'nospa' ? 'Without' : '-'}</td>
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
                    <p className="text-[11px] text-slate-400 mb-3">Good candidates for the next tweak: a small change to one section may be enough.</p>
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
                                        <td className="py-2 pr-4 text-slate-500">{r.facility === 'spa' ? 'With' : r.facility === 'nospa' ? 'Without' : '-'}</td>
                                        <td className="py-2 pr-4 text-right tabular-nums">{pct(r.after.percentage)}</td>
                                        <td className="py-2 text-right tabular-nums font-black text-amber-700">{round2(AUDIT_PASS_THRESHOLD - Number(r.after.percentage)).toFixed(2)} pts</td>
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

            {/* Save and saved list */}
            <section className="bg-white p-6 sm:p-8 rounded-[28px] border border-slate-150/80 shadow-sm">
                <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
                    <h3 className="text-lg font-bold text-slate-900 tracking-tight">Save for management</h3>
                    {changedSectionCount > 0 && !openedSimulation && (
                        <span className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1 rounded-full">Unsaved changes</span>
                    )}
                </div>
                <div className="flex flex-col sm:flex-row gap-3 mb-6">
                    <input
                        type="text"
                        value={scenarioName}
                        onChange={e => setScenarioName(e.target.value)}
                        placeholder="Name, e.g. DM and CRM rebalance v2"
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
                                    <p className="text-sm font-bold text-slate-800">{s.name} <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Simulation</span></p>
                                    <p className="text-xs text-slate-500">
                                        {s.created_by ?? 'Admin'} · saved {formatDate(s.created_at)} · {s.snapshot.totals.passedAfter} passed after, {s.snapshot.totals.failedToPassed} failed → passed
                                    </p>
                                </div>
                                <div className="flex items-center gap-2">
                                    <button type="button" onClick={() => openSaved(s)} className="text-xs font-bold text-indigo-600 bg-indigo-50/60 hover:bg-indigo-100 px-3 py-1.5 rounded-full border border-indigo-100 transition-all outline-none">
                                        Open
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

const SCHEME_KEYS_ALL: SchemeKey[] = [...BRAND_KEYS, ...FACILITY_KEYS];
