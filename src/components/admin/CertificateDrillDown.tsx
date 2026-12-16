import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { AltDepartmentSummary } from '../../lib/alternativeCalculation';

// Passed counts audit item results (a hotel passes an item when it scores above zero), drilled down department > category > item
export const passRatio = (passed: number, total: number) => (total === 0 ? '—' : `${passed} / ${total} (${Math.round((passed / total) * 100)}%)`);

export const CertificateDrillDown: React.FC<{ departments: AltDepartmentSummary[]; title?: string }> = ({ departments, title }) => {
    const [openDepartments, setOpenDepartments] = React.useState<Record<string, boolean>>({});
    const [openCategories, setOpenCategories] = React.useState<Record<string, boolean>>({});
    const ratio = passRatio;
    const pct = (v: number | null) => (v === null ? '—' : `${v.toFixed(2)}%`);
    return (

        <section className="bg-white p-6 sm:p-8 rounded-[28px] border border-slate-150/80 shadow-sm space-y-4">
            <div>
                <h3 className="text-lg font-bold text-slate-900 tracking-tight">{title ?? 'Passed by department, category and item'}</h3>
                <p className="text-xs text-slate-500 mt-1">
                    Passed counts audit item results: a hotel passes an item when it scores above zero. Click a department to see its categories, and a category to see its items.
                </p>
            </div>
            <ul className="divide-y divide-slate-100 border border-slate-100 rounded-2xl">
                {departments.map(d => {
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
    );
};
