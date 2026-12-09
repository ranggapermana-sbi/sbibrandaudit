-- ====================================================================
-- LIVE AUDIT SCORING VERSIONS
-- The one active scoring configuration drives the real audit results:
-- section maxima, department weightage and bonus shares. Pass mark stays
-- at 85 (AUDIT_PASS_THRESHOLD) and is not stored here.
--
-- Every change is a version row. Applying a scenario first saves the
-- configuration it replaces as a 'snapshot', so any earlier version can be
-- made live again. Audit items and audit submissions are NOT changed.
-- Run once in the Supabase SQL editor.
-- ====================================================================

CREATE TABLE IF NOT EXISTS public.audit_scoring_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    -- original: the configuration before any apply
    -- applied:  a saved simulation that was made live
    -- snapshot: automatic copy of the configuration replaced by an apply or revert
    kind TEXT NOT NULL CHECK (kind IN ('original', 'applied', 'snapshot')),
    -- { "maxima": SchemeTargets, "weights": WeightSet, "bonusWeights": BonusWeightSet }
    config JSONB NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT false,
    created_by TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT timezone('utc'::text, now())
);

-- At most one active version at any time
CREATE UNIQUE INDEX IF NOT EXISTS audit_scoring_versions_one_active
    ON public.audit_scoring_versions (is_active) WHERE is_active;

ALTER TABLE public.audit_scoring_versions ENABLE ROW LEVEL SECURITY;

-- Admins only. Versions are never deleted, so there is deliberately no DELETE policy.
CREATE POLICY "Admins can read scoring versions"
ON public.audit_scoring_versions FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin'));

CREATE POLICY "Admins can insert scoring versions"
ON public.audit_scoring_versions FOR INSERT TO authenticated
WITH CHECK (EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin'));

CREATE POLICY "Admins can update scoring versions"
ON public.audit_scoring_versions FOR UPDATE TO authenticated
USING (EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin'))
WITH CHECK (EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin'));

-- Apply a saved scenario live. One transaction: snapshot the current active
-- version, then make the new version the only active one.
CREATE OR REPLACE FUNCTION public.apply_scoring_version(p_name TEXT, p_config JSONB, p_by TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_current RECORD;
    v_new UUID;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin') THEN
        RAISE EXCEPTION 'Only admins can change live audit scoring';
    END IF;

    SELECT * INTO v_current FROM public.audit_scoring_versions WHERE is_active LIMIT 1;
    IF FOUND THEN
        INSERT INTO public.audit_scoring_versions (name, kind, config, is_active, created_by)
        VALUES ('Before: ' || p_name, 'snapshot', v_current.config, false, p_by);
    END IF;

    UPDATE public.audit_scoring_versions SET is_active = false WHERE is_active;

    INSERT INTO public.audit_scoring_versions (name, kind, config, is_active, created_by)
    VALUES (p_name, 'applied', p_config, true, p_by)
    RETURNING id INTO v_new;

    RETURN v_new;
END;
$$;

-- Make an earlier version live again. The version being replaced is saved as a snapshot first.
CREATE OR REPLACE FUNCTION public.activate_scoring_version(p_id UUID, p_by TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_target RECORD;
    v_current RECORD;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.audit_users u WHERE u.id = auth.uid() AND u.access_level = 'admin') THEN
        RAISE EXCEPTION 'Only admins can change live audit scoring';
    END IF;

    SELECT * INTO v_target FROM public.audit_scoring_versions WHERE id = p_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Scoring version not found';
    END IF;
    IF v_target.is_active THEN
        RETURN;
    END IF;

    SELECT * INTO v_current FROM public.audit_scoring_versions WHERE is_active LIMIT 1;
    IF FOUND THEN
        INSERT INTO public.audit_scoring_versions (name, kind, config, is_active, created_by)
        VALUES ('Before revert to: ' || v_target.name, 'snapshot', v_current.config, false, p_by);
    END IF;

    UPDATE public.audit_scoring_versions SET is_active = false WHERE is_active;
    UPDATE public.audit_scoring_versions SET is_active = true WHERE id = p_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.apply_scoring_version(TEXT, JSONB, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.activate_scoring_version(UUID, TEXT) TO authenticated;
