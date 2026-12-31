import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CustomerProfile, Dataset, Purchase } from "@packages/contracts";
import type { Database } from "./supabase.types";
import { get } from "./db";
import { storageFailure, supabaseAdmin } from "./supabase";

type Page = { profiles: CustomerProfile[]; total: number };
type Detail = { profile: CustomerProfile; history: Purchase[] };
type Filters = {
  p_mode: "page" | "detail" | "replay";
  p_query?: string;
  p_segment?: string;
  p_offset?: number;
  p_ids?: string[];
};
type ProfileDatabase = {
  public: Database["public"] & {
    Functions: {
      simula_profiles: {
        Args: Filters & { p_workspace: string; p_dataset: string };
        Returns: Page | Detail | { legacy: true } | null;
      };
    };
  };
};

async function read(workspace: string, dataset: string, filters: Filters) {
  const db = supabaseAdmin() as unknown as SupabaseClient<ProfileDatabase>;
  const { data, error } = await db.rpc("simula_profiles", {
    p_workspace: workspace,
    p_dataset: dataset,
    ...filters,
  });
  if (error && !["PGRST202", "42883"].includes(error.code))
    storageFailure(error);
  if (!error && !(data && "legacy" in data)) return data;
  // Old installations and encrypted records retain the previous read-only path.
  const record = await get<Dataset>(workspace, "dataset", dataset);
  if (!record) return null;
  if (filters.p_mode === "detail") {
    const profile = record.profiles.find((p) => p.id === filters.p_query);
    return profile
      ? {
          profile,
          history: record.purchases.filter((p) => p.customerId === profile.id),
        }
      : null;
  }
  if (filters.p_mode === "replay") {
    const ids = new Set(filters.p_ids);
    return {
      profiles: record.profiles.filter((p) => ids.has(p.id)),
      total: ids.size,
    };
  }
  const profiles = record.profiles.filter(
    (p) =>
      (!filters.p_segment || p.segmentId === filters.p_segment) &&
      p.id.toLowerCase().includes(filters.p_query ?? ""),
  );
  const offset = filters.p_offset ?? 0;
  return {
    profiles: profiles.slice(offset, offset + 50),
    total: profiles.length,
  };
}

export async function profilePage(
  workspace: string,
  dataset: string,
  query: string,
  segment: string | null,
  offset: number,
) {
  const result = await read(workspace, dataset, {
    p_mode: "page",
    p_query: query.toLowerCase(),
    p_segment: segment || undefined,
    p_offset: Math.min(2147483647, Math.max(0, Math.floor(offset) || 0)),
  });
  if (!result || !("profiles" in result)) throw Error("Base não encontrada.");
  return result;
}

export async function profileDetail(
  workspace: string,
  dataset: string,
  id: string,
) {
  const result = await read(workspace, dataset, {
    p_mode: "detail",
    p_query: id,
  });
  if (!result || !("profile" in result)) throw Error("Perfil não encontrado.");
  return result;
}

export async function replayProfiles(
  workspace: string,
  dataset: string,
  ids: string[],
) {
  if (!ids.length) return [];
  const result = await read(workspace, dataset, {
    p_mode: "replay",
    p_ids: [...new Set(ids)],
  });
  return result && "profiles" in result ? result.profiles : [];
}
