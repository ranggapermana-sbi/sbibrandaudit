-- ====================================================================
-- AUDIT SCORE SIMULATIONS
-- Saved what-if scenarios for management. A simulation never changes
-- audit_submissions, audit items or any real score.
-- Run once in the Supabase SQL editor.
-- ====================================================================

CREATE TABLE IF NOT EXISTS public.audit_simulations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    -- Simulated section maxima per scheme: swiss and zest (Digital Marketing), spa and nospa (CRM & Loyalty), e.g. {"swiss": {"website": 85, ...}, "spa": {"voucher": 40, ...}}
    overrides JSONB NOT NULL,
    -- Section maxima per scheme before the simulation (the current scheme)
    changes JSONB NOT NULL,
    -- Frozen results at save time: { savedAt, totals, rows }
    snapshot JSONB NOT NULL,
    created_by TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT timezone('utc'::text, now()),
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by TEXT
);

ALTER TABLE public.audit_simulations ENABLE ROW LEVEL SECURITY;

-- Admins only. Auditors and auditees cannot read or write simulations.
-- Deletes are soft (UPDATE deleted_at), so there is deliberately no DELETE policy.
CREATE POLICY "Admins can read audit simulations"
ON public.audit_simulations
FOR SELECT
TO authenticated
USING (EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin'));

CREATE POLICY "Admins can insert audit simulations"
ON public.audit_simulations
FOR INSERT
TO authenticated
WITH CHECK (EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin'));

CREATE POLICY "Admins can soft delete audit simulations"
ON public.audit_simulations
FOR UPDATE
TO authenticated
USING (EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin'))
WITH CHECK (EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin'));
