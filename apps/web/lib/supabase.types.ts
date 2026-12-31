export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];
export type Database = {
  public: {
    Tables: {
      simula_queue: {
        Row: {
          workspace: string;
          simulation_id: string;
          kind: "simulation";
          engine_version: string;
          status: "ready" | "leased" | "completed" | "failed" | "cancelled";
          attempts: number;
          total_attempts: number;
          lease: string | null;
          lease_until: string | null;
          available_at: string;
        };
        // Queue writes only through the guarded RPCs.
        Insert: never;
        Update: never;
        Relationships: [];
      };
      simula_records: {
        Row: {
          workspace: string;
          kind: string;
          id: string;
          data: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          workspace: string;
          kind: string;
          id: string;
          data: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: { data?: Json; updated_at?: string };
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      simula_enqueue: {
        Args: { p_workspace: string; p_id: string; p_version: string; p_initial: Json };
        Returns: string;
      };
      simula_claim: {
        Args: { p_version: string; p_seconds: number; p_workspace?: string };
        Returns: Json;
      };
      simula_queue_action: {
        Args: {
          p_workspace: string;
          p_id: string;
          p_version: string;
          p_op: "heartbeat" | "cancel" | "put" | "failure";
          p_lease?: string;
          p_seconds?: number;
          p_kind?: string;
          p_key?: string;
          p_data?: Json;
        };
        Returns: boolean;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
