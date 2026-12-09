import React from 'react';
import { AlertTriangle, ArrowLeft, ChevronDown, ChevronRight, Download } from 'lucide-react';
import { AUDIT_PASS_THRESHOLD, type AuditResult, type AuditResultsInput } from '../../lib/auditResults';
import {
    ALTERNATIVE_BONUS_RATES, ALTERNATIVE_CERTIFICATE_LABEL, ALTERNATIVE_WEIGHTS, computeAlternativeResults, summariseAlternative,
} from '../../lib/alternativeCalculation';
import { buildCertificateInput, downloadHotelCertificate } from '../../lib/certificate';

// Alternative calculation for review: its own department weightage and bonus, the same pass mark and certificate format.
// Nothing here changes the live results or any official certificate.
export interface AlternativeCertificateViewProps {
    auditInput: AuditResultsInput;
    liveResults: AuditResult[];
    onBackToDashboard: () => void;
}

type Weight = { department: string; weight: number };

const pct = (v: number | null) => (v === null ? '—' : `${v.toFixed(2)}%`);
const ratio = (passed: number, total: number) => (total === 0 ? '—' : `${passed} / ${total} (${Math.round((passed / total) * 100)}%)`);

export const AlternativeCertificateView: React.FC<AlternativeCertificateViewProps> = ({ auditInput, liveResults, onBackToDashboard }) => {
    const [weights, setWeights] = React.useState<Weight[]>(ALTERNATIVE_WEIGHTS);
    const [search, setSearch] = React.useState('');
    const [openDepartments, setOpenDepartments] = React.useState<Record<string, boolean>>({});
    const [openCategories, setOpenCategories] = React.useState<Record<string, boolean>>({});
    const [busyHotel, setBusyHotel] = React.useState<string | null>(null);
    const [error, setError] = React.useState<string | null>(null);

    const total = weights.reduce((sum, w) => sum + (Number(w.weight) || 0), 0);
    const valid = Math.abs(total - 100) < 1e-9 && weights.every(w => Number.isFinite(Number(w.weight)) && Number(w.weight) >= 0);

    const altResults = React.useMemo(() => (valid ? computeAlternativeResults(auditInput, weights) : []), [valid, auditInput, weights]);
    const summary = React.useMemo(
        () => (valid ? summariseAlternative(altResults, liveResults, auditInput, weights) : null),
        [valid, altResults, liveResults, auditInput, weights]
    );
    const officialStatus = React.useMemo(() => new Map(liveResults.map(r => [r.hotelId, r.status])), [liveResults]);

    const hotels = React.useMemo(() => {
        const q = search.trim().toLowerCase();
        return altResults
            .filter(r => r.status !== 'not_audited')
            .filter(r => !q || r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q))
            .sort((a, b) => (b.percentage ?? -1) - (a.percentage ?? -1));
    }, [altResults, search]);

    const setWeight = (department: string, value: number) => {
        setWeights(prev => prev.map(w => (w.department === department ? { ...w, weight: Number.isFinite(value) && value >= 0 ? value : 0 } : w)));
    };

    const generateCertificate = async (r: AuditResult) => {
        setBusyHotel(r.hotelId);
        setError(null);
        try {
            const weightsByDepartment = Object.fromEntries(weights.map(w => [w.department, Number(w.weight)]));
            const input = buildCertificateInput({ name: r.name, code: r.code }, r, r.categories, auditInput.departments, weightsByDepartment);
            input.variant = ALTERNATIVE_CERTIFICATE_LABEL;
            await downloadHotelCertificate(input);
        } catch (err) {
            console.error('Could not create the alternative certificate:', err);
            setError(`Could not create the certificate for ${r.name}. Please try again.`);
        } finally {
            setBusyHotel(null);
        }
    };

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
                <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">Alternative Certificate</h2>
                <div className="mt-2 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-800">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    Alternative calculation for review. It is not the official certificate. Live results, official certificates and the pass mark ({AUDIT_PASS_THRESHOLD}%) are unchanged.
                </div>
            </div>

            {error && <div className="rounded-2xl px-4 py-3 text-xs font-bold border bg-rose-50 border-rose-200 text-rose-800">{error}</div>}

            {/* Department weightage and bonus */}
            <section className="bg-white p-6 sm:p-8 rounded-[28px] border border-slate-150/80 shadow-sm space-y-4">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                    <h3 className="text-lg font-bold text-slate-900 tracking-tight">Department weightage</h3>
                    <span className={`text-xs font-black px-3 py-1.5 rounded-full border ${valid ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-rose-50 border-rose-200 text-rose-700'}`}>
                        Total {total}% {valid ? '' : '(must be 100)'}
                    </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {weights.map(w => (
                        <label key={w.department} className="block">
                            <span className="text-xs font-bold text-slate-600">{w.department}</span>
                            <div className="mt-1 flex items-center gap-2">
                                <input
                                    type="number"
                                    min={0}
                                    step={0.5}
                                    value={w.weight}
                                    onChange={e => setWeight(w.department, Number(e.target.value))}
                                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-300"
                                />
                                <span className="text-sm font-bold text-slate-500">%</span>
                            </div>
                        </label>
                    ))}
                </div>
                <p className="text-xs text-slate-500">
                    Bonus per passed item: {ALTERNATIVE_BONUS_RATES.map(r => `${r.department} ${r.rate} point${r.rate === 1 ? '' : 's'}`).join(', ')}. Digital Marketing is not in this calculation, so its bonus is not counted.
                    The pass mark is {AUDIT_PASS_THRESHOLD}%. Reduced-scheme hotels keep their existing rule.
                </p>
            </section>

            {!valid || !summary ? (
                <p className="text-sm font-bold text-rose-700">Department weights must add up to 100 before results are shown.</p>
            ) : (
                <>
                    {/* Summary */}
                    <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="bg-white p-5 rounded-[24px] border border-slate-150/80 shadow-sm">
                            <p className="text-[11px] font-black uppercase tracking-widest text-slate-500">Audited hotels</p>
                            <p className="text-3xl font-black text-slate-900 mt-2 tabular-nums">{summary.audited}</p>
                        </div>
                        <div className="bg-white p-5 rounded-[24px] border border-slate-150/80 shadow-sm">
                            <p className="text-[11px] font-black uppercase tracking-widest text-slate-500">Passed</p>
                            <p className="text-3xl font-black text-emerald-700 mt-2 tabular-nums">{summary.passed}</p>
                            <p className="text-xs text-slate-500 mt-1">score {AUDIT_PASS_THRESHOLD}% or more</p>
                        </div>
                        <div className="bg-white p-5 rounded-[24px] border border-slate-150/80 shadow-sm">
                            <p className="text-[11px] font-black uppercase tracking-widest text-slate-500">Failed</p>
                            <p className="text-3xl font-black text-rose-700 mt-2 tabular-nums">{summary.failed}</p>
                        </div>
                        <div className="bg-white p-5 rounded-[24px] border border-slate-150/80 shadow-sm">
                            <p className="text-[11px] font-black uppercase tracking-widest text-slate-500">Versus official result</p>
                            <p className="text-sm font-bold text-slate-800 mt-2">
                                <span className="text-emerald-700">+{summary.gainedVersusOfficial} gain a pass</span>, <span className="text-rose-700">−{summary.lostVersusOfficial} lose a pass</span>
                            </p>
                        </div>
                    </section>

                    {/* Drill-down: department > category > audit item */}
                    <section className="bg-white p-6 sm:p-8 rounded-[28px] border border-slate-150/80 shadow-sm space-y-4">
                        <div>
                            <h3 className="text-lg font-bold text-slate-900 tracking-tight">Passed by department, category and item</h3>
                            <p className="text-xs text-slate-500 mt-1">
                                Passed counts audit item results: a hotel passes an item when it scores above zero. Click a department to see its categories, and a category to see its items.
                            </p>
                        </div>
                        <ul className="divide-y divide-slate-100 border border-slate-100 rounded-2xl">
                            {summary.departments.map(d => {
                                const open = !!openDepartments[d.department];
                                return (
                                    <li key={d.department} className="p-4">
                                        <button type="button" onClick={() => setOpenDepartments(prev => ({ ...prev, [d.department]: !open }))} className="w-full flex items-center justify-between gap-3 text-left outline-none">
                                            <span className="flex items-center gap-2 min-w-0">
                                                {open ? <ChevronDown size={16} className="text-slate-400 shrink-0" /> : <ChevronRight size={16} className="text-slate-400 shrink-0" />}
                                                <span className="text-sm font-bold text-slate-800">{d.department}</span>
                                                <span className="text-xs font-black text-indigo-700 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-full">{d.weight}%</span>
                                            </span>
                                            <span className="text-xs text-slate-600 tabular-nums text-right">
                                                Items passed {ratio(d.itemsPassed, d.itemsTotal)} · average {pct(d.averagePercentage)}
                                            </span>
                                        </button>
                                        {open && (
                                            <ul className="mt-3 ml-6 space-y-2">
                                                {d.categories.map(c => {
                                                    const key = `${d.department}|${c.categoryId}`;
                                                    const catOpen = !!openCategories[key];
                                                    return (
                                                        <li key={key} className="bg-slate-50/70 rounded-xl p-3">
                                                            <button type="button" onClick={() => setOpenCategories(prev => ({ ...prev, [key]: !catOpen }))} className="w-full flex items-center justify-between gap-3 text-left outline-none">
                                                                <span className="flex items-center gap-2 min-w-0">
                                                                    {catOpen ? <ChevronDown size={14} className="text-slate-400 shrink-0" /> : <ChevronRight size={14} className="text-slate-400 shrink-0" />}
                                                                    <span className="text-sm font-semibold text-slate-700 truncate">{c.name}</span>
                                                                    {c.isBonus && <span className="text-[10px] font-black uppercase tracking-widest text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">Bonus</span>}
                                                                </span>
                                                                <span className="text-xs text-slate-600 tabular-nums text-right">
                                                                    Items passed {ratio(c.itemsPassed, c.itemsTotal)}{!c.isBonus && ` · points ${c.earned} / ${c.max}`}
                                                                </span>
                                                            </button>
                                                            {catOpen && (
                                                                <table className="w-full mt-3 text-xs">
                                                                    <thead>
                                                                        <tr className="text-[10px] font-black uppercase tracking-widest text-slate-500 text-left">
                                                                            <th className="py-1.5 pr-3">Audit item</th>
                                                                            <th className="py-1.5 pr-3 text-right">Hotels scored</th>
                                                                            <th className="py-1.5 pr-3 text-right">Hotels passed</th>
                                                                            <th className="py-1.5 pr-3 text-right">Pass rate</th>
                                                                            {!c.isBonus && <th className="py-1.5 text-right">Points</th>}
                                                                        </tr>
                                                                    </thead>
                                                                    <tbody className="divide-y divide-slate-100">
                                                                        {c.items.map(item => (
                                                                            <tr key={item.itemId}>
                                                                                <td className="py-1.5 pr-3 text-slate-700">{item.name}</td>
                                                                                <td className="py-1.5 pr-3 text-right tabular-nums">{item.hotels}</td>
                                                                                <td className="py-1.5 pr-3 text-right tabular-nums font-bold text-emerald-700">{item.passedHotels}</td>
                                                                                <td className="py-1.5 pr-3 text-right tabular-nums">{item.hotels ? `${Math.round((item.passedHotels / item.hotels) * 100)}%` : '—'}</td>
                                                                                {!c.isBonus && <td className="py-1.5 text-right tabular-nums">{item.earned} / {item.max}</td>}
                                                                            </tr>
                                                                        ))}
                                                                    </tbody>
                                                                </table>
                                                            )}
                                                        </li>
                                                    );
                                                })}
                                            </ul>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    </section>

                    {/* Hotels and certificates */}
                    <section className="bg-white p-6 sm:p-8 rounded-[28px] border border-slate-150/80 shadow-sm space-y-4">
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                            <h3 className="text-lg font-bold text-slate-900 tracking-tight">Hotels ({hotels.length})</h3>
                            <input
                                type="text"
                                value={search}
                                onChange={e => setSearch(e.target.value)}
                                placeholder="Search hotel or code"
                                className="border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                            />
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="text-[11px] font-black uppercase tracking-widest text-slate-500 text-left">
                                        <th className="py-2 pr-3">Hotel</th>
                                        <th className="py-2 pr-3">Code</th>
                                        <th className="py-2 pr-3 text-right">Alternative score</th>
                                        <th className="py-2 pr-3">Alternative</th>
                                        <th className="py-2 pr-3">Official</th>
                                        <th className="py-2 text-right">Certificate</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {hotels.map(r => {
                                        const official = officialStatus.get(r.hotelId);
                                        return (
                                            <tr key={r.hotelId}>
                                                <td className="py-2 pr-3 font-semibold text-slate-800">{r.name}</td>
                                                <td className="py-2 pr-3 text-slate-600">{r.code}</td>
                                                <td className="py-2 pr-3 text-right tabular-nums font-bold">{pct(r.percentage)}</td>
                                                <td className={`py-2 pr-3 font-bold ${r.status === 'passed' ? 'text-emerald-700' : 'text-rose-700'}`}>{r.status === 'passed' ? 'Passed' : 'Failed'}</td>
                                                <td className="py-2 pr-3 text-slate-600">{official === 'passed' ? 'Passed' : official === 'failed' ? 'Failed' : '—'}</td>
                                                <td className="py-2 text-right">
                                                    <button
                                                        type="button"
                                                        onClick={() => generateCertificate(r)}
                                                        disabled={busyHotel !== null}
                                                        className="inline-flex items-center gap-1 text-xs font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 px-3 py-1.5 rounded-full border border-slate-200 transition-all outline-none"
                                                    >
                                                        <Download size={12} /> {busyHotel === r.hotelId ? 'Creating…' : 'Certificate'}
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </section>
                </>
            )}
        </div>
    );
};
