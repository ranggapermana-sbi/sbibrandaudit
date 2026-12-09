import { supabase } from './supabase';
import type { SchemeTargets, ComparisonTotals, HotelComparison } from './auditSimulation';

// Saved audit score simulations. Stored in audit_simulations, readable and writable by admins only (see
// supabase-add-audit-simulations.sql). A saved simulation never changes audit_submissions or any real score.
export interface SimulationSnapshot {
    savedAt: string;
    totals: ComparisonTotals;
    rows: HotelComparison[];
}

export interface AuditSimulation {
    id: string;
    name: string;
    // Scenario: the section maxima per scheme (brand for Digital Marketing, facility for CRM & Loyalty) that were simulated
    overrides: SchemeTargets;
    // The section maxima per scheme before the simulation (the current scheme)
    changes: SchemeTargets;
    snapshot: SimulationSnapshot;
    created_by: string | null;
    created_at: string;
    deleted_at: string | null;
    deleted_by: string | null;
}

export const fetchSavedSimulations = async (): Promise<AuditSimulation[]> => {
    const { data, error } = await supabase
        .from('audit_simulations')
        .select('*')
        .is('deleted_at', null)
        .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []) as AuditSimulation[];
};

export const saveSimulation = async (input: {
    name: string;
    targets: SchemeTargets;
    current: SchemeTargets;
    snapshot: SimulationSnapshot;
    createdBy: string;
}): Promise<void> => {
    const { error } = await supabase.from('audit_simulations').insert({
        name: input.name.trim(),
        overrides: input.targets,
        changes: input.current,
        snapshot: input.snapshot,
        created_by: input.createdBy,
    });
    if (error) throw error;
};

// Soft delete: the row stays for the record, and is hidden from the list.
export const removeSimulation = async (id: string, deletedBy: string): Promise<void> => {
    const { error } = await supabase
        .from('audit_simulations')
        .update({ deleted_at: new Date().toISOString(), deleted_by: deletedBy })
        .eq('id', id);
    if (error) throw error;
};
