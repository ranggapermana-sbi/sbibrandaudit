import { supabase } from './supabase';
import type { SchemeTargets, ComparisonTotals, HotelComparison, WeightSet, BonusWeightSet } from './auditSimulation';
import { mergeTargets } from './auditSimulation';

// A saved weightage scenario. Saved maxima scenarios are plain SchemeTargets (no kind), so the two are told apart by kind.
export interface WeightageSavedPayload {
    kind: 'weightage';
    weights: WeightSet;
    // Bonus weightage (shares of the bonus pool, total 100). Older scenarios without it are filled from the current weightage when opened
    bonusWeights?: BonusWeightSet;
}
// A saved combined scenario: section maxima and department weightage calculated together. All new saves use this kind.
export interface CombinedSavedPayload {
    kind: 'combined';
    maxima: SchemeTargets;
    weights: WeightSet;
    bonusWeights: BonusWeightSet;
}
export type SavedPayload = SchemeTargets | WeightageSavedPayload | CombinedSavedPayload;
export const isWeightagePayload = (p: unknown): p is WeightageSavedPayload =>
    !!p && typeof p === 'object' && (p as { kind?: unknown }).kind === 'weightage';
export const isCombinedPayload = (p: unknown): p is CombinedSavedPayload =>
    !!p && typeof p === 'object' && (p as { kind?: unknown }).kind === 'combined';

// The full scenario editors work with: maxima, weights and bonus shares
export interface ScenarioState {
    maxima: SchemeTargets;
    weights: WeightSet;
    bonusWeights: BonusWeightSet;
}

// Reads any saved payload (combined, weightage-only or maxima-only) as a full scenario.
// Anything a payload does not hold is filled from the current settings.
export const scenarioFromPayload = (p: SavedPayload | null | undefined, current: ScenarioState): ScenarioState => {
    if (isCombinedPayload(p)) {
        return {
            maxima: mergeTargets(current.maxima, p.maxima),
            weights: { ...current.weights, ...p.weights },
            bonusWeights: { ...current.bonusWeights, ...(p.bonusWeights ?? {}) },
        };
    }
    if (isWeightagePayload(p)) {
        return {
            maxima: current.maxima,
            weights: { ...current.weights, ...p.weights },
            bonusWeights: { ...current.bonusWeights, ...(p.bonusWeights ?? {}) },
        };
    }
    if (p) return { ...current, maxima: mergeTargets(current.maxima, p as SchemeTargets) };
    return current;
};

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
    // Scenario: the section maxima per scheme, or the department weights, that were simulated
    overrides: SavedPayload;
    // The section maxima or department weights before the simulation (the current scheme)
    changes: SavedPayload;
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
    targets: SavedPayload;
    current: SavedPayload;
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
