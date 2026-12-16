import { supabase } from './supabase';
import type { CertificateInput } from './certificate';

// Hotel certificate access (audit_certificate_access). An admin grants access; the certificate data is frozen at that point.
// Admins can recalculate it. Hotels can read only their own granted row (see supabase-add-certificate-access.sql).
export interface CertificateAccessRow {
    hotel_id: string;
    hotel_code: string | null;
    hotel_name: string;
    granted: boolean;
    certificate_data: CertificateInput | null;
    scoring_version: string | null;
    granted_by: string | null;
    granted_at: string | null;
    recalculated_by: string | null;
    recalculated_at: string | null;
    updated_by: string | null;
    updated_at: string;
}

export interface CertificateGrant {
    hotelId: string;
    hotelCode: string;
    hotelName: string;
    data: CertificateInput;
    scoringVersion: string;
}

const CHUNK = 50;
const chunks = <T,>(list: T[], size: number): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
};

// JSONB does not keep key order, so certificate data is compared with sorted keys
const sortKeysDeep = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sortKeysDeep);
    if (value && typeof value === 'object') {
        const source = value as Record<string, unknown>;
        return Object.keys(source).sort().reduce<Record<string, unknown>>((out, key) => {
            out[key] = sortKeysDeep(source[key]);
            return out;
        }, {});
    }
    return value;
};

// A stable fingerprint of certificate data. Used to see whether a frozen copy still matches current results.
export const certificateFingerprint = (data: unknown): string => JSON.stringify(sortKeysDeep(data));

export const fetchCertificateAccess = async (): Promise<CertificateAccessRow[]> => {
    const { data, error } = await supabase.from('audit_certificate_access').select('*');
    if (error) throw error;
    return (data || []) as CertificateAccessRow[];
};

// Grants access and freezes the certificate data. Granting again replaces the frozen data.
export const grantCertificateAccess = async (grants: CertificateGrant[], by: string): Promise<void> => {
    const now = new Date().toISOString();
    for (const part of chunks(grants, CHUNK)) {
        const { error } = await supabase.from('audit_certificate_access').upsert(
            part.map(g => ({
                hotel_id: g.hotelId,
                hotel_code: g.hotelCode,
                hotel_name: g.hotelName,
                granted: true,
                certificate_data: g.data,
                scoring_version: g.scoringVersion,
                granted_by: by,
                granted_at: now,
                recalculated_by: null,
                recalculated_at: null,
                updated_by: by,
                updated_at: now,
            })),
            { onConflict: 'hotel_id' }
        );
        if (error) throw error;
    }
};

// Replaces the frozen data for hotels that already have access
export const recalculateCertificateAccess = async (grants: CertificateGrant[], by: string): Promise<void> => {
    const now = new Date().toISOString();
    for (const part of chunks(grants, CHUNK)) {
        await Promise.all(part.map(async g => {
            const { error } = await supabase.from('audit_certificate_access')
                .update({
                    certificate_data: g.data,
                    scoring_version: g.scoringVersion,
                    recalculated_by: by,
                    recalculated_at: now,
                    updated_by: by,
                    updated_at: now,
                })
                .eq('hotel_id', g.hotelId)
                .eq('granted', true);
            if (error) throw error;
        }));
    }
};

// Removes access and clears the frozen data, so the hotel can no longer read it
export const revokeCertificateAccess = async (hotelIds: string[], by: string): Promise<void> => {
    const now = new Date().toISOString();
    for (const part of chunks(hotelIds, CHUNK)) {
        const { error } = await supabase.from('audit_certificate_access')
            .update({ granted: false, certificate_data: null, updated_by: by, updated_at: now })
            .in('hotel_id', part);
        if (error) throw error;
    }
};

export type CertificateDownloadKind = 'certificate' | 'scoresheet';

export interface CertificateDownloadEntry {
    id: number;
    hotel_id: string;
    hotel_code: string | null;
    hotel_name: string | null;
    user_id: string;
    user_name: string | null;
    kind: CertificateDownloadKind;
    downloaded_at: string;
}

export interface CertificateDownloadSummary {
    count: number;
    first: CertificateDownloadEntry | null;
    last: CertificateDownloadEntry | null;
    // Most recent first
    entries: CertificateDownloadEntry[];
}

// Records one hotel download. The user id is filled in by the database (auth.uid()).
// Called after the file has been built. A failure is logged to the console only, so the download is never blocked.
export const recordCertificateDownload = async (entry: {
    hotelId: string;
    hotelCode: string | null;
    hotelName: string | null;
    userName: string | null;
    kind: CertificateDownloadKind;
}): Promise<void> => {
    try {
        const { error } = await supabase.from('audit_certificate_download_log').insert({
            hotel_id: entry.hotelId,
            hotel_code: entry.hotelCode,
            hotel_name: entry.hotelName,
            user_name: entry.userName,
            kind: entry.kind,
        });
        if (error) console.warn('Certificate download could not be recorded:', error);
    } catch (err) {
        console.warn('Certificate download could not be recorded:', err);
    }
};

// Admin only (enforced by RLS). Most recent first.
export const fetchCertificateDownloadLog = async (limit = 5000): Promise<CertificateDownloadEntry[]> => {
    const { data, error } = await supabase.from('audit_certificate_download_log')
        .select('*')
        .order('downloaded_at', { ascending: false })
        .limit(limit);
    if (error) throw error;
    return (data || []) as CertificateDownloadEntry[];
};

// First, last and count of downloads per hotel. Entries are grouped by hotel id.
export const summariseCertificateDownloads = (entries: CertificateDownloadEntry[]): Map<string, CertificateDownloadSummary> => {
    const byHotel = new Map<string, CertificateDownloadSummary>();
    for (const entry of entries) {
        let summary = byHotel.get(entry.hotel_id);
        if (!summary) {
            summary = { count: 0, first: null, last: null, entries: [] };
            byHotel.set(entry.hotel_id, summary);
        }
        summary.count += 1;
        summary.entries.push(entry);
        if (!summary.last || entry.downloaded_at > summary.last.downloaded_at) summary.last = entry;
        if (!summary.first || entry.downloaded_at < summary.first.downloaded_at) summary.first = entry;
    }
    return byHotel;
};

// What a hotel sees: every granted certificate that matches one of its hotel ids or codes.
export const fetchOwnCertificates = async (hotelIds: string[], hotelCodes: string[]): Promise<CertificateAccessRow[]> => {
    const ids = hotelIds.filter(Boolean);
    const codes = hotelCodes.filter(Boolean);
    if (ids.length === 0 && codes.length === 0) return [];
    let query = supabase.from('audit_certificate_access').select('*').eq('granted', true);
    query = ids.length && codes.length
        ? query.or(`hotel_id.in.(${ids.join(',')}),hotel_code.in.(${codes.join(',')})`)
        : ids.length ? query.in('hotel_id', ids) : query.in('hotel_code', codes);
    const { data, error } = await query;
    if (error) throw error;
    return (data || []) as CertificateAccessRow[];
};
