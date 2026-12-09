import { supabase } from './supabase';
import type { ScenarioState } from './auditSimulationStore';

// The live audit scoring configuration and its history (audit_scoring_versions, admins only).
// Changing it changes the real audit results. Audit items and submissions are never changed.
export type ScoringKind = 'original' | 'applied' | 'snapshot';

export interface ScoringVersion {
    id: string;
    name: string;
    kind: ScoringKind;
    config: ScenarioState;
    is_active: boolean;
    created_by: string | null;
    created_at: string;
}

export const fetchScoringVersions = async (): Promise<ScoringVersion[]> => {
    const { data, error } = await supabase
        .from('audit_scoring_versions')
        .select('*')
        .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []) as ScoringVersion[];
};

// Stores the configuration in effect before any change, as the first active version
export const seedOriginalScoring = async (config: ScenarioState, createdBy: string): Promise<void> => {
    const { error } = await supabase.from('audit_scoring_versions').insert({
        name: 'Original (before any change)',
        kind: 'original',
        config,
        is_active: true,
        created_by: createdBy,
    });
    if (error) throw error;
};

// Makes a scenario live. The database saves the replaced configuration as a snapshot in the same transaction.
export const applyScoringVersion = async (name: string, config: ScenarioState, createdBy: string): Promise<void> => {
    const { error } = await supabase.rpc('apply_scoring_version', { p_name: name, p_config: config, p_by: createdBy });
    if (error) throw error;
};

// Makes an earlier version live again. The replaced configuration is saved as a snapshot first.
export const activateScoringVersion = async (id: string, createdBy: string): Promise<void> => {
    const { error } = await supabase.rpc('activate_scoring_version', { p_id: id, p_by: createdBy });
    if (error) throw error;
};
