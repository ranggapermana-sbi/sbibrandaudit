import React from 'react';
import { AlertTriangle, ArrowLeft, Download } from 'lucide-react';
import { AUDIT_PASS_THRESHOLD, type AuditResult, type AuditResultsInput } from '../../lib/auditResults';
import { summariseAlternative } from '../../lib/alternativeCalculation';
import {
    CERTIFICATES, CertificateId, CrossOutcome, OUTCOME_LABEL, certificateBonusRates, computeCertificateResults,
    crossReport, downloadCertificatesWorkbook, outcomeCounts,
} from '../../lib/certificatesReport';
import { buildCertificateInput, downloadHotelCertificate } from '../../lib/certificate';
import { CertificateDrillDown } from './CertificateDrillDown';

// Two alternative certificates for review. Nothing here changes the live results, the official certificate or the pass mark.
export interface CertificatesReportViewProps {
    auditInput: AuditResultsInput;
    onBackToDashboard: () => void;
}

type Weights = { department: string; weight: number }[];

const pct = (v: number | null) => (v === null ? '—' : `${v.toFixed(2)}%`);
const weightsValid = (w: Weights) =>
    Math.abs(w.reduce((sum, x) => sum + (Number(x.weight) || 0), 0) - 100) < 1e-9 && w.every(x => Number.isFinite(Number(x.weight)) && Number(x.weight) >= 0);

const OUTCOME_STYLE: Record<CrossOutcome, string> = {
    both_passed: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    cert1_only: 'text-indigo-700 bg-indigo-50 border-indigo-200',
    cert2_only: 'text-violet-700 bg-violet-50 border-violet-200',
    both_failed: 'text-rose-700 bg-rose-50 border-rose-200',
    incomplete: 'text-slate-600 bg-slate-50 border-slate-200',
};

export const CertificatesReportView: React.FC<CertificatesReportViewProps> = ({ auditInput, onBackToDashboard }) => {
    const [weightSets, setWeightSets] = React.useState<Record<CertificateId, Weights>>(() => ({
        cert1: CERTIFICATES[0].weights,
        cert2: CERTIFICATES[1].weights,
    }));
    const [outcomeFilter, setOutcomeFilter] = React.useState<CrossOutcome | 'all'>('all');
    const [search, setSearch] = React.useState('');
    const [busyHotel, setBusyHotel] = React.useState<string | null>(null);
    const [error, setError] = React.useState<string | null>(null);

    const valid: Record<CertificateId, boolean> = { cert1: weightsValid(weightSets.cert1), cert2: weightsValid(weightSets.cert2) };
    const bothValid = valid.cert1 && valid.cert2;

    const results = React.useMemo<Record<CertificateId, AuditResult[]>>(() => ({
        cert1: valid.cert1 ? computeCertificateResults(auditInput, weightSets.cert1) : [],
        cert2: valid.cert2 ? computeCertificateResults(auditInput, weightSets.cert2) : [],
    }), [valid.cert1, valid.cert2, auditInput, weightSets]);

    const summaries = React.useMemo(() => (bothValid ? {
        cert1: summariseAlternative(results.cert1, [], auditInput, weightSets.cert1),
        cert2: summariseAlternative(results.cert2, [], auditInput, weightSets.cert2),
    } : null), [bothValid, results, auditInput, weightSets]);

    const cross = React.useMemo(() => (bothValid ? crossReport(results.cert1, results.cert2) : []), [bothValid, results]);
    const counts = React.useMemo(() => outcomeCounts(cross), [cross]);

    const passedOf = (id: CertificateId) => results[id]
        .filter(r => r.status === 'passed')
        .sort((a, b) => (b.percentage ?? -1) - (a.percentage ?? -1));

    const crossRows = React.useMemo(() => {
        const q = search.trim().toLowerCase();
        return cross.filter(r =>
            (outcomeFilter === 'all' || r.outcome === outcomeFilter) &&
            (!q || r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q))
        );
    }, [cross, outcomeFilter, search]);

    const setWeight = (id: CertificateId, department: string, value: number) => {
        setWeightSets(prev => ({
            ...prev,
            [id]: prev[id].map(w => (w.department === department ? { ...w, weight: Number.isFinite(value) && value >= 0 ? value : 0 } : w)),
        }));
    };

    const generateCertificate = async (certificate: typeof CERTIFICATES[number], r: AuditResult) => {
        setBusyHotel(`${certificate.id}|${r.hotelId}`);
        setError(null);
        try {
            const weightsByDepartment = Object.fromEntries(weightSets[certificate.id].map(w => [w.department, Number(w.weight)]));
            const input = buildCertificateInput({ name: r.name, code: r.code }, r, r.categories, auditInput.departments, weightsByDepartment);
            input.variant = certificate.label;
            await downloadHotelCertificate(input);
        } catch (err) {
            console.error('Could not create the certificate:', err);
            setError(`Could not create ${certificate.label} for ${r.name}. Please try again.`);
        } finally {
            setBusyHotel(null);
        }
    };

    const exportExcel = () => {
        if (!summaries) return;
        downloadCertificatesWorkbook(auditInput, results, summaries);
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
                <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">Certificates 1 and 2</h2>
                <div className="mt-2 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-800">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    For review. These are not official certificates. Live results and the pass mark ({AUDIT_PASS_THRESHOLD}%) are unchanged.
                </div>
            </div>

            {error && <div className="rounded-2xl px-4 py-3 text-xs font-bold border bg-rose-50 border-rose-200 text-rose-800">{error}</div>}

            {/* Department weightage for each certificate */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {CERTIFICATES.map(c => {
                    const w = weightSets[c.id];
                    const total = w.reduce((sum, x) => sum + (Number(x.weight) || 0), 0);
                    const ok = valid[c.id];
                    return (
                        <div key={c.id} className="bg-white p-6 rounded-[28px] border border-slate-150/80 shadow-sm space-y-4">
                            <div className="flex items-center justify-between gap-3">
                                <h3 className="text-lg font-bold text-slate-900 tracking-tight">{c.label}</h3>
                                <span className={`text-xs font-black px-3 py-1.5 rounded-full border ${ok ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-rose-50 border-rose-200 text-rose-700'}`}>
                                    Total {total}% {ok ? '' : '(must be 100)'}
                                </span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                {w.map(x => (
                                    <label key={x.department} className="block">
                                        <span className="text-xs font-bold text-slate-600">{x.department}</span>
                                        <div className="mt-1 flex items-center gap-2">
                                            <input
                                                type="number"
                                                min={0}
                                                step={0.5}
                                                value={x.weight}
                                                onChange={e => setWeight(c.id, x.department, Number(e.target.value))}
                                                className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-300"
                                            />
                                            <span className="text-sm font-bold text-slate-500">%</span>
                                        </div>
                                    </label>
                                ))}
                            </div>
                            <p className="text-xs text-slate-500">
                                Bonus per passed item: {certificateBonusRates(w).map(r => `${r.department} ${r.rate} point${r.rate === 1 ? '' : 's'}`).join(', ')}. Pass mark {AUDIT_PASS_THRESHOLD}%.
                            </p>
                        </div>
                    );
                })}
            </section>

            {!bothValid || !summaries ? (
                <p className="text-sm font-bold text-rose-700">Each certificate's weights must add up to 100 before results are shown.</p>
            ) : (
                <>
                    {/* Summary per certificate and cross result */}
                    <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        {CERTIFICATES.map(c => {
                            const s = summaries[c.id];
                            return (
                                <div key={c.id} className="bg-white p-6 rounded-[28px] border border-slate-150/80 shadow-sm">
                                    <p className="text-[11px] font-black uppercase tracking-widest text-slate-500">{c.label}</p>
                                    <div className="grid grid-cols-3 gap-4 mt-3">
                                        <div>
                                            <p className="text-xs text-slate-500">Audited</p>
                                            <p className="text-2xl font-black text-slate-900 tabular-nums">{s.audited}</p>
                                        </div>
                                        <div>
                                            <p className="text-xs text-slate-500">Passed</p>
                                            <p className="text-2xl font-black text-emerald-700 tabular-nums">{s.passed}</p>
                                        </div>
                                        <div>
                                            <p className="text-xs text-slate-500">Failed</p>
                                            <p className="text-2xl font-black text-rose-700 tabular-nums">{s.failed}</p>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </section>

                    <section className="bg-white p-6 sm:p-8 rounded-[28px] border border-slate-150/80 shadow-sm">
                        <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
                            <h3 className="text-lg font-bold text-slate-900 tracking-tight">Cross result</h3>
                            <button
                                type="button"
                                onClick={exportExcel}
                                className="inline-flex items-center gap-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-4 py-2 rounded-full transition-all outline-none"
                            >
                                <Download size={12} /> Download Excel report
                            </button>
                        </div>
                        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-6">
                            {(['both_passed', 'cert1_only', 'cert2_only', 'both_failed', 'incomplete'] as CrossOutcome[]).map(o => (
                                <div key={o} className={`rounded-2xl border px-4 py-3 ${OUTCOME_STYLE[o]}`}>
                                    <p className="text-[11px] font-black uppercase tracking-widest">{OUTCOME_LABEL[o]}</p>
                                    <p className="text-2xl font-black tabular-nums mt-1">{counts[o]}</p>
                                </div>
                            ))}
                        </div>

                        <div className="flex flex-col sm:flex-row gap-3 mb-4">
                            <select
                                value={outcomeFilter}
                                onChange={e => setOutcomeFilter(e.target.value as CrossOutcome | 'all')}
                                className="border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                            >
                                <option value="all">All outcomes</option>
                                {(Object.keys(OUTCOME_LABEL) as CrossOutcome[]).map(o => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}
                            </select>
                            <input
                                type="text"
                                value={search}
                                onChange={e => setSearch(e.target.value)}
                                placeholder="Search hotel or code"
                                className="flex-1 border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                            />
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="text-[11px] font-black uppercase tracking-widest text-slate-500 text-left">
                                        <th className="py-2 pr-3">Hotel</th>
                                        <th className="py-2 pr-3">Code</th>
                                        <th className="py-2 pr-3 text-right">Certificate 1</th>
                                        <th className="py-2 pr-3 text-right">Certificate 2</th>
                                        <th className="py-2 pr-3">Outcome</th>
                                        <th className="py-2 text-right">Certificates</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {crossRows.map(r => {
                                        const r1 = results.cert1.find(x => x.hotelId === r.hotelId);
                                        const r2 = results.cert2.find(x => x.hotelId === r.hotelId);
                                        return (
                                            <tr key={r.hotelId}>
                                                <td className="py-2 pr-3 font-semibold text-slate-800">{r.name}</td>
                                                <td className="py-2 pr-3 text-slate-600">{r.code}</td>
                                                <td className="py-2 pr-3 text-right tabular-nums">
                                                    <span className={r.cert1.status === 'passed' ? 'font-bold text-emerald-700' : r.cert1.status === 'failed' ? 'font-bold text-rose-700' : 'text-slate-400'}>
                                                        {pct(r.cert1.percentage)}
                                                    </span>
                                                </td>
                                                <td className="py-2 pr-3 text-right tabular-nums">
                                                    <span className={r.cert2.status === 'passed' ? 'font-bold text-emerald-700' : r.cert2.status === 'failed' ? 'font-bold text-rose-700' : 'text-slate-400'}>
                                                        {pct(r.cert2.percentage)}
                                                    </span>
                                                </td>
                                                <td className="py-2 pr-3">
                                                    <span className={`text-[11px] font-black px-2.5 py-1 rounded-full border ${OUTCOME_STYLE[r.outcome]}`}>{OUTCOME_LABEL[r.outcome]}</span>
                                                </td>
                                                <td className="py-2 text-right whitespace-nowrap">
                                                    {CERTIFICATES.map(c => {
                                                        const source = c.id === 'cert1' ? r1 : r2;
                                                        const busy = busyHotel === `${c.id}|${r.hotelId}`;
                                                        return (
                                                            <button
                                                                key={c.id}
                                                                type="button"
                                                                disabled={!source || source.status === 'not_audited' || busyHotel !== null}
                                                                onClick={() => source && generateCertificate(c, source)}
                                                                className="ml-1 inline-flex items-center gap-1 text-xs font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 px-2.5 py-1 rounded-full border border-slate-200 transition-all outline-none"
                                                            >
                                                                <Download size={11} /> {busy ? 'Creating…' : c.label}
                                                            </button>
                                                        );
                                                    })}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </section>

                    {/* Which hotels passed each certificate */}
                    <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        {CERTIFICATES.map(c => {
                            const passed = passedOf(c.id);
                            return (
                                <div key={c.id} className="bg-white p-6 rounded-[28px] border border-slate-150/80 shadow-sm">
                                    <h3 className="text-lg font-bold text-slate-900 tracking-tight mb-1">Passed {c.label} ({passed.length})</h3>
                                    <p className="text-xs text-slate-500 mb-4">Score {AUDIT_PASS_THRESHOLD}% or more.</p>
                                    {passed.length === 0 ? (
                                        <p className="text-sm text-slate-400">No hotels passed.</p>
                                    ) : (
                                        <table className="w-full text-sm">
                                            <thead>
                                                <tr className="text-[11px] font-black uppercase tracking-widest text-slate-500 text-left">
                                                    <th className="py-2 pr-3">Hotel</th>
                                                    <th className="py-2 pr-3">Code</th>
                                                    <th className="py-2 text-right">Score</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100">
                                                {passed.map(r => (
                                                    <tr key={r.hotelId}>
                                                        <td className="py-2 pr-3 font-semibold text-slate-800">{r.name}</td>
                                                        <td className="py-2 pr-3 text-slate-600">{r.code}</td>
                                                        <td className="py-2 text-right tabular-nums font-bold text-emerald-700">{pct(r.percentage)}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    )}
                                </div>
                            );
                        })}
                    </section>

                    {/* Drill-down per certificate */}
                    {CERTIFICATES.map(c => (
                        <CertificateDrillDown
                            key={c.id}
                            departments={summaries[c.id].departments}
                            title={`${c.label}: passed by department, category and item`}
                        />
                    ))}
                </>
            )}
        </div>
    );
};
