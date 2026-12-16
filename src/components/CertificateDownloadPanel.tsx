import React, { useEffect, useState } from 'react';
import { Download, FileText, Loader2 } from 'lucide-react';
import { downloadHotelCertificate, type CertificateInput } from '../lib/certificate';
import { fetchOwnCertificates, recordCertificateDownload, type CertificateAccessRow } from '../lib/certificateAccessStore';
import { fetchMasterHotels } from '../lib/hotelsService';
import { apiCache } from '../lib/cache';

// Shown to a hotel only after an admin has granted download access. The certificate is the frozen data from the grant.
export const CertificateDownloadPanel: React.FC<{ userProfile?: any; onGrantedChange?: (granted: boolean) => void }> = ({ userProfile, onGrantedChange }) => {
    const [rows, setRows] = useState<CertificateAccessRow[]>([]);
    const [downloadingHotelId, setDownloadingHotelId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    // The hotel being viewed: the property picked on the dashboard (master hotel id). Without a pick, the profile's hotel list.
    // Profile hotel fields can hold comma-separated lists (for example "SBTS,SIIN,RISB"), so they are split.
    const storedHotelId = (typeof localStorage !== 'undefined' ? localStorage.getItem('selected_hotel_id') : null) || '';
    const splitList = (value: unknown): string[] => String(value || '').split(',').map(s => s.trim()).filter(Boolean);
    const candidates = storedHotelId
        ? splitList(storedHotelId)
        : [...splitList(userProfile?.hotel_id), ...splitList(userProfile?.hotel_code)];
    const candidateKey = candidates.join(',');

    useEffect(() => {
        let cancelled = false;
        const wanted = candidateKey ? candidateKey.split(',') : [];
        (async () => {
            // The admin grants with the master hotel id and code, so resolve the candidates to both
            const ids = new Set(wanted);
            const codes = new Set(wanted);
            try {
                const hotels = await apiCache.getOrFetch<any[]>('dashboard_hotels', async () => {
                    const rows = await fetchMasterHotels();
                    return rows.map(h => ({ id: h.id, name: h.name, location: h.location, code: h.code }));
                });
                const lower = wanted.map(v => v.toLowerCase());
                hotels
                    .filter(h => lower.includes(String(h.id).toLowerCase()) || lower.includes(String(h.code).toLowerCase()))
                    .forEach(h => { ids.add(String(h.id)); codes.add(String(h.code)); });
            } catch (err) {
                console.warn('Could not resolve hotel for certificate access:', err);
            }
            const found = wanted.length ? await fetchOwnCertificates([...ids], [...codes]) : [];
            const granted = found.filter(r => r.certificate_data);
            if (!cancelled) {
                setRows(granted);
                onGrantedChange?.(granted.length > 0);
            }
        })().catch(err => {
            console.warn('Could not load certificate access:', err);
            if (!cancelled) {
                setRows([]);
                onGrantedChange?.(false);
            }
        });
        return () => { cancelled = true; };
    }, [candidateKey]);

    if (rows.length === 0) return null;

    // Who downloaded: the signed-in user's name, as shown elsewhere in the app
    const downloaderName = userProfile
        ? (`${userProfile.first_name || ''} ${userProfile.last_name || ''}`.trim() || userProfile.display_name || userProfile.email || null)
        : null;

    const download = async (row: CertificateAccessRow) => {
        setDownloadingHotelId(row.hotel_id);
        setError(null);
        try {
            await downloadHotelCertificate(row.certificate_data as CertificateInput);
            // Recorded in the background after the file is built. Not awaited, so a logging failure never blocks the download.
            void recordCertificateDownload({
                hotelId: row.hotel_id,
                hotelCode: row.hotel_code,
                hotelName: row.hotel_name,
                userName: downloaderName,
                kind: (row.certificate_data as CertificateInput).status === 'failed' ? 'scoresheet' : 'certificate',
            });
        } catch (err) {
            console.error('Error creating certificate:', err);
            setError('Could not create the certificate. Please try again.');
        } finally {
            setDownloadingHotelId(null);
        }
    };

    return (
        <section className="mb-6 sm:mb-10 space-y-3">
            {rows.map(row => {
                const data = row.certificate_data as CertificateInput;
                const grantedOn = row.granted_at ? new Date(row.granted_at).toLocaleDateString() : null;
                const score = data.overallPercentage !== null && data.overallPercentage !== undefined ? `${data.overallPercentage}%` : '—';
                const isDownloading = downloadingHotelId === row.hotel_id;
                return (
                    <div key={row.hotel_id} className="bg-white p-5 sm:p-6 rounded-2xl sm:rounded-3xl border border-indigo-200/70 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="flex items-center gap-4 min-w-0">
                            <div className="p-2.5 bg-indigo-50 text-indigo-700 rounded-xl shrink-0">
                                <FileText size={22} />
                            </div>
                            <div className="min-w-0">
                                <h3 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight leading-tight">2026 Branding Audit Result</h3>
                                <p className="text-xs text-slate-500 mt-1">
                                    {rows.length > 1 ? `${row.hotel_name}` : ''}{rows.length > 1 && grantedOn ? ' | ' : ''}{grantedOn ? `Available since ${grantedOn}` : ''}
                                </p>
                            </div>
                        </div>
                        <div className="flex items-center justify-between sm:justify-end gap-6">
                            <div className="text-left sm:text-right">
                                <p className="text-[10px] font-black tracking-widest text-slate-400 uppercase">Final score</p>
                                <p className="text-2xl sm:text-3xl font-black text-slate-900 tabular-nums leading-none mt-1">{score}</p>
                                <p className={`text-xs font-extrabold mt-1.5 ${data.status === 'passed' ? 'text-emerald-600' : 'text-rose-600'}`}>{data.status === 'passed' ? 'Passed' : 'Not passed'}</p>
                            </div>
                            <button
                                onClick={() => download(row)}
                                disabled={isDownloading || data.status === 'not_audited'}
                                title={data.status === 'not_audited' ? 'Available once the hotel has audited items' : undefined}
                                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black uppercase tracking-widest active:scale-95 transition-all disabled:opacity-50 shrink-0"
                            >
                                {isDownloading ? <Loader2 className="animate-spin" size={14} /> : <Download size={14} />}
                                {data.status === 'failed' ? 'Download Scoresheet' : 'Download Certificate'}
                            </button>
                        </div>
                    </div>
                );
            })}
            {error && <p className="text-xs font-bold text-rose-600">{error}</p>}
        </section>
    );
};
