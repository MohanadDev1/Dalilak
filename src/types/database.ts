import type { Locale, PlatformRole } from "./index";
import type { UserAccountStatus } from "./admin-user";

/**
 * Generated from the live Supabase PostgreSQL schema (`ocokitggghbaienhgqgs`,
 * PostgREST 14.18) with backwards-compatible domain row & enum aliases.
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18";
  };
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: {
          extensions?: Json;
          operationName?: string;
          query?: string;
          variables?: Json;
        };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      admin_activity_logs: {
        Row: {
          action_type: string;
          admin_id: string;
          created_at: string;
          entity_id: string;
          entity_type: string;
          id: string;
          new_data: Json | null;
          previous_data: Json | null;
          reason: string | null;
        };
        Insert: {
          action_type: string;
          admin_id: string;
          created_at?: string;
          entity_id: string;
          entity_type: string;
          id?: string;
          new_data?: Json | null;
          previous_data?: Json | null;
          reason?: string | null;
        };
        Update: {
          action_type?: string;
          admin_id?: string;
          created_at?: string;
          entity_id?: string;
          entity_type?: string;
          id?: string;
          new_data?: Json | null;
          previous_data?: Json | null;
          reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_admin_activity_logs_admin";
            columns: ["admin_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      admin_audit_logs: {
        Row: {
          action_type: string;
          admin_id: string;
          created_at: string;
          id: string;
          new_status: string;
          previous_status: string | null;
          reason: string | null;
          target_user_id: string;
        };
        Insert: {
          action_type: string;
          admin_id: string;
          created_at?: string;
          id?: string;
          new_status: string;
          previous_status?: string | null;
          reason?: string | null;
          target_user_id: string;
        };
        Update: {
          action_type?: string;
          admin_id?: string;
          created_at?: string;
          id?: string;
          new_status?: string;
          previous_status?: string | null;
          reason?: string | null;
          target_user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_admin_audit_logs_admin";
            columns: ["admin_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_admin_audit_logs_target_user";
            columns: ["target_user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      admin_roles: {
        Row: {
          assigned_by: string | null;
          created_at: string;
          id: string;
          is_active: boolean;
          notes: string | null;
          permissions: string[];
          role: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          assigned_by?: string | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          notes?: string | null;
          permissions?: string[];
          role?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          assigned_by?: string | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          notes?: string | null;
          permissions?: string[];
          role?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_admin_roles_assigned_by";
            columns: ["assigned_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_admin_roles_user";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_usage_logs: {
        Row: {
          actor_scope: string;
          completion_tokens: number;
          created_at: string;
          estimated_cost_usd: number;
          feature: string;
          id: string;
          latency_ms: number;
          locale: string;
          metadata: Json;
          model: string;
          prompt_tokens: number;
          provider_name: string;
          status: string;
          total_tokens: number;
          user_id: string | null;
        };
        Insert: {
          actor_scope?: string;
          completion_tokens?: number;
          created_at?: string;
          estimated_cost_usd?: number;
          feature: string;
          id?: string;
          latency_ms?: number;
          locale?: string;
          metadata?: Json;
          model: string;
          prompt_tokens?: number;
          provider_name?: string;
          status: string;
          total_tokens?: number;
          user_id?: string | null;
        };
        Update: {
          actor_scope?: string;
          completion_tokens?: number;
          created_at?: string;
          estimated_cost_usd?: number;
          feature?: string;
          id?: string;
          latency_ms?: number;
          locale?: string;
          metadata?: Json;
          model?: string;
          prompt_tokens?: number;
          provider_name?: string;
          status?: string;
          total_tokens?: number;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_ai_usage_logs_user";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      categories: {
        Row: {
          created_at: string;
          description_ar: string | null;
          description_en: string | null;
          icon_name: string | null;
          id: string;
          is_active: boolean;
          name_ar: string;
          name_en: string;
          slug: string;
          sort_order: number;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          description_ar?: string | null;
          description_en?: string | null;
          icon_name?: string | null;
          id?: string;
          is_active?: boolean;
          name_ar: string;
          name_en: string;
          slug: string;
          sort_order?: number;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          description_ar?: string | null;
          description_en?: string | null;
          icon_name?: string | null;
          id?: string;
          is_active?: boolean;
          name_ar?: string;
          name_en?: string;
          slug?: string;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      email_otp_challenges: {
        Row: {
          attempts: number;
          code_hash: string;
          consumed_at: string | null;
          created_at: string;
          email: string;
          expires_at: string;
          id: string;
          max_attempts: number;
          purpose: string;
          salt: string;
        };
        Insert: {
          attempts?: number;
          code_hash: string;
          consumed_at?: string | null;
          created_at?: string;
          email: string;
          expires_at: string;
          id?: string;
          max_attempts?: number;
          purpose: string;
          salt: string;
        };
        Update: {
          attempts?: number;
          code_hash?: string;
          consumed_at?: string | null;
          created_at?: string;
          email?: string;
          expires_at?: string;
          id?: string;
          max_attempts?: number;
          purpose?: string;
          salt?: string;
        };
        Relationships: [];
      };
      locations: {
        Row: {
          country_code: string;
          created_at: string;
          id: string;
          is_active: boolean;
          latitude: number | null;
          level: Database["public"]["Enums"]["location_level"];
          longitude: number | null;
          name_ar: string;
          name_en: string;
          parent_id: string | null;
          slug: string;
          sort_order: number;
          updated_at: string;
        };
        Insert: {
          country_code?: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          latitude?: number | null;
          level: Database["public"]["Enums"]["location_level"];
          longitude?: number | null;
          name_ar: string;
          name_en: string;
          parent_id?: string | null;
          slug: string;
          sort_order?: number;
          updated_at?: string;
        };
        Update: {
          country_code?: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          latitude?: number | null;
          level?: Database["public"]["Enums"]["location_level"];
          longitude?: number | null;
          name_ar?: string;
          name_en?: string;
          parent_id?: string | null;
          slug?: string;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_locations_parent";
            columns: ["parent_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
        ];
      };
      notifications: {
        Row: {
          created_at: string;
          id: string;
          is_read: boolean;
          message: string;
          recipient_id: string;
          related_entity_id: string | null;
          title: string;
          type: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          is_read?: boolean;
          message: string;
          recipient_id: string;
          related_entity_id?: string | null;
          title: string;
          type: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          is_read?: boolean;
          message?: string;
          recipient_id?: string;
          related_entity_id?: string | null;
          title?: string;
          type?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_notifications_recipient";
            columns: ["recipient_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      payment_receipt_audit_logs: {
        Row: {
          action: string;
          actor_id: string;
          actor_role: string;
          amount_snapshot: number;
          created_at: string;
          currency_snapshot: string;
          id: string;
          new_status: string;
          previous_status: string | null;
          reason: string | null;
          receipt_id: string;
          request_id: string;
        };
        Insert: {
          action: string;
          actor_id: string;
          actor_role: string;
          amount_snapshot: number;
          created_at?: string;
          currency_snapshot: string;
          id?: string;
          new_status: string;
          previous_status?: string | null;
          reason?: string | null;
          receipt_id: string;
          request_id: string;
        };
        Update: {
          action?: string;
          actor_id?: string;
          actor_role?: string;
          amount_snapshot?: number;
          created_at?: string;
          currency_snapshot?: string;
          id?: string;
          new_status?: string;
          previous_status?: string | null;
          reason?: string | null;
          receipt_id?: string;
          request_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_payment_receipt_audit_actor";
            columns: ["actor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_payment_receipt_audit_receipt";
            columns: ["receipt_id"];
            isOneToOne: false;
            referencedRelation: "payment_receipts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_payment_receipt_audit_request";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "service_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      payment_receipts: {
        Row: {
          agreement_version: number | null;
          created_at: string;
          currency_code: string;
          customer_id: string;
          customer_note: string | null;
          customer_transfer_confirmed_at: string | null;
          id: string;
          payment_method_id: string | null;
          provider_id: string;
          provider_review_note: string | null;
          receipt_file_name: string;
          receipt_file_size: number;
          receipt_mime_type: string;
          receipt_storage_path: string;
          rejection_reason: string | null;
          request_id: string;
          reviewed_at: string | null;
          reviewed_by: string | null;
          sender_name: string;
          status: string;
          transfer_channel_name: string;
          transfer_date: string;
          transfer_reference: string | null;
          transferred_amount: number;
          updated_at: string;
          uploaded_by: string;
        };
        Insert: {
          agreement_version?: number | null;
          created_at?: string;
          currency_code?: string;
          customer_id: string;
          customer_note?: string | null;
          customer_transfer_confirmed_at?: string | null;
          id?: string;
          payment_method_id?: string | null;
          provider_id: string;
          provider_review_note?: string | null;
          receipt_file_name: string;
          receipt_file_size: number;
          receipt_mime_type: string;
          receipt_storage_path: string;
          rejection_reason?: string | null;
          request_id: string;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          sender_name: string;
          status?: string;
          transfer_channel_name: string;
          transfer_date: string;
          transfer_reference?: string | null;
          transferred_amount: number;
          updated_at?: string;
          uploaded_by: string;
        };
        Update: {
          agreement_version?: number | null;
          created_at?: string;
          currency_code?: string;
          customer_id?: string;
          customer_note?: string | null;
          customer_transfer_confirmed_at?: string | null;
          id?: string;
          payment_method_id?: string | null;
          provider_id?: string;
          provider_review_note?: string | null;
          receipt_file_name?: string;
          receipt_file_size?: number;
          receipt_mime_type?: string;
          receipt_storage_path?: string;
          rejection_reason?: string | null;
          request_id?: string;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          sender_name?: string;
          status?: string;
          transfer_channel_name?: string;
          transfer_date?: string;
          transfer_reference?: string | null;
          transferred_amount?: number;
          updated_at?: string;
          uploaded_by?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_payment_receipts_customer";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_payment_receipts_payment_method";
            columns: ["payment_method_id"];
            isOneToOne: false;
            referencedRelation: "provider_payment_methods";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_payment_receipts_provider";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_payment_receipts_request";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "service_requests";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_payment_receipts_reviewed_by";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_payment_receipts_uploaded_by";
            columns: ["uploaded_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      platform_setting_audit_logs: {
        Row: {
          changed_by: string | null;
          created_at: string;
          id: string;
          new_value: Json;
          previous_value: Json | null;
          setting_key: string;
        };
        Insert: {
          changed_by?: string | null;
          created_at?: string;
          id?: string;
          new_value: Json;
          previous_value?: Json | null;
          setting_key: string;
        };
        Update: {
          changed_by?: string | null;
          created_at?: string;
          id?: string;
          new_value?: Json;
          previous_value?: Json | null;
          setting_key?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_platform_setting_audit_logs_changed_by";
            columns: ["changed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_platform_setting_audit_logs_setting";
            columns: ["setting_key"];
            isOneToOne: false;
            referencedRelation: "platform_settings";
            referencedColumns: ["key"];
          },
        ];
      };
      platform_settings: {
        Row: {
          created_at: string;
          description: string | null;
          key: string;
          updated_at: string;
          updated_by: string | null;
          value: Json;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          key: string;
          updated_at?: string;
          updated_by?: string | null;
          value: Json;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          key?: string;
          updated_at?: string;
          updated_by?: string | null;
          value?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "fk_platform_settings_updated_by";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      portfolio_items: {
        Row: {
          created_at: string;
          description: string | null;
          id: string;
          image_url: string;
          is_published: boolean;
          provider_id: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          id?: string;
          image_url: string;
          is_published?: boolean;
          provider_id: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          id?: string;
          image_url?: string;
          is_published?: boolean;
          provider_id?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_portfolio_items_provider";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          account_status: string;
          area: string | null;
          avatar_url: string | null;
          bio: string | null;
          city: string | null;
          contact_email: string | null;
          created_at: string;
          email: string | null;
          full_name: string;
          id: string;
          is_active: boolean;
          is_email_visible: boolean;
          is_phone_visible: boolean;
          location_id: string | null;
          phone: string | null;
          preferred_locale: string;
          role: Database["public"]["Enums"]["platform_role"];
          service_policy_version?: string | null;
          suspended_at: string | null;
          suspended_by: string | null;
          suspension_reason: string | null;
          terms_accepted_at?: string | null;
          terms_version?: string | null;
          updated_at: string;
        };
        Insert: {
          account_status?: string;
          area?: string | null;
          avatar_url?: string | null;
          bio?: string | null;
          city?: string | null;
          contact_email?: string | null;
          created_at?: string;
          email?: string | null;
          full_name: string;
          id: string;
          is_active?: boolean;
          is_email_visible?: boolean;
          is_phone_visible?: boolean;
          location_id?: string | null;
          phone?: string | null;
          preferred_locale?: string;
          role?: Database["public"]["Enums"]["platform_role"];
          service_policy_version?: string | null;
          suspended_at?: string | null;
          suspended_by?: string | null;
          suspension_reason?: string | null;
          terms_accepted_at?: string | null;
          terms_version?: string | null;
          updated_at?: string;
        };
        Update: {
          account_status?: string;
          area?: string | null;
          avatar_url?: string | null;
          bio?: string | null;
          city?: string | null;
          contact_email?: string | null;
          created_at?: string;
          email?: string | null;
          full_name?: string;
          id?: string;
          is_active?: boolean;
          is_email_visible?: boolean;
          is_phone_visible?: boolean;
          location_id?: string | null;
          phone?: string | null;
          preferred_locale?: string;
          role?: Database["public"]["Enums"]["platform_role"];
          service_policy_version?: string | null;
          suspended_at?: string | null;
          suspended_by?: string | null;
          suspension_reason?: string | null;
          terms_accepted_at?: string | null;
          terms_version?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_profiles_location";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_profiles_suspended_by";
            columns: ["suspended_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_payment_methods: {
        Row: {
          account_identifier: string;
          account_label: string | null;
          beneficiary_name: string;
          created_at: string;
          currency_code: string;
          id: string;
          instructions: string | null;
          is_active: boolean;
          method_type: string;
          provider_id: string;
          provider_name: string;
          sort_order: number;
          updated_at: string;
        };
        Insert: {
          account_identifier: string;
          account_label?: string | null;
          beneficiary_name: string;
          created_at?: string;
          currency_code?: string;
          id?: string;
          instructions?: string | null;
          is_active?: boolean;
          method_type: string;
          provider_id: string;
          provider_name: string;
          sort_order?: number;
          updated_at?: string;
        };
        Update: {
          account_identifier?: string;
          account_label?: string | null;
          beneficiary_name?: string;
          created_at?: string;
          currency_code?: string;
          id?: string;
          instructions?: string | null;
          is_active?: boolean;
          method_type?: string;
          provider_id?: string;
          provider_name?: string;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_provider_payment_methods_provider";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_identity_audit_logs: {
        Row: {
          action: string;
          actor_id: string | null;
          actor_role: string;
          created_at: string;
          id: string;
          metadata: Json;
          new_status: string | null;
          previous_status: string | null;
          provider_id: string;
          reason: string | null;
          submission_id: string;
        };
        Insert: {
          action: string;
          actor_id?: string | null;
          actor_role: string;
          created_at?: string;
          id?: string;
          metadata?: Json;
          new_status?: string | null;
          previous_status?: string | null;
          provider_id: string;
          reason?: string | null;
          submission_id: string;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          actor_role?: string;
          created_at?: string;
          id?: string;
          metadata?: Json;
          new_status?: string | null;
          previous_status?: string | null;
          provider_id?: string;
          reason?: string | null;
          submission_id?: string;
        };
        Relationships: [];
      };
      provider_identity_documents: {
        Row: {
          created_at: string;
          document_side: string;
          file_name: string;
          file_size_bytes: number;
          id: string;
          image_height: number | null;
          image_width: number | null;
          metadata_stripped: boolean;
          mime_type: string;
          provider_id: string;
          sha256_hash: string;
          storage_path: string;
          submission_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          document_side: string;
          file_name: string;
          file_size_bytes: number;
          id?: string;
          image_height?: number | null;
          image_width?: number | null;
          metadata_stripped?: boolean;
          mime_type: string;
          provider_id: string;
          sha256_hash: string;
          storage_path: string;
          submission_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          document_side?: string;
          file_name?: string;
          file_size_bytes?: number;
          id?: string;
          image_height?: number | null;
          image_width?: number | null;
          metadata_stripped?: boolean;
          mime_type?: string;
          provider_id?: string;
          sha256_hash?: string;
          storage_path?: string;
          submission_id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      provider_identity_screening_jobs: {
        Row: {
          attempt_count: number;
          completed_at: string | null;
          created_at: string;
          estimated_cost_usd: number;
          id: string;
          idempotency_key: string;
          last_error_code: string | null;
          last_error_message: string | null;
          locked_at: string | null;
          locked_by: string | null;
          max_attempts: number;
          next_run_at: string;
          provider_id: string;
          screening_mode: string;
          started_at: string | null;
          status: string;
          submission_id: string;
          updated_at: string;
        };
        Insert: {
          attempt_count?: number;
          completed_at?: string | null;
          created_at?: string;
          estimated_cost_usd?: number;
          id?: string;
          idempotency_key: string;
          last_error_code?: string | null;
          last_error_message?: string | null;
          locked_at?: string | null;
          locked_by?: string | null;
          max_attempts?: number;
          next_run_at?: string;
          provider_id: string;
          screening_mode?: string;
          started_at?: string | null;
          status?: string;
          submission_id: string;
          updated_at?: string;
        };
        Update: {
          attempt_count?: number;
          completed_at?: string | null;
          created_at?: string;
          estimated_cost_usd?: number;
          id?: string;
          idempotency_key?: string;
          last_error_code?: string | null;
          last_error_message?: string | null;
          locked_at?: string | null;
          locked_by?: string | null;
          max_attempts?: number;
          next_run_at?: string;
          provider_id?: string;
          screening_mode?: string;
          started_at?: string | null;
          status?: string;
          submission_id?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      provider_identity_submissions: {
        Row: {
          assigned_at: string | null;
          assigned_reviewer_id: string | null;
          content_hash: string;
          created_at: string;
          decision: string | null;
          decision_at: string | null;
          document_type: string;
          documents_purged_at: string | null;
          id: string;
          internal_review_notes: string | null;
          legal_hold: boolean;
          legal_hold_reason: string | null;
          provider_consent_accepted: boolean;
          provider_consent_at: string | null;
          provider_id: string;
          rejection_reason: string | null;
          resubmission_instructions: string | null;
          retention_delete_after: string | null;
          review_priority: string;
          review_queue: string;
          reviewer_id: string | null;
          screening_completed_at: string | null;
          screening_model: string | null;
          screening_report: Json | null;
          screening_status: string;
          screening_version: string | null;
          status: string;
          submission_version: number;
          submitted_at: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          assigned_at?: string | null;
          assigned_reviewer_id?: string | null;
          content_hash: string;
          created_at?: string;
          decision?: string | null;
          decision_at?: string | null;
          document_type: string;
          documents_purged_at?: string | null;
          id?: string;
          internal_review_notes?: string | null;
          legal_hold?: boolean;
          legal_hold_reason?: string | null;
          provider_consent_accepted?: boolean;
          provider_consent_at?: string | null;
          provider_id: string;
          rejection_reason?: string | null;
          resubmission_instructions?: string | null;
          retention_delete_after?: string | null;
          review_priority?: string;
          review_queue?: string;
          reviewer_id?: string | null;
          screening_completed_at?: string | null;
          screening_model?: string | null;
          screening_report?: Json | null;
          screening_status?: string;
          screening_version?: string | null;
          status?: string;
          submission_version?: number;
          submitted_at?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          assigned_at?: string | null;
          assigned_reviewer_id?: string | null;
          content_hash?: string;
          created_at?: string;
          decision?: string | null;
          decision_at?: string | null;
          document_type?: string;
          documents_purged_at?: string | null;
          id?: string;
          internal_review_notes?: string | null;
          legal_hold?: boolean;
          legal_hold_reason?: string | null;
          provider_consent_accepted?: boolean;
          provider_consent_at?: string | null;
          provider_id?: string;
          rejection_reason?: string | null;
          resubmission_instructions?: string | null;
          retention_delete_after?: string | null;
          review_priority?: string;
          review_queue?: string;
          reviewer_id?: string | null;
          screening_completed_at?: string | null;
          screening_model?: string | null;
          screening_report?: Json | null;
          screening_status?: string;
          screening_version?: string | null;
          status?: string;
          submission_version?: number;
          submitted_at?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      provider_profiles: {
        Row: {
          area: string | null;
          bio_ar: string | null;
          bio_en: string | null;
          city: string | null;
          created_at: string;
          delivery_preference: Database["public"]["Enums"]["provider_delivery_preference"];
          display_name: string;
          experience_summary: string | null;
          headline_ar: string | null;
          headline_en: string | null;
          id: string;
          identity_submission_id?: string | null;
          identity_verification_status?: string;
          identity_verified_at?: string | null;
          is_available: boolean;
          is_published: boolean;
          location_id: string | null;
          primary_category_id: string | null;
          primary_specialization: string | null;
          provider_terms_accepted_at?: string | null;
          provider_terms_version?: string | null;
          rejection_reason: string | null;
          service_creation_restricted?: boolean;
          service_publication_restricted?: boolean;
          service_restricted_at?: string | null;
          service_restricted_by?: string | null;
          service_restriction_reason?: string | null;
          skills: string[];
          slug: string;
          updated_at: string;
          user_id: string;
          verification_notes: string | null;
          verification_status: Database["public"]["Enums"]["provider_verification_status"];
          verified_at: string | null;
          verified_by: string | null;
          years_of_experience: number;
        };
        Insert: {
          area?: string | null;
          bio_ar?: string | null;
          bio_en?: string | null;
          city?: string | null;
          created_at?: string;
          delivery_preference?: Database["public"]["Enums"]["provider_delivery_preference"];
          display_name: string;
          experience_summary?: string | null;
          headline_ar?: string | null;
          headline_en?: string | null;
          id?: string;
          identity_submission_id?: string | null;
          identity_verification_status?: string;
          identity_verified_at?: string | null;
          is_available?: boolean;
          is_published?: boolean;
          location_id?: string | null;
          primary_category_id?: string | null;
          primary_specialization?: string | null;
          provider_terms_accepted_at?: string | null;
          provider_terms_version?: string | null;
          rejection_reason?: string | null;
          service_creation_restricted?: boolean;
          service_publication_restricted?: boolean;
          service_restricted_at?: string | null;
          service_restricted_by?: string | null;
          service_restriction_reason?: string | null;
          skills?: string[];
          slug: string;
          updated_at?: string;
          user_id: string;
          verification_notes?: string | null;
          verification_status?: Database["public"]["Enums"]["provider_verification_status"];
          verified_at?: string | null;
          verified_by?: string | null;
          years_of_experience?: number;
        };
        Update: {
          area?: string | null;
          bio_ar?: string | null;
          bio_en?: string | null;
          city?: string | null;
          created_at?: string;
          delivery_preference?: Database["public"]["Enums"]["provider_delivery_preference"];
          display_name?: string;
          experience_summary?: string | null;
          headline_ar?: string | null;
          headline_en?: string | null;
          id?: string;
          identity_submission_id?: string | null;
          identity_verification_status?: string;
          identity_verified_at?: string | null;
          is_available?: boolean;
          is_published?: boolean;
          location_id?: string | null;
          primary_category_id?: string | null;
          primary_specialization?: string | null;
          provider_terms_accepted_at?: string | null;
          provider_terms_version?: string | null;
          rejection_reason?: string | null;
          service_creation_restricted?: boolean;
          service_publication_restricted?: boolean;
          service_restricted_at?: string | null;
          service_restricted_by?: string | null;
          service_restriction_reason?: string | null;
          skills?: string[];
          slug?: string;
          updated_at?: string;
          user_id?: string;
          verification_notes?: string | null;
          verification_status?: Database["public"]["Enums"]["provider_verification_status"];
          verified_at?: string | null;
          verified_by?: string | null;
          years_of_experience?: number;
        };
        Relationships: [
          {
            foreignKeyName: "fk_provider_profiles_location";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_provider_profiles_primary_category";
            columns: ["primary_category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_provider_profiles_user";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_provider_profiles_verified_by";
            columns: ["verified_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_favorites: {
        Row: {
          created_at: string;
          provider_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          provider_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          provider_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_provider_favorites_provider";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_provider_favorites_user";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      qualifications: {
        Row: {
          created_at: string;
          credential_type: Database["public"]["Enums"]["qualification_type"];
          document_file_name: string | null;
          document_storage_path: string | null;
          id: string;
          institution_name: string;
          issue_year: number | null;
          provider_id: string;
          rejection_reason: string | null;
          title: string;
          updated_at: string;
          verification_status: Database["public"]["Enums"]["qualification_verification_status"];
          verified_at: string | null;
          verified_by: string | null;
        };
        Insert: {
          created_at?: string;
          credential_type?: Database["public"]["Enums"]["qualification_type"];
          document_file_name?: string | null;
          document_storage_path?: string | null;
          id?: string;
          institution_name: string;
          issue_year?: number | null;
          provider_id: string;
          rejection_reason?: string | null;
          title: string;
          updated_at?: string;
          verification_status?: Database["public"]["Enums"]["qualification_verification_status"];
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Update: {
          created_at?: string;
          credential_type?: Database["public"]["Enums"]["qualification_type"];
          document_file_name?: string | null;
          document_storage_path?: string | null;
          id?: string;
          institution_name?: string;
          issue_year?: number | null;
          provider_id?: string;
          rejection_reason?: string | null;
          title?: string;
          updated_at?: string;
          verification_status?: Database["public"]["Enums"]["qualification_verification_status"];
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_qualifications_provider";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_qualifications_verified_by";
            columns: ["verified_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      request_status_history: {
        Row: {
          actor_type: string;
          changed_by: string | null;
          created_at: string;
          id: string;
          metadata: Json | null;
          new_status: string;
          previous_status: string | null;
          reason: string | null;
          reason_code: string | null;
          request_id: string;
        };
        Insert: {
          actor_type?: string;
          changed_by?: string | null;
          created_at?: string;
          id?: string;
          metadata?: Json | null;
          new_status: string;
          previous_status?: string | null;
          reason?: string | null;
          reason_code?: string | null;
          request_id: string;
        };
        Update: {
          actor_type?: string;
          changed_by?: string | null;
          created_at?: string;
          id?: string;
          metadata?: Json | null;
          new_status?: string;
          previous_status?: string | null;
          reason?: string | null;
          reason_code?: string | null;
          request_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_request_status_history_changed_by";
            columns: ["changed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_request_status_history_request";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "service_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      reviews: {
        Row: {
          comment: string;
          created_at: string;
          customer_id: string;
          id: string;
          is_visible: boolean;
          moderated_at: string | null;
          moderated_by: string | null;
          moderation_reason: string | null;
          provider_id: string;
          rating: number;
          service_request_id: string;
          updated_at: string;
        };
        Insert: {
          comment: string;
          created_at?: string;
          customer_id: string;
          id?: string;
          is_visible?: boolean;
          moderated_at?: string | null;
          moderated_by?: string | null;
          moderation_reason?: string | null;
          provider_id: string;
          rating: number;
          service_request_id: string;
          updated_at?: string;
        };
        Update: {
          comment?: string;
          created_at?: string;
          customer_id?: string;
          id?: string;
          is_visible?: boolean;
          moderated_at?: string | null;
          moderated_by?: string | null;
          moderation_reason?: string | null;
          provider_id?: string;
          rating?: number;
          service_request_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_reviews_customer";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_reviews_moderated_by";
            columns: ["moderated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_reviews_provider";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_reviews_service_request";
            columns: ["service_request_id"];
            isOneToOne: true;
            referencedRelation: "service_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      request_deliveries: {
        Row: {
          completion_proof_note: string | null;
          created_at: string;
          customer_feedback: string | null;
          delivery_mode: string;
          external_links: Json;
          id: string;
          provider_id: string;
          request_id: string;
          review_status: string;
          reviewed_at: string | null;
          reviewed_by: string | null;
          submitted_by: string;
          summary: string;
          updated_at: string;
          version_number: number;
        };
        Insert: {
          completion_proof_note?: string | null;
          created_at?: string;
          customer_feedback?: string | null;
          delivery_mode: string;
          external_links?: Json;
          id?: string;
          provider_id: string;
          request_id: string;
          review_status?: string;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          submitted_by: string;
          summary: string;
          updated_at?: string;
          version_number: number;
        };
        Update: {
          completion_proof_note?: string | null;
          created_at?: string;
          customer_feedback?: string | null;
          delivery_mode?: string;
          external_links?: Json;
          id?: string;
          provider_id?: string;
          request_id?: string;
          review_status?: string;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          submitted_by?: string;
          summary?: string;
          updated_at?: string;
          version_number?: number;
        };
        Relationships: [
          {
            foreignKeyName: "fk_request_deliveries_request";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "service_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      request_delivery_files: {
        Row: {
          created_at: string;
          delivery_id: string;
          file_name: string;
          file_size: number;
          id: string;
          mime_type: string;
          request_id: string;
          sha256_hex: string | null;
          storage_path: string;
          uploaded_by: string;
        };
        Insert: {
          created_at?: string;
          delivery_id: string;
          file_name: string;
          file_size: number;
          id?: string;
          mime_type: string;
          request_id: string;
          sha256_hex?: string | null;
          storage_path: string;
          uploaded_by: string;
        };
        Update: {
          created_at?: string;
          delivery_id?: string;
          file_name?: string;
          file_size?: number;
          id?: string;
          mime_type?: string;
          request_id?: string;
          sha256_hex?: string | null;
          storage_path?: string;
          uploaded_by?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_request_delivery_files_delivery";
            columns: ["delivery_id"];
            isOneToOne: false;
            referencedRelation: "request_deliveries";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_request_delivery_files_request";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "service_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      request_chat_read_states: {
        Row: {
          last_read_at: string;
          last_read_message_id: string | null;
          request_id: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          last_read_at?: string;
          last_read_message_id?: string | null;
          request_id: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          last_read_at?: string;
          last_read_message_id?: string | null;
          request_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_request_chat_read_states_last_message";
            columns: ["last_read_message_id"];
            isOneToOne: false;
            referencedRelation: "request_messages";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_request_chat_read_states_request";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "service_requests";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_request_chat_read_states_user";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      request_deadline_extensions: {
        Row: {
          created_at: string;
          extension_hours: number;
          id: string;
          previous_deadline_at: string;
          proposed_deadline_at: string;
          reason: string;
          request_id: string;
          requested_by: string;
          requested_by_role: string;
          review_note: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          stage_type: string;
          status: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          extension_hours: number;
          id?: string;
          previous_deadline_at: string;
          proposed_deadline_at: string;
          reason: string;
          request_id: string;
          requested_by: string;
          requested_by_role: string;
          review_note?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          stage_type: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          extension_hours?: number;
          id?: string;
          previous_deadline_at?: string;
          proposed_deadline_at?: string;
          reason?: string;
          request_id?: string;
          requested_by?: string;
          requested_by_role?: string;
          review_note?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          stage_type?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_request_deadline_extensions_request";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "service_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      request_deadline_reminders: {
        Row: {
          deadline_snapshot_at: string;
          dispute_id: string | null;
          id: string;
          notification_id: string | null;
          recipient_id: string;
          reminder_kind: string;
          request_id: string;
          sent_at: string;
          stage_type: string;
        };
        Insert: {
          deadline_snapshot_at: string;
          dispute_id?: string | null;
          id?: string;
          notification_id?: string | null;
          recipient_id: string;
          reminder_kind: string;
          request_id: string;
          sent_at?: string;
          stage_type: string;
        };
        Update: {
          deadline_snapshot_at?: string;
          dispute_id?: string | null;
          id?: string;
          notification_id?: string | null;
          recipient_id?: string;
          reminder_kind?: string;
          request_id?: string;
          sent_at?: string;
          stage_type?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_request_deadline_reminders_request";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "service_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      dispute_case_entries: {
        Row: {
          author_id: string | null;
          author_role: string;
          body: string;
          created_at: string;
          dispute_id: string;
          entry_type: string;
          id: string;
          metadata: Json;
          visibility: string;
        };
        Insert: {
          author_id?: string | null;
          author_role: string;
          body: string;
          created_at?: string;
          dispute_id: string;
          entry_type: string;
          id?: string;
          metadata?: Json;
          visibility?: string;
        };
        Update: {
          author_id?: string | null;
          author_role?: string;
          body?: string;
          created_at?: string;
          dispute_id?: string;
          entry_type?: string;
          id?: string;
          metadata?: Json;
          visibility?: string;
        };
        Relationships: [];
      };
      dispute_case_evidence: {
        Row: {
          created_at: string;
          description: string | null;
          dispute_id: string;
          file_name: string;
          file_size: number;
          id: string;
          mime_type: string;
          request_id: string;
          storage_path: string;
          uploaded_by: string;
          uploader_role: string;
          visibility: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          dispute_id: string;
          file_name: string;
          file_size: number;
          id?: string;
          mime_type: string;
          request_id: string;
          storage_path: string;
          uploaded_by: string;
          uploader_role: string;
          visibility?: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          dispute_id?: string;
          file_name?: string;
          file_size?: number;
          id?: string;
          mime_type?: string;
          request_id?: string;
          storage_path?: string;
          uploaded_by?: string;
          uploader_role?: string;
          visibility?: string;
        };
        Relationships: [];
      };
      safety_reports: {
        Row: {
          assigned_admin_id: string | null;
          case_number: string;
          category: string;
          created_at: string;
          description: string;
          findings_summary: string | null;
          id: string;
          participant_visible_reason: string | null;
          priority: string;
          reporter_id: string;
          resolution_action: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          status: string;
          target_provider_id: string | null;
          target_service_id: string | null;
          target_type: string;
          target_user_id: string | null;
          updated_at: string;
        };
        Insert: {
          assigned_admin_id?: string | null;
          case_number?: string;
          category: string;
          created_at?: string;
          description: string;
          findings_summary?: string | null;
          id?: string;
          participant_visible_reason?: string | null;
          priority?: string;
          reporter_id: string;
          resolution_action?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: string;
          target_provider_id?: string | null;
          target_service_id?: string | null;
          target_type: string;
          target_user_id?: string | null;
          updated_at?: string;
        };
        Update: {
          assigned_admin_id?: string | null;
          case_number?: string;
          category?: string;
          created_at?: string;
          description?: string;
          findings_summary?: string | null;
          id?: string;
          participant_visible_reason?: string | null;
          priority?: string;
          reporter_id?: string;
          resolution_action?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: string;
          target_provider_id?: string | null;
          target_service_id?: string | null;
          target_type?: string;
          target_user_id?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      safety_report_events: {
        Row: {
          actor_id: string | null;
          actor_role: string;
          body: string;
          created_at: string;
          event_type: string;
          id: string;
          metadata: Json;
          report_id: string;
          visibility: string;
        };
        Insert: {
          actor_id?: string | null;
          actor_role: string;
          body: string;
          created_at?: string;
          event_type: string;
          id?: string;
          metadata?: Json;
          report_id: string;
          visibility?: string;
        };
        Update: {
          actor_id?: string | null;
          actor_role?: string;
          body?: string;
          created_at?: string;
          event_type?: string;
          id?: string;
          metadata?: Json;
          report_id?: string;
          visibility?: string;
        };
        Relationships: [];
      };
      trust_violation_ledger: {
        Row: {
          appeal_decided_at: string | null;
          appeal_decision_note: string | null;
          appeal_eligible_until: string | null;
          appeal_reason: string | null;
          appeal_reviewer_id: string | null;
          appeal_status: string;
          appealed_at: string | null;
          approval_status: string;
          approved_at: string | null;
          approved_by: string | null;
          case_code: string;
          created_at: string;
          decision_maker_id: string;
          effective_at: string;
          entry_kind: string;
          evidence_reference: string;
          expires_at: string | null;
          findings_summary: string;
          id: string;
          incident_key: string | null;
          participant_visible_reason: string;
          points: number;
          policy_version: number;
          related_dispute_id: string | null;
          related_request_id: string | null;
          related_safety_report_id: string | null;
          reverses_entry_id: string | null;
          role_context: string;
          severity: string;
          subject_user_id: string;
          violation_category: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
      user_trust_restrictions: {
        Row: {
          created_at: string;
          created_by: string | null;
          expires_at: string | null;
          id: string;
          internal_reason: string | null;
          is_active: boolean;
          lift_reason: string | null;
          lifted_at: string | null;
          lifted_by: string | null;
          reason_visible: string;
          restriction_type: string;
          role_scope: string;
          source: string;
          source_points_snapshot: number;
          starts_at: string;
          user_id: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
      request_disputes: {
        Row: {
          admin_handling_deadline_at?: string | null;
          admin_handling_overdue_at?: string | null;
          appeal_decided_at?: string | null;
          appeal_decision_note?: string | null;
          appeal_eligible_until?: string | null;
          appeal_reason?: string | null;
          appeal_requested_by?: string | null;
          appeal_reviewer_id?: string | null;
          appeal_status?: string;
          appealed_at?: string | null;
          assigned_admin_id?: string | null;
          case_number?: string;
          created_at: string;
          deadline_policy_version?: number;
          findings_summary?: string | null;
          id: string;
          opened_by: string;
          opened_by_role: string;
          participant_visible_reason?: string | null;
          preserve_evidence_hold: boolean;
          priority?: string;
          reason_category: string;
          request_id: string;
          resolution_note: string | null;
          resolution_outcome: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          retention_release_at?: string | null;
          status: string;
          summary: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          opened_by: string;
          opened_by_role: string;
          preserve_evidence_hold?: boolean;
          reason_category: string;
          request_id: string;
          resolution_note?: string | null;
          resolution_outcome?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: string;
          summary: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          opened_by?: string;
          opened_by_role?: string;
          preserve_evidence_hold?: boolean;
          reason_category?: string;
          request_id?: string;
          resolution_note?: string | null;
          resolution_outcome?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: string;
          summary?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_request_disputes_request";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "service_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      request_messages: {
        Row: {
          body: string;
          client_message_id: string | null;
          created_at: string;
          id: string;
          request_id: string;
          sender_id: string;
        };
        Insert: {
          body: string;
          client_message_id?: string | null;
          created_at?: string;
          id?: string;
          request_id: string;
          sender_id: string;
        };
        Update: {
          body?: string;
          client_message_id?: string | null;
          created_at?: string;
          id?: string;
          request_id?: string;
          sender_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_request_messages_request";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "service_requests";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_request_messages_sender";
            columns: ["sender_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      service_requests: {
        Row: {
          active_dispute_id: string | null;
          agreed_amount: number | null;
          agreed_currency: string;
          agreement_approved_at: string | null;
          agreement_approved_by: string | null;
          agreement_is_free: boolean;
          agreement_proposed_at: string | null;
          agreement_proposed_by: string | null;
          agreement_status: string;
          agreement_version: number;
          completed_at: string | null;
          completed_by: string | null;
          created_at: string;
          current_delivery_id: string | null;
          customer_id: string;
          delivery_type: string;
          description: string;
          evidence_preservation_hold: boolean;
          has_active_dispute: boolean;
          id: string;
          location: string | null;
          payment_terms_note: string | null;
          payment_timing: string;
          provider_id: string;
          service_id: string;
          status: string;
          updated_at: string;
          upfront_required_amount: number;
        };
        Insert: {
          active_dispute_id?: string | null;
          agreed_amount?: number | null;
          agreed_currency?: string;
          agreement_approved_at?: string | null;
          agreement_approved_by?: string | null;
          agreement_is_free?: boolean;
          agreement_proposed_at?: string | null;
          agreement_proposed_by?: string | null;
          agreement_status?: string;
          agreement_version?: number;
          completed_at?: string | null;
          completed_by?: string | null;
          created_at?: string;
          current_delivery_id?: string | null;
          customer_id: string;
          delivery_type?: string;
          description: string;
          evidence_preservation_hold?: boolean;
          has_active_dispute?: boolean;
          id?: string;
          location?: string | null;
          payment_terms_note?: string | null;
          payment_timing?: string;
          provider_id: string;
          service_id: string;
          status?: string;
          updated_at?: string;
          upfront_required_amount?: number;
        };
        Update: {
          active_dispute_id?: string | null;
          agreed_amount?: number | null;
          agreed_currency?: string;
          agreement_approved_at?: string | null;
          agreement_approved_by?: string | null;
          agreement_is_free?: boolean;
          agreement_proposed_at?: string | null;
          agreement_proposed_by?: string | null;
          agreement_status?: string;
          agreement_version?: number;
          completed_at?: string | null;
          completed_by?: string | null;
          created_at?: string;
          current_delivery_id?: string | null;
          customer_id?: string;
          delivery_type?: string;
          description?: string;
          evidence_preservation_hold?: boolean;
          has_active_dispute?: boolean;
          id?: string;
          location?: string | null;
          payment_terms_note?: string | null;
          payment_timing?: string;
          provider_id?: string;
          service_id?: string;
          status?: string;
          updated_at?: string;
          upfront_required_amount?: number;
        };
        Relationships: [
          {
            foreignKeyName: "fk_service_requests_customer";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_service_requests_provider";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_service_requests_service";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
        ];
      };
      services: {
        Row: {
          area: string | null;
          category_id: string;
          city: string | null;
          cover_image_url: string | null;
          created_at: string;
          currency_code: string;
          delivery_mode: Database["public"]["Enums"]["service_delivery_mode"];
          delivery_type: Database["public"]["Enums"]["provider_delivery_preference"];
          description_ar: string;
          description_en: string | null;
          id: string;
          is_active: boolean;
          location_id: string | null;
          price_amount: number | null;
          pricing_model: Database["public"]["Enums"]["service_pricing_model"];
          pricing_unit: string | null;
          provider_id: string;
          slug: string;
          status: Database["public"]["Enums"]["service_publication_status"];
          subcategory_id: string | null;
          title_ar: string;
          title_en: string | null;
          updated_at: string;
        };
        Insert: {
          area?: string | null;
          category_id: string;
          city?: string | null;
          cover_image_url?: string | null;
          created_at?: string;
          currency_code?: string;
          delivery_mode?: Database["public"]["Enums"]["service_delivery_mode"];
          delivery_type?: Database["public"]["Enums"]["provider_delivery_preference"];
          description_ar: string;
          description_en?: string | null;
          id?: string;
          is_active?: boolean;
          location_id?: string | null;
          price_amount?: number | null;
          pricing_model?: Database["public"]["Enums"]["service_pricing_model"];
          pricing_unit?: string | null;
          provider_id: string;
          slug: string;
          status?: Database["public"]["Enums"]["service_publication_status"];
          subcategory_id?: string | null;
          title_ar: string;
          title_en?: string | null;
          updated_at?: string;
        };
        Update: {
          area?: string | null;
          category_id?: string;
          city?: string | null;
          cover_image_url?: string | null;
          created_at?: string;
          currency_code?: string;
          delivery_mode?: Database["public"]["Enums"]["service_delivery_mode"];
          delivery_type?: Database["public"]["Enums"]["provider_delivery_preference"];
          description_ar?: string;
          description_en?: string | null;
          id?: string;
          is_active?: boolean;
          location_id?: string | null;
          price_amount?: number | null;
          pricing_model?: Database["public"]["Enums"]["service_pricing_model"];
          pricing_unit?: string | null;
          provider_id?: string;
          slug?: string;
          status?: Database["public"]["Enums"]["service_publication_status"];
          subcategory_id?: string | null;
          title_ar?: string;
          title_en?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_services_category";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_services_location";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_services_provider";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_services_subcategory_category";
            columns: ["subcategory_id", "category_id"];
            isOneToOne: false;
            referencedRelation: "subcategories";
            referencedColumns: ["id", "category_id"];
          },
        ];
      };
      subcategories: {
        Row: {
          category_id: string;
          created_at: string;
          description_ar: string | null;
          description_en: string | null;
          icon_name: string | null;
          id: string;
          is_active: boolean;
          name_ar: string;
          name_en: string;
          slug: string;
          sort_order: number;
          updated_at: string;
        };
        Insert: {
          category_id: string;
          created_at?: string;
          description_ar?: string | null;
          description_en?: string | null;
          icon_name?: string | null;
          id?: string;
          is_active?: boolean;
          name_ar: string;
          name_en: string;
          slug: string;
          sort_order?: number;
          updated_at?: string;
        };
        Update: {
          category_id?: string;
          created_at?: string;
          description_ar?: string | null;
          description_en?: string | null;
          icon_name?: string | null;
          id?: string;
          is_active?: boolean;
          name_ar?: string;
          name_en?: string;
          slug?: string;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_subcategories_category";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
        ];
      };
      system_announcements: {
        Row: {
          audience: string;
          body_ar: string;
          body_en: string;
          created_at: string;
          created_by: string;
          id: string;
          idempotency_key: string | null;
          recipient_count: number;
          target_user_id: string | null;
          title_ar: string;
          title_en: string;
        };
        Insert: {
          audience: string;
          body_ar: string;
          body_en: string;
          created_at?: string;
          created_by: string;
          id?: string;
          idempotency_key?: string | null;
          recipient_count?: number;
          target_user_id?: string | null;
          title_ar: string;
          title_en: string;
        };
        Update: {
          audience?: string;
          body_ar?: string;
          body_en?: string;
          created_at?: string;
          created_by?: string;
          id?: string;
          idempotency_key?: string | null;
          recipient_count?: number;
          target_user_id?: string | null;
          title_ar?: string;
          title_en?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_system_announcements_created_by";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_system_announcements_target_user";
            columns: ["target_user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      public_profiles: {
        Row: {
          area: string | null;
          avatar_url: string | null;
          bio: string | null;
          city: string | null;
          created_at: string | null;
          full_name: string | null;
          id: string | null;
          location_id: string | null;
        };
        Relationships: [];
      };
      public_qualifications: {
        Row: {
          created_at: string | null;
          credential_type:
            | Database["public"]["Enums"]["qualification_type"]
            | null;
          has_supporting_document: boolean | null;
          id: string | null;
          institution_name: string | null;
          issue_year: number | null;
          provider_id: string | null;
          title: string | null;
          verification_status:
            | Database["public"]["Enums"]["qualification_verification_status"]
            | null;
          verified_at: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      admin_assign_admin_role: {
        Args: {
          p_notes?: string | null;
          p_permissions?: string[];
          p_role: string;
          p_target_user_id: string;
        };
        Returns: Json;
      };
      admin_assign_identity_submission: {
        Args: {
          p_assignee_id?: string | null;
          p_submission_id: string;
        };
        Returns: Json;
      };
      admin_decide_identity_submission: {
        Args: {
          p_decision: string;
          p_expected_version?: number | null;
          p_internal_notes?: string | null;
          p_rejection_reason?: string | null;
          p_resubmission_instructions?: string | null;
          p_submission_id: string;
        };
        Returns: Json;
      };
      admin_get_identity_submission_detail: {
        Args: {
          p_submission_id: string;
        };
        Returns: Json;
      };
      admin_list_identity_submissions: {
        Args: {
          p_assigned_filter?: string | null;
          p_date_from?: string | null;
          p_date_to?: string | null;
          p_limit?: number | null;
          p_offset?: number | null;
          p_priority?: string | null;
          p_review_queue?: string | null;
          p_search?: string | null;
          p_status?: string | null;
        };
        Returns: Json;
      };
      admin_record_identity_document_preview: {
        Args: {
          p_document_id: string;
          p_submission_id: string;
        };
        Returns: Json;
      };
      claim_identity_screening_jobs: {
        Args: {
          p_batch_size?: number | null;
          p_stale_lock_minutes?: number | null;
          p_worker_id: string;
        };
        Returns: Json;
      };
      complete_identity_screening_job: {
        Args: {
          p_error_code?: string | null;
          p_error_message?: string | null;
          p_estimated_cost_usd?: number | null;
          p_job_id: string;
          p_model?: string | null;
          p_outcome: string;
          p_report?: Json | null;
          p_review_priority?: string | null;
          p_review_queue?: string | null;
          p_screening_mode: string;
          p_screening_version?: string | null;
        };
        Returns: Json;
      };
      get_provider_own_identity_status: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      has_identity_review_permission: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      submit_provider_identity_verification: {
        Args: {
          p_content_hash: string;
          p_document_type: string;
          p_documents: Json;
          p_provider_consent_accepted?: boolean;
        };
        Returns: Json;
      };
      admin_deactivate_service: {
        Args: {
          p_reason: string;
          p_service_id: string;
        };
        Returns: Json;
      };
      admin_delete_category: {
        Args: {
          p_category_id: string;
          p_reassign_to_category_id?: string | null;
          p_reassign_to_subcategory_id?: string | null;
        };
        Returns: Json;
      };
      admin_delete_location: {
        Args: {
          p_location_id: string;
          p_reassign_to_location_id?: string | null;
        };
        Returns: Json;
      };
      admin_delete_review: {
        Args: {
          p_reason: string;
          p_review_id: string;
        };
        Returns: Json;
      };
      admin_delete_service: {
        Args: {
          p_reason: string;
          p_service_id: string;
        };
        Returns: Json;
      };
      admin_delete_subcategory: {
        Args: {
          p_clear_subcategory_reference?: boolean;
          p_reassign_to_subcategory_id?: string | null;
          p_subcategory_id: string;
        };
        Returns: Json;
      };
      admin_execute_auto_cancel_expired_requests: {
        Args: {
          p_batch_limit?: number;
        };
        Returns: Json;
      };
      admin_force_cancel_service_request: {
        Args: {
          p_reason: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      admin_get_provider_detail: {
        Args: {
          p_provider_id: string;
        };
        Returns: Json;
      };
      admin_get_schema_health: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      admin_list_activity_logs: {
        Args: {
          p_action_type?: string | null;
          p_admin_id?: string | null;
          p_date_from?: string | null;
          p_date_to?: string | null;
          p_entity_type?: string | null;
          p_limit?: number;
          p_offset?: number;
          p_search?: string | null;
        };
        Returns: Json;
      };
      admin_list_locations: {
        Args: {
          p_level?: string;
          p_limit?: number;
          p_offset?: number;
          p_search?: string | null;
          p_status?: string;
        };
        Returns: Json;
      };
      admin_list_system_announcements: {
        Args: {
          p_limit?: number;
          p_offset?: number;
        };
        Returns: Json;
      };
      admin_preview_expired_pending_requests: {
        Args: {
          p_limit?: number;
        };
        Returns: Json;
      };
      admin_send_system_announcement: {
        Args: {
          p_audience: string;
          p_body_ar: string;
          p_body_en: string;
          p_idempotency_key?: string | null;
          p_target_user_id?: string | null;
          p_title_ar: string;
          p_title_en: string;
        };
        Returns: Json;
      };
      admin_swap_location_order: {
        Args: {
          p_first_location_id: string;
          p_second_location_id: string;
        };
        Returns: Json;
      };
      is_request_auto_cancel_enabled: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      admin_get_request_detail: {
        Args: {
          p_request_id: string;
        };
        Returns: Json;
      };
      admin_get_service_detail: {
        Args: {
          p_service_id: string;
        };
        Returns: Json;
      };
      admin_get_user_detail: {
        Args: {
          p_audit_limit?: number;
          p_audit_offset?: number;
          p_target_user_id: string;
        };
        Returns: Json;
      };
      admin_hide_review: {
        Args: {
          p_reason: string;
          p_review_id: string;
        };
        Returns: Json;
      };
      admin_list_admin_roles: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      admin_list_pending_qualifications: {
        Args: {
          p_limit?: number;
          p_offset?: number;
        };
        Returns: Json;
      };
      admin_list_reviews: {
        Args: {
          p_customer_id?: string | null;
          p_limit?: number;
          p_offset?: number;
          p_provider_id?: string | null;
          p_rating?: number | null;
          p_search?: string | null;
          p_visibility?: string;
        };
        Returns: Json;
      };
      admin_list_providers: {
        Args: {
          p_availability?: string;
          p_category_id?: string | null;
          p_city?: string | null;
          p_limit?: number;
          p_offset?: number;
          p_publication_status?: string;
          p_queue_only?: boolean;
          p_search?: string | null;
          p_verification_status?: string;
        };
        Returns: Json;
      };
      admin_list_services: {
        Args: {
          p_category_id?: string | null;
          p_city?: string | null;
          p_limit?: number;
          p_offset?: number;
          p_pricing_model?: string;
          p_provider_id?: string | null;
          p_search?: string | null;
          p_status?: string;
          p_subcategory_id?: string | null;
        };
        Returns: Json;
      };
      admin_list_service_requests: {
        Args: {
          p_customer_id?: string | null;
          p_date_from?: string | null;
          p_date_to?: string | null;
          p_expiry_state?: string;
          p_limit?: number;
          p_offset?: number;
          p_provider_id?: string | null;
          p_search?: string | null;
          p_status?: string;
        };
        Returns: Json;
      };
      admin_list_users: {
        Args: {
          p_account_type?: string;
          p_admin_role?: string;
          p_limit?: number;
          p_offset?: number;
          p_role?: string;
          p_search?: string;
          p_sort_by?: string;
          p_status?: string;
          p_verification_status?: string;
        };
        Returns: Json;
      };
      admin_reactivate_service: {
        Args: {
          p_reason?: string | null;
          p_service_id: string;
        };
        Returns: Json;
      };
      admin_reassign_category_services: {
        Args: {
          p_source_category_id: string;
          p_target_category_id: string;
          p_target_subcategory_id?: string | null;
        };
        Returns: Json;
      };
      admin_recategorize_service: {
        Args: {
          p_category_id: string;
          p_reason?: string | null;
          p_service_id: string;
          p_subcategory_id?: string | null;
        };
        Returns: Json;
      };
      admin_review_provider_verification: {
        Args: {
          p_decision: string;
          p_provider_id: string;
          p_rejection_reason?: string | null;
          p_verification_notes?: string | null;
        };
        Returns: Json;
      };
      admin_review_qualification: {
        Args: {
          p_decision: string;
          p_qualification_id: string;
          p_rejection_reason?: string | null;
        };
        Returns: Json;
      };
      admin_search_promotable_users: {
        Args: {
          p_limit?: number;
          p_search?: string | null;
        };
        Returns: Json;
      };
      admin_set_admin_role_status: {
        Args: {
          p_is_active: boolean;
          p_reason?: string | null;
          p_target_user_id: string;
        };
        Returns: Json;
      };
      admin_set_provider_publication_status: {
        Args: {
          p_is_published: boolean;
          p_provider_id: string;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      admin_set_user_account_status: {
        Args: {
          p_new_status: string;
          p_reason?: string;
          p_target_user_id: string;
        };
        Returns: Json;
      };
      admin_unhide_review: {
        Args: {
          p_reason?: string | null;
          p_review_id: string;
        };
        Returns: Json;
      };
      admin_update_admin_role: {
        Args: {
          p_notes?: string | null;
          p_permissions?: string[];
          p_role: string;
          p_target_user_id: string;
        };
        Returns: Json;
      };
      can_read_admin_payments: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      can_read_admin_reviews: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      admin_swap_category_order: {
        Args: {
          p_first_category_id: string;
          p_second_category_id: string;
        };
        Returns: Json;
      };
      can_manage_platform_settings: {
        Args: never;
        Returns: boolean;
      };
      can_read_admin_providers: {
        Args: never;
        Returns: boolean;
      };
      can_read_admin_requests: {
        Args: never;
        Returns: boolean;
      };
      can_read_admin_services: {
        Args: never;
        Returns: boolean;
      };
      cancel_expired_pending_service_requests: {
        Args: { p_batch_limit?: number };
        Returns: Json;
      };
      current_user_role: {
        Args: never;
        Returns: Database["public"]["Enums"]["platform_role"];
      };
      get_admin_platform_stats: { Args: never; Returns: Json };
      get_auth_user_for_otp: {
        Args: { p_email: string };
        Returns: {
          email: string;
          email_confirmed_at: string;
          user_id: string;
        }[];
      };
      get_public_provider_contact: {
        Args: { p_provider_user_id: string };
        Returns: {
          contact_email: string;
          is_email_visible: boolean;
          is_phone_visible: boolean;
          phone: string;
        }[];
      };
      get_recommendation_signals: {
        Args: {
          p_provider_ids?: string[];
          p_service_ids?: string[];
        };
        Returns: Json;
      };
      get_request_auto_cancel_days: {
        Args: never;
        Returns: number;
      };
      get_request_counterpart_profile: {
        Args: { p_request_id: string };
        Returns: {
          area: string;
          avatar_url: string;
          city: string;
          contact_email: string;
          counterpart_role: string;
          full_name: string;
          is_email_visible: boolean;
          is_phone_visible: boolean;
          phone: string;
          user_id: string;
        }[];
      };
      has_admin_permission: {
        Args: { p_permission: string };
        Returns: boolean;
      };
      is_account_active: { Args: { check_user_id: string }; Returns: boolean };
      is_active_admin: { Args: never; Returns: boolean };
      is_admin: { Args: never; Returns: boolean };
      is_moderator_or_admin: { Args: never; Returns: boolean };
      is_super_admin: { Args: never; Returns: boolean };
      revoke_user_auth_sessions: {
        Args: { p_target_user_id: string };
        Returns: undefined;
      };
      search_marketplace: {
        Args: {
          p_area_aliases?: string[];
          p_category_slug?: string;
          p_city_aliases?: string[];
          p_core_tokens?: string[];
          p_delivery_type?: string;
          p_max_price?: number;
          p_min_experience?: number;
          p_min_price?: number;
          p_min_rating?: number;
          p_normalized_query?: string;
          p_page?: number;
          p_page_size?: number;
          p_scope?: string;
          p_sort?: string;
          p_subcategory_slug?: string;
          p_tokens?: string[];
        };
        Returns: Json;
      };
      show_limit: { Args: never; Returns: number };
      show_trgm: { Args: { "": string }; Returns: string[] };
      approve_request_financial_agreement: {
        Args: { p_expected_version: number; p_request_id: string };
        Returns: Json;
      };
      compute_request_payment_gate: {
        Args: { p_request_id: string };
        Returns: Json;
      };
      confirm_request_delivery_and_complete: {
        Args: { p_expected_delivery_id: string; p_request_id: string };
        Returns: Json;
      };
      propose_request_financial_agreement: {
        Args: {
          p_agreed_amount: number | null;
          p_agreed_currency: string;
          p_execution_duration_hours?: number | null;
          p_is_free?: boolean;
          p_payment_terms_note?: string | null;
          p_payment_timing: string;
          p_request_id: string;
          p_upfront_required_amount?: number;
        };
        Returns: Json;
      };
      request_delivery_revision: {
        Args: { p_delivery_id: string; p_reason: string; p_request_id: string };
        Returns: Json;
      };
      review_payment_receipt_atomic: {
        Args: {
          p_decision: string;
          p_provider_review_note?: string | null;
          p_receipt_id: string;
          p_rejection_reason?: string | null;
        };
        Returns: Json;
      };
      start_service_request_execution: {
        Args: { p_request_id: string };
        Returns: Json;
      };
      submit_request_delivery: {
        Args: {
          p_completion_proof_note?: string | null;
          p_delivery_mode: string;
          p_external_links?: Json;
          p_files?: Json;
          p_request_id: string;
          p_summary: string;
        };
        Returns: Json;
      };
      verify_or_increment_otp_attempt: {
        Args: { p_challenge_id: string; p_code_hash: string };
        Returns: {
          attempts: number;
          consumed_at: string;
          max_attempts: number;
          status: string;
        }[];
      };
      get_order_chat_unread_counts: {
        Args: {
          p_request_ids: string[];
        };
        Returns: {
          request_id: string;
          unread_count: number;
        }[];
      };
      is_active_request_chat_participant: {
        Args: {
          p_request_id: string;
        };
        Returns: boolean;
      };
      is_open_order_chat_status: {
        Args: {
          p_status: string;
        };
        Returns: boolean;
      };
      mark_order_chat_read: {
        Args: {
          p_last_read_message_id?: string | null;
          p_request_id: string;
        };
        Returns: Json;
      };
      send_order_chat_message: {
        Args: {
          p_body: string;
          p_client_message_id?: string | null;
          p_request_id: string;
        };
        Returns: Json;
      };
      get_provider_readiness_policy: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      get_provider_readiness: {
        Args: {
          p_provider_id?: string | null;
        };
        Returns: Json;
      };
      accept_provider_terms: {
        Args: {
          p_terms_version?: string | null;
        };
        Returns: Json;
      };
      admin_set_provider_service_restriction: {
        Args: {
          p_provider_id: string;
          p_reason: string;
          p_restrict_creation: boolean;
          p_restrict_publication: boolean;
        };
        Returns: Json;
      };
      admin_resolve_request_dispute: {
        Args: {
          p_dispute_id: string;
          p_findings_summary?: string | null;
          p_keep_evidence_hold?: boolean;
          p_participant_visible_reason?: string | null;
          p_resolution_note: string;
          p_resolution_outcome: string;
        };
        Returns: Json;
      };
      admin_list_dispute_cases: {
        Args: {
          p_assigned_to_me?: boolean;
          p_page?: number;
          p_page_size?: number;
          p_priority?: string | null;
          p_search?: string | null;
          p_status?: string | null;
        };
        Returns: Json;
      };
      admin_get_dispute_case_detail: {
        Args: {
          p_dispute_id: string;
        };
        Returns: Json;
      };
      admin_manage_dispute_case: {
        Args: {
          p_action: string;
          p_assigned_admin_id?: string | null;
          p_dispute_id: string;
          p_note?: string | null;
          p_priority?: string | null;
        };
        Returns: Json;
      };
      admin_decide_dispute_appeal: {
        Args: {
          p_appeal_decision: string;
          p_confirm_sole_reviewer?: boolean;
          p_decision_note: string;
          p_dispute_id: string;
        };
        Returns: Json;
      };
      submit_dispute_participant_response: {
        Args: {
          p_dispute_id: string;
          p_message: string;
        };
        Returns: Json;
      };
      attach_dispute_evidence: {
        Args: {
          p_description?: string | null;
          p_dispute_id: string;
          p_file_name: string;
          p_file_size: number;
          p_mime_type: string;
          p_storage_path: string;
        };
        Returns: Json;
      };
      request_dispute_appeal: {
        Args: {
          p_appeal_reason: string;
          p_dispute_id: string;
        };
        Returns: Json;
      };
      submit_safety_report: {
        Args: {
          p_category: string;
          p_description: string;
          p_target_id?: string | null;
          p_target_type: string;
        };
        Returns: Json;
      };
      admin_list_safety_reports: {
        Args: {
          p_page?: number;
          p_page_size?: number;
          p_priority?: string | null;
          p_search?: string | null;
          p_status?: string | null;
        };
        Returns: Json;
      };
      admin_manage_safety_report: {
        Args: {
          p_findings_summary?: string | null;
          p_internal_note?: string | null;
          p_participant_visible_reason?: string | null;
          p_report_id: string;
          p_resolution_action?: string | null;
          p_status: string;
        };
        Returns: Json;
      };
      get_dispute_resolution_policy: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      get_trust_enforcement_policy: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      get_public_provider_trust_metrics: {
        Args: {
          p_provider_ids: string[];
        };
        Returns: Array<{
          calculation_period: string;
          eligible_finalized_count: number;
          has_sufficient_sample: boolean;
          identity_verification_status: string;
          min_sample_size: number;
          provider_failure_count: number;
          provider_id: string;
          success_rate_percent: number | null;
          successful_count: number;
        }>;
      };
      evaluate_user_trust_capability: {
        Args: {
          p_capability: string;
          p_user_id: string;
        };
        Returns: Json;
      };
      reconcile_expired_trust_enforcements: {
        Args: {
          p_batch_limit?: number;
        };
        Returns: Json;
      };
      admin_record_trust_violation: {
        Args: {
          p_evidence_reference: string;
          p_findings_summary: string;
          p_incident_key?: string | null;
          p_participant_visible_reason: string;
          p_related_dispute_id?: string | null;
          p_related_request_id?: string | null;
          p_related_safety_report_id?: string | null;
          p_role_context: string;
          p_subject_user_id: string;
          p_violation_category: string;
        };
        Returns: Json;
      };
      admin_approve_trust_violation: {
        Args: {
          p_decision: string;
          p_entry_id: string;
          p_reason: string;
        };
        Returns: Json;
      };
      admin_reverse_trust_violation: {
        Args: {
          p_entry_id: string;
          p_reversal_reason: string;
        };
        Returns: Json;
      };
      request_trust_violation_appeal: {
        Args: {
          p_appeal_reason: string;
          p_entry_id: string;
        };
        Returns: Json;
      };
      admin_decide_trust_appeal: {
        Args: {
          p_appeal_decision: string;
          p_decision_note: string;
          p_entry_id: string;
        };
        Returns: Json;
      };
      admin_update_trust_enforcement_policy: {
        Args: {
          p_appeal_window_days: number;
          p_min_sample_size: number;
          p_success_rate_window_days: number | null;
          p_thresholds: Json;
        };
        Returns: Json;
      };
      admin_set_request_trust_attribution: {
        Args: {
          p_exclude_from_trust_metrics: boolean;
          p_provider_attributable_failure: boolean;
          p_reason: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      admin_issue_permanent_trust_restriction: {
        Args: {
          p_internal_reason: string;
          p_reason_visible: string;
          p_target_user_id: string;
        };
        Returns: Json;
      };
      get_daily_ai_spend_usd: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      get_my_trust_center: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      admin_list_trust_ledger: {
        Args: {
          p_filter?: string;
          p_page?: number;
          p_page_size?: number;
          p_search?: string | null;
        };
        Returns: Json;
      };
      admin_set_request_evidence_hold: {
        Args: {
          p_hold: boolean;
          p_reason: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      is_valid_provider_payment_method_identifier: {
        Args: {
          p_identifier: string;
          p_method_type: string;
        };
        Returns: boolean;
      };
      open_request_dispute: {
        Args: {
          p_reason_category: string;
          p_request_id: string;
          p_summary: string;
        };
        Returns: Json;
      };
      provider_has_valid_active_payment_method: {
        Args: {
          p_provider_id: string;
        };
        Returns: boolean;
      };
      get_transaction_deadline_policy: {
        Args: Record<string, never>;
        Returns: Json;
      };
      request_stage_deadline_extension: {
        Args: {
          p_extension_hours: number;
          p_reason: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      respond_stage_deadline_extension: {
        Args: {
          p_decision: string;
          p_extension_id: string;
          p_review_note?: string | null;
        };
        Returns: Json;
      };
      process_transaction_deadlines_and_reminders: {
        Args: {
          p_batch_limit?: number;
        };
        Returns: Json;
      };
    };
    Enums: {
      location_level: "city" | "district";
      platform_role: PlatformRole;
      provider_delivery_preference: "in_person" | "remote" | "both";
      provider_verification_status:
        | "unverified"
        | "pending"
        | "verified"
        | "rejected";
      qualification_type:
        | "academic_degree"
        | "professional_license"
        | "certificate"
        | "training";
      qualification_verification_status: "pending" | "verified" | "rejected";
      service_delivery_mode: "onsite" | "remote" | "office" | "hybrid";
      service_pricing_model: "fixed" | "hourly" | "starting_at" | "custom_quote";
      service_publication_status: "draft" | "published" | "inactive";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      location_level: ["city", "district"],
      platform_role: ["user", "moderator", "admin"],
      provider_delivery_preference: ["in_person", "remote", "both"],
      provider_verification_status: [
        "unverified",
        "pending",
        "verified",
        "rejected",
      ],
      qualification_type: [
        "academic_degree",
        "professional_license",
        "certificate",
        "training",
      ],
      qualification_verification_status: ["pending", "verified", "rejected"],
      service_delivery_mode: ["onsite", "remote", "office", "hybrid"],
      service_pricing_model: ["fixed", "hourly", "starting_at", "custom_quote"],
      service_publication_status: ["draft", "published", "inactive"],
    },
  },
} as const;

/* ============================================================================
 * Domain Enum & Row Aliases (derived from `Database` above)
 * ========================================================================== */

export type LocationLevel = Enums<"location_level">;
export type ProviderVerificationStatus = Enums<"provider_verification_status">;
export type ProviderDeliveryPreference = Enums<"provider_delivery_preference">;
export type ServicePricingModel = Enums<"service_pricing_model">;
export type ServiceDeliveryMode = Enums<"service_delivery_mode">;
export type ServicePublicationStatus = Enums<"service_publication_status">;
export type QualificationType = Enums<"qualification_type">;
export type QualificationVerificationStatus =
  Enums<"qualification_verification_status">;

export type SkillProficiencyLevel = "intermediate" | "advanced" | "expert";

export type ServiceRequestStatus =
  | "pending"
  | "accepted"
  | "declined"
  | "rejected"
  | "in_progress"
  | "delivered"
  | "revision_requested"
  | "completed"
  | "cancelled";

export type ReportTargetType = "provider" | "service" | "review" | "request";

export type ReportReasonCategory =
  | "inaccurate_credentials"
  | "inappropriate_content"
  | "spam_or_scam"
  | "harassment"
  | "other";

export type ReportStatus = "open" | "under_review" | "resolved" | "dismissed";

export type NotificationType =
  | "request_received"
  | "request_status_changed"
  | "review_received"
  | "verification_updated"
  | "system_announcement";

export type LocationRow = Tables<"locations">;

export type ProfileRow = Omit<
  Tables<"profiles">,
  "preferred_locale" | "account_status"
> & {
  preferred_locale: Locale;
  account_status: UserAccountStatus;
};

/**
 * Sanitized public projection view (`public.public_profiles`) that omits
 * sensitive user information (`phone`, `contact_email`, `role`, `preferred_locale`).
 */
export interface PublicProfileViewRow {
  id: string;
  full_name: string;
  avatar_url: string | null;
  bio: string | null;
  city: string | null;
  area: string | null;
  location_id: string | null;
  created_at: string;
}

export type CategoryRow = Tables<"categories">;
export type SubcategoryRow = Tables<"subcategories">;
export type ProviderProfileRow = Tables<"provider_profiles">;
export type ProviderFavoriteRow = Tables<"provider_favorites">;
export type QualificationRow = Tables<"qualifications">;

/**
 * Sanitized public projection view (`public.public_qualifications`) that omits
 * private `document_storage_path`, `document_file_name`, and `verified_by`.
 */
export interface PublicQualificationViewRow {
  id: string;
  provider_id: string;
  title: string;
  institution_name: string;
  credential_type: QualificationType;
  issue_year: number | null;
  has_supporting_document: boolean;
  verification_status: QualificationVerificationStatus;
  verified_at: string | null;
  created_at: string;
}

export type ServiceRow = Tables<"services">;
export type PortfolioItemRow = Tables<"portfolio_items">;
export type ReviewRow = Tables<"reviews">;
export type ServiceRequestRow = Tables<"service_requests">;
export type RequestDeliveryRow = Tables<"request_deliveries">;
export type RequestDeliveryFileRow = Tables<"request_delivery_files">;
export type RequestDeadlineExtensionRow = Tables<"request_deadline_extensions">;
export type RequestDeadlineReminderRow = Tables<"request_deadline_reminders">;
export type RequestDisputeRow = Tables<"request_disputes">;
export type RequestMessageRow = Tables<"request_messages">;
export type RequestChatReadStateRow = Tables<"request_chat_read_states">;
export type RequestStatusHistoryRow = Tables<"request_status_history">;
export type NotificationRow = Tables<"notifications">;
export type ProviderPaymentMethodRow = Tables<"provider_payment_methods">;
export type PaymentReceiptRow = Tables<"payment_receipts">;
export type PaymentReceiptAuditLogRow = Tables<"payment_receipt_audit_logs">;
export type EmailOtpChallengeRow = Tables<"email_otp_challenges">;
export type AiUsageLogRow = Tables<"ai_usage_logs">;
