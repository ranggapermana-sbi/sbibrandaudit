-- ====================================================================
-- HOTEL CERTIFICATE ACCESS
-- An admin allows a hotel to download its official certificate. The
-- certificate data is frozen when access is granted (and when an admin
-- recalculates it), so the hotel gets exactly what the admin approved.
-- Hotels can read only their own row, and only while access is granted.
-- Run once in the Supabase SQL editor. Needs only audit_users (supabase-onboarding.sql).
-- Safe to run at any time: it creates a new table and changes nothing existing.
-- ====================================================================

CREATE TABLE IF NOT EXISTS public.audit_certificate_access (
    hotel_id TEXT PRIMARY KEY,
    hotel_code TEXT,
    hotel_name TEXT NOT NULL,
    granted BOOLEAN NOT NULL DEFAULT false,
    -- Frozen certificate data (the same input the admin download uses). Null when access is removed.
    certificate_data JSONB,
    -- Name of the live scoring version the data was calculated with
    scoring_version TEXT,
    granted_by TEXT,
    granted_at TIMESTAMP WITH TIME ZONE,
    recalculated_by TEXT,
    recalculated_at TIMESTAMP WITH TIME ZONE,
    updated_by TEXT,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.audit_certificate_access ENABLE ROW LEVEL SECURITY;

-- Admins: read and change everything
CREATE POLICY "Admins can read certificate access"
ON public.audit_certificate_access FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin'));

CREATE POLICY "Admins can insert certificate access"
ON public.audit_certificate_access FOR INSERT TO authenticated
WITH CHECK (EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin'));

CREATE POLICY "Admins can update certificate access"
ON public.audit_certificate_access FOR UPDATE TO authenticated
USING (EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin'))
WITH CHECK (EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin'));

-- Hotels: only their own row, and only while access is granted
CREATE POLICY "Hotels can read their own granted certificate"
ON public.audit_certificate_access FOR SELECT TO authenticated
USING (
    granted
    AND EXISTS (
        SELECT 1 FROM public.audit_users u
        WHERE u.id = auth.uid()
          AND (u.hotel_id::text = audit_certificate_access.hotel_id
               OR (u.hotel_code IS NOT NULL AND u.hotel_code::text = audit_certificate_access.hotel_code))
    )
);
