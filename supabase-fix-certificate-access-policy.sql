-- ====================================================================
-- FIX: hotel read policy for audit_certificate_access
-- audit_users.hotel_id and hotel_code can hold comma-separated lists
-- (for example hotel_id "SBTS,SIIN,RISB", hotel_code "SIIN,RISB").
-- The original policy compared them as whole strings, so a multi-hotel
-- user never matched their granted hotel. This version splits both lists.
-- Run once in the Supabase SQL editor. Replaces only the hotel read policy.
-- ====================================================================

DROP POLICY IF EXISTS "Hotels can read their own granted certificate" ON public.audit_certificate_access;

CREATE POLICY "Hotels can read their own granted certificate"
ON public.audit_certificate_access FOR SELECT TO authenticated
USING (
    granted
    AND EXISTS (
        SELECT 1 FROM public.audit_users u
        WHERE u.id = auth.uid()
          AND (
            audit_certificate_access.hotel_id = ANY (string_to_array(replace(coalesce(u.hotel_id, ''), ' ', ''), ','))
            OR audit_certificate_access.hotel_code = ANY (string_to_array(replace(coalesce(u.hotel_code, ''), ' ', ''), ','))
          )
    )
);
