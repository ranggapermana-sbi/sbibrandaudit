-- ====================================================================
-- HOTEL CERTIFICATE DOWNLOAD HISTORY
-- One row per download by a hotel user (certificate or scoresheet).
-- Hotels can add rows only for a hotel that is granted to them, and only as themselves.
-- Admins can read the history. Nobody can change or delete a row.
-- Admin downloads are not recorded.
-- Run once in the Supabase SQL editor. Needs audit_users and audit_certificate_access.
-- Safe to run at any time: it creates a new table and changes nothing existing.
-- ====================================================================

CREATE TABLE IF NOT EXISTS public.audit_certificate_download_log (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    hotel_id TEXT NOT NULL,
    hotel_code TEXT,
    hotel_name TEXT,
    user_id UUID NOT NULL DEFAULT auth.uid(),
    user_name TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('certificate', 'scoresheet')),
    downloaded_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS audit_certificate_download_log_hotel_idx
    ON public.audit_certificate_download_log (hotel_id, downloaded_at);

ALTER TABLE public.audit_certificate_download_log ENABLE ROW LEVEL SECURITY;

-- Admins: read the history
CREATE POLICY "Admins can read certificate download history"
ON public.audit_certificate_download_log FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin'));

-- Hotels: record a download only as themselves, and only for a hotel that is granted to them
CREATE POLICY "Hotels can record downloads of their granted certificate"
ON public.audit_certificate_download_log FOR INSERT TO authenticated
WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
        SELECT 1
        FROM public.audit_certificate_access a
        JOIN public.audit_users u ON u.id = auth.uid()
        WHERE a.granted
          AND a.hotel_id = audit_certificate_download_log.hotel_id
          AND (
            a.hotel_id = ANY (string_to_array(replace(coalesce(u.hotel_id, ''), ' ', ''), ','))
            OR a.hotel_code = ANY (string_to_array(replace(coalesce(u.hotel_code, ''), ' ', ''), ','))
          )
    )
);

-- No UPDATE or DELETE policies: history rows cannot be changed or removed through the API.
