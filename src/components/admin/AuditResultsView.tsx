import React from 'react';
import { ArrowLeft, AlertCircle, ArrowUpDown, FileCheck, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ChevronsLeft, ChevronsRight, Download, FileText, Loader2, RefreshCw, Search } from 'lucide-react';
import { AuditItem, AuditCategory, Department } from '../../types';
import { AUDIT_PASS_THRESHOLD, AuditResult } from '../../lib/auditResults';
import type { CertificateAccessRow, CertificateDownloadSummary } from '../../lib/certificateAccessStore';

const formatAccessDate = (iso: string | null): string => (iso ? new Date(iso).toLocaleString() : '—');

type AuditSortField = 'name' | 'code' | 'status' | 'percentage';
type AuditSortDirection = 'asc' | 'desc';
const AUDIT_STATUS_ORDER: Record<AuditResult['status'], number> = { passed: 0, failed: 1, not_audited: 2 };

const compareAuditResults = (field: AuditSortField, direction: AuditSortDirection) => (a: AuditResult, b: AuditResult): number => {
    let result = 0;
    if (field === 'name') result = a.name.localeCompare(b.name);
    else if (field === 'code') result = a.code.localeCompare(b.code);
    else if (field === 'status') result = AUDIT_STATUS_ORDER[a.status] - AUDIT_STATUS_ORDER[b.status];
    else result = (a.percentage ?? -1) - (b.percentage ?? -1);
    return direction === 'asc' ? result : -result;
};

export interface AuditResultsViewProps {
    auditResults: AuditResult[];
    departments: Department[];
    items: AuditItem[];
    catList: AuditCategory[];
    isSupabaseLoading: boolean;
    selectedAuditResultId: string | null;
    setSelectedAuditResultId: (id: string | null) => void;
    auditResultsSearch: string;
    setAuditResultsSearch: (value: string) => void;
    collapsedAuditDepartments: Record<string, boolean>;
    setCollapsedAuditDepartments: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
    progressDataLoaded: boolean;
    progressDataLoading: boolean;
    progressDataError: string | null;
    fetchProgressSubmissions: (forceFull?: boolean) => Promise<void> | void;
    handleDownloadCertificate: (result: AuditResult) => Promise<void> | void;
    // Hotel download access: granted hotels (by hotel id) and the actions that change it
    certificateAccess: Map<string, CertificateAccessRow>;
    // Granted hotels whose frozen certificate no longer matches current results
    staleCertificateIds: Set<string>;
    // Hotel certificate downloads by hotel id (first, last, count, who)
    certificateDownloads: Map<string, CertificateDownloadSummary>;
    isCertificateAccessBusy: boolean;
    onGrantCertificateAccess: (hotelIds: string[]) => Promise<void> | void;
    onRecalculateCertificateAccess: (hotelIds: string[]) => Promise<void> | void;
    onRevokeCertificateAccess: (hotelIds: string[]) => Promise<void> | void;
    handleExportAuditResults: (departmentNames: string[]) => Promise<void> | void;
    isExportingAuditResults: boolean;
    onBackToReport: () => void;
}

export const AuditResultsView: React.FC<AuditResultsViewProps> = (props) => {
    const {
        auditResults, departments, items, catList, isSupabaseLoading,
        selectedAuditResultId, setSelectedAuditResultId, auditResultsSearch, setAuditResultsSearch,
        collapsedAuditDepartments, setCollapsedAuditDepartments,
        progressDataLoaded, progressDataLoading, progressDataError, fetchProgressSubmissions,
        handleDownloadCertificate, handleExportAuditResults, isExportingAuditResults, onBackToReport,
        certificateAccess, staleCertificateIds, certificateDownloads, isCertificateAccessBusy, onGrantCertificateAccess, onRecalculateCertificateAccess, onRevokeCertificateAccess
    } = props;
    const EXPORT_DEPARTMENTS = ['Branding & Marketing', 'Digital Marketing', 'Online Reputation', 'CRM & Loyalty'];
    const [isExportDialogOpen, setIsExportDialogOpen] = React.useState(false);
    const [exportDepartments, setExportDepartments] = React.useState<string[]>(EXPORT_DEPARTMENTS);

    const [sortField, setSortField] = React.useState<AuditSortField>('name');
    const [sortDirection, setSortDirection] = React.useState<AuditSortDirection>('asc');
    const [page, setPage] = React.useState(1);
    const [pageSize, setPageSize] = React.useState(10);

    const accessBadge = (hotelId: string) => {
        const row = certificateAccess.get(hotelId);
        if (!row?.granted) return null;
        const recalculated = row.recalculated_at ? ` · recalculated ${formatAccessDate(row.recalculated_at)}` : '';
        const stale = staleCertificateIds.has(hotelId);
        if (stale) {
            return (
                <span
                    title={`Out of date: current results differ from the certificate frozen ${formatAccessDate(row.granted_at)}. Recalculate to update it.${recalculated}`}
                    className="inline-flex text-amber-600"
                >
                    <AlertCircle size={16} aria-label="Out of date" />
                </span>
            );
        }
        return (
            <span
                title={`Download access on · granted ${formatAccessDate(row.granted_at)} · scoring: ${row.scoring_version ?? '—'}${recalculated}`}
                className="inline-flex text-emerald-600"
            >
                <FileCheck size={16} aria-label="Download access on" />
            </span>
        );
    };

    const toggleSort = (field: AuditSortField) => {
        if (field === sortField) {
            setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
        } else {
            setSortField(field);
            setSortDirection('asc');
        }
        setPage(1);
    };

    // Department columns in the list: each shows the department's score and its bonus
    const DEPARTMENT_COLUMNS = [
        { name: 'Branding & Marketing', label: 'Branding Marketing (%)' },
        { name: 'Digital Marketing', label: 'Digital Marketing (%)' },
        { name: 'Online Reputation', label: 'Online Reputation (%)' },
        { name: 'CRM & Loyalty', label: 'CRM & Loyalty (%)' },
    ];
    const HEAD_CLASS = 'px-3 py-2 text-[11px] font-semibold text-slate-500 text-left';
    const departmentScore = (r: AuditResult, departmentName: string): number | null => {
        const department = props.departments.find(d => d.name === departmentName);
        if (!department) return null;
        const rows = r.categories.filter(c => !c.isBonus && c.departmentId === String(department.id));
        const earned = rows.reduce((sum, c) => sum + c.earned, 0);
        const max = rows.reduce((sum, c) => sum + c.max, 0);
        return max > 0 ? Math.round((earned / max) * 100) : null;
    };
    const departmentBonus = (r: AuditResult, departmentName: string): number =>
        r.bonusRows.find(row => row.label === departmentName)?.points ?? 0;

    const renderSortHeader = (field: AuditSortField, label: string, alignRight: boolean, rowSpan?: number) => (
        <th rowSpan={rowSpan} className={`px-2 py-2 ${alignRight ? 'text-right' : ''}`}>
            <button
                type="button"
                onClick={() => toggleSort(field)}
                className={`inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800 ${alignRight ? 'justify-end w-full' : ''}`}
            >
                <span>{label}</span>
                {sortField === field
                    ? (sortDirection === 'asc' ? <ChevronUp size={12} /> : <ChevronDown size={12} />)
                    : <ArrowUpDown size={11} className="opacity-40" />}
            </button>
        </th>
    );

    return (
                    (() => {
                        const statusBadge = (status: 'passed' | 'failed' | 'not_audited') => {
                            if (status === 'passed') {
                                return <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold">Passed</span>;
                            }
                            if (status === 'failed') {
                                return <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold">Failed</span>;
                            }
                            return <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-slate-50 text-slate-600 border border-slate-200 text-[11px] font-bold">Not audited</span>;
                        };

                        const selectedResult = selectedAuditResultId ? auditResults.find(r => r.hotelId === selectedAuditResultId) : undefined;

                        if (selectedResult) {
                            return (
                                <div className="space-y-6 animate-fadeIn motion-reduce:animate-none">
                                    <div>
                                        <button
                                            onClick={() => setSelectedAuditResultId(null)}
                                            className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 bg-indigo-50/50 hover:bg-indigo-100/60 px-3.5 py-1.5 rounded-full border border-indigo-100/50 mb-3 hover:shadow-sm active:scale-95 transition-[background-color,border-color,color,transform,opacity] outline-none"
                                        >
                                            <ArrowLeft size={12} /> Back to Audit Results
                                        </button>
                                        <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">{selectedResult.name}</h2>
                                        <p className="text-xs text-slate-500 mt-1">{selectedResult.code ? `${selectedResult.code} · ` : ''}Percentage for each audit category</p>
                                    </div>

                                    <div className="bg-white p-6 rounded-[20px] border border-slate-150/80 shadow-sm flex flex-wrap items-center justify-between gap-4">
                                        <div>
                                            <p className="text-[11px] font-semibold text-slate-400">Overall result</p>
                                            <div className="mt-2 flex items-center gap-3">
                                                {statusBadge(selectedResult.status)}
                                                <span className="text-2xl font-black text-slate-900">{selectedResult.percentage !== null ? `${selectedResult.percentage}%` : '—'}</span>
                                                {selectedResult.bonusTotal > 0 && (
                                                    <span className="text-xs font-bold text-emerald-700">
                                                        incl. +{selectedResult.bonusTotal}% bonus ({selectedResult.reducedScheme ? `${selectedResult.normalisedPercentage}% normalised` : `${selectedResult.basePercentage}% audit`})
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-4">
                                            {selectedResult.deductionTotal > 0 && (
                                            <span
                                                className="text-xs font-bold text-rose-700"
                                                title={selectedResult.deductions.map(d => `-${d.percentage}%: ${d.reason}`).join('\n')}
                                            >
                                                -{selectedResult.deductionTotal}% deduction
                                            </span>
                                        )}
                                        <p className="text-xs text-slate-500">Pass mark: {selectedResult.passMark}%{selectedResult.reducedScheme ? ' on the normalised score, before bonus' : ''}</p>
                                            <button
                                                onClick={() => handleDownloadCertificate(selectedResult)}
                                                disabled={selectedResult.status === 'not_audited'}
                                                title={selectedResult.status === 'not_audited' ? 'Available once the hotel has audited items' : 'Download the brand excellence certificate'}
                                                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100/80 px-3.5 py-2 rounded-xl border border-indigo-200/60 active:scale-95 transition-[background-color,border-color,color,transform,opacity] disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
                                            >
                                                <FileText size={11} />
                                                <span>Download Certificate</span>
                                            </button>
                                        </div>
                                    </div>

                                    {(() => {
                                        const access = certificateAccess.get(selectedResult.hotelId);
                                        const granted = !!access?.granted;
                                        const busy = isCertificateAccessBusy;
                                        return (
                                            <div className="bg-white p-5 rounded-[20px] border border-slate-150/80 shadow-sm flex flex-wrap items-center justify-between gap-4">
                                                <div>
                                                    <p className="text-[11px] font-semibold text-slate-400">Hotel download access</p>
                                                    <p className="mt-1 text-sm font-bold text-slate-700">
                                                        {granted
                                                            ? `Granted ${formatAccessDate(access?.granted_at ?? null)}. The certificate is frozen with scoring "${access?.scoring_version ?? '—'}".${access?.recalculated_at ? ` Recalculated ${formatAccessDate(access.recalculated_at)}.` : ''}`
                                                            : 'Not granted. The hotel cannot see a certificate yet.'}
                                                        {granted && staleCertificateIds.has(selectedResult.hotelId) && (
                                                            <span className="block mt-1 text-amber-700">Out of date: current results differ from the frozen certificate. Recalculate to update it.</span>
                                                        )}
                                                    </p>
                                                </div>
                                                <div className="flex flex-wrap items-center gap-2">
                                                    {granted ? (
                                                        <>
                                                            <button
                                                                onClick={() => onRecalculateCertificateAccess([selectedResult.hotelId])}
                                                                disabled={busy}
                                                                title="Recalculate the frozen certificate from current data"
                                                                className="text-[11px] font-semibold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100/80 px-3.5 py-2 rounded-xl border border-indigo-200/60 active:scale-95 transition-[background-color,border-color,color,transform,opacity] disabled:opacity-40 disabled:cursor-not-allowed"
                                                            >
                                                                Recalculate
                                                            </button>
                                                            <button
                                                                onClick={() => onRevokeCertificateAccess([selectedResult.hotelId])}
                                                                disabled={busy}
                                                                className="text-[11px] font-semibold text-rose-700 hover:text-rose-900 bg-white hover:bg-rose-50 px-3.5 py-2 rounded-xl border border-rose-200/60 active:scale-95 transition-[background-color,border-color,color,transform,opacity] disabled:opacity-40 disabled:cursor-not-allowed"
                                                            >
                                                                Remove access
                                                            </button>
                                                        </>
                                                    ) : (
                                                        <button
                                                            onClick={() => onGrantCertificateAccess([selectedResult.hotelId])}
                                                            disabled={busy || selectedResult.status === 'not_audited'}
                                                            title={selectedResult.status === 'not_audited' ? 'Available once the hotel has audited items' : 'Freeze the official certificate and allow the hotel to download it'}
                                                            className="text-[11px] font-semibold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100/80 px-3.5 py-2 rounded-xl border border-indigo-200/60 active:scale-95 transition-[background-color,border-color,color,transform,opacity] disabled:opacity-40 disabled:cursor-not-allowed"
                                                        >
                                                            Allow download
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })()}

                                    {(() => {
                                        const history = certificateDownloads.get(selectedResult.hotelId);
                                        return (
                                            <div className="bg-white p-5 rounded-[20px] border border-slate-150/80 shadow-sm">
                                                <p className="text-[11px] font-semibold text-slate-400">Download history</p>
                                                {!history ? (
                                                    <p className="mt-2 text-sm font-bold text-slate-500">No downloads yet.</p>
                                                ) : (
                                                    <>
                                                        <p className="mt-2 text-sm font-bold text-slate-700">
                                                            {history.count} download{history.count === 1 ? '' : 's'}</p>
                                                        <p className="text-xs font-semibold text-slate-500">First: {formatAccessDate(history.first?.downloaded_at ?? null)}</p>
                                                        <p className="text-xs font-semibold text-slate-500">Last: {formatAccessDate(history.last?.downloaded_at ?? null)}
                                                        </p>
                                                        <ul className="mt-3 divide-y divide-slate-100">
                                                            {history.entries.slice(0, 50).map(entry => (
                                                                <li key={entry.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                                                                    <span className="font-bold text-slate-800">{entry.user_name || 'Unknown user'}</span>
                                                                    <span className="text-slate-500">{entry.kind === 'scoresheet' ? 'Scoresheet' : 'Certificate'}</span>
                                                                    <span className="font-semibold text-slate-500 tabular-nums">{formatAccessDate(entry.downloaded_at)}</span>
                                                                </li>
                                                            ))}
                                                        </ul>
                                                        {history.entries.length > 50 && (
                                                            <p className="mt-2 text-xs text-slate-400">Showing the latest 50 of {history.entries.length}.</p>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        );
                                    })()}

                                    {selectedResult.categories.length === 0 ? (
                                        <div className="bg-white p-6 rounded-[20px] border border-slate-150/80 shadow-sm">
                                            <p className="text-sm text-slate-500">No scored items yet for this hotel.</p>
                                        </div>
                                    ) : (() => {
                                        // Group categories by department, keeping the department name from the admin's department list
                                        const groupMap = new Map<string, { key: string; name: string; categories: typeof selectedResult.categories }>();
                                        selectedResult.categories.forEach(cat => {
                                            const key = cat.departmentId || 'unassigned';
                                            const existing = groupMap.get(key);
                                            if (existing) {
                                                existing.categories.push(cat);
                                            } else {
                                                groupMap.set(key, {
                                                    key,
                                                    name: departments.find(d => String(d.id) === cat.departmentId)?.name || 'Unassigned',
                                                    categories: [cat]
                                                });
                                            }
                                        });
                                        const groups = Array.from(groupMap.values()).sort((a, b) => a.name.localeCompare(b.name));
                                        const groupKeys = groups.map(g => `${selectedResult.hotelId}|${g.key}`);
                                        const setAllGroups = (collapsed: boolean) => setCollapsedAuditDepartments(prev => {
                                            const next = { ...prev };
                                            groupKeys.forEach(k => { next[k] = collapsed; });
                                            return next;
                                        });

                                        return (
                                            <div className="space-y-4">
                                                <div className="flex items-center justify-end gap-2">
                                                    <button
                                                        onClick={() => setAllGroups(false)}
                                                        className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 bg-indigo-50/60 hover:bg-indigo-100/70 px-3 py-1.5 rounded-lg border border-indigo-100/60 transition-[background-color,border-color,color,transform,opacity] active:scale-95"
                                                    >
                                                        Expand all
                                                    </button>
                                                    <button
                                                        onClick={() => setAllGroups(true)}
                                                        className="text-[11px] font-semibold text-slate-600 hover:text-slate-800 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200/60 transition-[background-color,border-color,color,transform,opacity] active:scale-95"
                                                    >
                                                        Collapse all
                                                    </button>
                                                </div>

                                                {groups.map(group => {
                                                    const groupKey = `${selectedResult.hotelId}|${group.key}`;
                                                    // Departments start collapsed; only an explicit expand opens one
                                                    const isOpen = collapsedAuditDepartments[groupKey] === false;
                                                    const scoredCategories = group.categories.filter(c => !c.isBonus);
                                                    const deptEarned = scoredCategories.reduce((sum, c) => sum + c.earned, 0);
                                                    const deptMax = scoredCategories.reduce((sum, c) => sum + c.max, 0);
                                                    const deptPercentage = deptMax > 0 ? Math.round((deptEarned / deptMax) * 100) : null;

                                                    return (
                                                        <div key={groupKey} className="bg-white rounded-[20px] border border-slate-150/80 shadow-sm overflow-hidden">
                                                            <button
                                                                onClick={() => setCollapsedAuditDepartments(prev => ({ ...prev, [groupKey]: isOpen }))}
                                                                className="w-full flex items-center justify-between gap-4 px-6 py-4 bg-slate-50/80 hover:bg-slate-100/80 transition-colors text-left"
                                                                aria-expanded={isOpen}
                                                            >
                                                                <span className="flex items-center gap-2.5">
                                                                    <ChevronDown size={16} className={`text-slate-500 transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`} />
                                                                    <span className="text-sm font-bold text-slate-800">{group.name}</span>
                                                                    <span className="text-[10px] font-bold text-slate-400">
                                                                        {group.categories.length} {group.categories.length === 1 ? 'category' : 'categories'}
                                                                    </span>
                                                                </span>
                                                                <span className="text-xs font-black text-slate-700">
                                                                    {deptPercentage !== null ? `${deptPercentage}%` : 'Bonus'}
                                                                </span>
                                                            </button>

                                                            {isOpen && (
                                                                <div className="p-6 space-y-5">
                                                                    {group.categories.map(cat => (
                                                                        <div key={cat.id} className="space-y-1.5">
                                                                            <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                                                                                <span>{cat.name}</span>
                                                                                <span>
                                                                                    {cat.isBonus ? (
                                                                                        <span className={cat.bonusStatus === 'passed' ? 'text-emerald-700' : 'text-rose-700'}>
                                                                                            {cat.bonusStatus === 'passed' ? 'Passed' : 'Failed'} <span className="text-slate-400 font-semibold">(bonus +{cat.bonusPoints}%)</span>
                                                                                        </span>
                                                                                    ) : (
                                                                                        <>{cat.percentage}% <span className="text-slate-400 font-semibold">({cat.earned}/{cat.max} pts)</span></>
                                                                                    )}
                                                                                </span>
                                                                            </div>
                                                                            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                                                                                <div
                                                                                    className={`h-full rounded-full transition-[background-color,border-color,color,transform,opacity] duration-500 ${(cat.isBonus ? cat.bonusStatus === 'passed' : cat.percentage >= AUDIT_PASS_THRESHOLD) ? 'bg-emerald-500' : 'bg-rose-500'}`}
                                                                                    style={{ width: `${cat.isBonus ? 100 : cat.percentage}%` }}
                                                                                />
                                                                            </div>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            )}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        );
                                    })()}
                                </div>
                            );
                        }

                        // Until the submissions and the checklist (categories and items) are loaded, results would show every hotel as Not Audited
                        const referenceDataReady = items.length > 0 && catList.length > 0;
                        if (!progressDataLoaded || (!referenceDataReady && isSupabaseLoading)) {
                            const failed = !!progressDataError && !progressDataLoaded;
                            return (
                                <div className="space-y-6 animate-fadeIn motion-reduce:animate-none">
                                    <div>
                                        <button
                                            onClick={() => { onBackToReport(); }}
                                            className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 bg-indigo-50/50 hover:bg-indigo-100/60 px-3.5 py-1.5 rounded-full border border-indigo-100/50 mb-3 hover:shadow-sm active:scale-95 transition-[background-color,border-color,color,transform,opacity] outline-none"
                                        >
                                            <ArrowLeft size={12} /> Back to Audit Report & Inspection
                                        </button>
                                        <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">Audit Results</h2>
                                    </div>
                                    <div className="bg-white p-10 rounded-[20px] border border-slate-150/80 shadow-sm flex flex-col items-center justify-center text-center gap-3">
                                        {failed ? (
                                            <>
                                                <AlertCircle size={32} className="text-rose-500" />
                                                <p className="text-sm font-bold text-slate-800">Audit data could not be loaded</p>
                                                <p className="text-xs text-slate-500 max-w-md">{progressDataError}</p>
                                                <button
                                                    onClick={() => fetchProgressSubmissions(true)}
                                                    className="mt-2 inline-flex items-center gap-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-4 py-2 rounded-full shadow-sm active:scale-95 transition-[background-color,border-color,color,transform,opacity]"
                                                >
                                                    <RefreshCw size={12} /> Try again
                                                </button>
                                            </>
                                        ) : (
                                            <>
                                                <Loader2 size={32} className="text-indigo-600 animate-spin" />
                                                <p className="text-sm font-bold text-slate-800">Loading audit data from the database…</p>
                                                <p className="text-xs text-slate-500">Results appear once the submissions and the checklist have loaded.</p>
                                            </>
                                        )}
                                    </div>
                                </div>
                            );
                        }

                        const query = auditResultsSearch.trim().toLowerCase();
                        // Hotels with Not audited status are not listed
                        const filtered = auditResults.filter(r =>
                            r.status !== 'not_audited' && (!query || r.name.toLowerCase().includes(query) || r.code.toLowerCase().includes(query))
                        );
                        const sorted = [...filtered].sort(compareAuditResults(sortField, sortDirection));
                        const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
                        const currentPage = Math.min(page, totalPages);
                        const rows = sorted.slice((currentPage - 1) * pageSize, currentPage * pageSize);
                        const counts: Record<'passed' | 'failed' | 'not_audited', number> = { passed: 0, failed: 0, not_audited: 0 };
                        auditResults.forEach(r => { counts[r.status] += 1; });

                        // Download access is saved per hotel: the checkbox grants or removes it straight away.
                        // Header and bulk actions cover the audited hotels in the current search (all pages).
                        const auditedSorted = sorted.filter(r => r.status !== 'not_audited');
                        const grantedInView = auditedSorted.filter(r => certificateAccess.get(r.hotelId)?.granted).map(r => r.hotelId);
                        const notGrantedInView = auditedSorted.filter(r => !certificateAccess.get(r.hotelId)?.granted).map(r => r.hotelId);
                        const allAuditedGranted = auditedSorted.length > 0 && notGrantedInView.length === 0;
                        const toggleCertRow = (hotelId: string) => {
                            if (certificateAccess.get(hotelId)?.granted) onRevokeCertificateAccess([hotelId]);
                            else onGrantCertificateAccess([hotelId]);
                        };
                        const staleInView = grantedInView.filter(id => staleCertificateIds.has(id));
                        const toggleCertAll = () => {
                            if (allAuditedGranted) {
                                if (grantedInView.length > 0) onRevokeCertificateAccess(grantedInView);
                            } else if (notGrantedInView.length > 0) {
                                onGrantCertificateAccess(notGrantedInView);
                            }
                        };

                        return (
                            <div className="space-y-6 animate-fadeIn motion-reduce:animate-none">
                                <div>
                                    <button
                                        onClick={() => { onBackToReport(); }}
                                        className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 bg-indigo-50/50 hover:bg-indigo-100/60 px-3.5 py-1.5 rounded-full border border-indigo-100/50 mb-3 hover:shadow-sm active:scale-95 transition-[background-color,border-color,color,transform,opacity] outline-none"
                                    >
                                        <ArrowLeft size={12} /> Back to Audit Report & Inspection
                                    </button>
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">Audit Results</h2>
                                        <button
                                            type="button"
                                            onClick={() => { setIsExportDialogOpen(true); }}
                                            disabled={isExportingAuditResults || progressDataLoading}
                                            title="Download the results and audit records of the departments you choose, one tab per department"
                                            className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100/70 px-3.5 py-1.5 rounded-full border border-emerald-100 active:scale-95 transition-colors disabled:opacity-50 disabled:cursor-not-allowed outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
                                        >
                                            <Download size={12} /> {isExportingAuditResults ? 'Exporting…' : 'Export to Excel'}
                                        </button>
                                        {isExportDialogOpen && (
                                            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-labelledby="export-dialog-title">
                                                <div className="bg-white rounded-[20px] shadow-xl p-6 max-w-sm w-full">
                                                    <h3 id="export-dialog-title" className="text-lg font-bold text-slate-900">Export to Excel</h3>
                                                    <p className="text-xs text-slate-500 mt-1 mb-4">Choose the departments to include. Each one becomes a tab in the file.</p>
                                                    <div className="space-y-2">
                                                        {EXPORT_DEPARTMENTS.map(name => (
                                                            <label key={name} className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={exportDepartments.includes(name)}
                                                                    onChange={() => setExportDepartments(prev => prev.includes(name) ? prev.filter(n => n !== name) : [...prev, name])}
                                                                    className="w-4 h-4 accent-emerald-600"
                                                                />
                                                                <span className="text-sm font-bold text-slate-700">{name}</span>
                                                            </label>
                                                        ))}
                                                    </div>
                                                    <div className="flex justify-end gap-2 mt-6">
                                                        <button
                                                            type="button"
                                                            onClick={() => setIsExportDialogOpen(false)}
                                                            className="text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 px-4 py-2 rounded-full"
                                                        >
                                                            Cancel
                                                        </button>
                                                        <button
                                                            type="button"
                                                            disabled={exportDepartments.length === 0 || isExportingAuditResults}
                                                            onClick={async () => {
                                                                await handleExportAuditResults(exportDepartments);
                                                                setIsExportDialogOpen(false);
                                                            }}
                                                            className="inline-flex items-center gap-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 px-4 py-2 rounded-full disabled:opacity-50 disabled:cursor-not-allowed"
                                                        >
                                                            <Download size={12} /> {isExportingAuditResults ? 'Exporting…' : 'Export'}
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                    <p className="text-xs text-slate-500 mt-1">
                                        A hotel passes at {AUDIT_PASS_THRESHOLD}% or more across its audited items. Click a hotel to see the percentage for each category.
                                        {progressDataLoading && (
                                            <span className="ml-2 inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600">
                                                <Loader2 size={10} className="animate-spin" /> Syncing…
                                            </span>
                                        )}
                                    </p>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                                    <div className="bg-white p-5 rounded-[20px] border border-emerald-200/70 shadow-sm">
                                        <p className="text-[11px] font-semibold text-emerald-600">Passed</p>
                                        <p className="text-3xl font-black text-slate-900 mt-1">{counts.passed}</p>
                                    </div>
                                    <div className="bg-white p-5 rounded-[20px] border border-rose-200/70 shadow-sm">
                                        <p className="text-[11px] font-semibold text-rose-600">Failed</p>
                                        <p className="text-3xl font-black text-slate-900 mt-1">{counts.failed}</p>
                                    </div>
                                    <div className="bg-white p-5 rounded-[20px] border border-slate-200/70 shadow-sm">
                                        <p className="text-[11px] font-semibold text-slate-500">Not Audited</p>
                                        <p className="text-3xl font-black text-slate-900 mt-1">{counts.not_audited}</p>
                                    </div>
                                </div>

                                <div className="bg-white p-4 rounded-2xl border border-slate-150/80 shadow-sm flex items-center gap-3">
                                    <Search className="text-slate-400 shrink-0" size={18} />
                                    <input
                                        type="text"
                                        value={auditResultsSearch}
                                        onChange={(e) => { setAuditResultsSearch(e.target.value); setPage(1); }}
                                        placeholder="Search hotels by name or code..."
                                        className="w-full bg-transparent outline-none text-sm font-medium text-slate-700 placeholder:text-slate-400"
                                    />
                                </div>

                                <div className="bg-white rounded-[20px] border border-slate-150/80 shadow-sm overflow-x-auto">
                                    <div className="flex flex-wrap items-center gap-3 px-6 py-3 border-b border-slate-100 bg-slate-50/50">
                                        <span className="text-[10px] font-bold text-slate-600">Download access: {grantedInView.length} of {auditedSorted.length} audited hotels in view</span>
                                        <button
                                            onClick={toggleCertAll}
                                            disabled={auditedSorted.length === 0 || isCertificateAccessBusy}
                                            title={allAuditedGranted ? 'Remove download access for every audited hotel in view' : 'Allow download for every audited hotel in view. Each certificate is frozen at this moment.'}
                                            className="text-[11px] font-semibold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100/80 px-2.5 py-1.5 rounded-lg border border-indigo-200/60 active:scale-95 transition-[background-color,border-color,color,transform,opacity] disabled:opacity-40 disabled:cursor-not-allowed"
                                        >
                                            {allAuditedGranted ? 'Remove all in view' : `Allow all in view (${notGrantedInView.length})`}
                                        </button>
                                        <button
                                            onClick={() => onRecalculateCertificateAccess(grantedInView)}
                                            disabled={isCertificateAccessBusy || grantedInView.length === 0}
                                            title="Recalculate the frozen certificates of granted hotels in view from current data"
                                            className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-100 px-2.5 py-1.5 rounded-lg border border-slate-200 active:scale-95 transition-[background-color,border-color,color,transform,opacity] disabled:opacity-40 disabled:cursor-not-allowed"
                                        >
                                            Recalculate granted ({grantedInView.length})
                                        </button>
                                        <button
                                            onClick={() => onRecalculateCertificateAccess(staleInView)}
                                            disabled={isCertificateAccessBusy || staleInView.length === 0}
                                            title="Recalculate only the granted certificates that no longer match current results"
                                            className="text-[11px] font-semibold text-amber-700 hover:text-amber-900 bg-amber-50 hover:bg-amber-100/80 px-2.5 py-1.5 rounded-lg border border-amber-200/60 active:scale-95 transition-[background-color,border-color,color,transform,opacity] disabled:opacity-40 disabled:cursor-not-allowed"
                                        >
                                            Recalculate out of date ({staleInView.length})
                                        </button>
                                        {isCertificateAccessBusy && <Loader2 size={14} className="animate-spin text-slate-400" />}
                                    </div>
                                    <table className="w-full table-fixed text-left">
                                        <colgroup>
                                            <col style={{ width: "2.5%" }} />
                                            <col style={{ width: "12%" }} />
                                            <col style={{ width: "5%" }} />
                                            <col style={{ width: "5.5%" }} />
                                            <col style={{ width: "5.5%" }} />
                                            <col style={{ width: "6.5%" }} />
                                            <col style={{ width: "3.5%" }} />
                                            <col style={{ width: "4.2%" }} />
                                            <col style={{ width: "3%" }} />
                                            <col style={{ width: "4.2%" }} />
                                            <col style={{ width: "3%" }} />
                                            <col style={{ width: "4.2%" }} />
                                            <col style={{ width: "3%" }} />
                                            <col style={{ width: "4.2%" }} />
                                            <col style={{ width: "3%" }} />
                                            <col style={{ width: "6%" }} />
                                            <col style={{ width: "5.5%" }} />
                                            <col style={{ width: "8%" }} />
                                            <col style={{ width: "11.2%" }} />
                                        </colgroup>
                                        <thead className="bg-slate-50/80 border-b border-slate-100">
                                            <tr>
                                                <th rowSpan={2} className="px-3 py-3 w-8">
                                                    <input
                                                        type="checkbox"
                                                        checked={allAuditedGranted}
                                                        onChange={toggleCertAll}
                                                        disabled={auditedSorted.length === 0 || isCertificateAccessBusy}
                                                        aria-label="Allow download for all audited hotels in view"
                                                        className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-30"
                                                    />
                                                </th>
                                                {renderSortHeader('name', 'Hotel', false, 2)}
                                                {renderSortHeader('code', 'Code', false, 2)}
                                                <th rowSpan={2} className={HEAD_CLASS}>Region</th>
                                                <th rowSpan={2} className={HEAD_CLASS}>Country</th>
                                                <th rowSpan={2} className={HEAD_CLASS}>Brand</th>
                                                <th rowSpan={2} className={`${HEAD_CLASS} text-center`}>Star Rating</th>
                                                {DEPARTMENT_COLUMNS.map(d => (
                                                    <th key={d.name} colSpan={2} className={`${HEAD_CLASS} text-center border-l border-slate-100`}>{d.label}</th>
                                                ))}
                                                {renderSortHeader('status', 'Status', false, 2)}
                                                {renderSortHeader('percentage', 'Final Score', true, 2)}
                                                <th rowSpan={2} className={HEAD_CLASS}>Last download</th>
                                                <th rowSpan={2} className={`${HEAD_CLASS} text-right`}><span className="sr-only">Certificate</span></th>
                                            </tr>
                                            <tr>
                                                {DEPARTMENT_COLUMNS.map(d => (
                                                    <React.Fragment key={d.name}>
                                                        <th className="px-1.5 py-2 text-[11px] font-semibold text-slate-400 text-center border-l border-slate-100">Score</th>
                                                        <th className="px-1.5 py-2 text-[11px] font-semibold text-slate-400 text-center">Bonus</th>
                                                    </React.Fragment>
                                                ))}
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {rows.length === 0 ? (
                                                <tr>
                                                    <td colSpan={19}className="px-1.5 py-10 text-center text-sm text-slate-400">No hotels match your search.</td>
                                                </tr>
                                            ) : (
                                                rows.map(r => (
                                                    <tr
                                                        key={r.hotelId}
                                                        onClick={() => setSelectedAuditResultId(r.hotelId)}
                                                        className="cursor-pointer hover:bg-slate-50/80 transition-colors"
                                                    >
                                                        <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                                                            <input
                                                                type="checkbox"
                                                                checked={!!certificateAccess.get(r.hotelId)?.granted}
                                                                onChange={() => toggleCertRow(r.hotelId)}
                                                                disabled={r.status === 'not_audited' || isCertificateAccessBusy}
                                                                aria-label={`Download access for ${r.name}`}
                                                                className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-30"
                                                            />
                                                        </td>
                                                        <td className="px-1.5 py-2.5 text-xs font-bold text-slate-800">{r.name}</td>
                                                        <td className="px-1.5 py-2.5 text-xs font-mono font-bold text-slate-500">{r.code}</td>
                                                        <td className="px-1.5 py-2.5 text-xs font-bold text-slate-600">{r.region || '—'}</td>
                                                        <td className="px-1.5 py-2.5 text-xs font-bold text-slate-600">{r.country || '—'}</td>
                                                        <td className="px-1.5 py-2.5 text-xs font-bold text-slate-600">{r.brand || '—'}</td>
                                                        <td className="px-1.5 py-2.5 text-xs font-bold text-slate-600 text-center tabular-nums">{r.stars ?? '—'}</td>
                                                        {DEPARTMENT_COLUMNS.map(d => {
                                                            const score = departmentScore(r, d.name);
                                                            const bonus = departmentBonus(r, d.name);
                                                            return (
                                                                <React.Fragment key={d.name}>
                                                                    <td className="px-1.5 py-2.5 text-xs font-black text-slate-900 text-center tabular-nums border-l border-slate-100">{r.reducedExcludedDepartment === d.name ? 'N/A' : score !== null ? `${score}%` : '—'}</td>
                                                                    <td className={`px-1.5 py-2.5 text-xs font-bold text-center tabular-nums ${bonus > 0 ? 'text-emerald-700' : 'text-slate-400'}`}>+{bonus}%</td>
                                                                </React.Fragment>
                                                            );
                                                        })}
                                                        <td className="px-1.5 py-2.5">{statusBadge(r.status)}</td>
                                                        <td className="px-1.5 py-2.5 text-xs font-black text-slate-900 text-right tabular-nums">{r.percentage !== null ? `${r.percentage}%` : '—'}</td>
                                                        <td className="px-1.5 py-2.5 text-xs font-bold text-slate-600 whitespace-nowrap">
                                                            {certificateDownloads.get(r.hotelId) ? (
                                                                <div title={`${certificateDownloads.get(r.hotelId)!.count} download(s), first ${formatAccessDate(certificateDownloads.get(r.hotelId)!.first?.downloaded_at ?? null)}`}>
                                                                    <div className="tabular-nums">{formatAccessDate(certificateDownloads.get(r.hotelId)!.last?.downloaded_at ?? null)}</div>
                                                                    <div className="text-[10px] text-slate-400">{certificateDownloads.get(r.hotelId)!.count} total</div>
                                                                </div>
                                                            ) : <span className="text-slate-400">No downloads</span>}
                                                        </td>
                                                        <td className="px-1.5 py-2.5 text-right whitespace-nowrap">
                                                            <div className="inline-flex items-center gap-2">
                                                                {accessBadge(r.hotelId)}
                                                            <button
                                                                onClick={(e) => { e.stopPropagation(); handleDownloadCertificate(r); }}
                                                                disabled={r.status === 'not_audited'}
                                                                title={r.status === 'not_audited' ? 'Available once the hotel has audited items' : 'Download the brand excellence certificate'}
                                                                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100/80 px-1.5 py-2 rounded-xl border border-indigo-200/60 active:scale-95 transition-[background-color,border-color,color,transform,opacity] disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
                                                            >
                                                                <FileText size={11} />
                                                                <span className="sr-only">Certificate</span>
                                                            </button>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                ))
                                            )}
                                        </tbody>
                                    </table>
                                    <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 border-t border-slate-100 text-xs font-bold text-slate-500">
                                        <div className="flex items-center gap-2">
                                            <span>Rows per page</span>
                                            <select
                                                value={pageSize}
                                                onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                                                className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-700 outline-none"
                                            >
                                                {[10, 25, 50, 100].map(n => <option key={n} value={n}>{n}</option>)}
                                            </select>
                                            <span>
                                                {sorted.length === 0 ? 0 : (currentPage - 1) * pageSize + 1} to {Math.min(currentPage * pageSize, sorted.length)} of {sorted.length}
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-1">
                                            <button type="button" onClick={() => setPage(1)} disabled={currentPage === 1} className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"><ChevronsLeft size={14} /></button>
                                            <button type="button" onClick={() => setPage(currentPage - 1)} disabled={currentPage === 1} className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"><ChevronLeft size={14} /></button>
                                            <span className="px-2">Page {currentPage} of {totalPages}</span>
                                            <button type="button" onClick={() => setPage(currentPage + 1)} disabled={currentPage === totalPages} className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"><ChevronRight size={14} /></button>
                                            <button type="button" onClick={() => setPage(totalPages)} disabled={currentPage === totalPages} className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"><ChevronsRight size={14} /></button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        );
                    })()
    );
};
