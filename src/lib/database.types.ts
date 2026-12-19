
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "account_action": {
                  Row: {
                    "action": Database["public"]['Enums']["account_action_kind"],"actor_id": string,"created_at": string,"id": string,"seq": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": Database["public"]['Enums']["account_action_kind"],"actor_id": string,"created_at"?: string,"id"?: string,"seq"?: never,"user_id": string
                  }
                  Update: {
                    "action"?: Database["public"]['Enums']["account_action_kind"],"actor_id"?: string,"created_at"?: string,"id"?: string,"seq"?: never,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"account_domain_change": {
                  Row: {
                    "action": Database["public"]['Enums']["grant_action"],"actor_id": string,"created_at": string,"domain": Database["public"]['Enums']["trade_domain"],"id": string,"seq": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": Database["public"]['Enums']["grant_action"],"actor_id"?: string,"created_at"?: string,"domain": Database["public"]['Enums']["trade_domain"],"id"?: string,"seq"?: never,"user_id": string
                  }
                  Update: {
                    "action"?: Database["public"]['Enums']["grant_action"],"actor_id"?: string,"created_at"?: string,"domain"?: Database["public"]['Enums']["trade_domain"],"id"?: string,"seq"?: never,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"api_call": {
                  Row: {
                    "id": string,"operation": string,"project_id": string | null,"refused": string | null,"scope": Database["public"]['Enums']["api_scope"],"seq": number,"started_at": string,"token_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"operation": string,"project_id"?: string | null,"refused"?: string | null,"scope": Database["public"]['Enums']["api_scope"],"seq"?: never,"started_at"?: string,"token_id": string,"user_id": string
                  }
                  Update: {
                    "id"?: string,"operation"?: string,"project_id"?: string | null,"refused"?: string | null,"scope"?: Database["public"]['Enums']["api_scope"],"seq"?: never,"started_at"?: string,"token_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "api_call_token_id_fkey"
      columns: ["token_id"]
isOneToOne: false
      referencedRelation: "api_token"
      referencedColumns: ["id"]
    }
                  ]
                },"api_call_end": {
                  Row: {
                    "call_id": string,"duration_ms": number,"ended_at": string,"id": string,"items": number,"model_calls": number,"response_bytes": number,"seq": number,"status": number
                  }
                  ComputedFields: never
                  Insert: {
                    "call_id": string,"duration_ms": number,"ended_at"?: string,"id"?: string,"items": number,"model_calls": number,"response_bytes": number,"seq"?: never,"status": number
                  }
                  Update: {
                    "call_id"?: string,"duration_ms"?: number,"ended_at"?: string,"id"?: string,"items"?: number,"model_calls"?: number,"response_bytes"?: number,"seq"?: never,"status"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "api_call_end_call_id_fkey"
      columns: ["call_id"]
isOneToOne: true
      referencedRelation: "api_call"
      referencedColumns: ["id"]
    }
                  ]
                },"api_call_model": {
                  Row: {
                    "call_id": string,"seq": number,"spent_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "call_id": string,"seq"?: never,"spent_at"?: string,"user_id": string
                  }
                  Update: {
                    "call_id"?: string,"seq"?: never,"spent_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "api_call_model_call_id_fkey"
      columns: ["call_id"]
isOneToOne: false
      referencedRelation: "api_call"
      referencedColumns: ["id"]
    }
                  ]
                },"api_limit": {
                  Row: {
                    "analyses_per_day": number,"calls_per_minute": number,"created_at": string,"created_by": string,"id": string,"operator_name": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "analyses_per_day": number,"calls_per_minute": number,"created_at"?: string,"created_by": string,"id"?: string,"operator_name": string,"seq"?: never
                  }
                  Update: {
                    "analyses_per_day"?: number,"calls_per_minute"?: number,"created_at"?: string,"created_by"?: string,"id"?: string,"operator_name"?: string,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"api_member_setting": {
                  Row: {
                    "created_at": string,"created_by": string,"id": string,"members_allowed": boolean,"operator_name": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"id"?: string,"members_allowed": boolean,"operator_name": string,"seq"?: never
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"id"?: string,"members_allowed"?: boolean,"operator_name"?: string,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"api_setting": {
                  Row: {
                    "created_at": string,"created_by": string,"enabled": boolean,"id": string,"operator_name": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"enabled": boolean,"id"?: string,"operator_name": string,"seq"?: never
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"enabled"?: boolean,"id"?: string,"operator_name"?: string,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"api_token": {
                  Row: {
                    "created_aal": string,"created_at": string,"expires_at": string,"hash": string,"id": string,"made_by_admin": boolean,"name": string,"prefix": string,"project_ids": (string)[] | null,"scopes": (Database["public"]['Enums']["api_scope"])[],"seq": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_aal": string,"created_at"?: string,"expires_at": string,"hash": string,"id"?: string,"made_by_admin"?: boolean,"name": string,"prefix": string,"project_ids"?: (string)[] | null,"scopes": (Database["public"]['Enums']["api_scope"])[],"seq"?: never,"user_id": string
                  }
                  Update: {
                    "created_aal"?: string,"created_at"?: string,"expires_at"?: string,"hash"?: string,"id"?: string,"made_by_admin"?: boolean,"name"?: string,"prefix"?: string,"project_ids"?: (string)[] | null,"scopes"?: (Database["public"]['Enums']["api_scope"])[],"seq"?: never,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"api_token_revocation": {
                  Row: {
                    "by_admin": boolean,"id": string,"revoked_at": string,"revoked_by": string,"seq": number,"token_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "by_admin": boolean,"id"?: string,"revoked_at"?: string,"revoked_by": string,"seq"?: never,"token_id": string
                  }
                  Update: {
                    "by_admin"?: boolean,"id"?: string,"revoked_at"?: string,"revoked_by"?: string,"seq"?: never,"token_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "api_token_revocation_token_id_fkey"
      columns: ["token_id"]
isOneToOne: true
      referencedRelation: "api_token"
      referencedColumns: ["id"]
    }
                  ]
                },"approval_form_line": {
                  Row: {
                    "article": string | null,"author_id": string,"created_at": string,"datasheet_row_id": string,"difference": string | null,"document_id": string,"id": string,"project_id": string,"proposed": string | null,"required": string | null,"seq": number,"status": Database["public"]['Enums']["approval_line_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "article"?: string | null,"author_id"?: string,"created_at"?: string,"datasheet_row_id": string,"difference"?: string | null,"document_id": string,"id"?: string,"project_id": string,"proposed"?: string | null,"required"?: string | null,"seq"?: never,"status": Database["public"]['Enums']["approval_line_status"]
                  }
                  Update: {
                    "article"?: string | null,"author_id"?: string,"created_at"?: string,"datasheet_row_id"?: string,"difference"?: string | null,"document_id"?: string,"id"?: string,"project_id"?: string,"proposed"?: string | null,"required"?: string | null,"seq"?: never,"status"?: Database["public"]['Enums']["approval_line_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "approval_form_line_datasheet_row_id_fkey"
      columns: ["datasheet_row_id"]
isOneToOne: false
      referencedRelation: "datasheet_row"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "approval_form_line_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "approval_form_line_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"approval_form_request": {
                  Row: {
                    "author_id": string,"created_at": string,"designation": string,"document_id": string,"id": string,"make_model": string | null,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"created_at"?: string,"designation": string,"document_id": string,"id"?: string,"make_model"?: string | null,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"designation"?: string,"document_id"?: string,"id"?: string,"make_model"?: string | null,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "approval_form_request_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "approval_form_request_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"approval_form_template": {
                  Row: {
                    "columns": NonNullable<Json>,"created_at": string,"created_by": string,"first_row": number,"header_cells": NonNullable<Json>,"id": string,"last_row": number,"project_id": string,"seq": number,"sheet": string
                  }
                  ComputedFields: never
                  Insert: {
                    "columns": NonNullable<Json>,"created_at"?: string,"created_by"?: string,"first_row": number,"header_cells": NonNullable<Json>,"id"?: string,"last_row": number,"project_id": string,"seq"?: never,"sheet": string
                  }
                  Update: {
                    "columns"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string,"first_row"?: number,"header_cells"?: NonNullable<Json>,"id"?: string,"last_row"?: number,"project_id"?: string,"seq"?: never,"sheet"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "approval_form_template_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"arrival_analysis": {
                  Row: {
                    "created_at": string,"depositor_id": string,"document_id": string,"entry_id": string,"file_id": string,"id": string,"kind": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"depositor_id": string,"document_id": string,"entry_id": string,"file_id": string,"id"?: string,"kind": string,"project_id": string
                  }
                  Update: {
                    "created_at"?: string,"depositor_id"?: string,"document_id"?: string,"entry_id"?: string,"file_id"?: string,"id"?: string,"kind"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "arrival_analysis_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "arrival_analysis_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "arrival_analysis_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "arrival_analysis_file_id_fkey"
      columns: ["file_id"]
isOneToOne: false
      referencedRelation: "index_file"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "arrival_analysis_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"arrival_attempt": {
                  Row: {
                    "analysis_id": string,"author_id": string | null,"counts": NonNullable<Json>,"created_at": string,"entry_id": string,"error_code": string | null,"id": string,"lease_until": string | null,"outcome": string,"project_id": string,"seq": number,"token": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"author_id"?: string | null,"counts"?: NonNullable<Json>,"created_at"?: string,"entry_id": string,"error_code"?: string | null,"id"?: string,"lease_until"?: string | null,"outcome": string,"project_id": string,"seq"?: never,"token"?: string | null
                  }
                  Update: {
                    "analysis_id"?: string,"author_id"?: string | null,"counts"?: NonNullable<Json>,"created_at"?: string,"entry_id"?: string,"error_code"?: string | null,"id"?: string,"lease_until"?: string | null,"outcome"?: string,"project_id"?: string,"seq"?: never,"token"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "arrival_attempt_analysis_id_project_id_fkey"
      columns: ["analysis_id","project_id"]
isOneToOne: false
      referencedRelation: "arrival_analysis"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"arrival_finding": {
                  Row: {
                    "analysis_id": string,"created_at": string,"detail": NonNullable<Json>,"document_id": string,"entry_id": string,"id": string,"kind": string,"ordinal": number,"project_id": string,"sources": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"created_at"?: string,"detail": NonNullable<Json>,"document_id": string,"entry_id": string,"id"?: string,"kind": string,"ordinal": number,"project_id": string,"sources": NonNullable<Json>
                  }
                  Update: {
                    "analysis_id"?: string,"created_at"?: string,"detail"?: NonNullable<Json>,"document_id"?: string,"entry_id"?: string,"id"?: string,"kind"?: string,"ordinal"?: number,"project_id"?: string,"sources"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "arrival_finding_analysis_id_project_id_fkey"
      columns: ["analysis_id","project_id"]
isOneToOne: false
      referencedRelation: "arrival_analysis"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"arrival_setting": {
                  Row: {
                    "author_id": string,"created_at": string,"id": string,"model_analyses": boolean,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"model_analyses": boolean,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"model_analyses"?: boolean,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"assessment": {
                  Row: {
                    "author_id": string,"comment_id": string,"contract_status": Database["public"]['Enums']["contract_status"],"created_at": string,"duration_ms": number | null,"id": string,"input_tokens": number | null,"missing_information": string | null,"model": string | null,"origin": Database["public"]['Enums']["assessment_origin"],"output_tokens": number | null,"project_id": string,"prompt_version": string | null,"proposed_reply": string,"revises_id": string | null,"run_id": string | null,"seq": number,"status": Database["public"]['Enums']["assessment_status"],"technical_merit": Database["public"]['Enums']["technical_merit"],"undetermined_reason": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"comment_id": string,"contract_status": Database["public"]['Enums']["contract_status"],"created_at"?: string,"duration_ms"?: number | null,"id"?: string,"input_tokens"?: number | null,"missing_information"?: string | null,"model"?: string | null,"origin": Database["public"]['Enums']["assessment_origin"],"output_tokens"?: number | null,"project_id": string,"prompt_version"?: string | null,"proposed_reply"?: string,"revises_id"?: string | null,"run_id"?: string | null,"seq"?: never,"status": Database["public"]['Enums']["assessment_status"],"technical_merit": Database["public"]['Enums']["technical_merit"],"undetermined_reason"?: string | null
                  }
                  Update: {
                    "author_id"?: string,"comment_id"?: string,"contract_status"?: Database["public"]['Enums']["contract_status"],"created_at"?: string,"duration_ms"?: number | null,"id"?: string,"input_tokens"?: number | null,"missing_information"?: string | null,"model"?: string | null,"origin"?: Database["public"]['Enums']["assessment_origin"],"output_tokens"?: number | null,"project_id"?: string,"prompt_version"?: string | null,"proposed_reply"?: string,"revises_id"?: string | null,"run_id"?: string | null,"seq"?: never,"status"?: Database["public"]['Enums']["assessment_status"],"technical_merit"?: Database["public"]['Enums']["technical_merit"],"undetermined_reason"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "assessment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "assessment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "assessment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "assessment_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "assessment_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "assessment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "assessment_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "current_assessment"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"assistant_exchange": {
                  Row: {
                    "as_of": string,"asked_at": string,"asked_by": string,"content_digest": string,"contradictions": NonNullable<Json>,"filters": NonNullable<Json>,"fixed": (string)[],"id": string,"kind": string,"model": string | null,"model_called": boolean,"passages": (string)[],"preset": Json | null,"project_id": string,"prompt_version": string,"question": string | null,"recorded_at": string,"register_entry_id": string | null,"removed": NonNullable<Json>,"searched": Json | null,"sentences": NonNullable<Json>,"seq": number,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "as_of": string,"asked_at"?: string,"asked_by"?: string,"content_digest"?: string,"contradictions"?: NonNullable<Json>,"filters"?: NonNullable<Json>,"fixed"?: (string)[],"id"?: string,"kind": string,"model"?: string | null,"model_called": boolean,"passages"?: (string)[],"preset"?: Json | null,"project_id": string,"prompt_version": string,"question"?: string | null,"recorded_at": string,"register_entry_id"?: string | null,"removed"?: NonNullable<Json>,"searched"?: Json | null,"sentences"?: NonNullable<Json>,"seq"?: never,"status": string
                  }
                  Update: {
                    "as_of"?: string,"asked_at"?: string,"asked_by"?: string,"content_digest"?: string,"contradictions"?: NonNullable<Json>,"filters"?: NonNullable<Json>,"fixed"?: (string)[],"id"?: string,"kind"?: string,"model"?: string | null,"model_called"?: boolean,"passages"?: (string)[],"preset"?: Json | null,"project_id"?: string,"prompt_version"?: string,"question"?: string | null,"recorded_at"?: string,"register_entry_id"?: string | null,"removed"?: NonNullable<Json>,"searched"?: Json | null,"sentences"?: NonNullable<Json>,"seq"?: never,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "assistant_exchange_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "assistant_exchange_register_entry_id_fkey"
      columns: ["register_entry_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "assistant_exchange_register_entry_id_fkey"
      columns: ["register_entry_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id"]
    }
                  ]
                },"audit_event": {
                  Row: {
                    "action": string,"actor_id": string | null,"created_at": string,"hash": string,"payload": string,"prev_hash": string,"project_id": string | null,"row_id": string,"seq": number,"snapshot_digest": string | null,"table_name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"created_at"?: string,"hash": string,"payload": string,"prev_hash": string,"project_id"?: string | null,"row_id": string,"seq"?: never,"snapshot_digest"?: string | null,"table_name": string
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"created_at"?: string,"hash"?: string,"payload"?: string,"prev_hash"?: string,"project_id"?: string | null,"row_id"?: string,"seq"?: never,"snapshot_digest"?: string | null,"table_name"?: string
                  }
                  Relationships: [
                    
                  ]
                },"baseline_entry": {
                  Row: {
                    "content_digest": string,"document_id": string,"effective_on": string | null,"id": string,"in_baseline": boolean,"origin": Database["public"]['Enums']["baseline_origin"],"phase": Database["public"]['Enums']["fragment_phase"],"project_id": string,"reason": string | null,"recorded_at": string,"recorded_by": string | null,"seq": number,"superseded_by_document_id": string | null,"supersedes_id": string | null,"baseline_entry_digest": string | null
                  }
                  ComputedFields: "baseline_entry_digest"
                  Insert: {
                    "content_digest": string,"document_id": string,"effective_on"?: string | null,"id"?: string,"in_baseline": boolean,"origin"?: Database["public"]['Enums']["baseline_origin"],"phase"?: Database["public"]['Enums']["fragment_phase"],"project_id": string,"reason"?: string | null,"recorded_at"?: string,"recorded_by"?: string | null,"seq"?: never,"superseded_by_document_id"?: string | null,"supersedes_id"?: string | null
                  }
                  Update: {
                    "content_digest"?: string,"document_id"?: string,"effective_on"?: string | null,"id"?: string,"in_baseline"?: boolean,"origin"?: Database["public"]['Enums']["baseline_origin"],"phase"?: Database["public"]['Enums']["fragment_phase"],"project_id"?: string,"reason"?: string | null,"recorded_at"?: string,"recorded_by"?: string | null,"seq"?: never,"superseded_by_document_id"?: string | null,"supersedes_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "baseline_entry_document_id_project_id_phase_fkey"
      columns: ["document_id","project_id","phase"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id","phase"]
    },{
      foreignKeyName: "baseline_entry_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "baseline_entry_superseded_by_fkey"
      columns: ["superseded_by_document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_entry_supersedes_id_document_id_fkey"
      columns: ["supersedes_id","document_id"]
isOneToOne: false
      referencedRelation: "baseline_entry"
      referencedColumns: ["id","document_id"]
    }
                  ]
                },"baseline_finding": {
                  Row: {
                    "actor_id": string,"created_at": string,"detail": NonNullable<Json>,"finding_key": string,"fire_safety": boolean,"id": string,"key_version": number,"kind": Database["public"]['Enums']["review_finding_kind"],"object_key": string,"pass": Database["public"]['Enums']["review_pass"],"project_id": string,"review_id": string,"seq": number,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"created_at"?: string,"detail"?: NonNullable<Json>,"finding_key": string,"fire_safety": boolean,"id"?: string,"key_version"?: number,"kind": Database["public"]['Enums']["review_finding_kind"],"object_key": string,"pass": Database["public"]['Enums']["review_pass"],"project_id": string,"review_id": string,"seq"?: never,"work_package_id"?: string | null
                  }
                  Update: {
                    "actor_id"?: string,"created_at"?: string,"detail"?: NonNullable<Json>,"finding_key"?: string,"fire_safety"?: boolean,"id"?: string,"key_version"?: number,"kind"?: Database["public"]['Enums']["review_finding_kind"],"object_key"?: string,"pass"?: Database["public"]['Enums']["review_pass"],"project_id"?: string,"review_id"?: string,"seq"?: never,"work_package_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "baseline_finding_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "baseline_finding_review_id_project_id_fkey"
      columns: ["review_id","project_id"]
isOneToOne: false
      referencedRelation: "baseline_review"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_finding_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"baseline_finding_check": {
                  Row: {
                    "author_id": string,"check_id": string,"created_at": string,"deliverable_id": string,"finding_id": string,"finding_key": string,"id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"check_id": string,"created_at"?: string,"deliverable_id": string,"finding_id": string,"finding_key": string,"id"?: string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"check_id"?: string,"created_at"?: string,"deliverable_id"?: string,"finding_id"?: string,"finding_key"?: string,"id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "baseline_finding_check_check_id_project_id_fkey"
      columns: ["check_id","project_id"]
isOneToOne: false
      referencedRelation: "rule_check"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_finding_check_deliverable_id_project_id_fkey"
      columns: ["deliverable_id","project_id"]
isOneToOne: false
      referencedRelation: "deliverable"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_finding_check_finding_id_project_id_fkey"
      columns: ["finding_id","project_id"]
isOneToOne: false
      referencedRelation: "baseline_finding"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_finding_check_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"baseline_finding_source": {
                  Row: {
                    "document_id": string,"finding_id": string,"fragment_id": string | null,"ordinal": number,"passage": string | null,"project_id": string,"tag_occurrence_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "document_id": string,"finding_id": string,"fragment_id"?: string | null,"ordinal": number,"passage"?: string | null,"project_id": string,"tag_occurrence_id"?: string | null
                  }
                  Update: {
                    "document_id"?: string,"finding_id"?: string,"fragment_id"?: string | null,"ordinal"?: number,"passage"?: string | null,"project_id"?: string,"tag_occurrence_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "baseline_finding_source_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_finding_source_finding_id_project_id_fkey"
      columns: ["finding_id","project_id"]
isOneToOne: false
      referencedRelation: "baseline_finding"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_finding_source_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_finding_source_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_finding_source_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "baseline_finding_source_tag_occurrence_id_fkey"
      columns: ["tag_occurrence_id"]
isOneToOne: false
      referencedRelation: "tag_occurrence"
      referencedColumns: ["id"]
    }
                  ]
                },"baseline_finding_triage": {
                  Row: {
                    "comment": string | null,"decided_at": string,"decided_by": string,"finding_id": string,"finding_key": string,"id": string,"project_id": string,"reason": Database["public"]['Enums']["review_dismiss_reason"] | null,"requirement_version_id": string | null,"seq": number,"status": Database["public"]['Enums']["review_triage"]
                  }
                  ComputedFields: never
                  Insert: {
                    "comment"?: string | null,"decided_at"?: string,"decided_by"?: string,"finding_id": string,"finding_key": string,"id"?: string,"project_id": string,"reason"?: Database["public"]['Enums']["review_dismiss_reason"] | null,"requirement_version_id"?: string | null,"seq"?: never,"status": Database["public"]['Enums']["review_triage"]
                  }
                  Update: {
                    "comment"?: string | null,"decided_at"?: string,"decided_by"?: string,"finding_id"?: string,"finding_key"?: string,"id"?: string,"project_id"?: string,"reason"?: Database["public"]['Enums']["review_dismiss_reason"] | null,"requirement_version_id"?: string | null,"seq"?: never,"status"?: Database["public"]['Enums']["review_triage"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "baseline_finding_triage_finding_id_project_id_fkey"
      columns: ["finding_id","project_id"]
isOneToOne: false
      referencedRelation: "baseline_finding"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_finding_triage_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "baseline_finding_triage_requirement_version_id_fkey"
      columns: ["requirement_version_id"]
isOneToOne: false
      referencedRelation: "current_requirement"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "baseline_finding_triage_requirement_version_id_fkey"
      columns: ["requirement_version_id"]
isOneToOne: false
      referencedRelation: "requirement_decision"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "baseline_finding_triage_requirement_version_id_fkey"
      columns: ["requirement_version_id"]
isOneToOne: false
      referencedRelation: "requirement_version"
      referencedColumns: ["id"]
    }
                  ]
                },"baseline_review": {
                  Row: {
                    "call_cap": number,"effective_on": string,"id": string,"passes": (Database["public"]['Enums']["review_pass"])[],"piece_list_id": string | null,"precedence_order_id": string | null,"previous_id": string | null,"project_id": string,"seq": number,"started_at": string,"started_by": string,"versions": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "call_cap": number,"effective_on": string,"id"?: string,"passes": (Database["public"]['Enums']["review_pass"])[],"piece_list_id"?: string | null,"precedence_order_id"?: string | null,"previous_id"?: string | null,"project_id": string,"seq"?: never,"started_at"?: string,"started_by"?: string,"versions"?: NonNullable<Json>
                  }
                  Update: {
                    "call_cap"?: number,"effective_on"?: string,"id"?: string,"passes"?: (Database["public"]['Enums']["review_pass"])[],"piece_list_id"?: string | null,"precedence_order_id"?: string | null,"previous_id"?: string | null,"project_id"?: string,"seq"?: never,"started_at"?: string,"started_by"?: string,"versions"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "baseline_review_piece_list_id_project_id_fkey"
      columns: ["piece_list_id","project_id"]
isOneToOne: false
      referencedRelation: "piece_list"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_review_precedence_order_id_project_id_fkey"
      columns: ["precedence_order_id","project_id"]
isOneToOne: false
      referencedRelation: "precedence_order"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_review_previous_id_project_id_fkey"
      columns: ["previous_id","project_id"]
isOneToOne: false
      referencedRelation: "baseline_review"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_review_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"baseline_review_document": {
                  Row: {
                    "document_id": string,"piece_kind": Database["public"]['Enums']["piece_kind"],"project_id": string,"review_id": string,"sha256": string
                  }
                  ComputedFields: never
                  Insert: {
                    "document_id": string,"piece_kind": Database["public"]['Enums']["piece_kind"],"project_id": string,"review_id": string,"sha256": string
                  }
                  Update: {
                    "document_id"?: string,"piece_kind"?: Database["public"]['Enums']["piece_kind"],"project_id"?: string,"review_id"?: string,"sha256"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "baseline_review_document_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_review_document_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "baseline_review_document_review_id_project_id_fkey"
      columns: ["review_id","project_id"]
isOneToOne: false
      referencedRelation: "baseline_review"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"baseline_review_lease": {
                  Row: {
                    "holder": string,"project_id": string,"review_id": string,"token": string,"until": string
                  }
                  ComputedFields: never
                  Insert: {
                    "holder": string,"project_id": string,"review_id": string,"token": string,"until": string
                  }
                  Update: {
                    "holder"?: string,"project_id"?: string,"review_id"?: string,"token"?: string,"until"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "baseline_review_lease_project_id_fkey"
      columns: ["project_id"]
isOneToOne: true
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "baseline_review_lease_review_id_project_id_fkey"
      columns: ["review_id","project_id"]
isOneToOne: false
      referencedRelation: "baseline_review"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"baseline_review_package": {
                  Row: {
                    "project_id": string,"review_id": string,"work_package_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "project_id": string,"review_id": string,"work_package_id": string
                  }
                  Update: {
                    "project_id"?: string,"review_id"?: string,"work_package_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "baseline_review_package_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "baseline_review_package_review_id_project_id_fkey"
      columns: ["review_id","project_id"]
isOneToOne: false
      referencedRelation: "baseline_review"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "baseline_review_package_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"baseline_review_reading": {
                  Row: {
                    "actor_id": string,"created_at": string,"document_id": string,"fragments": number,"pages": number | null,"pages_without_text": (number)[],"project_id": string,"review_id": string,"rows_read": number | null,"rows_skipped": number | null,"tags": Json | null,"unreadable": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"created_at"?: string,"document_id": string,"fragments": number,"pages"?: number | null,"pages_without_text"?: (number)[],"project_id": string,"review_id": string,"rows_read"?: number | null,"rows_skipped"?: number | null,"tags"?: Json | null,"unreadable"?: string | null
                  }
                  Update: {
                    "actor_id"?: string,"created_at"?: string,"document_id"?: string,"fragments"?: number,"pages"?: number | null,"pages_without_text"?: (number)[],"project_id"?: string,"review_id"?: string,"rows_read"?: number | null,"rows_skipped"?: number | null,"tags"?: Json | null,"unreadable"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "baseline_review_reading_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "baseline_review_reading_review_id_document_id_fkey"
      columns: ["review_id","document_id"]
isOneToOne: true
      referencedRelation: "baseline_review_document"
      referencedColumns: ["review_id","document_id"]
    }
                  ]
                },"baseline_review_step": {
                  Row: {
                    "actor_id": string,"calls": number,"counts": NonNullable<Json>,"created_at": string,"extra_calls": number,"id": string,"input_tokens": number,"output_tokens": number,"pass": Database["public"]['Enums']["review_pass"] | null,"project_id": string,"reason": string | null,"review_id": string,"seq": number,"state": Database["public"]['Enums']["review_step_state"]
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"calls"?: number,"counts"?: NonNullable<Json>,"created_at"?: string,"extra_calls"?: number,"id"?: string,"input_tokens"?: number,"output_tokens"?: number,"pass"?: Database["public"]['Enums']["review_pass"] | null,"project_id": string,"reason"?: string | null,"review_id": string,"seq"?: never,"state": Database["public"]['Enums']["review_step_state"]
                  }
                  Update: {
                    "actor_id"?: string,"calls"?: number,"counts"?: NonNullable<Json>,"created_at"?: string,"extra_calls"?: number,"id"?: string,"input_tokens"?: number,"output_tokens"?: number,"pass"?: Database["public"]['Enums']["review_pass"] | null,"project_id"?: string,"reason"?: string | null,"review_id"?: string,"seq"?: never,"state"?: Database["public"]['Enums']["review_step_state"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "baseline_review_step_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "baseline_review_step_review_id_project_id_fkey"
      columns: ["review_id","project_id"]
isOneToOne: false
      referencedRelation: "baseline_review"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"bug_report": {
                  Row: {
                    "action": string | null,"app_version": string,"author_id": string,"comment": string,"created_at": string,"id": string,"project_id": string | null,"screen": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "action"?: string | null,"app_version": string,"author_id"?: string,"comment": string,"created_at"?: string,"id"?: string,"project_id"?: string | null,"screen": string,"seq"?: never
                  }
                  Update: {
                    "action"?: string | null,"app_version"?: string,"author_id"?: string,"comment"?: string,"created_at"?: string,"id"?: string,"project_id"?: string | null,"screen"?: string,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"bug_report_send_outcome": {
                  Row: {
                    "id": number,"project_id": string,"receipt": string | null,"recorded_at": string,"sent_id": number,"state": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: never,"project_id": string,"receipt"?: string | null,"recorded_at"?: string,"sent_id": number,"state": string
                  }
                  Update: {
                    "id"?: never,"project_id"?: string,"receipt"?: string | null,"recorded_at"?: string,"sent_id"?: number,"state"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "bug_report_send_outcome_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bug_report_send_outcome_sent_id_fkey"
      columns: ["sent_id"]
isOneToOne: true
      referencedRelation: "bug_report_sent"
      referencedColumns: ["id"]
    }
                  ]
                },"bug_report_sent": {
                  Row: {
                    "action": string,"app_version": string,"bug_report_id": string,"comment": string,"id": number,"locale": string,"project_id": string,"screen": string,"sent_at": string,"sent_by": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"app_version": string,"bug_report_id": string,"comment": string,"id"?: never,"locale": string,"project_id": string,"screen": string,"sent_at"?: string,"sent_by": string
                  }
                  Update: {
                    "action"?: string,"app_version"?: string,"bug_report_id"?: string,"comment"?: string,"id"?: never,"locale"?: string,"project_id"?: string,"screen"?: string,"sent_at"?: string,"sent_by"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "bug_report_sent_bug_report_id_fkey"
      columns: ["bug_report_id"]
isOneToOne: false
      referencedRelation: "bug_report"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bug_report_sent_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"calibration_setting": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"minimum_m": number,"project_id": string,"seq": number,"window_k": number
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"minimum_m": number,"project_id": string,"seq"?: never,"window_k": number
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"minimum_m"?: number,"project_id"?: string,"seq"?: never,"window_k"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "calibration_setting_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"change_order": {
                  Row: {
                    "created_at": string,"created_by": string,"document_id": string,"number": string,"phase": Database["public"]['Enums']["fragment_phase"],"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string,"document_id": string,"number": string,"phase"?: Database["public"]['Enums']["fragment_phase"],"project_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"document_id"?: string,"number"?: string,"phase"?: Database["public"]['Enums']["fragment_phase"],"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "change_order_document_id_project_id_phase_fkey"
      columns: ["document_id","project_id","phase"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id","phase"]
    },{
      foreignKeyName: "change_order_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"change_order_remark": {
                  Row: {
                    "author_id": string,"comment_id": string,"created_at": string,"document_id": string,"id": string,"linked": boolean,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"comment_id": string,"created_at"?: string,"document_id": string,"id"?: string,"linked": boolean,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"comment_id"?: string,"created_at"?: string,"document_id"?: string,"id"?: string,"linked"?: boolean,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "change_order_remark_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "change_order_remark_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "change_order_remark_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "change_order_remark_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "change_order"
      referencedColumns: ["document_id","project_id"]
    },{
      foreignKeyName: "change_order_remark_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"change_order_status_entry": {
                  Row: {
                    "author_id": string,"document_id": string,"effective_on": string | null,"id": string,"project_id": string,"reason": string,"recorded_at": string,"seq": number,"status": Database["public"]['Enums']["change_order_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"document_id": string,"effective_on"?: string | null,"id"?: string,"project_id": string,"reason": string,"recorded_at"?: string,"seq"?: never,"status": Database["public"]['Enums']["change_order_status"]
                  }
                  Update: {
                    "author_id"?: string,"document_id"?: string,"effective_on"?: string | null,"id"?: string,"project_id"?: string,"reason"?: string,"recorded_at"?: string,"seq"?: never,"status"?: Database["public"]['Enums']["change_order_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "change_order_status_entry_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "change_order"
      referencedColumns: ["document_id","project_id"]
    },{
      foreignKeyName: "change_order_status_entry_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"check_input": {
                  Row: {
                    "author_id": string,"check_id": string,"created_at": string,"document_id": string | null,"fragment_id": string | null,"id": string,"label": string | null,"name": string,"note": string | null,"page": number | null,"passage": string | null,"project_id": string,"rect": Json | null,"revises_id": string | null,"seq": number,"source": Database["public"]['Enums']["value_source"],"status": Database["public"]['Enums']["requirement_status"],"unit": string | null,"value": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"check_id": string,"created_at"?: string,"document_id"?: string | null,"fragment_id"?: string | null,"id"?: string,"label"?: string | null,"name": string,"note"?: string | null,"page"?: number | null,"passage"?: string | null,"project_id": string,"rect"?: Json | null,"revises_id"?: string | null,"seq"?: never,"source": Database["public"]['Enums']["value_source"],"status": Database["public"]['Enums']["requirement_status"],"unit"?: string | null,"value"?: string | null
                  }
                  Update: {
                    "author_id"?: string,"check_id"?: string,"created_at"?: string,"document_id"?: string | null,"fragment_id"?: string | null,"id"?: string,"label"?: string | null,"name"?: string,"note"?: string | null,"page"?: number | null,"passage"?: string | null,"project_id"?: string,"rect"?: Json | null,"revises_id"?: string | null,"seq"?: never,"source"?: Database["public"]['Enums']["value_source"],"status"?: Database["public"]['Enums']["requirement_status"],"unit"?: string | null,"value"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "check_input_check_id_project_id_fkey"
      columns: ["check_id","project_id"]
isOneToOne: false
      referencedRelation: "rule_check"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_input_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_input_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_input_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_input_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "check_input_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "check_input"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_input_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "current_check_input"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"check_result": {
                  Row: {
                    "actor_id": string,"assurance": Database["public"]['Enums']["assurance_level"] | null,"certificate": Json | null,"check_id": string,"created_at": string,"engine_output": Json | null,"id": string,"input_ids": (string)[],"project_id": string,"proof": Json | null,"reason": string | null,"requirement_version_id": string | null,"rule": Database["public"]['Enums']["check_rule"],"rule_version": number | null,"seq": number,"snapshot": Json | null,"snapshot_digest": string | null,"state": Database["public"]['Enums']["check_state"],"unit": string | null,"value_decimal": string | null,"value_den": string | null,"value_num": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"assurance"?: Database["public"]['Enums']["assurance_level"] | null,"certificate"?: Json | null,"check_id": string,"created_at"?: string,"engine_output"?: Json | null,"id"?: string,"input_ids"?: (string)[],"project_id": string,"proof"?: Json | null,"reason"?: string | null,"requirement_version_id"?: string | null,"rule": Database["public"]['Enums']["check_rule"],"rule_version"?: number | null,"seq"?: never,"snapshot"?: Json | null,"snapshot_digest"?: string | null,"state": Database["public"]['Enums']["check_state"],"unit"?: string | null,"value_decimal"?: string | null,"value_den"?: string | null,"value_num"?: string | null
                  }
                  Update: {
                    "actor_id"?: string,"assurance"?: Database["public"]['Enums']["assurance_level"] | null,"certificate"?: Json | null,"check_id"?: string,"created_at"?: string,"engine_output"?: Json | null,"id"?: string,"input_ids"?: (string)[],"project_id"?: string,"proof"?: Json | null,"reason"?: string | null,"requirement_version_id"?: string | null,"rule"?: Database["public"]['Enums']["check_rule"],"rule_version"?: number | null,"seq"?: never,"snapshot"?: Json | null,"snapshot_digest"?: string | null,"state"?: Database["public"]['Enums']["check_state"],"unit"?: string | null,"value_decimal"?: string | null,"value_den"?: string | null,"value_num"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "check_result_check_id_project_id_fkey"
      columns: ["check_id","project_id"]
isOneToOne: false
      referencedRelation: "rule_check"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_result_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "check_result_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "current_requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_result_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_result_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_version"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_result_rule_subject"
      columns: ["rule","rule_version"]
isOneToOne: false
      referencedRelation: "validation_subject"
      referencedColumns: ["rule","version"]
    }
                  ]
                },"check_revalidation": {
                  Row: {
                    "cause": string,"cause_id": string,"check_id": string,"created_at": string,"id": string,"project_id": string,"reason": string,"result_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "cause": string,"cause_id": string,"check_id": string,"created_at"?: string,"id"?: string,"project_id": string,"reason": string,"result_id": string,"seq"?: never
                  }
                  Update: {
                    "cause"?: string,"cause_id"?: string,"check_id"?: string,"created_at"?: string,"id"?: string,"project_id"?: string,"reason"?: string,"result_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "check_revalidation_check_id_project_id_fkey"
      columns: ["check_id","project_id"]
isOneToOne: false
      referencedRelation: "rule_check"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_revalidation_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "check_revalidation_result_id_project_id_fkey"
      columns: ["result_id","project_id"]
isOneToOne: false
      referencedRelation: "check_result"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_revalidation_result_id_project_id_fkey"
      columns: ["result_id","project_id"]
isOneToOne: false
      referencedRelation: "displayed_check_result"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"checklist_item": {
                  Row: {
                    "decided_at": string,"decided_by": string,"entry_kind": Database["public"]['Enums']["register_kind"] | null,"id": string,"text": string,"theme_id": string,"trade": Database["public"]['Enums']["trade"] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"entry_kind"?: Database["public"]['Enums']["register_kind"] | null,"id"?: string,"text": string,"theme_id": string,"trade"?: Database["public"]['Enums']["trade"] | null
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"entry_kind"?: Database["public"]['Enums']["register_kind"] | null,"id"?: string,"text"?: string,"theme_id"?: string,"trade"?: Database["public"]['Enums']["trade"] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "checklist_item_theme_id_fkey"
      columns: ["theme_id"]
isOneToOne: false
      referencedRelation: "remark_theme"
      referencedColumns: ["id"]
    }
                  ]
                },"checklist_item_state": {
                  Row: {
                    "active": boolean,"decided_at": string,"decided_by": string,"id": string,"item_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "active": boolean,"decided_at"?: string,"decided_by": string,"id"?: string,"item_id": string,"seq"?: never
                  }
                  Update: {
                    "active"?: boolean,"decided_at"?: string,"decided_by"?: string,"id"?: string,"item_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "checklist_item_state_item_id_fkey"
      columns: ["item_id"]
isOneToOne: false
      referencedRelation: "checklist_item"
      referencedColumns: ["id"]
    }
                  ]
                },"checklist_tick": {
                  Row: {
                    "decided_at": string,"decided_by": string,"drafted_event_id": string,"entry_id": string,"id": string,"item_id": string,"mark": Database["public"]['Enums']["checklist_mark"],"note": string | null,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"drafted_event_id": string,"entry_id": string,"id"?: string,"item_id": string,"mark": Database["public"]['Enums']["checklist_mark"],"note"?: string | null,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"drafted_event_id"?: string,"entry_id"?: string,"id"?: string,"item_id"?: string,"mark"?: Database["public"]['Enums']["checklist_mark"],"note"?: string | null,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "checklist_tick_drafted_event_id_fkey"
      columns: ["drafted_event_id"]
isOneToOne: false
      referencedRelation: "register_index_event"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "checklist_tick_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "checklist_tick_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "checklist_tick_item_id_fkey"
      columns: ["item_id"]
isOneToOne: false
      referencedRelation: "checklist_item"
      referencedColumns: ["id"]
    }
                  ]
                },"citation": {
                  Row: {
                    "assessment_id": string,"fragment_id": string,"ordinal": number,"passage": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assessment_id": string,"fragment_id": string,"ordinal": number,"passage": string,"project_id": string
                  }
                  Update: {
                    "assessment_id"?: string,"fragment_id"?: string,"ordinal"?: number,"passage"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "citation_assessment_id_project_id_fkey"
      columns: ["assessment_id","project_id"]
isOneToOne: false
      referencedRelation: "assessment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "citation_assessment_id_project_id_fkey"
      columns: ["assessment_id","project_id"]
isOneToOne: false
      referencedRelation: "current_assessment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "citation_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "citation_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "citation_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"classification_pattern": {
                  Row: {
                    "created_at": string,"created_by": string,"id": string,"kind": Database["public"]['Enums']["piece_kind"],"operator_name": string,"position": number,"seq": number,"token": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"id"?: string,"kind": Database["public"]['Enums']["piece_kind"],"operator_name": string,"position": number,"seq"?: never,"token": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["piece_kind"],"operator_name"?: string,"position"?: number,"seq"?: never,"token"?: string
                  }
                  Relationships: [
                    
                  ]
                },"classification_pattern_refusal": {
                  Row: {
                    "created_at": string,"created_by": string,"id": string,"kind": Database["public"]['Enums']["piece_kind"],"operator_name": string,"position": number,"seq": number,"token": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"id"?: string,"kind": Database["public"]['Enums']["piece_kind"],"operator_name": string,"position": number,"seq"?: never,"token": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["piece_kind"],"operator_name"?: string,"position"?: number,"seq"?: never,"token"?: string
                  }
                  Relationships: [
                    
                  ]
                },"classification_pattern_withdrawal": {
                  Row: {
                    "created_at": string,"created_by": string,"id": string | null,"operator_name": string,"pattern_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"id"?: never,"operator_name": string,"pattern_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"id"?: never,"operator_name"?: string,"pattern_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "classification_pattern_withdrawal_pattern_id_fkey"
      columns: ["pattern_id"]
isOneToOne: true
      referencedRelation: "classification_pattern"
      referencedColumns: ["id"]
    }
                  ]
                },"classification_report_send_outcome": {
                  Row: {
                    "id": number,"receipt": string | null,"recorded_at": string,"sent_id": number,"state": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: never,"receipt"?: string | null,"recorded_at"?: string,"sent_id": number,"state": string
                  }
                  Update: {
                    "id"?: never,"receipt"?: string | null,"recorded_at"?: string,"sent_id"?: number,"state"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "classification_report_send_outcome_sent_id_fkey"
      columns: ["sent_id"]
isOneToOne: true
      referencedRelation: "classification_report_sent"
      referencedColumns: ["id"]
    }
                  ]
                },"classification_report_sent": {
                  Row: {
                    "body": NonNullable<Json>,"id": number,"sent_at": string,"sent_by": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": NonNullable<Json>,"id"?: never,"sent_at"?: string,"sent_by": string
                  }
                  Update: {
                    "body"?: NonNullable<Json>,"id"?: never,"sent_at"?: string,"sent_by"?: string
                  }
                  Relationships: [
                    
                  ]
                },"classification_reproposal": {
                  Row: {
                    "created_at": string,"created_by": string,"document_id": string | null,"id": string,"intake_file_id": string | null,"kind": Database["public"]['Enums']["piece_kind"] | null,"kind_label": string | null,"model": string | null,"origin": Database["public"]['Enums']["intake_origin"] | null,"pattern_id": string | null,"project_id": string,"prompt_version": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"document_id"?: string | null,"id"?: string,"intake_file_id"?: string | null,"kind"?: Database["public"]['Enums']["piece_kind"] | null,"kind_label"?: string | null,"model"?: string | null,"origin"?: Database["public"]['Enums']["intake_origin"] | null,"pattern_id"?: string | null,"project_id": string,"prompt_version"?: string | null,"seq"?: never
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"document_id"?: string | null,"id"?: string,"intake_file_id"?: string | null,"kind"?: Database["public"]['Enums']["piece_kind"] | null,"kind_label"?: string | null,"model"?: string | null,"origin"?: Database["public"]['Enums']["intake_origin"] | null,"pattern_id"?: string | null,"project_id"?: string,"prompt_version"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "classification_reproposal_document_id_fkey"
      columns: ["document_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "classification_reproposal_intake_file_id_fkey"
      columns: ["intake_file_id"]
isOneToOne: false
      referencedRelation: "intake_file"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "classification_reproposal_pattern_id_fkey"
      columns: ["pattern_id"]
isOneToOne: false
      referencedRelation: "classification_pattern"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "classification_reproposal_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"comment": {
                  Row: {
                    "anchor": NonNullable<Json>,"author": string | null,"bcf_status": string | null,"bcf_type": string | null,"created_at": string,"document_id": string,"element_ids": (string)[] | null,"id": string,"item_mark": string | null,"mapped_due_on": string | null,"mapped_due_text": string | null,"mapped_work_package": string | null,"model_file": string | null,"ordinal": number,"original_text": string,"parent_id": string | null,"project_id": string,"reviewed_document": string | null,"snapshot_path": string | null,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "anchor": NonNullable<Json>,"author"?: string | null,"bcf_status"?: string | null,"bcf_type"?: string | null,"created_at"?: string,"document_id": string,"element_ids"?: (string)[] | null,"id"?: string,"item_mark"?: string | null,"mapped_due_on"?: string | null,"mapped_due_text"?: string | null,"mapped_work_package"?: string | null,"model_file"?: string | null,"ordinal": number,"original_text": string,"parent_id"?: string | null,"project_id": string,"reviewed_document"?: string | null,"snapshot_path"?: string | null,"work_package_id"?: string | null
                  }
                  Update: {
                    "anchor"?: NonNullable<Json>,"author"?: string | null,"bcf_status"?: string | null,"bcf_type"?: string | null,"created_at"?: string,"document_id"?: string,"element_ids"?: (string)[] | null,"id"?: string,"item_mark"?: string | null,"mapped_due_on"?: string | null,"mapped_due_text"?: string | null,"mapped_work_package"?: string | null,"model_file"?: string | null,"ordinal"?: number,"original_text"?: string,"parent_id"?: string | null,"project_id"?: string,"reviewed_document"?: string | null,"snapshot_path"?: string | null,"work_package_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "comment_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "comment_parent_id_project_id_fkey"
      columns: ["parent_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "comment_parent_id_project_id_fkey"
      columns: ["parent_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "comment_parent_id_project_id_fkey"
      columns: ["parent_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "comment_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"comment_ocr": {
                  Row: {
                    "comment_id": string,"confidence": number | null,"created_at": string,"engine": string,"origin": Database["public"]['Enums']["ocr_zone_origin"],"project_id": string,"word_count": number,"words": string,"zone": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "comment_id": string,"confidence"?: number | null,"created_at"?: string,"engine": string,"origin": Database["public"]['Enums']["ocr_zone_origin"],"project_id": string,"word_count": number,"words"?: string,"zone": NonNullable<Json>
                  }
                  Update: {
                    "comment_id"?: string,"confidence"?: number | null,"created_at"?: string,"engine"?: string,"origin"?: Database["public"]['Enums']["ocr_zone_origin"],"project_id"?: string,"word_count"?: number,"words"?: string,"zone"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "comment_ocr_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "comment_ocr_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "comment_ocr_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "comment_ocr_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"correspondence_row": {
                  Row: {
                    "author_id": string,"created_at": string,"detection_zones": (string)[],"devices": (string)[],"document_id": string,"fragment_id": string | null,"id": string,"passage": string | null,"project_id": string,"safety_zone": string,"seq": number,"withdrawn": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"detection_zones"?: (string)[],"devices"?: (string)[],"document_id": string,"fragment_id"?: string | null,"id"?: string,"passage"?: string | null,"project_id": string,"safety_zone": string,"seq"?: never,"withdrawn"?: boolean
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"detection_zones"?: (string)[],"devices"?: (string)[],"document_id"?: string,"fragment_id"?: string | null,"id"?: string,"passage"?: string | null,"project_id"?: string,"safety_zone"?: string,"seq"?: never,"withdrawn"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "correspondence_row_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "correspondence_row_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "correspondence_row_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "correspondence_row_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"datasheet_comparison": {
                  Row: {
                    "arrival_analysis_id": string | null,"author_id": string | null,"created_at": string,"document_id": string,"entry_id": string,"id": string,"model": string,"outcome": Database["public"]['Enums']["datasheet_outcome"],"project_id": string,"prompt_version": string,"removed": number,"requirement_count": number,"seq": number,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "arrival_analysis_id"?: string | null,"author_id"?: string | null,"created_at"?: string,"document_id": string,"entry_id": string,"id"?: string,"model": string,"outcome": Database["public"]['Enums']["datasheet_outcome"],"project_id": string,"prompt_version": string,"removed": number,"requirement_count": number,"seq"?: never,"work_package_id"?: string | null
                  }
                  Update: {
                    "arrival_analysis_id"?: string | null,"author_id"?: string | null,"created_at"?: string,"document_id"?: string,"entry_id"?: string,"id"?: string,"model"?: string,"outcome"?: Database["public"]['Enums']["datasheet_outcome"],"project_id"?: string,"prompt_version"?: string,"removed"?: number,"requirement_count"?: number,"seq"?: never,"work_package_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "datasheet_comparison_arrival_analysis_id_fkey"
      columns: ["arrival_analysis_id"]
isOneToOne: false
      referencedRelation: "arrival_analysis"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "datasheet_comparison_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "datasheet_comparison_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "datasheet_comparison_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "datasheet_comparison_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"datasheet_fire_safety": {
                  Row: {
                    "author_id": string,"created_at": string,"document_id": string,"entry_id": string,"equipment": boolean | null,"id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"created_at"?: string,"document_id": string,"entry_id": string,"equipment"?: boolean | null,"id"?: string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string,"entry_id"?: string,"equipment"?: boolean | null,"id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "datasheet_fire_safety_document_id_fkey"
      columns: ["document_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "datasheet_fire_safety_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "datasheet_fire_safety_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "datasheet_fire_safety_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"datasheet_row": {
                  Row: {
                    "comparison_id": string,"flag": Database["public"]['Enums']["datasheet_flag"] | null,"fragment_id": string | null,"id": string,"kind": Database["public"]['Enums']["datasheet_row_kind"],"ordinal": number,"passage": string | null,"project_id": string,"requirement_id": string | null,"requirement_passage": string | null,"requirement_version_id": string | null,"unit": string | null,"value": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "comparison_id": string,"flag"?: Database["public"]['Enums']["datasheet_flag"] | null,"fragment_id"?: string | null,"id"?: string,"kind": Database["public"]['Enums']["datasheet_row_kind"],"ordinal": number,"passage"?: string | null,"project_id": string,"requirement_id"?: string | null,"requirement_passage"?: string | null,"requirement_version_id"?: string | null,"unit"?: string | null,"value"?: string | null
                  }
                  Update: {
                    "comparison_id"?: string,"flag"?: Database["public"]['Enums']["datasheet_flag"] | null,"fragment_id"?: string | null,"id"?: string,"kind"?: Database["public"]['Enums']["datasheet_row_kind"],"ordinal"?: number,"passage"?: string | null,"project_id"?: string,"requirement_id"?: string | null,"requirement_passage"?: string | null,"requirement_version_id"?: string | null,"unit"?: string | null,"value"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "datasheet_row_comparison_id_project_id_fkey"
      columns: ["comparison_id","project_id"]
isOneToOne: false
      referencedRelation: "datasheet_comparison"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "datasheet_row_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "datasheet_row_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "datasheet_row_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "datasheet_row_requirement_id_project_id_fkey"
      columns: ["requirement_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "datasheet_row_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "current_requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "datasheet_row_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "datasheet_row_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_version"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"deliverable": {
                  Row: {
                    "created_at": string,"created_by": string,"id": string,"note_document_id": string | null,"project_id": string,"title": string,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string,"id"?: string,"note_document_id"?: string | null,"project_id": string,"title": string,"work_package_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"id"?: string,"note_document_id"?: string | null,"project_id"?: string,"title"?: string,"work_package_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "deliverable_note_document_id_project_id_fkey"
      columns: ["note_document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "deliverable_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "deliverable_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"deployment_admin_grant": {
                  Row: {
                    "action": Database["public"]['Enums']["grant_action"],"created_at": string,"display_name": string,"granted_by_name": string,"id": string,"seq": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": Database["public"]['Enums']["grant_action"],"created_at"?: string,"display_name": string,"granted_by_name": string,"id"?: string,"seq"?: never,"user_id": string
                  }
                  Update: {
                    "action"?: Database["public"]['Enums']["grant_action"],"created_at"?: string,"display_name"?: string,"granted_by_name"?: string,"id"?: string,"seq"?: never,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"deposit_reading": {
                  Row: {
                    "created_at": string,"depositor_id": string | null,"document_id": string | null,"entry_id": string,"file_id": string,"form_check": Json | null,"id": string,"index_label": string,"not_read_count": number | null,"outcome": string,"project_id": string,"reason": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"depositor_id"?: string | null,"document_id"?: string | null,"entry_id": string,"file_id": string,"form_check"?: Json | null,"id"?: string,"index_label": string,"not_read_count"?: number | null,"outcome": string,"project_id": string,"reason"?: string | null,"seq"?: never
                  }
                  Update: {
                    "created_at"?: string,"depositor_id"?: string | null,"document_id"?: string | null,"entry_id"?: string,"file_id"?: string,"form_check"?: Json | null,"id"?: string,"index_label"?: string,"not_read_count"?: number | null,"outcome"?: string,"project_id"?: string,"reason"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "deposit_reading_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "deposit_reading_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "deposit_reading_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "deposit_reading_file_id_fkey"
      columns: ["file_id"]
isOneToOne: false
      referencedRelation: "index_file"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "deposit_reading_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"derogation": {
                  Row: {
                    "author_id": string,"check_id": string,"content_digest": string,"created_at": string,"id": string,"project_id": string,"reason": string,"result_id": string,"revision_id": string,"signature": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"check_id": string,"content_digest": string,"created_at"?: string,"id"?: string,"project_id": string,"reason": string,"result_id": string,"revision_id": string,"signature": string
                  }
                  Update: {
                    "author_id"?: string,"check_id"?: string,"content_digest"?: string,"created_at"?: string,"id"?: string,"project_id"?: string,"reason"?: string,"result_id"?: string,"revision_id"?: string,"signature"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "derogation_check_id_project_id_fkey"
      columns: ["check_id","project_id"]
isOneToOne: false
      referencedRelation: "rule_check"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "derogation_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "derogation_result_id_project_id_fkey"
      columns: ["result_id","project_id"]
isOneToOne: false
      referencedRelation: "check_result"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "derogation_result_id_project_id_fkey"
      columns: ["result_id","project_id"]
isOneToOne: false
      referencedRelation: "displayed_check_result"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "derogation_revision_id_project_id_fkey"
      columns: ["revision_id","project_id"]
isOneToOne: false
      referencedRelation: "revision"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"digest_sent": {
                  Row: {
                    "day": string,"sent_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "day": string,"sent_at"?: string,"user_id": string
                  }
                  Update: {
                    "day"?: string,"sent_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"document": {
                  Row: {
                    "edition_on": string | null,"file_name": string,"id": string,"imported_at": string,"in_force_on": string | null,"index_label": string | null,"language": Database["public"]['Enums']["document_language"],"meeting_number": string | null,"meeting_on": string | null,"phase": Database["public"]['Enums']["fragment_phase"],"piece_kind": Database["public"]['Enums']["piece_kind"] | null,"piece_kind_label": string | null,"project_id": string,"reference_code": string | null,"reference_title": string | null,"register_entry_id": string | null,"sha256": string,"skipped_entries": NonNullable<Json>,"source_entry_count": number | null,"storage_path": string | null,"type": Database["public"]['Enums']["document_type"],"withdrawn_on": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "edition_on"?: string | null,"file_name": string,"id"?: string,"imported_at"?: string,"in_force_on"?: string | null,"index_label"?: string | null,"language"?: Database["public"]['Enums']["document_language"],"meeting_number"?: string | null,"meeting_on"?: string | null,"phase"?: Database["public"]['Enums']["fragment_phase"],"piece_kind"?: Database["public"]['Enums']["piece_kind"] | null,"piece_kind_label"?: string | null,"project_id": string,"reference_code"?: string | null,"reference_title"?: string | null,"register_entry_id"?: string | null,"sha256": string,"skipped_entries"?: NonNullable<Json>,"source_entry_count"?: number | null,"storage_path"?: string | null,"type": Database["public"]['Enums']["document_type"],"withdrawn_on"?: string | null
                  }
                  Update: {
                    "edition_on"?: string | null,"file_name"?: string,"id"?: string,"imported_at"?: string,"in_force_on"?: string | null,"index_label"?: string | null,"language"?: Database["public"]['Enums']["document_language"],"meeting_number"?: string | null,"meeting_on"?: string | null,"phase"?: Database["public"]['Enums']["fragment_phase"],"piece_kind"?: Database["public"]['Enums']["piece_kind"] | null,"piece_kind_label"?: string | null,"project_id"?: string,"reference_code"?: string | null,"reference_title"?: string | null,"register_entry_id"?: string | null,"sha256"?: string,"skipped_entries"?: NonNullable<Json>,"source_entry_count"?: number | null,"storage_path"?: string | null,"type"?: Database["public"]['Enums']["document_type"],"withdrawn_on"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "document_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "document_register_entry_fkey"
      columns: ["register_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "document_register_entry_fkey"
      columns: ["register_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    }
                  ]
                },"document_share": {
                  Row: {
                    "action": Database["public"]['Enums']["share_action"],"author_id": string,"created_at": string,"document_id": string,"id": string,"party_id": string,"project_id": string,"reason": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "action": Database["public"]['Enums']["share_action"],"author_id"?: string,"created_at"?: string,"document_id": string,"id"?: string,"party_id": string,"project_id": string,"reason"?: string | null,"seq"?: never
                  }
                  Update: {
                    "action"?: Database["public"]['Enums']["share_action"],"author_id"?: string,"created_at"?: string,"document_id"?: string,"id"?: string,"party_id"?: string,"project_id"?: string,"reason"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "document_share_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "document_share_party_id_project_id_fkey"
      columns: ["party_id","project_id"]
isOneToOne: false
      referencedRelation: "party"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "document_share_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"document_work_package": {
                  Row: {
                    "created_at": string,"created_by": string,"document_id": string,"id": string,"project_id": string,"work_package_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string,"document_id": string,"id"?: string,"project_id": string,"work_package_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"document_id"?: string,"id"?: string,"project_id"?: string,"work_package_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "document_work_package_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "document_work_package_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "document_work_package_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"document_work_package_unlink": {
                  Row: {
                    "author_id": string,"created_at": string,"document_id": string,"id": string,"left_common": boolean,"linked_at": string,"linked_by": string,"project_id": string,"reason": string,"seq": number,"work_package_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"document_id": string,"id"?: string,"left_common": boolean,"linked_at": string,"linked_by": string,"project_id": string,"reason": string,"seq"?: never,"work_package_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string,"id"?: string,"left_common"?: boolean,"linked_at"?: string,"linked_by"?: string,"project_id"?: string,"reason"?: string,"seq"?: never,"work_package_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "document_work_package_unlink_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "document_work_package_unlink_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "document_work_package_unlink_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"duration_override": {
                  Row: {
                    "decided_at": string,"decided_by": string,"duration": Database["public"]['Enums']["project_duration"],"entry_id": string | null,"id": string,"kind": Database["public"]['Enums']["register_kind"] | null,"project_id": string,"reason": string,"seq": number,"value": number | null,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by"?: string,"duration": Database["public"]['Enums']["project_duration"],"entry_id"?: string | null,"id"?: string,"kind"?: Database["public"]['Enums']["register_kind"] | null,"project_id": string,"reason": string,"seq"?: never,"value"?: number | null,"work_package_id"?: string | null
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"duration"?: Database["public"]['Enums']["project_duration"],"entry_id"?: string | null,"id"?: string,"kind"?: Database["public"]['Enums']["register_kind"] | null,"project_id"?: string,"reason"?: string,"seq"?: never,"value"?: number | null,"work_package_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "duration_override_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "duration_override_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "duration_override_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "duration_override_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"entry_flag": {
                  Row: {
                    "author_id": string,"created_at": string,"entry_id": string,"id": string,"link_id": string,"project_id": string,"seq": number,"source_entry_id": string,"source_event_id": string,"source_index_label": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"entry_id": string,"id"?: string,"link_id": string,"project_id": string,"seq"?: never,"source_entry_id": string,"source_event_id": string,"source_index_label": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"entry_id"?: string,"id"?: string,"link_id"?: string,"project_id"?: string,"seq"?: never,"source_entry_id"?: string,"source_event_id"?: string,"source_index_label"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "entry_flag_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "entry_flag_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "entry_flag_link_id_project_id_fkey"
      columns: ["link_id","project_id"]
isOneToOne: false
      referencedRelation: "entry_link"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "entry_flag_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "entry_flag_source_entry_id_project_id_fkey"
      columns: ["source_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "entry_flag_source_entry_id_project_id_fkey"
      columns: ["source_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "entry_flag_source_event_id_fkey"
      columns: ["source_event_id"]
isOneToOne: false
      referencedRelation: "register_index_event"
      referencedColumns: ["id"]
    }
                  ]
                },"entry_flag_clearance": {
                  Row: {
                    "author_id": string,"created_at": string,"flag_id": string,"id": string,"note": string | null,"outcome": Database["public"]['Enums']["entry_flag_outcome"],"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"flag_id": string,"id"?: string,"note"?: string | null,"outcome": Database["public"]['Enums']["entry_flag_outcome"],"project_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"flag_id"?: string,"id"?: string,"note"?: string | null,"outcome"?: Database["public"]['Enums']["entry_flag_outcome"],"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "entry_flag_clearance_flag_id_project_id_fkey"
      columns: ["flag_id","project_id"]
isOneToOne: false
      referencedRelation: "entry_flag"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "entry_flag_clearance_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"entry_link": {
                  Row: {
                    "author_id": string,"created_at": string,"from_entry_id": string,"id": string,"kind": Database["public"]['Enums']["entry_link_kind"],"origin": Database["public"]['Enums']["entry_link_origin"],"project_id": string,"seq": number,"to_entry_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"from_entry_id": string,"id"?: string,"kind": Database["public"]['Enums']["entry_link_kind"],"origin": Database["public"]['Enums']["entry_link_origin"],"project_id": string,"seq"?: never,"to_entry_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"from_entry_id"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["entry_link_kind"],"origin"?: Database["public"]['Enums']["entry_link_origin"],"project_id"?: string,"seq"?: never,"to_entry_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "entry_link_from_entry_id_project_id_fkey"
      columns: ["from_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "entry_link_from_entry_id_project_id_fkey"
      columns: ["from_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "entry_link_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "entry_link_to_entry_id_project_id_fkey"
      columns: ["to_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "entry_link_to_entry_id_project_id_fkey"
      columns: ["to_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    }
                  ]
                },"entry_link_withdrawal": {
                  Row: {
                    "author_id": string,"created_at": string,"id": string,"link_id": string,"project_id": string,"reason": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"id"?: string,"link_id": string,"project_id": string,"reason": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"link_id"?: string,"project_id"?: string,"reason"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "entry_link_withdrawal_link_id_project_id_fkey"
      columns: ["link_id","project_id"]
isOneToOne: false
      referencedRelation: "entry_link"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "entry_link_withdrawal_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"equipment": {
                  Row: {
                    "author_id": string,"created_at": string,"id": string,"project_id": string,"tag": string,"tag_key": string | null,"work_package_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"id"?: string,"project_id": string,"tag": string,"tag_key"?: never,"work_package_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"project_id"?: string,"tag"?: string,"tag_key"?: never,"work_package_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "equipment_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "equipment_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"equipment_flag": {
                  Row: {
                    "author_id": string | null,"cause": Database["public"]['Enums']["equipment_flag_cause"],"comment_id": string | null,"created_at": string,"equipment_id": string,"id": string,"index_remark_id": string | null,"link_id": string | null,"project_id": string,"seq": number,"source_entry_id": string,"source_event_id": string | null,"source_index_label": string | null,"via": Database["public"]['Enums']["equipment_flag_via"]
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string | null,"cause": Database["public"]['Enums']["equipment_flag_cause"],"comment_id"?: string | null,"created_at"?: string,"equipment_id": string,"id"?: string,"index_remark_id"?: string | null,"link_id"?: string | null,"project_id": string,"seq"?: never,"source_entry_id": string,"source_event_id"?: string | null,"source_index_label"?: string | null,"via": Database["public"]['Enums']["equipment_flag_via"]
                  }
                  Update: {
                    "author_id"?: string | null,"cause"?: Database["public"]['Enums']["equipment_flag_cause"],"comment_id"?: string | null,"created_at"?: string,"equipment_id"?: string,"id"?: string,"index_remark_id"?: string | null,"link_id"?: string | null,"project_id"?: string,"seq"?: never,"source_entry_id"?: string,"source_event_id"?: string | null,"source_index_label"?: string | null,"via"?: Database["public"]['Enums']["equipment_flag_via"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "equipment_flag_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "equipment_flag_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "equipment_flag_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "equipment_flag_equipment_id_project_id_fkey"
      columns: ["equipment_id","project_id"]
isOneToOne: false
      referencedRelation: "equipment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "equipment_flag_index_remark_id_fkey"
      columns: ["index_remark_id"]
isOneToOne: false
      referencedRelation: "index_remark"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "equipment_flag_link_id_project_id_fkey"
      columns: ["link_id","project_id"]
isOneToOne: false
      referencedRelation: "entry_link"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "equipment_flag_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "equipment_flag_source_entry_id_project_id_fkey"
      columns: ["source_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "equipment_flag_source_entry_id_project_id_fkey"
      columns: ["source_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "equipment_flag_source_event_id_fkey"
      columns: ["source_event_id"]
isOneToOne: false
      referencedRelation: "register_index_event"
      referencedColumns: ["id"]
    }
                  ]
                },"equipment_flag_clearance": {
                  Row: {
                    "author_id": string,"created_at": string,"flag_id": string,"id": string,"note": string | null,"outcome": Database["public"]['Enums']["equipment_flag_outcome"],"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"flag_id": string,"id"?: string,"note"?: string | null,"outcome": Database["public"]['Enums']["equipment_flag_outcome"],"project_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"flag_id"?: string,"id"?: string,"note"?: string | null,"outcome"?: Database["public"]['Enums']["equipment_flag_outcome"],"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "equipment_flag_clearance_flag_id_project_id_fkey"
      columns: ["flag_id","project_id"]
isOneToOne: false
      referencedRelation: "equipment_flag"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "equipment_flag_clearance_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"equipment_line": {
                  Row: {
                    "author_id": string,"created_at": string,"datasheet_entry_id": string | null,"designation": string,"equipment_id": string,"id": string,"origin": Database["public"]['Enums']["equipment_origin"],"project_id": string,"seq": number,"source_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"datasheet_entry_id"?: string | null,"designation": string,"equipment_id": string,"id"?: string,"origin": Database["public"]['Enums']["equipment_origin"],"project_id": string,"seq"?: never,"source_id"?: string | null
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"datasheet_entry_id"?: string | null,"designation"?: string,"equipment_id"?: string,"id"?: string,"origin"?: Database["public"]['Enums']["equipment_origin"],"project_id"?: string,"seq"?: never,"source_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "equipment_line_datasheet_entry_id_project_id_fkey"
      columns: ["datasheet_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "equipment_line_datasheet_entry_id_project_id_fkey"
      columns: ["datasheet_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "equipment_line_equipment_id_project_id_fkey"
      columns: ["equipment_id","project_id"]
isOneToOne: false
      referencedRelation: "equipment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "equipment_line_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"equipment_placement": {
                  Row: {
                    "author_id": string,"created_at": string,"document_id": string,"equipment_id": string,"id": string,"page": number,"project_id": string,"seq": number,"x": number,"y": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"document_id": string,"equipment_id": string,"id"?: string,"page": number,"project_id": string,"seq"?: never,"x": number,"y": number
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string,"equipment_id"?: string,"id"?: string,"page"?: number,"project_id"?: string,"seq"?: never,"x"?: number,"y"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "equipment_placement_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "equipment_placement_equipment_id_project_id_fkey"
      columns: ["equipment_id","project_id"]
isOneToOne: false
      referencedRelation: "equipment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "equipment_placement_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"equipment_supply": {
                  Row: {
                    "author_id": string,"created_at": string,"equipment_id": string,"id": string,"lead_weeks": number,"needed_on": string,"ordered_on": string | null,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"equipment_id": string,"id"?: string,"lead_weeks": number,"needed_on": string,"ordered_on"?: string | null,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"equipment_id"?: string,"id"?: string,"lead_weeks"?: number,"needed_on"?: string,"ordered_on"?: string | null,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "equipment_supply_equipment_id_project_id_fkey"
      columns: ["equipment_id","project_id"]
isOneToOne: false
      referencedRelation: "equipment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "equipment_supply_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"feedback": {
                  Row: {
                    "author_id": string,"category": Database["public"]['Enums']["feedback_category"],"comment": string | null,"created_at": string,"detail": Json | null,"id": string,"project_id": string,"seq": number,"subject_id": string,"subject_key": string,"subject_kind": Database["public"]['Enums']["result_kind"],"subject_version": number | null,"validation_kind": Database["public"]['Enums']["subject_kind"] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"category": Database["public"]['Enums']["feedback_category"],"comment"?: string | null,"created_at"?: string,"detail"?: Json | null,"id"?: string,"project_id": string,"seq"?: never,"subject_id": string,"subject_key": string,"subject_kind": Database["public"]['Enums']["result_kind"],"subject_version"?: number | null,"validation_kind"?: never
                  }
                  Update: {
                    "author_id"?: string,"category"?: Database["public"]['Enums']["feedback_category"],"comment"?: string | null,"created_at"?: string,"detail"?: Json | null,"id"?: string,"project_id"?: string,"seq"?: never,"subject_id"?: string,"subject_key"?: string,"subject_kind"?: Database["public"]['Enums']["result_kind"],"subject_version"?: number | null,"validation_kind"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "feedback_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "feedback_validation_kind_subject_key_subject_version_fkey"
      columns: ["validation_kind","subject_key","subject_version"]
isOneToOne: false
      referencedRelation: "current_validation"
      referencedColumns: ["kind","key","version"]
    },{
      foreignKeyName: "feedback_validation_kind_subject_key_subject_version_fkey"
      columns: ["validation_kind","subject_key","subject_version"]
isOneToOne: false
      referencedRelation: "validation_subject"
      referencedColumns: ["kind","key","version"]
    }
                  ]
                },"feedback_triage": {
                  Row: {
                    "author_id": string,"comment_reviewed": boolean,"created_at": string,"decision": Database["public"]['Enums']["triage_decision"],"feedback_id": string,"id": string,"project_id": string,"regression_test": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"comment_reviewed"?: boolean,"created_at"?: string,"decision": Database["public"]['Enums']["triage_decision"],"feedback_id": string,"id"?: string,"project_id": string,"regression_test"?: string | null,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"comment_reviewed"?: boolean,"created_at"?: string,"decision"?: Database["public"]['Enums']["triage_decision"],"feedback_id"?: string,"id"?: string,"project_id"?: string,"regression_test"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "feedback_triage_feedback_id_project_id_fkey"
      columns: ["feedback_id","project_id"]
isOneToOne: false
      referencedRelation: "feedback"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "feedback_triage_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"fire_safety_acknowledgement": {
                  Row: {
                    "author_id": string,"content_digest": string,"created_at": string,"id": string,"project_id": string,"result_ids": (string)[],"revision_id": string,"seq": number,"signature": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"content_digest": string,"created_at"?: string,"id"?: string,"project_id": string,"result_ids": (string)[],"revision_id": string,"seq"?: never,"signature": string
                  }
                  Update: {
                    "author_id"?: string,"content_digest"?: string,"created_at"?: string,"id"?: string,"project_id"?: string,"result_ids"?: (string)[],"revision_id"?: string,"seq"?: never,"signature"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "fire_safety_acknowledgement_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "fire_safety_acknowledgement_revision_id_project_id_fkey"
      columns: ["revision_id","project_id"]
isOneToOne: false
      referencedRelation: "revision"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"fragment": {
                  Row: {
                    "article": string | null,"cell": string | null,"comment_id": string | null,"document_id": string,"id": string,"ordinal": number,"page": number | null,"part": number,"phase": Database["public"]['Enums']["fragment_phase"],"project_id": string,"reply_id": string | null,"row_number": number | null,"search": unknown,"search_english": unknown,"section_path": (string)[],"sheet": string | null,"split_from": string | null,"text": string
                  }
                  ComputedFields: never
                  Insert: {
                    "article"?: string | null,"cell"?: string | null,"comment_id"?: string | null,"document_id": string,"id"?: string,"ordinal": number,"page"?: number | null,"part"?: number,"phase"?: Database["public"]['Enums']["fragment_phase"],"project_id": string,"reply_id"?: string | null,"row_number"?: number | null,"search"?: never,"search_english"?: never,"section_path"?: (string)[],"sheet"?: string | null,"split_from"?: string | null,"text": string
                  }
                  Update: {
                    "article"?: string | null,"cell"?: string | null,"comment_id"?: string | null,"document_id"?: string,"id"?: string,"ordinal"?: number,"page"?: number | null,"part"?: number,"phase"?: Database["public"]['Enums']["fragment_phase"],"project_id"?: string,"reply_id"?: string | null,"row_number"?: number | null,"search"?: never,"search_english"?: never,"section_path"?: (string)[],"sheet"?: string | null,"split_from"?: string | null,"text"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "fragment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "fragment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "fragment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "fragment_document_id_project_id_phase_fkey"
      columns: ["document_id","project_id","phase"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id","phase"]
    },{
      foreignKeyName: "fragment_reply_id_project_id_fkey"
      columns: ["reply_id","project_id"]
isOneToOne: false
      referencedRelation: "reply"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "fragment_split_from_fkey"
      columns: ["split_from","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "fragment_split_from_fkey"
      columns: ["split_from","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"index_file": {
                  Row: {
                    "author_id": string,"byte_size": number,"created_at": string,"declared_hours": number | null,"entry_id": string,"event_id": string,"file_name": string,"id": string,"index_label": string,"project_id": string,"sha256": string,"storage_path": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"byte_size": number,"created_at"?: string,"declared_hours"?: number | null,"entry_id": string,"event_id": string,"file_name": string,"id"?: string,"index_label": string,"project_id": string,"sha256": string,"storage_path": string
                  }
                  Update: {
                    "author_id"?: string,"byte_size"?: number,"created_at"?: string,"declared_hours"?: number | null,"entry_id"?: string,"event_id"?: string,"file_name"?: string,"id"?: string,"index_label"?: string,"project_id"?: string,"sha256"?: string,"storage_path"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "index_file_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "index_file_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "index_file_event_id_fkey"
      columns: ["event_id"]
isOneToOne: true
      referencedRelation: "register_index_event"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "index_file_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"index_remark": {
                  Row: {
                    "author_id": string,"body": string,"created_at": string,"entry_id": string,"event_id": string,"id": string,"index_label": string,"ordinal": number,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"body": string,"created_at"?: string,"entry_id": string,"event_id": string,"id"?: string,"index_label": string,"ordinal": number,"project_id": string
                  }
                  Update: {
                    "author_id"?: string,"body"?: string,"created_at"?: string,"entry_id"?: string,"event_id"?: string,"id"?: string,"index_label"?: string,"ordinal"?: number,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "index_remark_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "index_remark_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "index_remark_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "register_index_event"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "index_remark_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"index_remark_link": {
                  Row: {
                    "author_id": string,"created_at": string,"decision": Database["public"]['Enums']["link_decision"],"entry_id": string,"evidence": NonNullable<Json>,"from_remark_id": string,"id": string,"project_id": string,"score": number | null,"seq": number,"to_remark_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"decision": Database["public"]['Enums']["link_decision"],"entry_id": string,"evidence"?: NonNullable<Json>,"from_remark_id": string,"id"?: string,"project_id": string,"score"?: number | null,"seq"?: never,"to_remark_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"decision"?: Database["public"]['Enums']["link_decision"],"entry_id"?: string,"evidence"?: NonNullable<Json>,"from_remark_id"?: string,"id"?: string,"project_id"?: string,"score"?: number | null,"seq"?: never,"to_remark_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "index_remark_link_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "index_remark_link_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "index_remark_link_from_remark_id_entry_id_fkey"
      columns: ["from_remark_id","entry_id"]
isOneToOne: false
      referencedRelation: "index_remark"
      referencedColumns: ["id","entry_id"]
    },{
      foreignKeyName: "index_remark_link_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "index_remark_link_to_remark_id_entry_id_fkey"
      columns: ["to_remark_id","entry_id"]
isOneToOne: false
      referencedRelation: "index_remark"
      referencedColumns: ["id","entry_id"]
    }
                  ]
                },"index_remark_reply": {
                  Row: {
                    "author_id": string,"body": string,"created_at": string,"entry_id": string,"id": string,"project_id": string,"remark_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"body": string,"created_at"?: string,"entry_id": string,"id"?: string,"project_id": string,"remark_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"body"?: string,"created_at"?: string,"entry_id"?: string,"id"?: string,"project_id"?: string,"remark_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "index_remark_reply_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "index_remark_reply_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "index_remark_reply_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "index_remark_reply_remark_id_entry_id_fkey"
      columns: ["remark_id","entry_id"]
isOneToOne: false
      referencedRelation: "index_remark"
      referencedColumns: ["id","entry_id"]
    }
                  ]
                },"intake_file": {
                  Row: {
                    "batch_id": string,"byte_size": number,"created_at": string,"created_by": string,"dated_on": string | null,"file_name": string,"id": string,"kind": Database["public"]['Enums']["piece_kind"] | null,"kind_label": string | null,"model": string | null,"ordinal": number,"origin": Database["public"]['Enums']["intake_origin"] | null,"path": string,"pattern_id": string | null,"piece_index": string | null,"project_id": string,"prompt_version": string | null,"read_error": string | null,"seq": number,"sha256": string,"sheets": Json | null,"work_package_ids": (string)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"byte_size": number,"created_at"?: string,"created_by"?: string,"dated_on"?: string | null,"file_name": string,"id"?: string,"kind"?: Database["public"]['Enums']["piece_kind"] | null,"kind_label"?: string | null,"model"?: string | null,"ordinal": number,"origin"?: Database["public"]['Enums']["intake_origin"] | null,"path": string,"pattern_id"?: string | null,"piece_index"?: string | null,"project_id": string,"prompt_version"?: string | null,"read_error"?: string | null,"seq"?: never,"sha256": string,"sheets"?: Json | null,"work_package_ids"?: (string)[]
                  }
                  Update: {
                    "batch_id"?: string,"byte_size"?: number,"created_at"?: string,"created_by"?: string,"dated_on"?: string | null,"file_name"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["piece_kind"] | null,"kind_label"?: string | null,"model"?: string | null,"ordinal"?: number,"origin"?: Database["public"]['Enums']["intake_origin"] | null,"path"?: string,"pattern_id"?: string | null,"piece_index"?: string | null,"project_id"?: string,"prompt_version"?: string | null,"read_error"?: string | null,"seq"?: never,"sha256"?: string,"sheets"?: Json | null,"work_package_ids"?: (string)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "intake_file_pattern_id_fkey"
      columns: ["pattern_id"]
isOneToOne: false
      referencedRelation: "classification_pattern"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "intake_file_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"interface_citation": {
                  Row: {
                    "assigns_work_package_id": string | null,"decided_at": string,"decided_by": string,"document_id": string,"fragment_id": string,"id": string,"item_id": string,"passage": string,"project_id": string,"version_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assigns_work_package_id"?: string | null,"decided_at"?: string,"decided_by": string,"document_id": string,"fragment_id": string,"id"?: string,"item_id": string,"passage": string,"project_id": string,"version_id": string
                  }
                  Update: {
                    "assigns_work_package_id"?: string | null,"decided_at"?: string,"decided_by"?: string,"document_id"?: string,"fragment_id"?: string,"id"?: string,"item_id"?: string,"passage"?: string,"project_id"?: string,"version_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "interface_citation_assigns_work_package_id_project_id_fkey"
      columns: ["assigns_work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_citation_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_citation_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_citation_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_citation_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_citation_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "interface_citation_version_id_project_id_fkey"
      columns: ["version_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item_current"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_citation_version_id_project_id_fkey"
      columns: ["version_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item_version"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"interface_due": {
                  Row: {
                    "decided_at": string,"decided_by": string,"due_on": string | null,"id": string,"item_id": string,"project_id": string,"seq": number,"source": Database["public"]['Enums']["interface_due_source"]
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"due_on"?: string | null,"id"?: string,"item_id": string,"project_id": string,"seq"?: never,"source": Database["public"]['Enums']["interface_due_source"]
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"due_on"?: string | null,"id"?: string,"item_id"?: string,"project_id"?: string,"seq"?: never,"source"?: Database["public"]['Enums']["interface_due_source"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "interface_due_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"interface_item": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"id"?: string,"project_id": string
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "interface_item_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"interface_item_version": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"item_id": string,"location": string | null,"model": string | null,"origin": Database["public"]['Enums']["assessment_origin"],"project_id": string,"prompt_version": string | null,"provides_a": string | null,"provides_b": string | null,"review": Database["public"]['Enums']["interface_review"],"revises_id": string | null,"seq": number,"side_a_work_package_id": string,"side_b_work_package_id": string,"subject": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"id"?: string,"item_id": string,"location"?: string | null,"model"?: string | null,"origin": Database["public"]['Enums']["assessment_origin"],"project_id": string,"prompt_version"?: string | null,"provides_a"?: string | null,"provides_b"?: string | null,"review": Database["public"]['Enums']["interface_review"],"revises_id"?: string | null,"seq"?: never,"side_a_work_package_id": string,"side_b_work_package_id": string,"subject": string
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"item_id"?: string,"location"?: string | null,"model"?: string | null,"origin"?: Database["public"]['Enums']["assessment_origin"],"project_id"?: string,"prompt_version"?: string | null,"provides_a"?: string | null,"provides_b"?: string | null,"review"?: Database["public"]['Enums']["interface_review"],"revises_id"?: string | null,"seq"?: never,"side_a_work_package_id"?: string,"side_b_work_package_id"?: string,"subject"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "interface_item_version_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_item_version_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "interface_item_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item_current"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_item_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item_version"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_item_version_side_a_work_package_id_project_id_fkey"
      columns: ["side_a_work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_item_version_side_b_work_package_id_project_id_fkey"
      columns: ["side_b_work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"interface_link": {
                  Row: {
                    "change_order_id": string | null,"comment_id": string | null,"decided_at": string,"decided_by": string,"entry_id": string | null,"id": string,"item_id": string,"linked": boolean,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "change_order_id"?: string | null,"comment_id"?: string | null,"decided_at"?: string,"decided_by": string,"entry_id"?: string | null,"id"?: string,"item_id": string,"linked": boolean,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "change_order_id"?: string | null,"comment_id"?: string | null,"decided_at"?: string,"decided_by"?: string,"entry_id"?: string | null,"id"?: string,"item_id"?: string,"linked"?: boolean,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "interface_link_change_order_id_project_id_fkey"
      columns: ["change_order_id","project_id"]
isOneToOne: false
      referencedRelation: "change_order"
      referencedColumns: ["document_id","project_id"]
    },{
      foreignKeyName: "interface_link_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_link_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "interface_link_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "interface_link_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_link_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "interface_link_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"interface_scan": {
                  Row: {
                    "decided_at": string,"decided_by": string,"document_id": string,"fragment_id": string,"id": string,"model": string,"outcome": string,"project_id": string,"prompt_version": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"document_id": string,"fragment_id": string,"id"?: string,"model": string,"outcome": string,"project_id": string,"prompt_version": string
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"document_id"?: string,"fragment_id"?: string,"id"?: string,"model"?: string,"outcome"?: string,"project_id"?: string,"prompt_version"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "interface_scan_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_scan_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_scan_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"interface_status": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"item_id": string,"project_id": string,"reason": string | null,"seq": number,"status": Database["public"]['Enums']["interface_state"],"version_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"id"?: string,"item_id": string,"project_id": string,"reason"?: string | null,"seq"?: never,"status": Database["public"]['Enums']["interface_state"],"version_id": string
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"item_id"?: string,"project_id"?: string,"reason"?: string | null,"seq"?: never,"status"?: Database["public"]['Enums']["interface_state"],"version_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "interface_status_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_status_version_id_project_id_fkey"
      columns: ["version_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item_current"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_status_version_id_project_id_fkey"
      columns: ["version_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item_version"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"invitation": {
                  Row: {
                    "accepted_at": string | null,"accepted_by": string | null,"created_at": string,"created_by": string,"email": string,"expires_at": string,"id": string,"link_mailed_at": string | null,"locale": string,"party_id": string,"project_id": string,"role": Database["public"]['Enums']["project_role"] | null,"token_hash": string | null,"withdrawn_at": string | null,"work_package_ids": (string)[] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"created_at"?: string,"created_by": string,"email": string,"expires_at"?: string,"id"?: string,"link_mailed_at"?: string | null,"locale": string,"party_id": string,"project_id": string,"role"?: Database["public"]['Enums']["project_role"] | null,"token_hash"?: string | null,"withdrawn_at"?: string | null,"work_package_ids"?: (string)[] | null
                  }
                  Update: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"created_at"?: string,"created_by"?: string,"email"?: string,"expires_at"?: string,"id"?: string,"link_mailed_at"?: string | null,"locale"?: string,"party_id"?: string,"project_id"?: string,"role"?: Database["public"]['Enums']["project_role"] | null,"token_hash"?: string | null,"withdrawn_at"?: string | null,"work_package_ids"?: (string)[] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "invitation_party_id_project_id_fkey"
      columns: ["party_id","project_id"]
isOneToOne: false
      referencedRelation: "party"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "invitation_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"licence_declaration": {
                  Row: {
                    "content_digest": string | null,"covers_external_party": boolean,"covers_model_provider": boolean,"covers_shared_storage": boolean,"created_at": string,"created_by": string,"declared_by_name": string,"holder": string,"id": string,"licence_reference": string,"scope": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "content_digest"?: never,"covers_external_party": boolean,"covers_model_provider": boolean,"covers_shared_storage": boolean,"created_at"?: string,"created_by": string,"declared_by_name": string,"holder": string,"id"?: string,"licence_reference": string,"scope": string,"seq"?: never
                  }
                  Update: {
                    "content_digest"?: never,"covers_external_party"?: boolean,"covers_model_provider"?: boolean,"covers_shared_storage"?: boolean,"created_at"?: string,"created_by"?: string,"declared_by_name"?: string,"holder"?: string,"id"?: string,"licence_reference"?: string,"scope"?: string,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"lighting_zone": {
                  Row: {
                    "author_id": string,"created_at": string,"document_id": string,"fragment_id": string | null,"id": string,"passage": string | null,"project_id": string,"seq": number,"units": (string)[],"withdrawn": boolean,"zone": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"document_id": string,"fragment_id"?: string | null,"id"?: string,"passage"?: string | null,"project_id": string,"seq"?: never,"units"?: (string)[],"withdrawn"?: boolean,"zone": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string,"fragment_id"?: string | null,"id"?: string,"passage"?: string | null,"project_id"?: string,"seq"?: never,"units"?: (string)[],"withdrawn"?: boolean,"zone"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lighting_zone_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "lighting_zone_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "lighting_zone_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "lighting_zone_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"link_request": {
                  Row: {
                    "action": string,"decided_at": string,"decided_by": string,"document_id": string,"id": string,"project_id": string,"seq": number,"work_package_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"decided_at"?: string,"decided_by"?: string,"document_id": string,"id"?: string,"project_id": string,"seq"?: never,"work_package_id": string
                  }
                  Update: {
                    "action"?: string,"decided_at"?: string,"decided_by"?: string,"document_id"?: string,"id"?: string,"project_id"?: string,"seq"?: never,"work_package_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "link_request_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "link_request_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "link_request_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"link_suggestion_rejection": {
                  Row: {
                    "author_id": string,"created_at": string,"evidence": (string)[],"from_entry_id": string,"id": string,"project_id": string,"seq": number,"to_entry_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"evidence": (string)[],"from_entry_id": string,"id"?: string,"project_id": string,"seq"?: never,"to_entry_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"evidence"?: (string)[],"from_entry_id"?: string,"id"?: string,"project_id"?: string,"seq"?: never,"to_entry_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "link_suggestion_rejection_from_entry_id_project_id_fkey"
      columns: ["from_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "link_suggestion_rejection_from_entry_id_project_id_fkey"
      columns: ["from_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "link_suggestion_rejection_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "link_suggestion_rejection_to_entry_id_project_id_fkey"
      columns: ["to_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "link_suggestion_rejection_to_entry_id_project_id_fkey"
      columns: ["to_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    }
                  ]
                },"mail_batch": {
                  Row: {
                    "created_at": string,"id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"mail_batch_failure": {
                  Row: {
                    "batch_id": string,"code": string,"created_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"code": string,"created_at"?: string
                  }
                  Update: {
                    "batch_id"?: string,"code"?: string,"created_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "mail_batch_failure_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: true
      referencedRelation: "mail_batch"
      referencedColumns: ["id"]
    }
                  ]
                },"mail_delivery": {
                  Row: {
                    "batch_id": string | null,"created_at": string,"event_id": string,"id": string,"outcome": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id"?: string | null,"created_at"?: string,"event_id": string,"id"?: string,"outcome": string,"user_id": string
                  }
                  Update: {
                    "batch_id"?: string | null,"created_at"?: string,"event_id"?: string,"id"?: string,"outcome"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "mail_delivery_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "mail_batch"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "mail_delivery_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "mail_event"
      referencedColumns: ["id"]
    }
                  ]
                },"mail_event": {
                  Row: {
                    "actor_id": string | null,"created_at": string,"id": string,"kind": Database["public"]['Enums']["mail_event_kind"],"object_id": string,"object_table": string,"party_id": string | null,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"created_at"?: string,"id"?: string,"kind": Database["public"]['Enums']["mail_event_kind"],"object_id": string,"object_table": string,"party_id"?: string | null,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "actor_id"?: string | null,"created_at"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["mail_event_kind"],"object_id"?: string,"object_table"?: string,"party_id"?: string | null,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "mail_event_party_id_project_id_fkey"
      columns: ["party_id","project_id"]
isOneToOne: false
      referencedRelation: "party"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "mail_event_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"mail_event_handled": {
                  Row: {
                    "event_id": string,"handled_at": string,"outcome": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": string,"handled_at"?: string,"outcome": string
                  }
                  Update: {
                    "event_id"?: string,"handled_at"?: string,"outcome"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "mail_event_handled_event_id_fkey"
      columns: ["event_id"]
isOneToOne: true
      referencedRelation: "mail_event"
      referencedColumns: ["id"]
    }
                  ]
                },"mail_settings": {
                  Row: {
                    "created_at": string,"created_by": string | null,"from_address": string | null,"from_name": string | null,"host": string | null,"id": string,"note": string | null,"password_fingerprint": string | null,"port": number | null,"security": Database["public"]['Enums']["mail_security"] | null,"seq": number,"username": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"from_address"?: string | null,"from_name"?: string | null,"host"?: string | null,"id"?: string,"note"?: string | null,"password_fingerprint"?: string | null,"port"?: number | null,"security"?: Database["public"]['Enums']["mail_security"] | null,"seq"?: never,"username"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"from_address"?: string | null,"from_name"?: string | null,"host"?: string | null,"id"?: string,"note"?: string | null,"password_fingerprint"?: string | null,"port"?: number | null,"security"?: Database["public"]['Enums']["mail_security"] | null,"seq"?: never,"username"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"mail_settings_secret": {
                  Row: {
                    "ciphertext": string,"created_at": string,"settings_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ciphertext": string,"created_at"?: string,"settings_id": string
                  }
                  Update: {
                    "ciphertext"?: string,"created_at"?: string,"settings_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "mail_settings_secret_settings_id_fkey"
      columns: ["settings_id"]
isOneToOne: true
      referencedRelation: "mail_settings"
      referencedColumns: ["id"]
    }
                  ]
                },"member_work_package": {
                  Row: {
                    "granted_at": string,"granted_by": string | null,"id": string,"project_id": string,"user_id": string,"work_package_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "granted_at"?: string,"granted_by"?: string | null,"id"?: string,"project_id": string,"user_id": string,"work_package_id": string
                  }
                  Update: {
                    "granted_at"?: string,"granted_by"?: string | null,"id"?: string,"project_id"?: string,"user_id"?: string,"work_package_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "member_work_package_project_id_user_id_fkey"
      columns: ["project_id","user_id"]
isOneToOne: false
      referencedRelation: "party_member"
      referencedColumns: ["project_id","user_id"]
    },{
      foreignKeyName: "member_work_package_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"model_call": {
                  Row: {
                    "created_at": string,"model": string,"seq": number,"task": Database["public"]['Enums']["model_task"]
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"model": string,"seq"?: never,"task": Database["public"]['Enums']["model_task"]
                  }
                  Update: {
                    "created_at"?: string,"model"?: string,"seq"?: never,"task"?: Database["public"]['Enums']["model_task"]
                  }
                  Relationships: [
                    
                  ]
                },"model_price": {
                  Row: {
                    "currency": string,"id": string,"input_price_per_million": string,"model": string,"output_price_per_million": string,"recorded_at": string,"recorded_by": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "currency"?: string,"id"?: string,"input_price_per_million": string,"model": string,"output_price_per_million": string,"recorded_at"?: string,"recorded_by"?: string,"seq"?: never
                  }
                  Update: {
                    "currency"?: string,"id"?: string,"input_price_per_million"?: string,"model"?: string,"output_price_per_million"?: string,"recorded_at"?: string,"recorded_by"?: string,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"model_settings": {
                  Row: {
                    "base_url": string | null,"created_at": string,"created_by": string,"default_model": string | null,"id": string,"key_fingerprint": string | null,"monthly_call_cap": number | null,"seq": number,"task_models": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "base_url"?: string | null,"created_at"?: string,"created_by": string,"default_model"?: string | null,"id"?: string,"key_fingerprint"?: string | null,"monthly_call_cap"?: number | null,"seq"?: never,"task_models"?: NonNullable<Json>
                  }
                  Update: {
                    "base_url"?: string | null,"created_at"?: string,"created_by"?: string,"default_model"?: string | null,"id"?: string,"key_fingerprint"?: string | null,"monthly_call_cap"?: number | null,"seq"?: never,"task_models"?: NonNullable<Json>
                  }
                  Relationships: [
                    
                  ]
                },"model_settings_secret": {
                  Row: {
                    "ciphertext": string,"created_at": string,"settings_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ciphertext": string,"created_at"?: string,"settings_id": string
                  }
                  Update: {
                    "ciphertext"?: string,"created_at"?: string,"settings_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "model_settings_secret_settings_id_fkey"
      columns: ["settings_id"]
isOneToOne: true
      referencedRelation: "model_settings"
      referencedColumns: ["id"]
    }
                  ]
                },"note_carry_setting": {
                  Row: {
                    "id": boolean,"since": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: boolean,"since"?: string
                  }
                  Update: {
                    "id"?: boolean,"since"?: string
                  }
                  Relationships: [
                    
                  ]
                },"note_carry_word": {
                  Row: {
                    "author_id": string,"created_at": string,"document_id": string,"earlier_item_id": string,"id": string,"item_id": string | null,"project_id": string,"seq": number,"word": Database["public"]['Enums']["note_carry_word_kind"]
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"document_id": string,"earlier_item_id": string,"id"?: string,"item_id"?: string | null,"project_id": string,"seq"?: never,"word": Database["public"]['Enums']["note_carry_word_kind"]
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string,"earlier_item_id"?: string,"id"?: string,"item_id"?: string | null,"project_id"?: string,"seq"?: never,"word"?: Database["public"]['Enums']["note_carry_word_kind"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "note_carry_word_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_carry_word_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"note_check_carry": {
                  Row: {
                    "author_id": string,"check_id": string,"created_at": string,"document_id": string,"earlier_check_id": string,"id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"check_id": string,"created_at"?: string,"document_id": string,"earlier_check_id": string,"id"?: string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"check_id"?: string,"created_at"?: string,"document_id"?: string,"earlier_check_id"?: string,"id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "note_check_carry_check_id_project_id_fkey"
      columns: ["check_id","project_id"]
isOneToOne: false
      referencedRelation: "rule_check"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_check_carry_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_check_carry_earlier_check_id_project_id_fkey"
      columns: ["earlier_check_id","project_id"]
isOneToOne: false
      referencedRelation: "rule_check"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_check_carry_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"note_examination": {
                  Row: {
                    "arrival_analysis_id": string | null,"author_id": string | null,"content_digest": string,"created_at": string,"document_id": string,"id": string,"passages": number,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "arrival_analysis_id"?: string | null,"author_id"?: string | null,"content_digest": string,"created_at"?: string,"document_id": string,"id"?: string,"passages": number,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "arrival_analysis_id"?: string | null,"author_id"?: string | null,"content_digest"?: string,"created_at"?: string,"document_id"?: string,"id"?: string,"passages"?: number,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "note_examination_arrival_analysis_id_fkey"
      columns: ["arrival_analysis_id"]
isOneToOne: false
      referencedRelation: "arrival_analysis"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "note_examination_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_examination_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"note_fragment_examined": {
                  Row: {
                    "arrival_analysis_id": string | null,"author_id": string | null,"created_at": string,"document_id": string,"examination_id": string,"fragment_id": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "arrival_analysis_id"?: string | null,"author_id"?: string | null,"created_at"?: string,"document_id": string,"examination_id": string,"fragment_id": string,"project_id": string
                  }
                  Update: {
                    "arrival_analysis_id"?: string | null,"author_id"?: string | null,"created_at"?: string,"document_id"?: string,"examination_id"?: string,"fragment_id"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "note_fragment_examined_arrival_analysis_id_fkey"
      columns: ["arrival_analysis_id"]
isOneToOne: false
      referencedRelation: "arrival_analysis"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "note_fragment_examined_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_fragment_examined_examination_id_fkey"
      columns: ["examination_id"]
isOneToOne: false
      referencedRelation: "note_examination"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "note_fragment_examined_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_fragment_examined_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_fragment_examined_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"note_item": {
                  Row: {
                    "anchor": Json | null,"arrival_analysis_id": string | null,"author_id": string | null,"created_at": string,"document_id": string,"fragment_id": string,"id": string,"inputs": (string)[],"item_id": string,"model": string | null,"origin": string,"passage": string,"project_id": string,"prompt_version": string | null,"quantity": string,"revises_id": string | null,"seq": number,"status": Database["public"]['Enums']["requirement_status"],"unit": string | null,"value": string
                  }
                  ComputedFields: never
                  Insert: {
                    "anchor"?: Json | null,"arrival_analysis_id"?: string | null,"author_id"?: string | null,"created_at"?: string,"document_id": string,"fragment_id": string,"id"?: string,"inputs"?: (string)[],"item_id"?: string,"model"?: string | null,"origin": string,"passage": string,"project_id": string,"prompt_version"?: string | null,"quantity": string,"revises_id"?: string | null,"seq"?: never,"status": Database["public"]['Enums']["requirement_status"],"unit"?: string | null,"value": string
                  }
                  Update: {
                    "anchor"?: Json | null,"arrival_analysis_id"?: string | null,"author_id"?: string | null,"created_at"?: string,"document_id"?: string,"fragment_id"?: string,"id"?: string,"inputs"?: (string)[],"item_id"?: string,"model"?: string | null,"origin"?: string,"passage"?: string,"project_id"?: string,"prompt_version"?: string | null,"quantity"?: string,"revises_id"?: string | null,"seq"?: never,"status"?: Database["public"]['Enums']["requirement_status"],"unit"?: string | null,"value"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "note_item_arrival_analysis_id_fkey"
      columns: ["arrival_analysis_id"]
isOneToOne: false
      referencedRelation: "arrival_analysis"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "note_item_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_item_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_item_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_item_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "note_item_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "note_item"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"note_item_carry": {
                  Row: {
                    "author_id": string,"created_at": string,"document_id": string,"earlier_document_id": string,"earlier_item_id": string,"earlier_row_id": string,"id": string,"item_id": string,"project_id": string,"row_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"document_id": string,"earlier_document_id": string,"earlier_item_id": string,"earlier_row_id": string,"id"?: string,"item_id": string,"project_id": string,"row_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string,"earlier_document_id"?: string,"earlier_item_id"?: string,"earlier_row_id"?: string,"id"?: string,"item_id"?: string,"project_id"?: string,"row_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "note_item_carry_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_item_carry_earlier_document_id_project_id_fkey"
      columns: ["earlier_document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_item_carry_earlier_row_id_project_id_fkey"
      columns: ["earlier_row_id","project_id"]
isOneToOne: false
      referencedRelation: "note_item"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_item_carry_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "note_item_carry_row_id_project_id_fkey"
      columns: ["row_id","project_id"]
isOneToOne: false
      referencedRelation: "note_item"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"note_item_outcome": {
                  Row: {
                    "author_id": string,"check_id": string | null,"created_at": string,"document_id": string,"id": string,"input_name": string | null,"item_id": string,"kind": Database["public"]['Enums']["note_item_outcome_kind"],"project_id": string,"reason": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"check_id"?: string | null,"created_at"?: string,"document_id": string,"id"?: string,"input_name"?: string | null,"item_id": string,"kind": Database["public"]['Enums']["note_item_outcome_kind"],"project_id": string,"reason"?: string | null,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"check_id"?: string | null,"created_at"?: string,"document_id"?: string,"id"?: string,"input_name"?: string | null,"item_id"?: string,"kind"?: Database["public"]['Enums']["note_item_outcome_kind"],"project_id"?: string,"reason"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "note_item_outcome_check_id_project_id_fkey"
      columns: ["check_id","project_id"]
isOneToOne: false
      referencedRelation: "rule_check"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_item_outcome_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "note_item_outcome_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"pairing_candidate": {
                  Row: {
                    "created_at": string,"document_id": string,"fragment_id": string,"id": string,"project_id": string,"proposal_id": string,"rank": number,"side": string,"source_fragment_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"document_id": string,"fragment_id": string,"id"?: string,"project_id": string,"proposal_id": string,"rank": number,"side": string,"source_fragment_id": string
                  }
                  Update: {
                    "created_at"?: string,"document_id"?: string,"fragment_id"?: string,"id"?: string,"project_id"?: string,"proposal_id"?: string,"rank"?: number,"side"?: string,"source_fragment_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pairing_candidate_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pairing_candidate_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pairing_candidate_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pairing_candidate_proposal_id_project_id_fkey"
      columns: ["proposal_id","project_id"]
isOneToOne: false
      referencedRelation: "pairing_proposal"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pairing_candidate_source_fragment_id_project_id_fkey"
      columns: ["source_fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pairing_candidate_source_fragment_id_project_id_fkey"
      columns: ["source_fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"pairing_decision": {
                  Row: {
                    "candidate_id": string,"decided_at": string,"decided_by": string,"decision": string,"document_id": string,"fragment_id": string,"id": string,"project_id": string,"seq": number,"source_fragment_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "candidate_id": string,"decided_at"?: string,"decided_by"?: string,"decision": string,"document_id": string,"fragment_id": string,"id"?: string,"project_id": string,"seq"?: never,"source_fragment_id": string
                  }
                  Update: {
                    "candidate_id"?: string,"decided_at"?: string,"decided_by"?: string,"decision"?: string,"document_id"?: string,"fragment_id"?: string,"id"?: string,"project_id"?: string,"seq"?: never,"source_fragment_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pairing_decision_candidate_id_fkey"
      columns: ["candidate_id"]
isOneToOne: false
      referencedRelation: "pairing_candidate"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pairing_decision_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pairing_decision_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pairing_decision_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pairing_decision_source_fragment_id_project_id_fkey"
      columns: ["source_fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pairing_decision_source_fragment_id_project_id_fkey"
      columns: ["source_fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"pairing_proposal": {
                  Row: {
                    "author_access": string,"author_id": string,"contract_fallback": string | null,"created_at": string,"document_id": string,"fragment_id": string,"id": string,"mode": string,"project_id": string,"reference_fallback": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_access": string,"author_id"?: string,"contract_fallback"?: string | null,"created_at"?: string,"document_id": string,"fragment_id": string,"id"?: string,"mode": string,"project_id": string,"reference_fallback"?: string | null,"seq"?: never
                  }
                  Update: {
                    "author_access"?: string,"author_id"?: string,"contract_fallback"?: string | null,"created_at"?: string,"document_id"?: string,"fragment_id"?: string,"id"?: string,"mode"?: string,"project_id"?: string,"reference_fallback"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "pairing_proposal_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pairing_proposal_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pairing_proposal_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pairing_proposal_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"party": {
                  Row: {
                    "created_at": string,"created_by": string | null,"id": string,"kind": Database["public"]['Enums']["party_kind"],"name": string | null,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"kind": Database["public"]['Enums']["party_kind"],"name"?: string | null,"project_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"kind"?: Database["public"]['Enums']["party_kind"],"name"?: string | null,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "party_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"party_member": {
                  Row: {
                    "granted_at": string,"granted_by": string | null,"party_id": string,"project_id": string,"revoked_at": string | null,"scope_all": boolean,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "granted_at"?: string,"granted_by"?: string | null,"party_id": string,"project_id": string,"revoked_at"?: string | null,"scope_all": boolean,"user_id": string
                  }
                  Update: {
                    "granted_at"?: string,"granted_by"?: string | null,"party_id"?: string,"project_id"?: string,"revoked_at"?: string | null,"scope_all"?: boolean,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "party_member_party_id_project_id_fkey"
      columns: ["party_id","project_id"]
isOneToOne: false
      referencedRelation: "party"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "party_member_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"party_order": {
                  Row: {
                    "author_id": string,"created_at": string,"formats": (Database["public"]['Enums']["order_format"])[],"hours_clause": boolean,"id": string,"instructions": string,"party_id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"formats": (Database["public"]['Enums']["order_format"])[],"hours_clause": boolean,"id"?: string,"instructions": string,"party_id": string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"formats"?: (Database["public"]['Enums']["order_format"])[],"hours_clause"?: boolean,"id"?: string,"instructions"?: string,"party_id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "party_order_party_id_project_id_fkey"
      columns: ["party_id","project_id"]
isOneToOne: false
      referencedRelation: "party"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "party_order_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"party_order_ack": {
                  Row: {
                    "author_id": string,"created_at": string,"id": string,"order_id": string,"party_id": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"id"?: string,"order_id": string,"party_id": string,"project_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"order_id"?: string,"party_id"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "party_order_ack_order_id_party_id_fkey"
      columns: ["order_id","party_id"]
isOneToOne: false
      referencedRelation: "party_order"
      referencedColumns: ["id","party_id"]
    },{
      foreignKeyName: "party_order_ack_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"party_order_clause": {
                  Row: {
                    "author_id": string,"created_at": string,"decision": Database["public"]['Enums']["clause_decision"],"id": string,"order_id": string,"party_id": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"decision": Database["public"]['Enums']["clause_decision"],"id"?: string,"order_id": string,"party_id": string,"project_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"decision"?: Database["public"]['Enums']["clause_decision"],"id"?: string,"order_id"?: string,"party_id"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "party_order_clause_order_id_party_id_fkey"
      columns: ["order_id","party_id"]
isOneToOne: false
      referencedRelation: "party_order"
      referencedColumns: ["id","party_id"]
    },{
      foreignKeyName: "party_order_clause_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"party_order_entry": {
                  Row: {
                    "due_on": string,"due_source": Database["public"]['Enums']["due_source"],"entry_id": string,"id": string,"order_id": string,"party_id": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "due_on": string,"due_source": Database["public"]['Enums']["due_source"],"entry_id": string,"id"?: string,"order_id": string,"party_id": string,"project_id": string
                  }
                  Update: {
                    "due_on"?: string,"due_source"?: Database["public"]['Enums']["due_source"],"entry_id"?: string,"id"?: string,"order_id"?: string,"party_id"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "party_order_entry_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "party_order_entry_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "party_order_entry_order_id_party_id_fkey"
      columns: ["order_id","party_id"]
isOneToOne: false
      referencedRelation: "party_order"
      referencedColumns: ["id","party_id"]
    },{
      foreignKeyName: "party_order_entry_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"party_order_piece": {
                  Row: {
                    "document_id": string,"file_name": string,"id": string,"order_id": string,"party_id": string,"piece_kind": Database["public"]['Enums']["piece_kind"] | null,"project_id": string,"sha256": string
                  }
                  ComputedFields: never
                  Insert: {
                    "document_id": string,"file_name": string,"id"?: string,"order_id": string,"party_id": string,"piece_kind"?: Database["public"]['Enums']["piece_kind"] | null,"project_id": string,"sha256": string
                  }
                  Update: {
                    "document_id"?: string,"file_name"?: string,"id"?: string,"order_id"?: string,"party_id"?: string,"piece_kind"?: Database["public"]['Enums']["piece_kind"] | null,"project_id"?: string,"sha256"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "party_order_piece_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "party_order_piece_order_id_party_id_fkey"
      columns: ["order_id","party_id"]
isOneToOne: false
      referencedRelation: "party_order"
      referencedColumns: ["id","party_id"]
    },{
      foreignKeyName: "party_order_piece_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"person_preference": {
                  Row: {
                    "accent": string,"digest": boolean,"guide_hidden": boolean,"locale": string | null,"mail_opt_out": (Database["public"]['Enums']["mail_event_kind"])[],"theme": string,"tours_off": boolean | null,"tours_seen": (string)[],"tours_skipped": number,"ui_mode": string | null,"ui_offer_hidden": boolean,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accent"?: string,"digest"?: boolean,"guide_hidden"?: boolean,"locale"?: string | null,"mail_opt_out"?: (Database["public"]['Enums']["mail_event_kind"])[],"theme"?: string,"tours_off"?: boolean | null,"tours_seen"?: (string)[],"tours_skipped"?: number,"ui_mode"?: string | null,"ui_offer_hidden"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "accent"?: string,"digest"?: boolean,"guide_hidden"?: boolean,"locale"?: string | null,"mail_opt_out"?: (Database["public"]['Enums']["mail_event_kind"])[],"theme"?: string,"tours_off"?: boolean | null,"tours_seen"?: (string)[],"tours_skipped"?: number,"ui_mode"?: string | null,"ui_offer_hidden"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"piece_kind_correction": {
                  Row: {
                    "author_id": string,"created_at": string,"document_id": string,"from_kind": Database["public"]['Enums']["piece_kind"],"from_label": string | null,"id": string,"project_id": string,"reason": string,"seq": number,"to_kind": Database["public"]['Enums']["piece_kind"],"to_label": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"document_id": string,"from_kind": Database["public"]['Enums']["piece_kind"],"from_label"?: string | null,"id"?: string,"project_id": string,"reason": string,"seq"?: never,"to_kind": Database["public"]['Enums']["piece_kind"],"to_label"?: string | null
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string,"from_kind"?: Database["public"]['Enums']["piece_kind"],"from_label"?: string | null,"id"?: string,"project_id"?: string,"reason"?: string,"seq"?: never,"to_kind"?: Database["public"]['Enums']["piece_kind"],"to_label"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "piece_kind_correction_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "piece_kind_correction_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"piece_list": {
                  Row: {
                    "citation_fragment_id": string | null,"citation_passage": string | null,"id": string,"project_id": string,"recorded_at": string,"recorded_by": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "citation_fragment_id"?: string | null,"citation_passage"?: string | null,"id"?: string,"project_id": string,"recorded_at"?: string,"recorded_by"?: string,"seq"?: never
                  }
                  Update: {
                    "citation_fragment_id"?: string | null,"citation_passage"?: string | null,"id"?: string,"project_id"?: string,"recorded_at"?: string,"recorded_by"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "piece_list_citation_fragment_id_project_id_fkey"
      columns: ["citation_fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "piece_list_citation_fragment_id_project_id_fkey"
      columns: ["citation_fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "piece_list_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"piece_list_line": {
                  Row: {
                    "dated_on": string | null,"index_label": string | null,"list_id": string,"piece_kind": Database["public"]['Enums']["piece_kind"],"project_id": string,"rank": number,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                    "dated_on"?: string | null,"index_label"?: string | null,"list_id": string,"piece_kind": Database["public"]['Enums']["piece_kind"],"project_id": string,"rank": number,"title": string
                  }
                  Update: {
                    "dated_on"?: string | null,"index_label"?: string | null,"list_id"?: string,"piece_kind"?: Database["public"]['Enums']["piece_kind"],"project_id"?: string,"rank"?: number,"title"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "piece_list_line_list_id_project_id_fkey"
      columns: ["list_id","project_id"]
isOneToOne: false
      referencedRelation: "piece_list"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "piece_list_line_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"piece_list_match": {
                  Row: {
                    "document_id": string | null,"id": string,"list_id": string,"project_id": string,"rank": number,"recorded_at": string,"recorded_by": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "document_id"?: string | null,"id"?: string,"list_id": string,"project_id": string,"rank": number,"recorded_at"?: string,"recorded_by"?: string,"seq"?: never
                  }
                  Update: {
                    "document_id"?: string | null,"id"?: string,"list_id"?: string,"project_id"?: string,"rank"?: number,"recorded_at"?: string,"recorded_by"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "piece_list_match_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "piece_list_match_list_id_project_id_fkey"
      columns: ["list_id","project_id"]
isOneToOne: false
      referencedRelation: "piece_list"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "piece_list_match_list_id_rank_fkey"
      columns: ["list_id","rank"]
isOneToOne: false
      referencedRelation: "piece_list_line"
      referencedColumns: ["list_id","rank"]
    },{
      foreignKeyName: "piece_list_match_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"piece_reference": {
                  Row: {
                    "decided_by": string,"document_id": string,"id": string,"index_label": string | null,"number": string,"project_id": string,"recorded_at": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_by"?: string,"document_id": string,"id"?: string,"index_label"?: string | null,"number": string,"project_id": string,"recorded_at"?: string,"seq"?: never
                  }
                  Update: {
                    "decided_by"?: string,"document_id"?: string,"id"?: string,"index_label"?: string | null,"number"?: string,"project_id"?: string,"recorded_at"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "piece_reference_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"piece_revision": {
                  Row: {
                    "author_id": string,"created_at": string,"document_id": string,"id": string,"project_id": string,"revised_by_document_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"document_id": string,"id"?: string,"project_id": string,"revised_by_document_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string,"id"?: string,"project_id"?: string,"revised_by_document_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "piece_revision_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "piece_revision_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "piece_revision_revised_by_document_id_project_id_fkey"
      columns: ["revised_by_document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"pm_answer_contract": {
                  Row: {
                    "author_id": string,"changes_contract": boolean,"created_at": string,"event_id": string,"id": string,"project_id": string,"question_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"changes_contract": boolean,"created_at"?: string,"event_id": string,"id"?: string,"project_id": string,"question_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"changes_contract"?: boolean,"created_at"?: string,"event_id"?: string,"id"?: string,"project_id"?: string,"question_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "pm_answer_contract_event_id_project_id_fkey"
      columns: ["event_id","project_id"]
isOneToOne: false
      referencedRelation: "pm_question_event"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pm_answer_contract_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pm_answer_contract_question_id_project_id_fkey"
      columns: ["question_id","project_id"]
isOneToOne: false
      referencedRelation: "pm_question"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"pm_answer_source": {
                  Row: {
                    "event_id": string,"fragment_id": string,"passage": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": string,"fragment_id": string,"passage": string,"project_id": string
                  }
                  Update: {
                    "event_id"?: string,"fragment_id"?: string,"passage"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pm_answer_source_event_id_project_id_fkey"
      columns: ["event_id","project_id"]
isOneToOne: false
      referencedRelation: "pm_question_event"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pm_answer_source_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pm_answer_source_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pm_answer_source_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"pm_question": {
                  Row: {
                    "author_id": string,"body": string,"comment_id": string | null,"created_at": string,"entry_id": string | null,"finding_id": string | null,"fragment_id": string | null,"id": string,"number": number,"passage": string | null,"project_id": string,"relayed_question_id": string | null,"seq": number,"source": Database["public"]['Enums']["pm_question_source"]
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"body": string,"comment_id"?: string | null,"created_at"?: string,"entry_id"?: string | null,"finding_id"?: string | null,"fragment_id"?: string | null,"id"?: string,"number": number,"passage"?: string | null,"project_id": string,"relayed_question_id"?: string | null,"seq"?: never,"source": Database["public"]['Enums']["pm_question_source"]
                  }
                  Update: {
                    "author_id"?: string,"body"?: string,"comment_id"?: string | null,"created_at"?: string,"entry_id"?: string | null,"finding_id"?: string | null,"fragment_id"?: string | null,"id"?: string,"number"?: number,"passage"?: string | null,"project_id"?: string,"relayed_question_id"?: string | null,"seq"?: never,"source"?: Database["public"]['Enums']["pm_question_source"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "pm_question_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pm_question_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "pm_question_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "pm_question_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pm_question_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "pm_question_finding_id_project_id_fkey"
      columns: ["finding_id","project_id"]
isOneToOne: false
      referencedRelation: "baseline_finding"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pm_question_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pm_question_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pm_question_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pm_question_relayed_question_id_fkey"
      columns: ["relayed_question_id"]
isOneToOne: true
      referencedRelation: "question"
      referencedColumns: ["id"]
    }
                  ]
                },"pm_question_change_order": {
                  Row: {
                    "author_id": string,"created_at": string,"document_id": string,"id": string,"linked": boolean,"project_id": string,"question_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"document_id": string,"id"?: string,"linked": boolean,"project_id": string,"question_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string,"id"?: string,"linked"?: boolean,"project_id"?: string,"question_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "pm_question_change_order_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "change_order"
      referencedColumns: ["document_id","project_id"]
    },{
      foreignKeyName: "pm_question_change_order_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pm_question_change_order_question_id_project_id_fkey"
      columns: ["question_id","project_id"]
isOneToOne: false
      referencedRelation: "pm_question"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"pm_question_event": {
                  Row: {
                    "author_id": string,"body": string | null,"created_at": string,"due_on": string | null,"id": string,"project_id": string,"question_id": string,"seq": number,"stated_on": string | null,"status": Database["public"]['Enums']["pm_question_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"body"?: string | null,"created_at"?: string,"due_on"?: string | null,"id"?: string,"project_id": string,"question_id": string,"seq"?: never,"stated_on"?: string | null,"status": Database["public"]['Enums']["pm_question_status"]
                  }
                  Update: {
                    "author_id"?: string,"body"?: string | null,"created_at"?: string,"due_on"?: string | null,"id"?: string,"project_id"?: string,"question_id"?: string,"seq"?: never,"stated_on"?: string | null,"status"?: Database["public"]['Enums']["pm_question_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "pm_question_event_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pm_question_event_question_id_project_id_fkey"
      columns: ["question_id","project_id"]
isOneToOne: false
      referencedRelation: "pm_question"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"pm_question_package": {
                  Row: {
                    "project_id": string,"question_id": string,"work_package_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "project_id": string,"question_id": string,"work_package_id": string
                  }
                  Update: {
                    "project_id"?: string,"question_id"?: string,"work_package_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pm_question_package_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pm_question_package_question_id_project_id_fkey"
      columns: ["question_id","project_id"]
isOneToOne: false
      referencedRelation: "pm_question"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pm_question_package_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"pm_question_sheet_template": {
                  Row: {
                    "columns": NonNullable<Json>,"created_at": string,"created_by": string,"id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "columns": NonNullable<Json>,"created_at"?: string,"created_by"?: string,"id"?: string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "columns"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string,"id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "pm_question_sheet_template_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"points_reading": {
                  Row: {
                    "author_id": string,"created_at": string,"document_id": string,"header_row": number,"id": string,"project_id": string,"scope": (string)[],"seq": number,"sheet": string,"tag_column": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"document_id": string,"header_row": number,"id"?: string,"project_id": string,"scope": (string)[],"seq"?: never,"sheet": string,"tag_column": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string,"header_row"?: number,"id"?: string,"project_id"?: string,"scope"?: (string)[],"seq"?: never,"sheet"?: string,"tag_column"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "points_reading_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "points_reading_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"points_row": {
                  Row: {
                    "cell": string,"fragment_id": string,"id": string,"project_id": string,"reading_id": string,"row_number": number,"skip_reason": string | null,"tag_text": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "cell": string,"fragment_id": string,"id"?: string,"project_id": string,"reading_id": string,"row_number": number,"skip_reason"?: string | null,"tag_text"?: string | null
                  }
                  Update: {
                    "cell"?: string,"fragment_id"?: string,"id"?: string,"project_id"?: string,"reading_id"?: string,"row_number"?: number,"skip_reason"?: string | null,"tag_text"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "points_row_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "points_row_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "points_row_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "points_row_reading_id_project_id_fkey"
      columns: ["reading_id","project_id"]
isOneToOne: false
      referencedRelation: "points_reading"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"precedence_decision": {
                  Row: {
                    "applies_requirement_id": string,"applies_version_id": string,"basis": Database["public"]['Enums']["precedence_basis"],"decided_at": string,"decided_by": string,"group_id": string,"id": string,"members": NonNullable<Json>,"project_id": string,"reason": string | null,"reason_code": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "applies_requirement_id": string,"applies_version_id": string,"basis": Database["public"]['Enums']["precedence_basis"],"decided_at"?: string,"decided_by": string,"group_id": string,"id"?: string,"members": NonNullable<Json>,"project_id": string,"reason"?: string | null,"reason_code": string,"seq"?: never
                  }
                  Update: {
                    "applies_requirement_id"?: string,"applies_version_id"?: string,"basis"?: Database["public"]['Enums']["precedence_basis"],"decided_at"?: string,"decided_by"?: string,"group_id"?: string,"id"?: string,"members"?: NonNullable<Json>,"project_id"?: string,"reason"?: string | null,"reason_code"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "precedence_decision_applies_version_id_project_id_fkey"
      columns: ["applies_version_id","project_id"]
isOneToOne: false
      referencedRelation: "current_requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "precedence_decision_applies_version_id_project_id_fkey"
      columns: ["applies_version_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "precedence_decision_applies_version_id_project_id_fkey"
      columns: ["applies_version_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_version"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "precedence_decision_group_id_applies_requirement_id_fkey"
      columns: ["group_id","applies_requirement_id"]
isOneToOne: false
      referencedRelation: "precedence_member"
      referencedColumns: ["group_id","requirement_id"]
    },{
      foreignKeyName: "precedence_decision_group_id_project_id_fkey"
      columns: ["group_id","project_id"]
isOneToOne: false
      referencedRelation: "precedence_group"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "precedence_decision_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"precedence_group": {
                  Row: {
                    "created_at": string,"created_by": string,"id": string,"project_id": string,"seq": number,"subject": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"id"?: string,"project_id": string,"seq"?: never,"subject": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"id"?: string,"project_id"?: string,"seq"?: never,"subject"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "precedence_group_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"precedence_member": {
                  Row: {
                    "group_id": string,"project_id": string,"requirement_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "group_id": string,"project_id": string,"requirement_id": string
                  }
                  Update: {
                    "group_id"?: string,"project_id"?: string,"requirement_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "precedence_member_group_id_project_id_fkey"
      columns: ["group_id","project_id"]
isOneToOne: false
      referencedRelation: "precedence_group"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "precedence_member_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "precedence_member_requirement_id_project_id_fkey"
      columns: ["requirement_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"precedence_order": {
                  Row: {
                    "citation_fragment_id": string | null,"citation_passage": string | null,"content_digest": string,"id": string,"note": string | null,"project_id": string,"recorded_at": string,"recorded_by": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "citation_fragment_id"?: string | null,"citation_passage"?: string | null,"content_digest": string,"id"?: string,"note"?: string | null,"project_id": string,"recorded_at"?: string,"recorded_by"?: string,"seq"?: never
                  }
                  Update: {
                    "citation_fragment_id"?: string | null,"citation_passage"?: string | null,"content_digest"?: string,"id"?: string,"note"?: string | null,"project_id"?: string,"recorded_at"?: string,"recorded_by"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "precedence_order_citation_fragment_id_project_id_fkey"
      columns: ["citation_fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "precedence_order_citation_fragment_id_project_id_fkey"
      columns: ["citation_fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "precedence_order_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"precedence_rank": {
                  Row: {
                    "document_id": string | null,"order_id": string,"piece_kind": Database["public"]['Enums']["piece_kind"],"project_id": string,"rank": number
                  }
                  ComputedFields: never
                  Insert: {
                    "document_id"?: string | null,"order_id": string,"piece_kind": Database["public"]['Enums']["piece_kind"],"project_id": string,"rank": number
                  }
                  Update: {
                    "document_id"?: string | null,"order_id"?: string,"piece_kind"?: Database["public"]['Enums']["piece_kind"],"project_id"?: string,"rank"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "precedence_rank_document_id_project_id_piece_kind_fkey"
      columns: ["document_id","project_id","piece_kind"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id","piece_kind"]
    },{
      foreignKeyName: "precedence_rank_order_id_project_id_fkey"
      columns: ["order_id","project_id"]
isOneToOne: false
      referencedRelation: "precedence_order"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "precedence_rank_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"project": {
                  Row: {
                    "created_at": string,"id": string,"name": string,"owner_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"name": string,"owner_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"name"?: string,"owner_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"project_archive": {
                  Row: {
                    "actor_id": string,"audit_hash": string,"audit_seq": number,"created_at": string,"id": string,"plan": NonNullable<Json>,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string,"audit_hash": string,"audit_seq": number,"created_at"?: string,"id"?: string,"plan": NonNullable<Json>,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "actor_id"?: string,"audit_hash"?: string,"audit_seq"?: number,"created_at"?: string,"id"?: string,"plan"?: NonNullable<Json>,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_archive_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"project_archive_download": {
                  Row: {
                    "actor_id": string,"archive_id": string,"created_at": string,"id": string,"part": number,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string,"archive_id": string,"created_at"?: string,"id"?: string,"part": number,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "actor_id"?: string,"archive_id"?: string,"created_at"?: string,"id"?: string,"part"?: number,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_archive_download_archive_id_fkey"
      columns: ["archive_id"]
isOneToOne: false
      referencedRelation: "project_archive"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "project_archive_download_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"project_duration_value": {
                  Row: {
                    "citation_fragment_id": string | null,"citation_passage": string | null,"days": number | null,"decided_at": string,"decided_by": string,"duration": Database["public"]['Enums']["project_duration"],"id": string,"project_id": string,"seq": number,"source": Database["public"]['Enums']["project_duration_source"]
                  }
                  ComputedFields: never
                  Insert: {
                    "citation_fragment_id"?: string | null,"citation_passage"?: string | null,"days"?: number | null,"decided_at"?: string,"decided_by"?: string,"duration": Database["public"]['Enums']["project_duration"],"id"?: string,"project_id": string,"seq"?: never,"source"?: Database["public"]['Enums']["project_duration_source"]
                  }
                  Update: {
                    "citation_fragment_id"?: string | null,"citation_passage"?: string | null,"days"?: number | null,"decided_at"?: string,"decided_by"?: string,"duration"?: Database["public"]['Enums']["project_duration"],"id"?: string,"project_id"?: string,"seq"?: never,"source"?: Database["public"]['Enums']["project_duration_source"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_duration_value_citation_fragment_id_fkey"
      columns: ["citation_fragment_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "project_duration_value_citation_fragment_id_fkey"
      columns: ["citation_fragment_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "project_duration_value_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"project_manager_label": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"label": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"id"?: string,"label": string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"label"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_manager_label_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"project_member": {
                  Row: {
                    "granted_at": string,"granted_by": string | null,"project_id": string,"role": Database["public"]['Enums']["project_role"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "granted_at"?: string,"granted_by"?: string | null,"project_id": string,"role": Database["public"]['Enums']["project_role"],"user_id": string
                  }
                  Update: {
                    "granted_at"?: string,"granted_by"?: string | null,"project_id"?: string,"role"?: Database["public"]['Enums']["project_role"],"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_member_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"project_owner_change": {
                  Row: {
                    "author_id": string,"by_deployment_admin": boolean,"created_at": string,"from_user_id": string,"id": string,"project_id": string,"reason": string,"seq": number,"to_user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"by_deployment_admin": boolean,"created_at"?: string,"from_user_id": string,"id"?: string,"project_id": string,"reason": string,"seq"?: never,"to_user_id": string
                  }
                  Update: {
                    "author_id"?: string,"by_deployment_admin"?: boolean,"created_at"?: string,"from_user_id"?: string,"id"?: string,"project_id"?: string,"reason"?: string,"seq"?: never,"to_user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_owner_change_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"question": {
                  Row: {
                    "asked_by": Database["public"]['Enums']["question_side"],"author_id": string,"body": string,"created_at": string,"due_on": string,"due_source": Database["public"]['Enums']["due_source"],"entry_id": string | null,"fragment_id": string | null,"id": string,"order_id": string | null,"party_id": string,"passage": string | null,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "asked_by": Database["public"]['Enums']["question_side"],"author_id": string,"body": string,"created_at"?: string,"due_on": string,"due_source": Database["public"]['Enums']["due_source"],"entry_id"?: string | null,"fragment_id"?: string | null,"id"?: string,"order_id"?: string | null,"party_id": string,"passage"?: string | null,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "asked_by"?: Database["public"]['Enums']["question_side"],"author_id"?: string,"body"?: string,"created_at"?: string,"due_on"?: string,"due_source"?: Database["public"]['Enums']["due_source"],"entry_id"?: string | null,"fragment_id"?: string | null,"id"?: string,"order_id"?: string | null,"party_id"?: string,"passage"?: string | null,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "question_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "question_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "question_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "question_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "question_order_id_party_id_fkey"
      columns: ["order_id","party_id"]
isOneToOne: false
      referencedRelation: "party_order"
      referencedColumns: ["id","party_id"]
    },{
      foreignKeyName: "question_party_id_project_id_fkey"
      columns: ["party_id","project_id"]
isOneToOne: false
      referencedRelation: "party"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "question_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"question_event": {
                  Row: {
                    "author_id": string,"body": string | null,"created_at": string,"id": string,"party_id": string,"project_id": string,"question_id": string,"seq": number,"status": Database["public"]['Enums']["question_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"body"?: string | null,"created_at"?: string,"id"?: string,"party_id": string,"project_id": string,"question_id": string,"seq"?: never,"status": Database["public"]['Enums']["question_status"]
                  }
                  Update: {
                    "author_id"?: string,"body"?: string | null,"created_at"?: string,"id"?: string,"party_id"?: string,"project_id"?: string,"question_id"?: string,"seq"?: never,"status"?: Database["public"]['Enums']["question_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "question_event_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "question_event_question_id_party_id_fkey"
      columns: ["question_id","party_id"]
isOneToOne: false
      referencedRelation: "question"
      referencedColumns: ["id","party_id"]
    }
                  ]
                },"reference_clause": {
                  Row: {
                    "clause": string,"document_id": string,"id": string,"ordinal": number,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "clause": string,"document_id": string,"id"?: string,"ordinal": number,"project_id": string
                  }
                  Update: {
                    "clause"?: string,"document_id"?: string,"id"?: string,"ordinal"?: number,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reference_clause_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "reference_clause_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"reference_edition": {
                  Row: {
                    "basis": Database["public"]['Enums']["edition_basis"],"basis_document_id": string | null,"basis_on": string | null,"decided_at": string,"decided_by": string,"document_id": string,"id": string,"project_id": string,"reason": string | null,"reference_code": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "basis": Database["public"]['Enums']["edition_basis"],"basis_document_id"?: string | null,"basis_on"?: string | null,"decided_at"?: string,"decided_by": string,"document_id": string,"id"?: string,"project_id": string,"reason"?: string | null,"reference_code": string,"seq"?: never
                  }
                  Update: {
                    "basis"?: Database["public"]['Enums']["edition_basis"],"basis_document_id"?: string | null,"basis_on"?: string | null,"decided_at"?: string,"decided_by"?: string,"document_id"?: string,"id"?: string,"project_id"?: string,"reason"?: string | null,"reference_code"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "reference_edition_basis_document_id_project_id_fkey"
      columns: ["basis_document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "reference_edition_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "reference_edition_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"reference_setting": {
                  Row: {
                    "content_digest": string | null,"created_at": string,"created_by": string,"declaration_id": string | null,"external_party_reads": boolean,"id": string,"mode": Database["public"]['Enums']["reference_mode"],"model_passages": boolean,"operator_name": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "content_digest"?: never,"created_at"?: string,"created_by": string,"declaration_id"?: string | null,"external_party_reads": boolean,"id"?: string,"mode": Database["public"]['Enums']["reference_mode"],"model_passages": boolean,"operator_name": string,"seq"?: never
                  }
                  Update: {
                    "content_digest"?: never,"created_at"?: string,"created_by"?: string,"declaration_id"?: string | null,"external_party_reads"?: boolean,"id"?: string,"mode"?: Database["public"]['Enums']["reference_mode"],"model_passages"?: boolean,"operator_name"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "reference_setting_declaration_id_fkey"
      columns: ["declaration_id"]
isOneToOne: false
      referencedRelation: "licence_declaration"
      referencedColumns: ["id"]
    }
                  ]
                },"refusal": {
                  Row: {
                    "author_id": string,"cause": Database["public"]['Enums']["refusal_cause"],"comment_id": string | null,"created_at": string,"document_code": string | null,"entry_id": string | null,"event_id": string | null,"id": string,"index_label": string | null,"kind": Database["public"]['Enums']["refusal_kind"],"note": string | null,"party_id": string | null,"project_id": string,"seq": number,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"cause": Database["public"]['Enums']["refusal_cause"],"comment_id"?: string | null,"created_at"?: string,"document_code"?: string | null,"entry_id"?: string | null,"event_id"?: string | null,"id"?: string,"index_label"?: string | null,"kind": Database["public"]['Enums']["refusal_kind"],"note"?: string | null,"party_id"?: string | null,"project_id": string,"seq"?: never,"work_package_id"?: string | null
                  }
                  Update: {
                    "author_id"?: string,"cause"?: Database["public"]['Enums']["refusal_cause"],"comment_id"?: string | null,"created_at"?: string,"document_code"?: string | null,"entry_id"?: string | null,"event_id"?: string | null,"id"?: string,"index_label"?: string | null,"kind"?: Database["public"]['Enums']["refusal_kind"],"note"?: string | null,"party_id"?: string | null,"project_id"?: string,"seq"?: never,"work_package_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "refusal_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "refusal_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "refusal_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "refusal_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "refusal_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "refusal_event_id_fkey"
      columns: ["event_id"]
isOneToOne: true
      referencedRelation: "register_index_event"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "refusal_party_id_project_id_fkey"
      columns: ["party_id","project_id"]
isOneToOne: false
      referencedRelation: "party"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "refusal_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "refusal_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"refusal_withdrawal": {
                  Row: {
                    "author_id": string,"created_at": string,"id": string,"project_id": string,"reason": string,"refusal_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"id"?: string,"project_id": string,"reason": string,"refusal_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"project_id"?: string,"reason"?: string,"refusal_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "refusal_withdrawal_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "refusal_withdrawal_refusal_id_project_id_fkey"
      columns: ["refusal_id","project_id"]
isOneToOne: false
      referencedRelation: "refusal"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"register_entry": {
                  Row: {
                    "code": string,"created_at": string,"created_by": string,"id": string,"kind": Database["public"]['Enums']["register_kind"],"planned_on": string | null,"planned_source": string | null,"project_id": string,"title": string,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"created_at"?: string,"created_by"?: string,"id"?: string,"kind": Database["public"]['Enums']["register_kind"],"planned_on"?: string | null,"planned_source"?: string | null,"project_id": string,"title": string,"work_package_id"?: string | null
                  }
                  Update: {
                    "code"?: string,"created_at"?: string,"created_by"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["register_kind"],"planned_on"?: string | null,"planned_source"?: string | null,"project_id"?: string,"title"?: string,"work_package_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "register_entry_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "register_entry_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"register_entry_addition": {
                  Row: {
                    "author_id": string,"created_at": string,"entry_id": string,"id": string | null,"party_id": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"created_at"?: string,"entry_id": string,"id"?: never,"party_id": string,"project_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"entry_id"?: string,"id"?: never,"party_id"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "register_entry_addition_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_entry_addition_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "register_entry_addition_party_id_project_id_fkey"
      columns: ["party_id","project_id"]
isOneToOne: false
      referencedRelation: "party"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_entry_addition_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"register_entry_code_refusal": {
                  Row: {
                    "author_id": string,"created_at": string,"id": string,"party_id": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"party_id": string,"project_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"party_id"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "register_entry_code_refusal_party_id_project_id_fkey"
      columns: ["party_id","project_id"]
isOneToOne: false
      referencedRelation: "party"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_entry_code_refusal_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"register_entry_decision": {
                  Row: {
                    "author_id": string,"created_at": string,"decision": string,"entry_id": string,"id": string,"project_id": string,"reason": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"created_at"?: string,"decision": string,"entry_id": string,"id"?: string,"project_id": string,"reason"?: string | null,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"decision"?: string,"entry_id"?: string,"id"?: string,"project_id"?: string,"reason"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "register_entry_decision_entry_id_fkey"
      columns: ["entry_id"]
isOneToOne: false
      referencedRelation: "register_entry_addition"
      referencedColumns: ["entry_id"]
    },{
      foreignKeyName: "register_entry_decision_entry_id_fkey"
      columns: ["entry_id"]
isOneToOne: false
      referencedRelation: "register_entry_addition_current"
      referencedColumns: ["entry_id"]
    },{
      foreignKeyName: "register_entry_decision_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"register_entry_party": {
                  Row: {
                    "author_id": string,"created_at": string,"entry_id": string,"id": string,"party_id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"created_at"?: string,"entry_id": string,"id"?: string,"party_id": string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"entry_id"?: string,"id"?: string,"party_id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "register_entry_party_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_entry_party_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "register_entry_party_party_id_project_id_fkey"
      columns: ["party_id","project_id"]
isOneToOne: false
      referencedRelation: "party"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_entry_party_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"register_index_event": {
                  Row: {
                    "author_id": string,"created_at": string,"entry_id": string,"id": string,"index_label": string,"kind": Database["public"]['Enums']["index_event_kind"],"occurred_on": string | null,"project_id": string,"reason": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"entry_id": string,"id"?: string,"index_label": string,"kind": Database["public"]['Enums']["index_event_kind"],"occurred_on"?: string | null,"project_id": string,"reason"?: string | null,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"entry_id"?: string,"id"?: string,"index_label"?: string,"kind"?: Database["public"]['Enums']["index_event_kind"],"occurred_on"?: string | null,"project_id"?: string,"reason"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "register_index_event_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_index_event_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    }
                  ]
                },"register_needed_by": {
                  Row: {
                    "decided_at": string,"decided_by": string,"entry_id": string,"id": string,"need": Database["public"]['Enums']["needed_by_need"] | null,"needed_on": string | null,"note": string | null,"project_id": string,"seq": number,"source": Database["public"]['Enums']["register_value_source"]
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by"?: string,"entry_id": string,"id"?: string,"need"?: Database["public"]['Enums']["needed_by_need"] | null,"needed_on"?: string | null,"note"?: string | null,"project_id": string,"seq"?: never,"source": Database["public"]['Enums']["register_value_source"]
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"entry_id"?: string,"id"?: string,"need"?: Database["public"]['Enums']["needed_by_need"] | null,"needed_on"?: string | null,"note"?: string | null,"project_id"?: string,"seq"?: never,"source"?: Database["public"]['Enums']["register_value_source"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "register_needed_by_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_needed_by_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "register_needed_by_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"register_pin": {
                  Row: {
                    "created_at": string,"created_by": string,"entry_id": string,"id": string,"position": number | null,"project_id": string,"reason": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string,"entry_id": string,"id"?: string,"position"?: number | null,"project_id": string,"reason": string,"seq"?: never
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"entry_id"?: string,"id"?: string,"position"?: number | null,"project_id"?: string,"reason"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "register_pin_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_pin_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    }
                  ]
                },"register_prerequisite": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"origin": Database["public"]['Enums']["register_value_source"],"prerequisite_entry_id": string,"project_id": string,"seq": number,"waiting_entry_id": string | null,"waiting_item_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"origin": Database["public"]['Enums']["register_value_source"],"prerequisite_entry_id": string,"project_id": string,"seq"?: never,"waiting_entry_id"?: string | null,"waiting_item_id"?: string | null
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"origin"?: Database["public"]['Enums']["register_value_source"],"prerequisite_entry_id"?: string,"project_id"?: string,"seq"?: never,"waiting_entry_id"?: string | null,"waiting_item_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "register_prerequisite_prerequisite_entry_id_project_id_fkey"
      columns: ["prerequisite_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_prerequisite_prerequisite_entry_id_project_id_fkey"
      columns: ["prerequisite_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "register_prerequisite_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "register_prerequisite_waiting_entry_id_project_id_fkey"
      columns: ["waiting_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_prerequisite_waiting_entry_id_project_id_fkey"
      columns: ["waiting_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "register_prerequisite_waiting_item_id_project_id_fkey"
      columns: ["waiting_item_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"register_prerequisite_withdrawal": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"prerequisite_id": string,"project_id": string,"reason": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"prerequisite_id": string,"project_id": string,"reason": string
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"prerequisite_id"?: string,"project_id"?: string,"reason"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "register_prerequisite_withdrawa_prerequisite_id_project_id_fkey"
      columns: ["prerequisite_id","project_id"]
isOneToOne: false
      referencedRelation: "register_prerequisite"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_prerequisite_withdrawa_prerequisite_id_project_id_fkey"
      columns: ["prerequisite_id","project_id"]
isOneToOne: false
      referencedRelation: "register_prerequisite_in_force"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_prerequisite_withdrawal_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"register_status_record": {
                  Row: {
                    "created_at": string,"created_by": string,"entry_id": string,"id": string,"project_id": string,"reason": string,"seq": number,"status": Database["public"]['Enums']["register_status"] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string,"entry_id": string,"id"?: string,"project_id": string,"reason": string,"seq"?: never,"status"?: Database["public"]['Enums']["register_status"] | null
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"entry_id"?: string,"id"?: string,"project_id"?: string,"reason"?: string,"seq"?: never,"status"?: Database["public"]['Enums']["register_status"] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "register_status_record_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_status_record_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    }
                  ]
                },"remark_assignment": {
                  Row: {
                    "assignee_id": string | null,"comment_id": string,"decided_at": string,"decided_by": string,"id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "assignee_id"?: string | null,"comment_id": string,"decided_at"?: string,"decided_by": string,"id"?: string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "assignee_id"?: string | null,"comment_id"?: string,"decided_at"?: string,"decided_by"?: string,"id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "remark_assignment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "remark_assignment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "remark_assignment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    }
                  ]
                },"remark_due": {
                  Row: {
                    "basis_days": number | null,"basis_from": string | null,"comment_id": string,"decided_at": string,"decided_by": string,"due_on": string | null,"id": string,"origin": Database["public"]['Enums']["remark_due_origin"],"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "basis_days"?: number | null,"basis_from"?: string | null,"comment_id": string,"decided_at"?: string,"decided_by": string,"due_on"?: string | null,"id"?: string,"origin"?: Database["public"]['Enums']["remark_due_origin"],"project_id": string,"seq"?: never
                  }
                  Update: {
                    "basis_days"?: number | null,"basis_from"?: string | null,"comment_id"?: string,"decided_at"?: string,"decided_by"?: string,"due_on"?: string | null,"id"?: string,"origin"?: Database["public"]['Enums']["remark_due_origin"],"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "remark_due_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "remark_due_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "remark_due_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    }
                  ]
                },"remark_due_rule": {
                  Row: {
                    "basis": Database["public"]['Enums']["remark_due_basis"],"decided_at": string,"decided_by": string,"delay_days": number | null,"id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "basis": Database["public"]['Enums']["remark_due_basis"],"decided_at"?: string,"decided_by": string,"delay_days"?: number | null,"id"?: string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "basis"?: Database["public"]['Enums']["remark_due_basis"],"decided_at"?: string,"decided_by"?: string,"delay_days"?: number | null,"id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "remark_due_rule_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"remark_impact": {
                  Row: {
                    "author_id": string,"comment_id": string,"created_at": string,"entry_id": string,"id": string,"impacted_entry_id": string,"kept": boolean,"link_id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"comment_id": string,"created_at"?: string,"entry_id": string,"id"?: string,"impacted_entry_id": string,"kept": boolean,"link_id": string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"comment_id"?: string,"created_at"?: string,"entry_id"?: string,"id"?: string,"impacted_entry_id"?: string,"kept"?: boolean,"link_id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "remark_impact_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "remark_impact_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "remark_impact_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "remark_impact_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "remark_impact_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "remark_impact_impacted_entry_id_project_id_fkey"
      columns: ["impacted_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "remark_impact_impacted_entry_id_project_id_fkey"
      columns: ["impacted_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "remark_impact_link_id_project_id_fkey"
      columns: ["link_id","project_id"]
isOneToOne: false
      referencedRelation: "entry_link"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "remark_impact_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"remark_novelty": {
                  Row: {
                    "comment_id": string,"decided_at": string,"decided_by": string,"decision": Database["public"]['Enums']["novelty_decision"],"evidence": NonNullable<Json>,"id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "comment_id": string,"decided_at"?: string,"decided_by": string,"decision": Database["public"]['Enums']["novelty_decision"],"evidence": NonNullable<Json>,"id"?: string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "comment_id"?: string,"decided_at"?: string,"decided_by"?: string,"decision"?: Database["public"]['Enums']["novelty_decision"],"evidence"?: NonNullable<Json>,"id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "remark_novelty_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "remark_novelty_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "remark_novelty_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    }
                  ]
                },"remark_sort": {
                  Row: {
                    "action": Database["public"]['Enums']["remark_action"],"author_id": string | null,"comment_id": string,"created_at": string,"id": string,"model": string | null,"origin": Database["public"]['Enums']["remark_sort_origin"],"project_id": string,"prompt_version": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "action": Database["public"]['Enums']["remark_action"],"author_id"?: string | null,"comment_id": string,"created_at"?: string,"id"?: string,"model"?: string | null,"origin": Database["public"]['Enums']["remark_sort_origin"],"project_id": string,"prompt_version"?: string | null,"seq"?: never
                  }
                  Update: {
                    "action"?: Database["public"]['Enums']["remark_action"],"author_id"?: string | null,"comment_id"?: string,"created_at"?: string,"id"?: string,"model"?: string | null,"origin"?: Database["public"]['Enums']["remark_sort_origin"],"project_id"?: string,"prompt_version"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "remark_sort_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "remark_sort_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "remark_sort_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    }
                  ]
                },"remark_status": {
                  Row: {
                    "comment_id": string,"decided_at": string,"decided_by": string,"id": string,"note": string | null,"project_id": string,"review_code": string | null,"seq": number,"source": Database["public"]['Enums']["remark_status_source"],"source_document_id": string | null,"status": Database["public"]['Enums']["remark_follow_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "comment_id": string,"decided_at"?: string,"decided_by": string,"id"?: string,"note"?: string | null,"project_id": string,"review_code"?: string | null,"seq"?: never,"source": Database["public"]['Enums']["remark_status_source"],"source_document_id"?: string | null,"status": Database["public"]['Enums']["remark_follow_status"]
                  }
                  Update: {
                    "comment_id"?: string,"decided_at"?: string,"decided_by"?: string,"id"?: string,"note"?: string | null,"project_id"?: string,"review_code"?: string | null,"seq"?: never,"source"?: Database["public"]['Enums']["remark_status_source"],"source_document_id"?: string | null,"status"?: Database["public"]['Enums']["remark_follow_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "remark_status_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "remark_status_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "remark_status_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "remark_status_source_document_id_project_id_fkey"
      columns: ["source_document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"remark_theme": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"id"?: string
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"remark_theme_assignment": {
                  Row: {
                    "comment_id": string,"decided_at": string,"decided_by": string,"id": string,"project_id": string,"seq": number,"theme_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "comment_id": string,"decided_at"?: string,"decided_by": string,"id"?: string,"project_id": string,"seq"?: never,"theme_id"?: string | null
                  }
                  Update: {
                    "comment_id"?: string,"decided_at"?: string,"decided_by"?: string,"id"?: string,"project_id"?: string,"seq"?: never,"theme_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "remark_theme_assignment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "remark_theme_assignment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "remark_theme_assignment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "remark_theme_assignment_theme_id_fkey"
      columns: ["theme_id"]
isOneToOne: false
      referencedRelation: "remark_theme"
      referencedColumns: ["id"]
    }
                  ]
                },"remark_theme_name": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"name": string,"seq": number,"theme_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"id"?: string,"name": string,"seq"?: never,"theme_id": string
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"name"?: string,"seq"?: never,"theme_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "remark_theme_name_theme_id_fkey"
      columns: ["theme_id"]
isOneToOne: false
      referencedRelation: "remark_theme"
      referencedColumns: ["id"]
    }
                  ]
                },"reply": {
                  Row: {
                    "anchor": NonNullable<Json>,"created_at": string,"document_id": string,"id": string,"ordinal": number,"project_id": string,"reference": string | null,"remark_text": string | null,"reply_text": string,"review_return_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "anchor": NonNullable<Json>,"created_at"?: string,"document_id": string,"id"?: string,"ordinal": number,"project_id": string,"reference"?: string | null,"remark_text"?: string | null,"reply_text": string,"review_return_id": string
                  }
                  Update: {
                    "anchor"?: NonNullable<Json>,"created_at"?: string,"document_id"?: string,"id"?: string,"ordinal"?: number,"project_id"?: string,"reference"?: string | null,"remark_text"?: string | null,"reply_text"?: string,"review_return_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reply_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "reply_review_return_id_project_id_fkey"
      columns: ["review_return_id","project_id"]
isOneToOne: false
      referencedRelation: "return_remark"
      referencedColumns: ["return_id","project_id"]
    },{
      foreignKeyName: "reply_review_return_id_project_id_fkey"
      columns: ["review_return_id","project_id"]
isOneToOne: false
      referencedRelation: "return_remark_count"
      referencedColumns: ["return_id","project_id"]
    },{
      foreignKeyName: "reply_review_return_id_project_id_fkey"
      columns: ["review_return_id","project_id"]
isOneToOne: false
      referencedRelation: "review_return"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "reply_review_return_id_project_id_fkey"
      columns: ["review_return_id","project_id"]
isOneToOne: false
      referencedRelation: "review_return_state"
      referencedColumns: ["return_id","project_id"]
    }
                  ]
                },"reply_link": {
                  Row: {
                    "author_id": string,"comment_id": string,"created_at": string,"decision": Database["public"]['Enums']["reply_link_decision"],"evidence": NonNullable<Json>,"id": string,"method": Database["public"]['Enums']["reply_link_method"],"project_id": string,"reply_id": string,"score": number | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"comment_id": string,"created_at"?: string,"decision": Database["public"]['Enums']["reply_link_decision"],"evidence"?: NonNullable<Json>,"id"?: string,"method": Database["public"]['Enums']["reply_link_method"],"project_id": string,"reply_id": string,"score"?: number | null,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"comment_id"?: string,"created_at"?: string,"decision"?: Database["public"]['Enums']["reply_link_decision"],"evidence"?: NonNullable<Json>,"id"?: string,"method"?: Database["public"]['Enums']["reply_link_method"],"project_id"?: string,"reply_id"?: string,"score"?: number | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "reply_link_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "reply_link_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "reply_link_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "reply_link_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reply_link_reply_id_project_id_fkey"
      columns: ["reply_id","project_id"]
isOneToOne: false
      referencedRelation: "reply"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"reply_sheet_template": {
                  Row: {
                    "author_name": string | null,"columns": NonNullable<Json>,"created_at": string,"created_by": string,"id": string,"project_id": string,"seq": number,"unvalidated": Database["public"]['Enums']["unvalidated_reply"]
                  }
                  ComputedFields: never
                  Insert: {
                    "author_name"?: string | null,"columns": NonNullable<Json>,"created_at"?: string,"created_by"?: string,"id"?: string,"project_id": string,"seq"?: never,"unvalidated": Database["public"]['Enums']["unvalidated_reply"]
                  }
                  Update: {
                    "author_name"?: string | null,"columns"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string,"id"?: string,"project_id"?: string,"seq"?: never,"unvalidated"?: Database["public"]['Enums']["unvalidated_reply"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "reply_sheet_template_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"requirement": {
                  Row: {
                    "clause_id": string | null,"created_at": string,"created_by": string,"fragment_id": string | null,"id": string,"project_id": string,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "clause_id"?: string | null,"created_at"?: string,"created_by"?: string,"fragment_id"?: string | null,"id"?: string,"project_id": string,"work_package_id"?: string | null
                  }
                  Update: {
                    "clause_id"?: string | null,"created_at"?: string,"created_by"?: string,"fragment_id"?: string | null,"id"?: string,"project_id"?: string,"work_package_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "requirement_clause_id_project_id_fkey"
      columns: ["clause_id","project_id"]
isOneToOne: false
      referencedRelation: "reference_clause"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "requirement_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"requirement_class": {
                  Row: {
                    "created_at": string,"project_id": string,"required": (string)[],"requirement_version_id": string,"scales": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"project_id": string,"required": (string)[],"requirement_version_id": string,"scales": NonNullable<Json>
                  }
                  Update: {
                    "created_at"?: string,"project_id"?: string,"required"?: (string)[],"requirement_version_id"?: string,"scales"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "requirement_class_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "requirement_class_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "current_requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_class_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_class_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_version"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"requirement_concern": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"kinds": (Database["public"]['Enums']["register_kind"])[],"project_id": string,"requirement_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"kinds": (Database["public"]['Enums']["register_kind"])[],"project_id": string,"requirement_id": string,"seq"?: never
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"kinds"?: (Database["public"]['Enums']["register_kind"])[],"project_id"?: string,"requirement_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "requirement_concern_requirement_id_project_id_fkey"
      columns: ["requirement_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"requirement_fire_safety": {
                  Row: {
                    "author_id": string,"created_at": string,"fire_safety": boolean | null,"id": string,"project_id": string,"reason": string | null,"requirement_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"created_at"?: string,"fire_safety"?: boolean | null,"id"?: string,"project_id": string,"reason"?: string | null,"requirement_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"fire_safety"?: boolean | null,"id"?: string,"project_id"?: string,"reason"?: string | null,"requirement_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "requirement_fire_safety_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "requirement_fire_safety_requirement_id_project_id_fkey"
      columns: ["requirement_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"requirement_scan": {
                  Row: {
                    "created_at": string,"fragment_id": string,"model": string,"outcome": string,"project_id": string,"prompt_version": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"fragment_id": string,"model": string,"outcome"?: string,"project_id": string,"prompt_version": string
                  }
                  Update: {
                    "created_at"?: string,"fragment_id"?: string,"model"?: string,"outcome"?: string,"project_id"?: string,"prompt_version"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "requirement_scan_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_scan_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_scan_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"requirement_version": {
                  Row: {
                    "author_id": string,"cause": Database["public"]['Enums']["requirement_cause"],"change_order_id": string | null,"clause_id": string | null,"comparator": Database["public"]['Enums']["comparator"] | null,"created_at": string,"fragment_id": string | null,"id": string,"model": string | null,"origin": Database["public"]['Enums']["assessment_origin"],"passage": string | null,"project_id": string,"prompt_version": string | null,"quantity_kind": Database["public"]['Enums']["quantity_kind"] | null,"requirement_id": string,"revises_id": string | null,"seq": number,"status": Database["public"]['Enums']["requirement_status"],"text": string,"threshold": string | null,"tolerance": string | null,"unit": string | null,"version": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"cause"?: Database["public"]['Enums']["requirement_cause"],"change_order_id"?: string | null,"clause_id"?: string | null,"comparator"?: Database["public"]['Enums']["comparator"] | null,"created_at"?: string,"fragment_id"?: string | null,"id"?: string,"model"?: string | null,"origin": Database["public"]['Enums']["assessment_origin"],"passage"?: string | null,"project_id": string,"prompt_version"?: string | null,"quantity_kind"?: Database["public"]['Enums']["quantity_kind"] | null,"requirement_id": string,"revises_id"?: string | null,"seq"?: never,"status": Database["public"]['Enums']["requirement_status"],"text": string,"threshold"?: string | null,"tolerance"?: string | null,"unit"?: string | null,"version"?: number | null
                  }
                  Update: {
                    "author_id"?: string,"cause"?: Database["public"]['Enums']["requirement_cause"],"change_order_id"?: string | null,"clause_id"?: string | null,"comparator"?: Database["public"]['Enums']["comparator"] | null,"created_at"?: string,"fragment_id"?: string | null,"id"?: string,"model"?: string | null,"origin"?: Database["public"]['Enums']["assessment_origin"],"passage"?: string | null,"project_id"?: string,"prompt_version"?: string | null,"quantity_kind"?: Database["public"]['Enums']["quantity_kind"] | null,"requirement_id"?: string,"revises_id"?: string | null,"seq"?: never,"status"?: Database["public"]['Enums']["requirement_status"],"text"?: string,"threshold"?: string | null,"tolerance"?: string | null,"unit"?: string | null,"version"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "requirement_version_change_order_id_project_id_fkey"
      columns: ["change_order_id","project_id"]
isOneToOne: false
      referencedRelation: "change_order"
      referencedColumns: ["document_id","project_id"]
    },{
      foreignKeyName: "requirement_version_clause_id_project_id_fkey"
      columns: ["clause_id","project_id"]
isOneToOne: false
      referencedRelation: "reference_clause"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "requirement_version_requirement_id_project_id_fkey"
      columns: ["requirement_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "current_requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_version"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"reverse_question": {
                  Row: {
                    "call_id": string,"document_id": string,"fragment_id": string,"id": string,"language": Database["public"]['Enums']["document_language"],"ordinal": number,"project_id": string,"prompt_version": number,"question": string,"search_text": unknown,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "call_id": string,"document_id": string,"fragment_id": string,"id"?: string,"language": Database["public"]['Enums']["document_language"],"ordinal": number,"project_id": string,"prompt_version": number,"question": string,"search_text"?: never,"seq"?: never
                  }
                  Update: {
                    "call_id"?: string,"document_id"?: string,"fragment_id"?: string,"id"?: string,"language"?: Database["public"]['Enums']["document_language"],"ordinal"?: number,"project_id"?: string,"prompt_version"?: number,"question"?: string,"search_text"?: never,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "reverse_question_call_id_fkey"
      columns: ["call_id"]
isOneToOne: false
      referencedRelation: "reverse_question_call"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reverse_question_document_id_fkey"
      columns: ["document_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reverse_question_fragment_id_fkey"
      columns: ["fragment_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reverse_question_fragment_id_fkey"
      columns: ["fragment_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reverse_question_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"reverse_question_call": {
                  Row: {
                    "claimed_at": string,"document_id": string,"id": string,"language": Database["public"]['Enums']["document_language"],"model": string,"project_id": string,"prompt_version": number,"seq": number,"snapshot_digest": string
                  }
                  ComputedFields: never
                  Insert: {
                    "claimed_at"?: string,"document_id": string,"id"?: string,"language": Database["public"]['Enums']["document_language"],"model": string,"project_id": string,"prompt_version": number,"seq"?: never,"snapshot_digest": string
                  }
                  Update: {
                    "claimed_at"?: string,"document_id"?: string,"id"?: string,"language"?: Database["public"]['Enums']["document_language"],"model"?: string,"project_id"?: string,"prompt_version"?: number,"seq"?: never,"snapshot_digest"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reverse_question_call_document_id_fkey"
      columns: ["document_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reverse_question_call_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"reverse_question_call_end": {
                  Row: {
                    "call_id": string,"content_digest": string | null,"dropped": number,"ended_at": string,"id": string,"outcome": Database["public"]['Enums']["reverse_question_outcome"],"project_id": string,"questions": number,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "call_id": string,"content_digest"?: string | null,"dropped"?: number,"ended_at"?: string,"id"?: string,"outcome": Database["public"]['Enums']["reverse_question_outcome"],"project_id": string,"questions"?: number,"seq"?: never
                  }
                  Update: {
                    "call_id"?: string,"content_digest"?: string | null,"dropped"?: number,"ended_at"?: string,"id"?: string,"outcome"?: Database["public"]['Enums']["reverse_question_outcome"],"project_id"?: string,"questions"?: number,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "reverse_question_call_end_call_id_fkey"
      columns: ["call_id"]
isOneToOne: true
      referencedRelation: "reverse_question_call"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reverse_question_call_end_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"reverse_question_call_fragment": {
                  Row: {
                    "call_id": string,"call_seq": number,"fragment_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "call_id": string,"call_seq": number,"fragment_id": string
                  }
                  Update: {
                    "call_id"?: string,"call_seq"?: number,"fragment_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reverse_question_call_fragment_call_id_fkey"
      columns: ["call_id"]
isOneToOne: false
      referencedRelation: "reverse_question_call"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reverse_question_call_fragment_fragment_id_fkey"
      columns: ["fragment_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reverse_question_call_fragment_fragment_id_fkey"
      columns: ["fragment_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id"]
    }
                  ]
                },"reverse_question_none": {
                  Row: {
                    "call_id": string,"document_id": string,"fragment_id": string,"id": string,"language": Database["public"]['Enums']["document_language"],"project_id": string,"prompt_version": number,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "call_id": string,"document_id": string,"fragment_id": string,"id"?: string,"language": Database["public"]['Enums']["document_language"],"project_id": string,"prompt_version": number,"seq"?: never
                  }
                  Update: {
                    "call_id"?: string,"document_id"?: string,"fragment_id"?: string,"id"?: string,"language"?: Database["public"]['Enums']["document_language"],"project_id"?: string,"prompt_version"?: number,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "reverse_question_none_call_id_fkey"
      columns: ["call_id"]
isOneToOne: false
      referencedRelation: "reverse_question_call"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reverse_question_none_document_id_fkey"
      columns: ["document_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reverse_question_none_fragment_id_fkey"
      columns: ["fragment_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reverse_question_none_fragment_id_fkey"
      columns: ["fragment_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reverse_question_none_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"review_code_meaning": {
                  Row: {
                    "code": string,"created_at": string,"created_by": string,"id": string,"meaning": Database["public"]['Enums']["review_meaning"],"project_id": string,"reviewer_id": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"created_at"?: string,"created_by"?: string,"id"?: string,"meaning": Database["public"]['Enums']["review_meaning"],"project_id": string,"reviewer_id"?: string | null,"seq"?: never
                  }
                  Update: {
                    "code"?: string,"created_at"?: string,"created_by"?: string,"id"?: string,"meaning"?: Database["public"]['Enums']["review_meaning"],"project_id"?: string,"reviewer_id"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "review_code_meaning_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "review_code_meaning_reviewer_fkey"
      columns: ["reviewer_id","project_id"]
isOneToOne: false
      referencedRelation: "reviewer"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"review_file_reviewer": {
                  Row: {
                    "author_id": string,"created_at": string,"document_id": string,"id": string,"project_id": string,"reviewer_id": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"document_id": string,"id"?: string,"project_id": string,"reviewer_id"?: string | null,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string,"id"?: string,"project_id"?: string,"reviewer_id"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "review_file_reviewer_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "review_file_reviewer_reviewer_id_project_id_fkey"
      columns: ["reviewer_id","project_id"]
isOneToOne: false
      referencedRelation: "reviewer"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"review_return": {
                  Row: {
                    "created_at": string,"document_id": string,"first_of_file": boolean,"id": string,"project_id": string,"returned_on": string | null,"review_code": string | null,"submission_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"document_id": string,"first_of_file"?: boolean,"id"?: string,"project_id": string,"returned_on"?: string | null,"review_code"?: string | null,"submission_id": string
                  }
                  Update: {
                    "created_at"?: string,"document_id"?: string,"first_of_file"?: boolean,"id"?: string,"project_id"?: string,"returned_on"?: string | null,"review_code"?: string | null,"submission_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "review_return_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "review_return_submission_id_project_id_fkey"
      columns: ["submission_id","project_id"]
isOneToOne: false
      referencedRelation: "submission"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"review_return_code": {
                  Row: {
                    "author_id": string,"code": string,"created_at": string,"id": string,"project_id": string,"return_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"code": string,"created_at"?: string,"id"?: string,"project_id": string,"return_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"code"?: string,"created_at"?: string,"id"?: string,"project_id"?: string,"return_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "review_return_code_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "review_return_code_return_id_project_id_fkey"
      columns: ["return_id","project_id"]
isOneToOne: false
      referencedRelation: "return_remark"
      referencedColumns: ["return_id","project_id"]
    },{
      foreignKeyName: "review_return_code_return_id_project_id_fkey"
      columns: ["return_id","project_id"]
isOneToOne: false
      referencedRelation: "return_remark_count"
      referencedColumns: ["return_id","project_id"]
    },{
      foreignKeyName: "review_return_code_return_id_project_id_fkey"
      columns: ["return_id","project_id"]
isOneToOne: false
      referencedRelation: "review_return"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "review_return_code_return_id_project_id_fkey"
      columns: ["return_id","project_id"]
isOneToOne: false
      referencedRelation: "review_return_state"
      referencedColumns: ["return_id","project_id"]
    }
                  ]
                },"review_sheet_mapping": {
                  Row: {
                    "code_cell": string | null,"columns": NonNullable<Json>,"created_at": string,"created_by": string,"id": string,"project_id": string,"reviewer_id": string | null,"seq": number,"sheet": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code_cell"?: string | null,"columns": NonNullable<Json>,"created_at"?: string,"created_by"?: string,"id"?: string,"project_id": string,"reviewer_id"?: string | null,"seq"?: never,"sheet": string
                  }
                  Update: {
                    "code_cell"?: string | null,"columns"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string,"id"?: string,"project_id"?: string,"reviewer_id"?: string | null,"seq"?: never,"sheet"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "review_sheet_mapping_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "review_sheet_mapping_reviewer_fkey"
      columns: ["reviewer_id","project_id"]
isOneToOne: false
      referencedRelation: "reviewer"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"reviewer": {
                  Row: {
                    "author_id": string,"created_at": string,"id": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"id"?: string,"project_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reviewer_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"reviewer_version": {
                  Row: {
                    "author_id": string,"created_at": string,"expected": boolean,"id": string,"kind": Database["public"]['Enums']["reviewer_kind"],"label": string,"project_id": string,"reviewer_id": string,"seq": number,"withdrawn": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"expected": boolean,"id"?: string,"kind": Database["public"]['Enums']["reviewer_kind"],"label": string,"project_id": string,"reviewer_id": string,"seq"?: never,"withdrawn": boolean
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"expected"?: boolean,"id"?: string,"kind"?: Database["public"]['Enums']["reviewer_kind"],"label"?: string,"project_id"?: string,"reviewer_id"?: string,"seq"?: never,"withdrawn"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "reviewer_version_reviewer_id_project_id_fkey"
      columns: ["reviewer_id","project_id"]
isOneToOne: false
      referencedRelation: "reviewer"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"revision": {
                  Row: {
                    "content": NonNullable<Json>,"content_digest": string,"created_at": string,"deliverable_id": string,"id": string,"label": string,"project_id": string,"seq": number,"submitted_by": string,"revision_fresh": boolean | null
                  }
                  ComputedFields: "revision_fresh"
                  Insert: {
                    "content": NonNullable<Json>,"content_digest": string,"created_at"?: string,"deliverable_id": string,"id"?: string,"label": string,"project_id": string,"seq"?: never,"submitted_by": string
                  }
                  Update: {
                    "content"?: NonNullable<Json>,"content_digest"?: string,"created_at"?: string,"deliverable_id"?: string,"id"?: string,"label"?: string,"project_id"?: string,"seq"?: never,"submitted_by"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "revision_deliverable_id_project_id_fkey"
      columns: ["deliverable_id","project_id"]
isOneToOne: false
      referencedRelation: "deliverable"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "revision_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"revision_transition": {
                  Row: {
                    "action": string,"author_id": string,"content_digest": string,"created_at": string,"id": string,"project_id": string,"reason": string | null,"revision_id": string,"seq": number,"stage": Database["public"]['Enums']["workflow_stage"]
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"author_id": string,"content_digest": string,"created_at"?: string,"id"?: string,"project_id": string,"reason"?: string | null,"revision_id": string,"seq"?: never,"stage": Database["public"]['Enums']["workflow_stage"]
                  }
                  Update: {
                    "action"?: string,"author_id"?: string,"content_digest"?: string,"created_at"?: string,"id"?: string,"project_id"?: string,"reason"?: string | null,"revision_id"?: string,"seq"?: never,"stage"?: Database["public"]['Enums']["workflow_stage"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "revision_transition_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "revision_transition_revision_id_project_id_fkey"
      columns: ["revision_id","project_id"]
isOneToOne: false
      referencedRelation: "revision"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"rework_package": {
                  Row: {
                    "author_id": string,"created_at": string,"entry_id": string,"id": string,"index_label": string | null,"project_id": string,"return_document_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"entry_id": string,"id"?: string,"index_label"?: string | null,"project_id": string,"return_document_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"entry_id"?: string,"id"?: string,"index_label"?: string | null,"project_id"?: string,"return_document_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "rework_package_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "rework_package_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "rework_package_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "rework_package_return_document_id_project_id_fkey"
      columns: ["return_document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"rework_package_impact": {
                  Row: {
                    "comment_id": string,"entry_id": string,"id": string,"impacted_entry_id": string,"link_id": string,"link_kind": Database["public"]['Enums']["entry_link_kind"],"package_id": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "comment_id": string,"entry_id": string,"id"?: string,"impacted_entry_id": string,"link_id": string,"link_kind": Database["public"]['Enums']["entry_link_kind"],"package_id": string,"project_id": string
                  }
                  Update: {
                    "comment_id"?: string,"entry_id"?: string,"id"?: string,"impacted_entry_id"?: string,"link_id"?: string,"link_kind"?: Database["public"]['Enums']["entry_link_kind"],"package_id"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "rework_package_impact_impacted_entry_id_project_id_fkey"
      columns: ["impacted_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "rework_package_impact_impacted_entry_id_project_id_fkey"
      columns: ["impacted_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "rework_package_impact_link_id_project_id_fkey"
      columns: ["link_id","project_id"]
isOneToOne: false
      referencedRelation: "entry_link"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "rework_package_impact_package_id_comment_id_fkey"
      columns: ["package_id","comment_id"]
isOneToOne: false
      referencedRelation: "rework_package_remark"
      referencedColumns: ["package_id","comment_id"]
    },{
      foreignKeyName: "rework_package_impact_package_id_entry_id_fkey"
      columns: ["package_id","entry_id"]
isOneToOne: false
      referencedRelation: "rework_package"
      referencedColumns: ["id","entry_id"]
    },{
      foreignKeyName: "rework_package_impact_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"rework_package_remark": {
                  Row: {
                    "comment_id": string,"entry_id": string,"id": string,"package_id": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "comment_id": string,"entry_id": string,"id"?: string,"package_id": string,"project_id": string
                  }
                  Update: {
                    "comment_id"?: string,"entry_id"?: string,"id"?: string,"package_id"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "rework_package_remark_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "rework_package_remark_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "rework_package_remark_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "rework_package_remark_package_id_entry_id_fkey"
      columns: ["package_id","entry_id"]
isOneToOne: false
      referencedRelation: "rework_package"
      referencedColumns: ["id","entry_id"]
    },{
      foreignKeyName: "rework_package_remark_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"rule_check": {
                  Row: {
                    "created_at": string,"created_by": string,"deliverable_id": string | null,"id": string,"object_label": string | null,"project_id": string,"requirement_id": string,"rule": Database["public"]['Enums']["check_rule"]
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string,"deliverable_id"?: string | null,"id"?: string,"object_label"?: string | null,"project_id": string,"requirement_id": string,"rule": Database["public"]['Enums']["check_rule"]
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"deliverable_id"?: string | null,"id"?: string,"object_label"?: string | null,"project_id"?: string,"requirement_id"?: string,"rule"?: Database["public"]['Enums']["check_rule"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "rule_check_deliverable_id_project_id_fkey"
      columns: ["deliverable_id","project_id"]
isOneToOne: false
      referencedRelation: "deliverable"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "rule_check_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "rule_check_requirement_id_project_id_fkey"
      columns: ["requirement_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"sampled_audit": {
                  Row: {
                    "created_at": string,"created_by": string | null,"id": string,"period_end": string,"period_start": string,"project_id": string,"seed": number,"seed_given": boolean,"seq": number,"sizes": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"period_end": string,"period_start": string,"project_id": string,"seed": number,"seed_given": boolean,"seq"?: never,"sizes": NonNullable<Json>
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"period_end"?: string,"period_start"?: string,"project_id"?: string,"seed"?: number,"seed_given"?: boolean,"seq"?: never,"sizes"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "sampled_audit_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"sampled_audit_item": {
                  Row: {
                    "audit_id": string,"drawn_order": number,"id": string,"project_id": string,"result_id": string,"result_kind": Database["public"]['Enums']["result_kind"],"stratum": Database["public"]['Enums']["audit_stratum"],"subject_key": string,"subject_kind": Database["public"]['Enums']["subject_kind"],"subject_version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "audit_id": string,"drawn_order": number,"id"?: string,"project_id": string,"result_id": string,"result_kind": Database["public"]['Enums']["result_kind"],"stratum": Database["public"]['Enums']["audit_stratum"],"subject_key": string,"subject_kind": Database["public"]['Enums']["subject_kind"],"subject_version": number
                  }
                  Update: {
                    "audit_id"?: string,"drawn_order"?: number,"id"?: string,"project_id"?: string,"result_id"?: string,"result_kind"?: Database["public"]['Enums']["result_kind"],"stratum"?: Database["public"]['Enums']["audit_stratum"],"subject_key"?: string,"subject_kind"?: Database["public"]['Enums']["subject_kind"],"subject_version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "sampled_audit_item_audit_id_project_id_fkey"
      columns: ["audit_id","project_id"]
isOneToOne: false
      referencedRelation: "sampled_audit"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "sampled_audit_item_subject_kind_subject_key_subject_versio_fkey"
      columns: ["subject_kind","subject_key","subject_version"]
isOneToOne: false
      referencedRelation: "current_validation"
      referencedColumns: ["kind","key","version"]
    },{
      foreignKeyName: "sampled_audit_item_subject_kind_subject_key_subject_versio_fkey"
      columns: ["subject_kind","subject_key","subject_version"]
isOneToOne: false
      referencedRelation: "validation_subject"
      referencedColumns: ["kind","key","version"]
    }
                  ]
                },"sampled_audit_stratum": {
                  Row: {
                    "audit_id": string,"id": string,"population": number,"project_id": string,"stratum": Database["public"]['Enums']["audit_stratum"],"subject_key": string,"subject_kind": Database["public"]['Enums']["subject_kind"],"subject_version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "audit_id": string,"id"?: string,"population": number,"project_id": string,"stratum": Database["public"]['Enums']["audit_stratum"],"subject_key": string,"subject_kind": Database["public"]['Enums']["subject_kind"],"subject_version": number
                  }
                  Update: {
                    "audit_id"?: string,"id"?: string,"population"?: number,"project_id"?: string,"stratum"?: Database["public"]['Enums']["audit_stratum"],"subject_key"?: string,"subject_kind"?: Database["public"]['Enums']["subject_kind"],"subject_version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "sampled_audit_stratum_audit_id_project_id_fkey"
      columns: ["audit_id","project_id"]
isOneToOne: false
      referencedRelation: "sampled_audit"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "sampled_audit_stratum_subject_kind_subject_key_subject_ver_fkey"
      columns: ["subject_kind","subject_key","subject_version"]
isOneToOne: false
      referencedRelation: "current_validation"
      referencedColumns: ["kind","key","version"]
    },{
      foreignKeyName: "sampled_audit_stratum_subject_kind_subject_key_subject_ver_fkey"
      columns: ["subject_kind","subject_key","subject_version"]
isOneToOne: false
      referencedRelation: "validation_subject"
      referencedColumns: ["kind","key","version"]
    }
                  ]
                },"sampled_audit_verdict": {
                  Row: {
                    "author_id": string,"created_at": string,"id": string,"item_id": string,"project_id": string,"seq": number,"verdict": Database["public"]['Enums']["audit_verdict"]
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"item_id": string,"project_id": string,"seq"?: never,"verdict": Database["public"]['Enums']["audit_verdict"]
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"item_id"?: string,"project_id"?: string,"seq"?: never,"verdict"?: Database["public"]['Enums']["audit_verdict"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "sampled_audit_verdict_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "sampled_audit_item"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"search_arm_setting": {
                  Row: {
                    "arm": Database["public"]['Enums']["search_arm"],"created_at": string,"created_by": string,"enabled": boolean,"id": string,"operator_name": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "arm": Database["public"]['Enums']["search_arm"],"created_at"?: string,"created_by": string,"enabled": boolean,"id"?: string,"operator_name": string,"seq"?: never
                  }
                  Update: {
                    "arm"?: Database["public"]['Enums']["search_arm"],"created_at"?: string,"created_by"?: string,"enabled"?: boolean,"id"?: string,"operator_name"?: string,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"search_glossary_retirement": {
                  Row: {
                    "id": string,"retired_at": string,"retired_by": string,"seq": number,"term_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"retired_at"?: string,"retired_by": string,"seq"?: never,"term_id": string
                  }
                  Update: {
                    "id"?: string,"retired_at"?: string,"retired_by"?: string,"seq"?: never,"term_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "search_glossary_retirement_term_id_fkey"
      columns: ["term_id"]
isOneToOne: true
      referencedRelation: "search_glossary_term"
      referencedColumns: ["id"]
    }
                  ]
                },"search_glossary_term": {
                  Row: {
                    "created_at": string,"created_by": string | null,"equivalent": string,"id": string,"language": Database["public"]['Enums']["document_language"],"seq": number,"term": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"equivalent": string,"id"?: string,"language": Database["public"]['Enums']["document_language"],"seq"?: never,"term": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"equivalent"?: string,"id"?: string,"language"?: Database["public"]['Enums']["document_language"],"seq"?: never,"term"?: string
                  }
                  Relationships: [
                    
                  ]
                },"second_factor_setting": {
                  Row: {
                    "id": number,"note": string | null,"required": boolean,"set_at": string,"set_by": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: never,"note"?: string | null,"required": boolean,"set_at"?: string,"set_by"?: string
                  }
                  Update: {
                    "id"?: never,"note"?: string | null,"required"?: boolean,"set_at"?: string,"set_by"?: string
                  }
                  Relationships: [
                    
                  ]
                },"setup_link": {
                  Row: {
                    "created_at": string,"id": number,"token_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: never,"token_hash": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: never,"token_hash"?: string
                  }
                  Relationships: [
                    
                  ]
                },"site_decision": {
                  Row: {
                    "decided_at": string,"decided_by": string,"document_id": string,"id": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"document_id": string,"id"?: string,"project_id": string
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"document_id"?: string,"id"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_decision_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"site_decision_citation": {
                  Row: {
                    "decided_at": string,"decided_by": string,"document_id": string,"fragment_id": string,"id": string,"item_id": string,"passage": string,"project_id": string,"version_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"document_id": string,"fragment_id": string,"id"?: string,"item_id": string,"passage": string,"project_id": string,"version_id": string
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"document_id"?: string,"fragment_id"?: string,"id"?: string,"item_id"?: string,"passage"?: string,"project_id"?: string,"version_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_decision_citation_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_citation_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_citation_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_citation_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_citation_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "site_decision_citation_version_id_project_id_fkey"
      columns: ["version_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision_current"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_citation_version_id_project_id_fkey"
      columns: ["version_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision_version"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"site_decision_due": {
                  Row: {
                    "decided_at": string,"decided_by": string,"due_on": string | null,"id": string,"item_id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"due_on"?: string | null,"id"?: string,"item_id": string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"due_on"?: string | null,"id"?: string,"item_id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_decision_due_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"site_decision_scan": {
                  Row: {
                    "decided_at": string,"decided_by": string,"document_id": string,"fragment_id": string,"id": string,"model": string,"outcome": string,"project_id": string,"prompt_version": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"document_id": string,"fragment_id": string,"id"?: string,"model": string,"outcome": string,"project_id": string,"prompt_version": string
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"document_id"?: string,"fragment_id"?: string,"id"?: string,"model"?: string,"outcome"?: string,"project_id"?: string,"prompt_version"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_decision_scan_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_scan_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_scan_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"site_decision_status": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"item_id": string,"project_id": string,"reason": string | null,"seq": number,"status": Database["public"]['Enums']["site_decision_state"],"version_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"id"?: string,"item_id": string,"project_id": string,"reason"?: string | null,"seq"?: never,"status": Database["public"]['Enums']["site_decision_state"],"version_id": string
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"item_id"?: string,"project_id"?: string,"reason"?: string | null,"seq"?: never,"status"?: Database["public"]['Enums']["site_decision_state"],"version_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_decision_status_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_status_version_id_project_id_fkey"
      columns: ["version_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision_current"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_status_version_id_project_id_fkey"
      columns: ["version_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision_version"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"site_decision_version": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"item_id": string,"kind": Database["public"]['Enums']["site_decision_kind"],"model": string | null,"origin": Database["public"]['Enums']["assessment_origin"],"project_id": string,"prompt_version": string | null,"review": Database["public"]['Enums']["site_decision_review"],"revises_id": string | null,"search": unknown,"search_english": unknown,"seq": number,"text": string,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"id"?: string,"item_id": string,"kind": Database["public"]['Enums']["site_decision_kind"],"model"?: string | null,"origin": Database["public"]['Enums']["assessment_origin"],"project_id": string,"prompt_version"?: string | null,"review": Database["public"]['Enums']["site_decision_review"],"revises_id"?: string | null,"search"?: never,"search_english"?: never,"seq"?: never,"text": string,"work_package_id"?: string | null
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"id"?: string,"item_id"?: string,"kind"?: Database["public"]['Enums']["site_decision_kind"],"model"?: string | null,"origin"?: Database["public"]['Enums']["assessment_origin"],"project_id"?: string,"prompt_version"?: string | null,"review"?: Database["public"]['Enums']["site_decision_review"],"revises_id"?: string | null,"search"?: never,"search_english"?: never,"seq"?: never,"text"?: string,"work_package_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_decision_version_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_version_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "site_decision_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision_current"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision_version"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_version_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"smoke_zone": {
                  Row: {
                    "author_id": string,"created_at": string,"devices": (string)[],"document_id": string,"fans": (string)[],"fragment_id": string | null,"id": string,"passage": string | null,"project_id": string,"seq": number,"withdrawn": boolean,"zone": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"devices"?: (string)[],"document_id": string,"fans"?: (string)[],"fragment_id"?: string | null,"id"?: string,"passage"?: string | null,"project_id": string,"seq"?: never,"withdrawn"?: boolean,"zone": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"devices"?: (string)[],"document_id"?: string,"fans"?: (string)[],"fragment_id"?: string | null,"id"?: string,"passage"?: string | null,"project_id"?: string,"seq"?: never,"withdrawn"?: boolean,"zone"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "smoke_zone_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "smoke_zone_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "smoke_zone_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "smoke_zone_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"snag": {
                  Row: {
                    "actor_id": string,"created_at": string,"id": string,"project_id": string,"reference": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string,"created_at"?: string,"id"?: string,"project_id": string,"reference": string,"seq"?: never
                  }
                  Update: {
                    "actor_id"?: string,"created_at"?: string,"id"?: string,"project_id"?: string,"reference"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "snag_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"snag_assignment": {
                  Row: {
                    "actor_id": string,"assignee_id": string | null,"created_at": string,"due_on": string | null,"id": string,"project_id": string,"seq": number,"snag_id": string,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string,"assignee_id"?: string | null,"created_at"?: string,"due_on"?: string | null,"id"?: string,"project_id": string,"seq"?: never,"snag_id": string,"work_package_id"?: string | null
                  }
                  Update: {
                    "actor_id"?: string,"assignee_id"?: string | null,"created_at"?: string,"due_on"?: string | null,"id"?: string,"project_id"?: string,"seq"?: never,"snag_id"?: string,"work_package_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "snag_assignment_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "snag_assignment_snag_id_project_id_fkey"
      columns: ["snag_id","project_id"]
isOneToOne: false
      referencedRelation: "snag"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "snag_assignment_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"snag_line": {
                  Row: {
                    "actor_id": string,"created_at": string,"description": string,"due_on": string | null,"due_text": string | null,"id": string,"list_id": string,"location": string | null,"project_id": string,"row_number": number,"seq": number,"snag_id": string,"work_package_id": string | null,"work_package_text": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string,"created_at"?: string,"description": string,"due_on"?: string | null,"due_text"?: string | null,"id"?: string,"list_id": string,"location"?: string | null,"project_id": string,"row_number": number,"seq"?: never,"snag_id": string,"work_package_id"?: string | null,"work_package_text"?: string | null
                  }
                  Update: {
                    "actor_id"?: string,"created_at"?: string,"description"?: string,"due_on"?: string | null,"due_text"?: string | null,"id"?: string,"list_id"?: string,"location"?: string | null,"project_id"?: string,"row_number"?: number,"seq"?: never,"snag_id"?: string,"work_package_id"?: string | null,"work_package_text"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "snag_line_list_id_project_id_fkey"
      columns: ["list_id","project_id"]
isOneToOne: false
      referencedRelation: "snag_list"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "snag_line_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "snag_line_snag_id_project_id_fkey"
      columns: ["snag_id","project_id"]
isOneToOne: false
      referencedRelation: "snag"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "snag_line_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"snag_list": {
                  Row: {
                    "actor_id": string,"created_at": string,"file_name": string,"id": string,"mapping_id": string,"project_id": string,"read_rows": number,"seq": number,"sha256": string,"source_rows": number,"storage_path": string,"unread": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string,"created_at"?: string,"file_name": string,"id"?: string,"mapping_id": string,"project_id": string,"read_rows": number,"seq"?: never,"sha256": string,"source_rows": number,"storage_path": string,"unread": NonNullable<Json>
                  }
                  Update: {
                    "actor_id"?: string,"created_at"?: string,"file_name"?: string,"id"?: string,"mapping_id"?: string,"project_id"?: string,"read_rows"?: number,"seq"?: never,"sha256"?: string,"source_rows"?: number,"storage_path"?: string,"unread"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "snag_list_mapping_id_project_id_fkey"
      columns: ["mapping_id","project_id"]
isOneToOne: false
      referencedRelation: "snag_sheet_mapping"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "snag_list_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"snag_sheet_mapping": {
                  Row: {
                    "actor_id": string,"columns": NonNullable<Json>,"created_at": string,"header_row": number,"id": string,"project_id": string,"seq": number,"sheet_name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string,"columns": NonNullable<Json>,"created_at"?: string,"header_row": number,"id"?: string,"project_id": string,"seq"?: never,"sheet_name": string
                  }
                  Update: {
                    "actor_id"?: string,"columns"?: NonNullable<Json>,"created_at"?: string,"header_row"?: number,"id"?: string,"project_id"?: string,"seq"?: never,"sheet_name"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "snag_sheet_mapping_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"snag_state": {
                  Row: {
                    "actor_id": string,"created_at": string,"id": string,"note": string | null,"project_id": string,"seq": number,"snag_id": string,"state": Database["public"]['Enums']["snag_status"],"stated_on": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string,"created_at"?: string,"id"?: string,"note"?: string | null,"project_id": string,"seq"?: never,"snag_id": string,"state": Database["public"]['Enums']["snag_status"],"stated_on": string
                  }
                  Update: {
                    "actor_id"?: string,"created_at"?: string,"id"?: string,"note"?: string | null,"project_id"?: string,"seq"?: never,"snag_id"?: string,"state"?: Database["public"]['Enums']["snag_status"],"stated_on"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "snag_state_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "snag_state_snag_id_project_id_fkey"
      columns: ["snag_id","project_id"]
isOneToOne: false
      referencedRelation: "snag"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"sprinkler_installation_row": {
                  Row: {
                    "author_id": string,"created_at": string,"document_id": string,"fragment_id": string | null,"heads": number | null,"id": string,"installation": string,"passage": string | null,"project_id": string,"seq": number,"source": string,"withdrawn": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"document_id": string,"fragment_id"?: string | null,"heads"?: number | null,"id"?: string,"installation": string,"passage"?: string | null,"project_id": string,"seq"?: never,"source": string,"withdrawn"?: boolean
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string,"fragment_id"?: string | null,"heads"?: number | null,"id"?: string,"installation"?: string,"passage"?: string | null,"project_id"?: string,"seq"?: never,"source"?: string,"withdrawn"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "sprinkler_installation_row_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "sprinkler_installation_row_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "sprinkler_installation_row_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "sprinkler_installation_row_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"steering_setting": {
                  Row: {
                    "decided_at": string,"decided_by": string,"due_soon_days": number,"id": string,"out_of_scope_days": number,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by"?: string,"due_soon_days": number,"id"?: string,"out_of_scope_days": number,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"due_soon_days"?: number,"id"?: string,"out_of_scope_days"?: number,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "steering_setting_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"submission": {
                  Row: {
                    "created_at": string,"document_code": string,"id": string,"project_id": string,"revision": string,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"document_code": string,"id"?: string,"project_id": string,"revision": string,"work_package_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"document_code"?: string,"id"?: string,"project_id"?: string,"revision"?: string,"work_package_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "submission_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "submission_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"tag_occurrence": {
                  Row: {
                    "confidence": number | null,"document_id": string,"found": string,"id": string,"page": number,"project_id": string,"reading_id": string,"rect": (number)[],"source": string,"tag": string
                  }
                  ComputedFields: never
                  Insert: {
                    "confidence"?: number | null,"document_id": string,"found": string,"id"?: string,"page": number,"project_id": string,"reading_id": string,"rect": (number)[],"source": string,"tag": string
                  }
                  Update: {
                    "confidence"?: number | null,"document_id"?: string,"found"?: string,"id"?: string,"page"?: number,"project_id"?: string,"reading_id"?: string,"rect"?: (number)[],"source"?: string,"tag"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tag_occurrence_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tag_occurrence_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tag_occurrence_reading_id_project_id_fkey"
      columns: ["reading_id","project_id"]
isOneToOne: false
      referencedRelation: "tag_reading"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"tag_pattern": {
                  Row: {
                    "created_at": string,"created_by": string,"digits_max": number,"digits_min": number,"id": string,"prefixes": (string)[],"project_id": string,"separators": (string)[],"seq": number,"suffix_letters": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string,"digits_max": number,"digits_min": number,"id"?: string,"prefixes": (string)[],"project_id": string,"separators": (string)[],"seq"?: never,"suffix_letters": number
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"digits_max"?: number,"digits_min"?: number,"id"?: string,"prefixes"?: (string)[],"project_id"?: string,"separators"?: (string)[],"seq"?: never,"suffix_letters"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "tag_pattern_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tag_reading": {
                  Row: {
                    "arrival_analysis_id": string | null,"author_id": string | null,"created_at": string,"document_id": string,"engine": string,"id": string,"mode": string,"occurrence_count": number,"page_count": number,"pages": NonNullable<Json>,"pattern_id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "arrival_analysis_id"?: string | null,"author_id"?: string | null,"created_at"?: string,"document_id": string,"engine": string,"id"?: string,"mode": string,"occurrence_count": number,"page_count": number,"pages": NonNullable<Json>,"pattern_id": string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "arrival_analysis_id"?: string | null,"author_id"?: string | null,"created_at"?: string,"document_id"?: string,"engine"?: string,"id"?: string,"mode"?: string,"occurrence_count"?: number,"page_count"?: number,"pages"?: NonNullable<Json>,"pattern_id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "tag_reading_arrival_analysis_id_fkey"
      columns: ["arrival_analysis_id"]
isOneToOne: false
      referencedRelation: "arrival_analysis"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tag_reading_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tag_reading_pattern_id_project_id_fkey"
      columns: ["pattern_id","project_id"]
isOneToOne: false
      referencedRelation: "tag_pattern"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tag_reading_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_assistant_exchange": {
                  Row: {
                    "as_of": string,"asked_at": string,"asked_by": string,"contradictions": NonNullable<Json>,"filters": NonNullable<Json>,"fixed": (string)[],"id": string,"model": string | null,"model_called": boolean,"passages": (string)[],"project_id": string,"prompt_version": string,"question": string,"recorded_at": string,"removed": NonNullable<Json>,"searched": Json | null,"sentences": NonNullable<Json>,"seq": number,"status": string,"tender_passages": (string)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "as_of": string,"asked_at"?: string,"asked_by"?: string,"contradictions"?: NonNullable<Json>,"filters"?: NonNullable<Json>,"fixed"?: (string)[],"id"?: string,"model"?: string | null,"model_called": boolean,"passages"?: (string)[],"project_id": string,"prompt_version": string,"question": string,"recorded_at": string,"removed"?: NonNullable<Json>,"searched"?: Json | null,"sentences"?: NonNullable<Json>,"seq"?: never,"status": string,"tender_passages"?: (string)[]
                  }
                  Update: {
                    "as_of"?: string,"asked_at"?: string,"asked_by"?: string,"contradictions"?: NonNullable<Json>,"filters"?: NonNullable<Json>,"fixed"?: (string)[],"id"?: string,"model"?: string | null,"model_called"?: boolean,"passages"?: (string)[],"project_id"?: string,"prompt_version"?: string,"question"?: string,"recorded_at"?: string,"removed"?: NonNullable<Json>,"searched"?: Json | null,"sentences"?: NonNullable<Json>,"seq"?: never,"status"?: string,"tender_passages"?: (string)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_assistant_exchange_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_finding": {
                  Row: {
                    "created_at": string,"created_by": string,"detail": NonNullable<Json>,"document_id": string | null,"finding_key": string,"id": string,"informative": boolean,"key_version": number,"kind": Database["public"]['Enums']["tender_finding_kind"],"object_key": string,"pass": Database["public"]['Enums']["tender_pass"],"piece_id": string | null,"project_id": string,"quote_row_id": string | null,"reading_id": string,"seq": number,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"detail"?: NonNullable<Json>,"document_id"?: string | null,"finding_key": string,"id"?: string,"informative": boolean,"key_version"?: number,"kind": Database["public"]['Enums']["tender_finding_kind"],"object_key": string,"pass": Database["public"]['Enums']["tender_pass"],"piece_id"?: string | null,"project_id": string,"quote_row_id"?: string | null,"reading_id": string,"seq"?: never,"work_package_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"detail"?: NonNullable<Json>,"document_id"?: string | null,"finding_key"?: string,"id"?: string,"informative"?: boolean,"key_version"?: number,"kind"?: Database["public"]['Enums']["tender_finding_kind"],"object_key"?: string,"pass"?: Database["public"]['Enums']["tender_pass"],"piece_id"?: string | null,"project_id"?: string,"quote_row_id"?: string | null,"reading_id"?: string,"seq"?: never,"work_package_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_finding_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_finding_piece_id_project_id_fkey"
      columns: ["piece_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_piece"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_finding_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tender_finding_quote_row_id_project_id_fkey"
      columns: ["quote_row_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_quote_row"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_finding_reading_id_project_id_fkey"
      columns: ["reading_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_reading"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_finding_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"tender_finding_source": {
                  Row: {
                    "document_id": string | null,"finding_id": string,"fragment_id": string | null,"ordinal": number,"passage": string | null,"piece_id": string | null,"project_id": string,"side": Database["public"]['Enums']["tender_source_side"],"tender_fragment_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "document_id"?: string | null,"finding_id": string,"fragment_id"?: string | null,"ordinal": number,"passage"?: string | null,"piece_id"?: string | null,"project_id": string,"side": Database["public"]['Enums']["tender_source_side"],"tender_fragment_id"?: string | null
                  }
                  Update: {
                    "document_id"?: string | null,"finding_id"?: string,"fragment_id"?: string | null,"ordinal"?: number,"passage"?: string | null,"piece_id"?: string | null,"project_id"?: string,"side"?: Database["public"]['Enums']["tender_source_side"],"tender_fragment_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_finding_source_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_finding_source_finding_id_project_id_fkey"
      columns: ["finding_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_finding"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_finding_source_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_finding_source_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_finding_source_piece_id_project_id_fkey"
      columns: ["piece_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_piece"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_finding_source_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tender_finding_source_tender_fragment_id_project_id_fkey"
      columns: ["tender_fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_fragment"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"tender_finding_triage": {
                  Row: {
                    "decided_at": string,"decided_by": string,"finding_id": string,"finding_key": string,"id": string,"kind": Database["public"]['Enums']["tender_finding_kind"],"note": string | null,"object_key": string,"pass": Database["public"]['Enums']["tender_pass"],"project_id": string,"reason": Database["public"]['Enums']["tender_dismiss_reason"] | null,"seq": number,"status": Database["public"]['Enums']["tender_triage"]
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"finding_id": string,"finding_key": string,"id"?: string,"kind": Database["public"]['Enums']["tender_finding_kind"],"note"?: string | null,"object_key": string,"pass": Database["public"]['Enums']["tender_pass"],"project_id": string,"reason"?: Database["public"]['Enums']["tender_dismiss_reason"] | null,"seq"?: never,"status": Database["public"]['Enums']["tender_triage"]
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"finding_id"?: string,"finding_key"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["tender_finding_kind"],"note"?: string | null,"object_key"?: string,"pass"?: Database["public"]['Enums']["tender_pass"],"project_id"?: string,"reason"?: Database["public"]['Enums']["tender_dismiss_reason"] | null,"seq"?: never,"status"?: Database["public"]['Enums']["tender_triage"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_finding_triage_finding_id_project_id_fkey"
      columns: ["finding_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_finding"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_finding_triage_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_fragment": {
                  Row: {
                    "article": string | null,"cell": string | null,"id": string,"ordinal": number,"page": number | null,"piece_id": string,"price_mention": string | null,"price_state": Database["public"]['Enums']["tender_price_state"] | null,"project_id": string,"quantity": string | null,"row_number": number | null,"section_path": (string)[],"sheet": string | null,"text": string,"unit": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "article"?: string | null,"cell"?: string | null,"id"?: string,"ordinal": number,"page"?: number | null,"piece_id": string,"price_mention"?: string | null,"price_state"?: Database["public"]['Enums']["tender_price_state"] | null,"project_id": string,"quantity"?: string | null,"row_number"?: number | null,"section_path"?: (string)[],"sheet"?: string | null,"text": string,"unit"?: string | null
                  }
                  Update: {
                    "article"?: string | null,"cell"?: string | null,"id"?: string,"ordinal"?: number,"page"?: number | null,"piece_id"?: string,"price_mention"?: string | null,"price_state"?: Database["public"]['Enums']["tender_price_state"] | null,"project_id"?: string,"quantity"?: string | null,"row_number"?: number | null,"section_path"?: (string)[],"sheet"?: string | null,"text"?: string,"unit"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_fragment_piece_id_project_id_fkey"
      columns: ["piece_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_piece"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_fragment_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_item": {
                  Row: {
                    "call_id": string | null,"created_at": string,"created_by": string,"fragment_id": string | null,"id": string,"model": string | null,"origin": Database["public"]['Enums']["tender_item_origin"],"passage": string | null,"piece_id": string | null,"project_id": string,"prompt_version": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "call_id"?: string | null,"created_at"?: string,"created_by"?: string,"fragment_id"?: string | null,"id"?: string,"model"?: string | null,"origin": Database["public"]['Enums']["tender_item_origin"],"passage"?: string | null,"piece_id"?: string | null,"project_id": string,"prompt_version"?: string | null,"seq"?: never
                  }
                  Update: {
                    "call_id"?: string | null,"created_at"?: string,"created_by"?: string,"fragment_id"?: string | null,"id"?: string,"model"?: string | null,"origin"?: Database["public"]['Enums']["tender_item_origin"],"passage"?: string | null,"piece_id"?: string | null,"project_id"?: string,"prompt_version"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_item_call_id_project_id_fkey"
      columns: ["call_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_item_call"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_item_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_item_piece_id_project_id_fkey"
      columns: ["piece_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_piece"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_item_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_item_call": {
                  Row: {
                    "created_at": string,"created_by": string,"fragment_id": string,"id": string,"project_id": string,"run_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string,"fragment_id": string,"id"?: string,"project_id": string,"run_id": string,"seq"?: never
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"fragment_id"?: string,"id"?: string,"project_id"?: string,"run_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_item_call_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_item_call_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tender_item_call_run_id_project_id_fkey"
      columns: ["run_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_item_run"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"tender_item_fate": {
                  Row: {
                    "author_id": string,"created_at": string,"document_id": string | null,"fate": Database["public"]['Enums']["tender_item_fate_kind"],"fragment_id": string | null,"id": string,"item_id": string,"passage": string | null,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string | null,"fate": Database["public"]['Enums']["tender_item_fate_kind"],"fragment_id"?: string | null,"id"?: string,"item_id": string,"passage"?: string | null,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"document_id"?: string | null,"fate"?: Database["public"]['Enums']["tender_item_fate_kind"],"fragment_id"?: string | null,"id"?: string,"item_id"?: string,"passage"?: string | null,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_item_fate_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_item_fate_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_item_fate_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_item_fate_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_item"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_item_fate_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_item_run": {
                  Row: {
                    "call_cap": number,"id": string,"model": string,"project_id": string,"prompt_version": string,"quoted_calls": number,"seq": number,"started_at": string,"started_by": string
                  }
                  ComputedFields: never
                  Insert: {
                    "call_cap": number,"id"?: string,"model": string,"project_id": string,"prompt_version": string,"quoted_calls": number,"seq"?: never,"started_at"?: string,"started_by"?: string
                  }
                  Update: {
                    "call_cap"?: number,"id"?: string,"model"?: string,"project_id"?: string,"prompt_version"?: string,"quoted_calls"?: number,"seq"?: never,"started_at"?: string,"started_by"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_item_run_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_item_run_end": {
                  Row: {
                    "ended_at": string,"ended_by": string | null,"id": string,"project_id": string,"reason": Database["public"]['Enums']["tender_run_end_reason"],"run_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "ended_at"?: string,"ended_by"?: string | null,"id"?: string,"project_id": string,"reason": Database["public"]['Enums']["tender_run_end_reason"],"run_id": string,"seq"?: never
                  }
                  Update: {
                    "ended_at"?: string,"ended_by"?: string | null,"id"?: string,"project_id"?: string,"reason"?: Database["public"]['Enums']["tender_run_end_reason"],"run_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_item_run_end_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tender_item_run_end_run_id_project_id_fkey"
      columns: ["run_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_item_run"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"tender_item_run_piece": {
                  Row: {
                    "piece_id": string,"project_id": string,"run_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "piece_id": string,"project_id": string,"run_id": string
                  }
                  Update: {
                    "piece_id"?: string,"project_id"?: string,"run_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_item_run_piece_piece_id_project_id_fkey"
      columns: ["piece_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_piece"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_item_run_piece_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tender_item_run_piece_run_id_project_id_fkey"
      columns: ["run_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_item_run"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"tender_item_scan": {
                  Row: {
                    "call_id": string,"created_at": string,"fragment_id": string,"id": string,"input_tokens": number,"known": number,"model": string,"outcome": Database["public"]['Enums']["tender_scan_outcome"],"output_tokens": number,"project_id": string,"prompt_version": string,"proposed": number,"refused": number,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "call_id": string,"created_at"?: string,"fragment_id": string,"id"?: string,"input_tokens"?: number,"known": number,"model": string,"outcome": Database["public"]['Enums']["tender_scan_outcome"],"output_tokens"?: number,"project_id": string,"prompt_version": string,"proposed": number,"refused": number,"seq"?: never
                  }
                  Update: {
                    "call_id"?: string,"created_at"?: string,"fragment_id"?: string,"id"?: string,"input_tokens"?: number,"known"?: number,"model"?: string,"outcome"?: Database["public"]['Enums']["tender_scan_outcome"],"output_tokens"?: number,"project_id"?: string,"prompt_version"?: string,"proposed"?: number,"refused"?: number,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_item_scan_call_id_project_id_fkey"
      columns: ["call_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_item_call"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_item_scan_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_item_scan_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_item_version": {
                  Row: {
                    "article": string | null,"author_id": string,"created_at": string,"equipment_tag": string | null,"id": string,"item_id": string,"kind": Database["public"]['Enums']["tender_item_kind"],"origin": Database["public"]['Enums']["tender_item_origin"],"project_id": string,"seq": number,"status": Database["public"]['Enums']["tender_item_status"],"text": string
                  }
                  ComputedFields: never
                  Insert: {
                    "article"?: string | null,"author_id"?: string,"created_at"?: string,"equipment_tag"?: string | null,"id"?: string,"item_id": string,"kind": Database["public"]['Enums']["tender_item_kind"],"origin": Database["public"]['Enums']["tender_item_origin"],"project_id": string,"seq"?: never,"status": Database["public"]['Enums']["tender_item_status"],"text": string
                  }
                  Update: {
                    "article"?: string | null,"author_id"?: string,"created_at"?: string,"equipment_tag"?: string | null,"id"?: string,"item_id"?: string,"kind"?: Database["public"]['Enums']["tender_item_kind"],"origin"?: Database["public"]['Enums']["tender_item_origin"],"project_id"?: string,"seq"?: never,"status"?: Database["public"]['Enums']["tender_item_status"],"text"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_item_version_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_item"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_item_version_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_item_version_work_package": {
                  Row: {
                    "project_id": string,"version_id": string,"work_package_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "project_id": string,"version_id": string,"work_package_id": string
                  }
                  Update: {
                    "project_id"?: string,"version_id"?: string,"work_package_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_item_version_work_packag_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_item_version_work_package_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tender_item_version_work_package_version_id_project_id_fkey"
      columns: ["version_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_item_version"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"tender_model_setting": {
                  Row: {
                    "created_at": string,"created_by": string,"enabled": boolean,"id": string,"operator_name": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"enabled": boolean,"id"?: string,"operator_name": string,"seq"?: never
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"enabled"?: boolean,"id"?: string,"operator_name"?: string,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"tender_pair": {
                  Row: {
                    "decided_at": string,"decided_by": string,"decision": Database["public"]['Enums']["tender_pair_decision"],"document_id": string | null,"id": string,"piece_id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string,"decided_by": string,"decision": Database["public"]['Enums']["tender_pair_decision"],"document_id"?: string | null,"id"?: string,"piece_id": string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "decided_at"?: string,"decided_by"?: string,"decision"?: Database["public"]['Enums']["tender_pair_decision"],"document_id"?: string | null,"id"?: string,"piece_id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_pair_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_pair_piece_id_project_id_fkey"
      columns: ["piece_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_piece"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_pair_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_piece": {
                  Row: {
                    "created_at": string,"created_by": string,"dated_on": string | null,"file_name": string,"id": string,"kind": Database["public"]['Enums']["tender_kind"],"kind_label": string | null,"language": Database["public"]['Enums']["document_language"],"page_count": number | null,"pages_without_text": (number)[],"piece_index": string | null,"piece_kind": Database["public"]['Enums']["piece_kind"] | null,"project_id": string,"seq": number,"sha256": string,"skipped_entries": NonNullable<Json>,"source_entry_count": number | null,"storage_path": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string,"dated_on"?: string | null,"file_name": string,"id"?: string,"kind": Database["public"]['Enums']["tender_kind"],"kind_label"?: string | null,"language"?: Database["public"]['Enums']["document_language"],"page_count"?: number | null,"pages_without_text"?: (number)[],"piece_index"?: string | null,"piece_kind"?: Database["public"]['Enums']["piece_kind"] | null,"project_id": string,"seq"?: never,"sha256": string,"skipped_entries"?: NonNullable<Json>,"source_entry_count"?: number | null,"storage_path": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"dated_on"?: string | null,"file_name"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["tender_kind"],"kind_label"?: string | null,"language"?: Database["public"]['Enums']["document_language"],"page_count"?: number | null,"pages_without_text"?: (number)[],"piece_index"?: string | null,"piece_kind"?: Database["public"]['Enums']["piece_kind"] | null,"project_id"?: string,"seq"?: never,"sha256"?: string,"skipped_entries"?: NonNullable<Json>,"source_entry_count"?: number | null,"storage_path"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_piece_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_piece_standing": {
                  Row: {
                    "created_at": string,"created_by": string,"id": string,"piece_id": string,"project_id": string,"seq": number,"standing": Database["public"]['Enums']["tender_standing"]
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string,"id"?: string,"piece_id": string,"project_id": string,"seq"?: never,"standing": Database["public"]['Enums']["tender_standing"]
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"id"?: string,"piece_id"?: string,"project_id"?: string,"seq"?: never,"standing"?: Database["public"]['Enums']["tender_standing"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_piece_standing_piece_id_project_id_fkey"
      columns: ["piece_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_piece"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_piece_standing_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_piece_work_package": {
                  Row: {
                    "piece_id": string,"project_id": string,"work_package_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "piece_id": string,"project_id": string,"work_package_id": string
                  }
                  Update: {
                    "piece_id"?: string,"project_id"?: string,"work_package_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_piece_work_package_piece_id_project_id_fkey"
      columns: ["piece_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_piece"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_piece_work_package_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tender_piece_work_package_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"tender_priced_reference": {
                  Row: {
                    "author_id": string,"created_at": string,"equipment_id": string,"id": string,"project_id": string,"reference": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"equipment_id": string,"id"?: string,"project_id": string,"reference"?: string | null,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"equipment_id"?: string,"id"?: string,"project_id"?: string,"reference"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_priced_reference_equipment_id_project_id_fkey"
      columns: ["equipment_id","project_id"]
isOneToOne: false
      referencedRelation: "equipment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_priced_reference_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_quote_call": {
                  Row: {
                    "author_id": string,"created_at": string,"id": string,"model": string,"piece_id": string,"project_id": string,"prompt_version": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"id"?: string,"model": string,"piece_id": string,"project_id": string,"prompt_version": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"model"?: string,"piece_id"?: string,"project_id"?: string,"prompt_version"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_quote_call_piece_id_project_id_fkey"
      columns: ["piece_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_piece"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_quote_call_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_quote_comparison": {
                  Row: {
                    "author_id": string,"call_id": string,"created_at": string,"equipment_ids": (string)[],"id": string,"model": string,"not_shown": number,"outcome": Database["public"]['Enums']["datasheet_outcome"],"piece_id": string,"project_id": string,"prompt_version": string,"removed": number,"requirement_count": number,"seq": number,"work_package_ids": (string)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"call_id": string,"created_at"?: string,"equipment_ids": (string)[],"id"?: string,"model": string,"not_shown": number,"outcome": Database["public"]['Enums']["datasheet_outcome"],"piece_id": string,"project_id": string,"prompt_version": string,"removed": number,"requirement_count": number,"seq"?: never,"work_package_ids": (string)[]
                  }
                  Update: {
                    "author_id"?: string,"call_id"?: string,"created_at"?: string,"equipment_ids"?: (string)[],"id"?: string,"model"?: string,"not_shown"?: number,"outcome"?: Database["public"]['Enums']["datasheet_outcome"],"piece_id"?: string,"project_id"?: string,"prompt_version"?: string,"removed"?: number,"requirement_count"?: number,"seq"?: never,"work_package_ids"?: (string)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_quote_comparison_call_id_project_id_fkey"
      columns: ["call_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_quote_call"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_quote_comparison_piece_id_project_id_fkey"
      columns: ["piece_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_piece"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_quote_comparison_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_quote_detail": {
                  Row: {
                    "author_id": string,"created_at": string,"id": string,"piece_id": string,"project_id": string,"quoted_on": string | null,"seq": number,"supplier_reference": string | null,"valid_until": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"id"?: string,"piece_id": string,"project_id": string,"quoted_on"?: string | null,"seq"?: never,"supplier_reference"?: string | null,"valid_until"?: string | null
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"piece_id"?: string,"project_id"?: string,"quoted_on"?: string | null,"seq"?: never,"supplier_reference"?: string | null,"valid_until"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_quote_detail_piece_id_project_id_fkey"
      columns: ["piece_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_piece"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_quote_detail_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_quote_line": {
                  Row: {
                    "author_id": string,"created_at": string,"equipment_id": string,"id": string,"linked": boolean,"piece_id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"equipment_id": string,"id"?: string,"linked": boolean,"piece_id": string,"project_id": string,"seq"?: never
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"equipment_id"?: string,"id"?: string,"linked"?: boolean,"piece_id"?: string,"project_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_quote_line_equipment_id_project_id_fkey"
      columns: ["equipment_id","project_id"]
isOneToOne: false
      referencedRelation: "equipment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_quote_line_piece_id_project_id_fkey"
      columns: ["piece_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_piece"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_quote_line_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_quote_row": {
                  Row: {
                    "comparison_id": string,"flag": Database["public"]['Enums']["datasheet_flag"] | null,"fragment_id": string | null,"id": string,"kind": Database["public"]['Enums']["datasheet_row_kind"],"ordinal": number,"passage": string | null,"project_id": string,"requirement_id": string | null,"requirement_passage": string | null,"requirement_version_id": string | null,"unit": string | null,"value": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "comparison_id": string,"flag"?: Database["public"]['Enums']["datasheet_flag"] | null,"fragment_id"?: string | null,"id"?: string,"kind": Database["public"]['Enums']["datasheet_row_kind"],"ordinal": number,"passage"?: string | null,"project_id": string,"requirement_id"?: string | null,"requirement_passage"?: string | null,"requirement_version_id"?: string | null,"unit"?: string | null,"value"?: string | null
                  }
                  Update: {
                    "comparison_id"?: string,"flag"?: Database["public"]['Enums']["datasheet_flag"] | null,"fragment_id"?: string | null,"id"?: string,"kind"?: Database["public"]['Enums']["datasheet_row_kind"],"ordinal"?: number,"passage"?: string | null,"project_id"?: string,"requirement_id"?: string | null,"requirement_passage"?: string | null,"requirement_version_id"?: string | null,"unit"?: string | null,"value"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_quote_row_comparison_id_project_id_fkey"
      columns: ["comparison_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_quote_comparison"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_quote_row_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_quote_row_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tender_quote_row_requirement_id_project_id_fkey"
      columns: ["requirement_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_quote_row_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "current_requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_quote_row_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_quote_row_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_version"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"tender_reader": {
                  Row: {
                    "action": Database["public"]['Enums']["grant_action"],"cause": Database["public"]['Enums']["tender_reader_cause"],"created_at": string,"created_by": string | null,"id": string,"project_id": string,"seq": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": Database["public"]['Enums']["grant_action"],"cause"?: Database["public"]['Enums']["tender_reader_cause"],"created_at"?: string,"created_by"?: string | null,"id"?: string,"project_id": string,"seq"?: never,"user_id": string
                  }
                  Update: {
                    "action"?: Database["public"]['Enums']["grant_action"],"cause"?: Database["public"]['Enums']["tender_reader_cause"],"created_at"?: string,"created_by"?: string | null,"id"?: string,"project_id"?: string,"seq"?: never,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_reader_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_reading": {
                  Row: {
                    "content_digest": string,"counts": NonNullable<Json>,"created_at": string,"created_by": string,"effective_on": string,"id": string,"pass": Database["public"]['Enums']["tender_pass"],"project_id": string,"recorded_at": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "content_digest": string,"counts"?: NonNullable<Json>,"created_at"?: string,"created_by": string,"effective_on": string,"id"?: string,"pass": Database["public"]['Enums']["tender_pass"],"project_id": string,"recorded_at"?: string,"seq"?: never
                  }
                  Update: {
                    "content_digest"?: string,"counts"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string,"effective_on"?: string,"id"?: string,"pass"?: Database["public"]['Enums']["tender_pass"],"project_id"?: string,"recorded_at"?: string,"seq"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_reading_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_reading_pair": {
                  Row: {
                    "detail": NonNullable<Json>,"document_id": string | null,"ordinal": number,"piece_id": string | null,"project_id": string,"reading_id": string,"state": Database["public"]['Enums']["tender_pair_state"]
                  }
                  ComputedFields: never
                  Insert: {
                    "detail"?: NonNullable<Json>,"document_id"?: string | null,"ordinal": number,"piece_id"?: string | null,"project_id": string,"reading_id": string,"state": Database["public"]['Enums']["tender_pair_state"]
                  }
                  Update: {
                    "detail"?: NonNullable<Json>,"document_id"?: string | null,"ordinal"?: number,"piece_id"?: string | null,"project_id"?: string,"reading_id"?: string,"state"?: Database["public"]['Enums']["tender_pair_state"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_reading_pair_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_reading_pair_piece_id_project_id_fkey"
      columns: ["piece_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_piece"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_reading_pair_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tender_reading_pair_reading_id_project_id_fkey"
      columns: ["reading_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_reading"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"tender_sampled_audit": {
                  Row: {
                    "content_digest": string,"created_at": string,"created_by": string,"id": string,"period_end": string,"period_start": string,"project_id": string,"seed": number,"seq": number,"sizes": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "content_digest": string,"created_at"?: string,"created_by": string,"id"?: string,"period_end": string,"period_start": string,"project_id": string,"seed": number,"seq"?: never,"sizes": NonNullable<Json>
                  }
                  Update: {
                    "content_digest"?: string,"created_at"?: string,"created_by"?: string,"id"?: string,"period_end"?: string,"period_start"?: string,"project_id"?: string,"seed"?: number,"seq"?: never,"sizes"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_sampled_audit_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"tender_sampled_audit_item": {
                  Row: {
                    "audit_id": string,"drawn_order": number,"exchange_id": string | null,"finding_id": string | null,"id": string,"offer_item_id": string | null,"project_id": string,"scan_id": string | null,"stratum": Database["public"]['Enums']["audit_stratum"],"subject_key": string,"subject_kind": Database["public"]['Enums']["subject_kind"],"subject_version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "audit_id": string,"drawn_order": number,"exchange_id"?: string | null,"finding_id"?: string | null,"id"?: string,"offer_item_id"?: string | null,"project_id": string,"scan_id"?: string | null,"stratum": Database["public"]['Enums']["audit_stratum"],"subject_key": string,"subject_kind": Database["public"]['Enums']["subject_kind"],"subject_version": number
                  }
                  Update: {
                    "audit_id"?: string,"drawn_order"?: number,"exchange_id"?: string | null,"finding_id"?: string | null,"id"?: string,"offer_item_id"?: string | null,"project_id"?: string,"scan_id"?: string | null,"stratum"?: Database["public"]['Enums']["audit_stratum"],"subject_key"?: string,"subject_kind"?: Database["public"]['Enums']["subject_kind"],"subject_version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_sampled_audit_item_audit_id_project_id_fkey"
      columns: ["audit_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_sampled_audit"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_sampled_audit_item_exchange_fkey"
      columns: ["exchange_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_assistant_exchange"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_sampled_audit_item_finding_id_project_id_fkey"
      columns: ["finding_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_finding"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_sampled_audit_item_offer_item_fkey"
      columns: ["offer_item_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_item"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_sampled_audit_item_scan_fkey"
      columns: ["scan_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_item_scan"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_sampled_audit_item_subject_kind_subject_key_subject_fkey"
      columns: ["subject_kind","subject_key","subject_version"]
isOneToOne: false
      referencedRelation: "current_validation"
      referencedColumns: ["kind","key","version"]
    },{
      foreignKeyName: "tender_sampled_audit_item_subject_kind_subject_key_subject_fkey"
      columns: ["subject_kind","subject_key","subject_version"]
isOneToOne: false
      referencedRelation: "validation_subject"
      referencedColumns: ["kind","key","version"]
    }
                  ]
                },"tender_sampled_audit_stratum": {
                  Row: {
                    "audit_id": string,"id": string,"population": number,"project_id": string,"stratum": Database["public"]['Enums']["audit_stratum"],"subject_key": string,"subject_kind": Database["public"]['Enums']["subject_kind"],"subject_version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "audit_id": string,"id"?: string,"population": number,"project_id": string,"stratum": Database["public"]['Enums']["audit_stratum"],"subject_key": string,"subject_kind": Database["public"]['Enums']["subject_kind"],"subject_version": number
                  }
                  Update: {
                    "audit_id"?: string,"id"?: string,"population"?: number,"project_id"?: string,"stratum"?: Database["public"]['Enums']["audit_stratum"],"subject_key"?: string,"subject_kind"?: Database["public"]['Enums']["subject_kind"],"subject_version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_sampled_audit_stratum_audit_id_project_id_fkey"
      columns: ["audit_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_sampled_audit"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "tender_sampled_audit_stratum_subject_kind_subject_key_subj_fkey"
      columns: ["subject_kind","subject_key","subject_version"]
isOneToOne: false
      referencedRelation: "current_validation"
      referencedColumns: ["kind","key","version"]
    },{
      foreignKeyName: "tender_sampled_audit_stratum_subject_kind_subject_key_subj_fkey"
      columns: ["subject_kind","subject_key","subject_version"]
isOneToOne: false
      referencedRelation: "validation_subject"
      referencedColumns: ["kind","key","version"]
    }
                  ]
                },"tender_sampled_audit_verdict": {
                  Row: {
                    "author_id": string,"created_at": string,"id": string,"item_id": string,"project_id": string,"seq": number,"verdict": Database["public"]['Enums']["audit_verdict"]
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"id"?: string,"item_id": string,"project_id": string,"seq"?: never,"verdict": Database["public"]['Enums']["audit_verdict"]
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"item_id"?: string,"project_id"?: string,"seq"?: never,"verdict"?: Database["public"]['Enums']["audit_verdict"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "tender_sampled_audit_verdict_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "tender_sampled_audit_item"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"tender_upload_setting": {
                  Row: {
                    "created_at": string,"created_by": string,"enabled": boolean,"id": string,"operator_name": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"enabled": boolean,"id"?: string,"operator_name": string,"seq"?: never
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"enabled"?: boolean,"id"?: string,"operator_name"?: string,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"thread_link": {
                  Row: {
                    "author_id": string,"created_at": string,"decision": Database["public"]['Enums']["link_decision"],"evidence": NonNullable<Json>,"from_comment_id": string,"id": string,"project_id": string,"score": number | null,"seq": number,"to_comment_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string,"created_at"?: string,"decision": Database["public"]['Enums']["link_decision"],"evidence"?: NonNullable<Json>,"from_comment_id": string,"id"?: string,"project_id": string,"score"?: number | null,"seq"?: never,"to_comment_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"decision"?: Database["public"]['Enums']["link_decision"],"evidence"?: NonNullable<Json>,"from_comment_id"?: string,"id"?: string,"project_id"?: string,"score"?: number | null,"seq"?: never,"to_comment_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "thread_link_from_comment_id_project_id_fkey"
      columns: ["from_comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "thread_link_from_comment_id_project_id_fkey"
      columns: ["from_comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "thread_link_from_comment_id_project_id_fkey"
      columns: ["from_comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "thread_link_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "thread_link_to_comment_id_project_id_fkey"
      columns: ["to_comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "thread_link_to_comment_id_project_id_fkey"
      columns: ["to_comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "thread_link_to_comment_id_project_id_fkey"
      columns: ["to_comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    }
                  ]
                },"totp_code_use": {
                  Row: {
                    "code": string,"factor_id": string,"seq": number,"used_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"factor_id": string,"seq"?: never,"used_at"?: string
                  }
                  Update: {
                    "code"?: string,"factor_id"?: string,"seq"?: never,"used_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"upgrade_outcome": {
                  Row: {
                    "detail": string | null,"id": number,"recorded_at": string,"request_id": number,"state": string
                  }
                  ComputedFields: never
                  Insert: {
                    "detail"?: string | null,"id"?: never,"recorded_at"?: string,"request_id": number,"state": string
                  }
                  Update: {
                    "detail"?: string | null,"id"?: never,"recorded_at"?: string,"request_id"?: number,"state"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "upgrade_outcome_request_id_fkey"
      columns: ["request_id"]
isOneToOne: false
      referencedRelation: "upgrade_request"
      referencedColumns: ["id"]
    }
                  ]
                },"upgrade_request": {
                  Row: {
                    "id": number,"requested_at": string,"requested_by": string,"tag": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: never,"requested_at"?: string,"requested_by": string,"tag": string
                  }
                  Update: {
                    "id"?: never,"requested_at"?: string,"requested_by"?: string,"tag"?: string
                  }
                  Relationships: [
                    
                  ]
                },"upload_batch": {
                  Row: {
                    "api_token_id": string | null,"created_at": string,"created_by": string,"declared_bytes": number,"declared_files": number,"id": string,"kind": Database["public"]['Enums']["upload_kind"],"manifest_sha256": string,"part_bytes": number,"project_id": string,"seq": number,"target": Database["public"]['Enums']["upload_target"]
                  }
                  ComputedFields: never
                  Insert: {
                    "api_token_id"?: string | null,"created_at"?: string,"created_by"?: string,"declared_bytes": number,"declared_files": number,"id"?: string,"kind": Database["public"]['Enums']["upload_kind"],"manifest_sha256": string,"part_bytes": number,"project_id": string,"seq"?: never,"target"?: Database["public"]['Enums']["upload_target"]
                  }
                  Update: {
                    "api_token_id"?: string | null,"created_at"?: string,"created_by"?: string,"declared_bytes"?: number,"declared_files"?: number,"id"?: string,"kind"?: Database["public"]['Enums']["upload_kind"],"manifest_sha256"?: string,"part_bytes"?: number,"project_id"?: string,"seq"?: never,"target"?: Database["public"]['Enums']["upload_target"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "upload_batch_api_token_id_fkey"
      columns: ["api_token_id"]
isOneToOne: false
      referencedRelation: "api_token"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "upload_batch_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"upload_batch_end": {
                  Row: {
                    "batch_id": string,"created_at": string,"declared_files": number,"id": string | null,"intake_rows": number,"known": number,"project_id": string,"received": number,"refused": number,"repeated": number,"staged": number
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"created_at"?: string,"declared_files": number,"id"?: never,"intake_rows": number,"known": number,"project_id": string,"received": number,"refused": number,"repeated": number,"staged": number
                  }
                  Update: {
                    "batch_id"?: string,"created_at"?: string,"declared_files"?: number,"id"?: never,"intake_rows"?: number,"known"?: number,"project_id"?: string,"received"?: number,"refused"?: number,"repeated"?: number,"staged"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "upload_batch_end_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: true
      referencedRelation: "upload_batch"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "upload_batch_end_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"upload_batch_purge": {
                  Row: {
                    "batch_id": string,"project_id": string,"purged_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"project_id": string,"purged_at"?: string
                  }
                  Update: {
                    "batch_id"?: string,"project_id"?: string,"purged_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "upload_batch_purge_batch_id_project_id_fkey"
      columns: ["batch_id","project_id"]
isOneToOne: false
      referencedRelation: "upload_batch"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"upload_file": {
                  Row: {
                    "batch_id": string,"byte_size": number,"declared_hours": number | null,"entry_id": string | null,"hint": Json | null,"index_label": string | null,"ordinal": number,"path": string,"project_id": string,"sha256": string,"skip": Database["public"]['Enums']["upload_skip"] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"byte_size": number,"declared_hours"?: number | null,"entry_id"?: string | null,"hint"?: Json | null,"index_label"?: string | null,"ordinal": number,"path": string,"project_id": string,"sha256": string,"skip"?: Database["public"]['Enums']["upload_skip"] | null
                  }
                  Update: {
                    "batch_id"?: string,"byte_size"?: number,"declared_hours"?: number | null,"entry_id"?: string | null,"hint"?: Json | null,"index_label"?: string | null,"ordinal"?: number,"path"?: string,"project_id"?: string,"sha256"?: string,"skip"?: Database["public"]['Enums']["upload_skip"] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "upload_file_batch_id_project_id_fkey"
      columns: ["batch_id","project_id"]
isOneToOne: false
      referencedRelation: "upload_batch"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "upload_file_entry_id_fkey"
      columns: ["entry_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "upload_file_entry_id_fkey"
      columns: ["entry_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id"]
    }
                  ]
                },"upload_file_deposit": {
                  Row: {
                    "batch_id": string,"created_at": string,"index_file_id": string,"ordinal": number,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"created_at"?: string,"index_file_id": string,"ordinal": number,"project_id": string
                  }
                  Update: {
                    "batch_id"?: string,"created_at"?: string,"index_file_id"?: string,"ordinal"?: number,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "upload_file_deposit_batch_id_ordinal_fkey"
      columns: ["batch_id","ordinal"]
isOneToOne: true
      referencedRelation: "upload_file"
      referencedColumns: ["batch_id","ordinal"]
    },{
      foreignKeyName: "upload_file_deposit_batch_id_project_id_fkey"
      columns: ["batch_id","project_id"]
isOneToOne: false
      referencedRelation: "upload_batch"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "upload_file_deposit_index_file_id_fkey"
      columns: ["index_file_id"]
isOneToOne: true
      referencedRelation: "index_file"
      referencedColumns: ["id"]
    }
                  ]
                },"upload_file_end": {
                  Row: {
                    "batch_id": string,"created_at": string,"ordinal": number,"project_id": string,"received_sha256": string | null,"refusal": Database["public"]['Enums']["upload_refusal"] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"created_at"?: string,"ordinal": number,"project_id": string,"received_sha256"?: string | null,"refusal"?: Database["public"]['Enums']["upload_refusal"] | null
                  }
                  Update: {
                    "batch_id"?: string,"created_at"?: string,"ordinal"?: number,"project_id"?: string,"received_sha256"?: string | null,"refusal"?: Database["public"]['Enums']["upload_refusal"] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "upload_file_end_batch_id_ordinal_fkey"
      columns: ["batch_id","ordinal"]
isOneToOne: true
      referencedRelation: "upload_file"
      referencedColumns: ["batch_id","ordinal"]
    },{
      foreignKeyName: "upload_file_end_batch_id_project_id_fkey"
      columns: ["batch_id","project_id"]
isOneToOne: false
      referencedRelation: "upload_batch"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"upload_file_staged": {
                  Row: {
                    "batch_id": string,"created_at": string,"intake_rows": number,"ordinal": number,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"created_at"?: string,"intake_rows": number,"ordinal": number,"project_id": string
                  }
                  Update: {
                    "batch_id"?: string,"created_at"?: string,"intake_rows"?: number,"ordinal"?: number,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "upload_file_staged_batch_id_ordinal_fkey"
      columns: ["batch_id","ordinal"]
isOneToOne: true
      referencedRelation: "upload_file"
      referencedColumns: ["batch_id","ordinal"]
    },{
      foreignKeyName: "upload_file_staged_batch_id_project_id_fkey"
      columns: ["batch_id","project_id"]
isOneToOne: false
      referencedRelation: "upload_batch"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"upload_limit": {
                  Row: {
                    "created_at": string,"created_by": string,"id": string,"max_bytes": number,"max_files": number,"operator_name": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"id"?: string,"max_bytes": number,"max_files": number,"operator_name": string,"seq"?: never
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"id"?: string,"max_bytes"?: number,"max_files"?: number,"operator_name"?: string,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"upload_part": {
                  Row: {
                    "batch_id": string,"byte_size": number,"created_at": string,"ordinal": number,"part_no": number,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"byte_size": number,"created_at"?: string,"ordinal": number,"part_no": number,"project_id": string
                  }
                  Update: {
                    "batch_id"?: string,"byte_size"?: number,"created_at"?: string,"ordinal"?: number,"part_no"?: number,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "upload_part_batch_id_ordinal_fkey"
      columns: ["batch_id","ordinal"]
isOneToOne: false
      referencedRelation: "upload_file"
      referencedColumns: ["batch_id","ordinal"]
    },{
      foreignKeyName: "upload_part_batch_id_project_id_fkey"
      columns: ["batch_id","project_id"]
isOneToOne: false
      referencedRelation: "upload_batch"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"upload_person_limit": {
                  Row: {
                    "bytes_per_day": number,"created_at": string,"created_by": string,"files_per_day": number,"id": string,"operator_name": string,"parts_in_flight": number,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "bytes_per_day": number,"created_at"?: string,"created_by": string,"files_per_day": number,"id"?: string,"operator_name": string,"parts_in_flight": number,"seq"?: never
                  }
                  Update: {
                    "bytes_per_day"?: number,"created_at"?: string,"created_by"?: string,"files_per_day"?: number,"id"?: string,"operator_name"?: string,"parts_in_flight"?: number,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"upload_setting": {
                  Row: {
                    "created_at": string,"created_by": string,"enabled": boolean,"id": string,"operator_name": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"enabled": boolean,"id"?: string,"operator_name": string,"seq"?: never
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"enabled"?: boolean,"id"?: string,"operator_name"?: string,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"validation_decision": {
                  Row: {
                    "basis": string | null,"created_at": string,"decided_by": string,"decider_name": string,"id": string,"key": string,"kind": Database["public"]['Enums']["subject_kind"],"scope": string | null,"seq": number,"status": Database["public"]['Enums']["validation_status"],"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "basis"?: string | null,"created_at"?: string,"decided_by": string,"decider_name": string,"id"?: string,"key": string,"kind": Database["public"]['Enums']["subject_kind"],"scope"?: string | null,"seq"?: never,"status": Database["public"]['Enums']["validation_status"],"version": number
                  }
                  Update: {
                    "basis"?: string | null,"created_at"?: string,"decided_by"?: string,"decider_name"?: string,"id"?: string,"key"?: string,"kind"?: Database["public"]['Enums']["subject_kind"],"scope"?: string | null,"seq"?: never,"status"?: Database["public"]['Enums']["validation_status"],"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "validation_decision_kind_key_version_fkey"
      columns: ["kind","key","version"]
isOneToOne: false
      referencedRelation: "current_validation"
      referencedColumns: ["kind","key","version"]
    },{
      foreignKeyName: "validation_decision_kind_key_version_fkey"
      columns: ["kind","key","version"]
isOneToOne: false
      referencedRelation: "validation_subject"
      referencedColumns: ["kind","key","version"]
    }
                  ]
                },"validation_subject": {
                  Row: {
                    "created_at": string,"enabled": boolean,"fire_safety": boolean,"id": string,"key": string,"kind": Database["public"]['Enums']["subject_kind"],"rule": Database["public"]['Enums']["check_rule"] | null,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"enabled"?: boolean,"fire_safety"?: boolean,"id"?: string,"key": string,"kind": Database["public"]['Enums']["subject_kind"],"rule"?: Database["public"]['Enums']["check_rule"] | null,"version": number
                  }
                  Update: {
                    "created_at"?: string,"enabled"?: boolean,"fire_safety"?: boolean,"id"?: string,"key"?: string,"kind"?: Database["public"]['Enums']["subject_kind"],"rule"?: Database["public"]['Enums']["check_rule"] | null,"version"?: number
                  }
                  Relationships: [
                    
                  ]
                },"validator_grant": {
                  Row: {
                    "action": Database["public"]['Enums']["grant_action"],"created_at": string,"display_name": string,"fire_safety": boolean,"granted_by_name": string,"id": string,"seq": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": Database["public"]['Enums']["grant_action"],"created_at"?: string,"display_name": string,"fire_safety"?: boolean,"granted_by_name": string,"id"?: string,"seq"?: never,"user_id": string
                  }
                  Update: {
                    "action"?: Database["public"]['Enums']["grant_action"],"created_at"?: string,"display_name"?: string,"fire_safety"?: boolean,"granted_by_name"?: string,"id"?: string,"seq"?: never,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"work_package": {
                  Row: {
                    "code": string,"created_at": string,"created_by": string,"id": string,"name": string,"project_id": string,"trade": Database["public"]['Enums']["trade"]
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"created_at"?: string,"created_by"?: string,"id"?: string,"name": string,"project_id": string,"trade": Database["public"]['Enums']["trade"]
                  }
                  Update: {
                    "code"?: string,"created_at"?: string,"created_by"?: string,"id"?: string,"name"?: string,"project_id"?: string,"trade"?: Database["public"]['Enums']["trade"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "work_package_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"work_package_trade_change": {
                  Row: {
                    "author_id": string,"created_at": string,"from_trade": Database["public"]['Enums']["trade"],"id": string,"project_id": string,"reason": string,"seq": number,"to_trade": Database["public"]['Enums']["trade"],"work_package_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"from_trade": Database["public"]['Enums']["trade"],"id"?: string,"project_id": string,"reason": string,"seq"?: never,"to_trade": Database["public"]['Enums']["trade"],"work_package_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"from_trade"?: Database["public"]['Enums']["trade"],"id"?: string,"project_id"?: string,"reason"?: string,"seq"?: never,"to_trade"?: Database["public"]['Enums']["trade"],"work_package_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "work_package_trade_change_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "work_package_trade_change_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                }
          }
          Views: {
            "account_domain": {
                  Row: {
                    "domain": Database["public"]['Enums']["trade_domain"],"user_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"current_assessment": {
                  Row: {
                    "author_id": string,"comment_id": string,"contract_status": Database["public"]['Enums']["contract_status"],"created_at": string,"duration_ms": number | null,"id": string,"input_tokens": number | null,"missing_information": string | null,"model": string | null,"origin": Database["public"]['Enums']["assessment_origin"],"output_tokens": number | null,"project_id": string,"prompt_version": string | null,"proposed_reply": string,"revises_id": string | null,"run_id": string | null,"seq": number,"status": Database["public"]['Enums']["assessment_status"],"technical_merit": Database["public"]['Enums']["technical_merit"],"undetermined_reason": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "assessment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "assessment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "assessment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "assessment_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "assessment_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "assessment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "assessment_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "current_assessment"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"current_check_input": {
                  Row: {
                    "author_id": string,"check_id": string,"created_at": string,"document_id": string | null,"fragment_id": string | null,"id": string,"label": string | null,"name": string,"note": string | null,"page": number | null,"passage": string | null,"project_id": string,"rect": Json | null,"revises_id": string | null,"seq": number,"source": Database["public"]['Enums']["value_source"],"status": Database["public"]['Enums']["requirement_status"],"unit": string | null,"value": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "check_input_check_id_project_id_fkey"
      columns: ["check_id","project_id"]
isOneToOne: false
      referencedRelation: "rule_check"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_input_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_input_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_input_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_input_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "check_input_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "check_input"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_input_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "current_check_input"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"current_feedback_triage": {
                  Row: {
                    "author_id": string,"comment_reviewed": boolean,"created_at": string,"decision": Database["public"]['Enums']["triage_decision"],"feedback_id": string,"id": string,"project_id": string,"regression_test": string | null,"seq": number
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "feedback_triage_feedback_id_project_id_fkey"
      columns: ["feedback_id","project_id"]
isOneToOne: false
      referencedRelation: "feedback"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "feedback_triage_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"current_pairing_decision": {
                  Row: {
                    "candidate_id": string,"decided_at": string,"decided_by": string,"decision": string,"document_id": string,"fragment_id": string,"id": string,"project_id": string,"source_fragment_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "pairing_decision_candidate_id_fkey"
      columns: ["candidate_id"]
isOneToOne: false
      referencedRelation: "pairing_candidate"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pairing_decision_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pairing_decision_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pairing_decision_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pairing_decision_source_fragment_id_project_id_fkey"
      columns: ["source_fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "pairing_decision_source_fragment_id_project_id_fkey"
      columns: ["source_fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"current_requirement": {
                  Row: {
                    "author_id": string,"cause": Database["public"]['Enums']["requirement_cause"],"change_order_id": string | null,"clause_id": string | null,"comparator": Database["public"]['Enums']["comparator"] | null,"created_at": string,"fragment_id": string | null,"id": string,"model": string | null,"origin": Database["public"]['Enums']["assessment_origin"],"passage": string | null,"project_id": string,"prompt_version": string | null,"quantity_kind": Database["public"]['Enums']["quantity_kind"] | null,"requirement_id": string,"revises_id": string | null,"seq": number,"status": Database["public"]['Enums']["requirement_status"],"text": string,"threshold": string | null,"tolerance": string | null,"unit": string | null,"version": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "requirement_version_change_order_id_project_id_fkey"
      columns: ["change_order_id","project_id"]
isOneToOne: false
      referencedRelation: "change_order"
      referencedColumns: ["document_id","project_id"]
    },{
      foreignKeyName: "requirement_version_clause_id_project_id_fkey"
      columns: ["clause_id","project_id"]
isOneToOne: false
      referencedRelation: "reference_clause"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "requirement_version_requirement_id_project_id_fkey"
      columns: ["requirement_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "current_requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_version"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"current_sampled_audit_verdict": {
                  Row: {
                    "author_id": string,"created_at": string,"id": string,"item_id": string,"project_id": string,"seq": number,"verdict": Database["public"]['Enums']["audit_verdict"]
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "sampled_audit_verdict_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "sampled_audit_item"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"current_validation": {
                  Row: {
                    "basis": string | null,"decided_at": string | null,"decider_name": string | null,"enabled": boolean,"fire_safety": boolean,"key": string,"kind": Database["public"]['Enums']["subject_kind"],"scope": string | null,"status": Database["public"]['Enums']["validation_status"] | null,"version": number
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"displayed_check_result": {
                  Row: {
                    "actor_id": string,"assurance": Database["public"]['Enums']["assurance_level"] | null,"certificate": Json | null,"check_id": string,"computed_indicative": boolean | null,"created_at": string,"displayed_computed_state": string | null,"displayed_state": string | null,"engine_output": Json | null,"id": string,"indicative": boolean | null,"input_ids": (string)[],"is_current": boolean | null,"project_id": string,"proof": Json | null,"reason": string | null,"requirement_version_id": string | null,"rule": Database["public"]['Enums']["check_rule"],"rule_version": number | null,"seq": number,"snapshot": Json | null,"snapshot_digest": string | null,"unit": string | null,"validation_status": Database["public"]['Enums']["validation_status"] | null,"value_decimal": string | null,"value_den": string | null,"value_num": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "check_result_check_id_project_id_fkey"
      columns: ["check_id","project_id"]
isOneToOne: false
      referencedRelation: "rule_check"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_result_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "check_result_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "current_requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_result_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_result_requirement_version_id_project_id_fkey"
      columns: ["requirement_version_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_version"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "check_result_rule_subject"
      columns: ["rule","rule_version"]
isOneToOne: false
      referencedRelation: "validation_subject"
      referencedColumns: ["rule","version"]
    }
                  ]
                },"interface_due_current": {
                  Row: {
                    "decided_at": string,"decided_by": string,"due_on": string | null,"id": string,"item_id": string,"project_id": string,"seq": number,"source": Database["public"]['Enums']["interface_due_source"]
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "interface_due_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"interface_item_current": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"item_id": string,"location": string | null,"model": string | null,"origin": Database["public"]['Enums']["assessment_origin"],"project_id": string,"prompt_version": string | null,"provides_a": string | null,"provides_b": string | null,"review": Database["public"]['Enums']["interface_review"],"revises_id": string | null,"seq": number,"side_a_work_package_id": string,"side_b_work_package_id": string,"subject": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "interface_item_version_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_item_version_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "interface_item_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item_current"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_item_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item_version"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_item_version_side_a_work_package_id_project_id_fkey"
      columns: ["side_a_work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_item_version_side_b_work_package_id_project_id_fkey"
      columns: ["side_b_work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"interface_link_current": {
                  Row: {
                    "change_order_id": string | null,"comment_id": string | null,"decided_at": string,"decided_by": string,"entry_id": string | null,"id": string,"item_id": string,"linked": boolean,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "interface_link_change_order_id_project_id_fkey"
      columns: ["change_order_id","project_id"]
isOneToOne: false
      referencedRelation: "change_order"
      referencedColumns: ["document_id","project_id"]
    },{
      foreignKeyName: "interface_link_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_link_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "interface_link_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "interface_link_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_link_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "interface_link_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"interface_status_current": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"item_id": string,"project_id": string,"reason": string | null,"seq": number,"status": Database["public"]['Enums']["interface_state"],"version_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "interface_status_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_status_version_id_project_id_fkey"
      columns: ["version_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item_current"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "interface_status_version_id_project_id_fkey"
      columns: ["version_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item_version"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"live_fragment": {
                  Row: {
                    "article": string | null,"cell": string | null,"comment_id": string | null,"document_id": string,"id": string,"ordinal": number,"page": number | null,"part": number,"phase": Database["public"]['Enums']["fragment_phase"],"project_id": string,"reply_id": string | null,"row_number": number | null,"search": unknown,"search_english": unknown,"section_path": (string)[],"sheet": string | null,"split_from": string | null,"text": string
                  }
                  ComputedFields: never
                  Insert: {
                           "article"?: string | null,"cell"?: string | null,"comment_id"?: string | null,"document_id"?: string | null,"id"?: string | null,"ordinal"?: number | null,"page"?: number | null,"part"?: number | null,"phase"?: Database["public"]['Enums']["fragment_phase"] | null,"project_id"?: string | null,"reply_id"?: string | null,"row_number"?: number | null,"search"?: unknown,"search_english"?: unknown,"section_path"?: (string)[] | null,"sheet"?: string | null,"split_from"?: string | null,"text"?: string | null
                         }
                        Update: {
                           "article"?: string | null,"cell"?: string | null,"comment_id"?: string | null,"document_id"?: string | null,"id"?: string | null,"ordinal"?: number | null,"page"?: number | null,"part"?: number | null,"phase"?: Database["public"]['Enums']["fragment_phase"] | null,"project_id"?: string | null,"reply_id"?: string | null,"row_number"?: number | null,"search"?: unknown,"search_english"?: unknown,"section_path"?: (string)[] | null,"sheet"?: string | null,"split_from"?: string | null,"text"?: string | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "fragment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "fragment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "fragment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "fragment_document_id_project_id_phase_fkey"
      columns: ["document_id","project_id","phase"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id","phase"]
    },{
      foreignKeyName: "fragment_reply_id_project_id_fkey"
      columns: ["reply_id","project_id"]
isOneToOne: false
      referencedRelation: "reply"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "fragment_split_from_fkey"
      columns: ["split_from","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "fragment_split_from_fkey"
      columns: ["split_from","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"project_duration_current": {
                  Row: {
                    "days": number | null,"decided_at": string,"decided_by": string,"duration": Database["public"]['Enums']["project_duration"],"id": string,"project_id": string,"source": Database["public"]['Enums']["project_duration_source"]
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "project_duration_value_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"project_manager_current": {
                  Row: {
                    "label": string,"project_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "project_manager_label_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"register_entry_addition_current": {
                  Row: {
                    "created_at": string,"decided_at": string | null,"decision": string | null,"entry_id": string,"party_id": string,"project_id": string,"reason": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "register_entry_addition_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_entry_addition_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "register_entry_addition_party_id_project_id_fkey"
      columns: ["party_id","project_id"]
isOneToOne: false
      referencedRelation: "party"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_entry_addition_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"register_entry_state": {
                  Row: {
                    "code": string,"created_at": string,"deposited_on": string | null,"derived_reason": string | null,"derived_status": Database["public"]['Enums']["register_status"] | null,"entry_id": string,"holder": string | null,"index_label": string | null,"kind": Database["public"]['Enums']["register_kind"],"last_event": Database["public"]['Enums']["index_event_kind"] | null,"latest_code": string | null,"latest_reviewer_id": string | null,"latest_revision": string | null,"next_index": boolean | null,"open_rework": number | null,"pin_reason": string | null,"pinned_by": string | null,"pinned_position": number | null,"planned_on": string | null,"planned_source": string | null,"project_id": string,"recorded_by": string | null,"recorded_reason": string | null,"recorded_status": Database["public"]['Enums']["register_status"] | null,"return_count": number | null,"return_document_id": string | null,"return_id": string | null,"return_reviewer_id": string | null,"returns_to_send": number | null,"step": string | null,"title": string,"to_sort": number | null,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "register_entry_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "register_entry_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"register_needed_by_current": {
                  Row: {
                    "decided_at": string,"decided_by": string,"entry_id": string,"id": string,"need": Database["public"]['Enums']["needed_by_need"] | null,"needed_on": string | null,"note": string | null,"project_id": string,"source": Database["public"]['Enums']["register_value_source"]
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "register_needed_by_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_needed_by_entry_id_project_id_fkey"
      columns: ["entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "register_needed_by_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    }
                  ]
                },"register_prerequisite_in_force": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"origin": Database["public"]['Enums']["register_value_source"],"prerequisite_entry_id": string,"project_id": string,"seq": number,"waiting_entry_id": string | null,"waiting_item_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                           "decided_at"?: string | null,"decided_by"?: string | null,"id"?: string | null,"origin"?: Database["public"]['Enums']["register_value_source"] | null,"prerequisite_entry_id"?: string | null,"project_id"?: string | null,"seq"?: number | null,"waiting_entry_id"?: string | null,"waiting_item_id"?: string | null
                         }
                        Update: {
                           "decided_at"?: string | null,"decided_by"?: string | null,"id"?: string | null,"origin"?: Database["public"]['Enums']["register_value_source"] | null,"prerequisite_entry_id"?: string | null,"project_id"?: string | null,"seq"?: number | null,"waiting_entry_id"?: string | null,"waiting_item_id"?: string | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "register_prerequisite_prerequisite_entry_id_project_id_fkey"
      columns: ["prerequisite_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_prerequisite_prerequisite_entry_id_project_id_fkey"
      columns: ["prerequisite_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "register_prerequisite_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "register_prerequisite_waiting_entry_id_project_id_fkey"
      columns: ["waiting_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "register_prerequisite_waiting_entry_id_project_id_fkey"
      columns: ["waiting_entry_id","project_id"]
isOneToOne: false
      referencedRelation: "register_entry_state"
      referencedColumns: ["entry_id","project_id"]
    },{
      foreignKeyName: "register_prerequisite_waiting_item_id_project_id_fkey"
      columns: ["waiting_item_id","project_id"]
isOneToOne: false
      referencedRelation: "interface_item"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"remark_sort_state": {
                  Row: {
                    "action": string | null,"comment_id": string,"document_id": string,"project_id": string,"proposal_id": string | null,"proposal_prompt_version": string | null,"proposed_action": Database["public"]['Enums']["remark_action"] | null,"sorted_at": string | null,"sorted_by": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "comment_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"remark_theme_current": {
                  Row: {
                    "comment_id": string,"decided_at": string,"decided_by": string,"project_id": string,"theme_id": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "remark_theme_assignment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "comment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "remark_theme_assignment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_sort_state"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "remark_theme_assignment_comment_id_project_id_fkey"
      columns: ["comment_id","project_id"]
isOneToOne: false
      referencedRelation: "remark_theme_member"
      referencedColumns: ["comment_id","project_id"]
    },{
      foreignKeyName: "remark_theme_assignment_theme_id_fkey"
      columns: ["theme_id"]
isOneToOne: false
      referencedRelation: "remark_theme"
      referencedColumns: ["id"]
    }
                  ]
                },"remark_theme_latest_name": {
                  Row: {
                    "name": string,"theme_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "remark_theme_name_theme_id_fkey"
      columns: ["theme_id"]
isOneToOne: false
      referencedRelation: "remark_theme"
      referencedColumns: ["id"]
    }
                  ]
                },"remark_theme_member": {
                  Row: {
                    "comment_id": string,"created_at": string,"deliverable": string | null,"original_text": string,"project_id": string,"project_manager": string | null,"theme_id": string | null,"trade": Database["public"]['Enums']["trade"] | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "remark_theme_assignment_theme_id_fkey"
      columns: ["theme_id"]
isOneToOne: false
      referencedRelation: "remark_theme"
      referencedColumns: ["id"]
    }
                  ]
                },"requirement_decision": {
                  Row: {
                    "author_id": string,"cause": Database["public"]['Enums']["requirement_cause"],"change_order_id": string | null,"clause_id": string | null,"comparator": Database["public"]['Enums']["comparator"] | null,"created_at": string,"fragment_id": string | null,"id": string,"model": string | null,"origin": Database["public"]['Enums']["assessment_origin"],"passage": string | null,"project_id": string,"prompt_version": string | null,"quantity_kind": Database["public"]['Enums']["quantity_kind"] | null,"requirement_id": string,"revises_id": string | null,"seq": number,"status": Database["public"]['Enums']["requirement_status"],"text": string,"threshold": string | null,"tolerance": string | null,"unit": string | null,"version": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "requirement_version_change_order_id_project_id_fkey"
      columns: ["change_order_id","project_id"]
isOneToOne: false
      referencedRelation: "change_order"
      referencedColumns: ["document_id","project_id"]
    },{
      foreignKeyName: "requirement_version_clause_id_project_id_fkey"
      columns: ["clause_id","project_id"]
isOneToOne: false
      referencedRelation: "reference_clause"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_fragment_id_project_id_fkey"
      columns: ["fragment_id","project_id"]
isOneToOne: false
      referencedRelation: "live_fragment"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "requirement_version_requirement_id_project_id_fkey"
      columns: ["requirement_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "current_requirement"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "requirement_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "requirement_version"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"return_remark": {
                  Row: {
                    "about": boolean | null,"comment_id": string,"document_code": string,"document_id": string,"project_id": string,"return_id": string,"revision": string,"submission_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "review_return_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "review_return_submission_id_project_id_fkey"
      columns: ["submission_id","project_id"]
isOneToOne: false
      referencedRelation: "submission"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"return_remark_count": {
                  Row: {
                    "project_id": string,"remarks": number | null,"return_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"review_file_reviewer_state": {
                  Row: {
                    "document_id": string,"project_id": string,"reviewer_id": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "review_file_reviewer_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "review_file_reviewer_reviewer_id_project_id_fkey"
      columns: ["reviewer_id","project_id"]
isOneToOne: false
      referencedRelation: "reviewer"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"review_return_state": {
                  Row: {
                    "code": string | null,"created_at": string,"document_id": string,"meaning": Database["public"]['Enums']["review_meaning"] | null,"project_id": string,"return_id": string,"returned_on": string | null,"reviewer_id": string | null,"submission_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "review_return_document_id_project_id_fkey"
      columns: ["document_id","project_id"]
isOneToOne: false
      referencedRelation: "document"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "review_return_submission_id_project_id_fkey"
      columns: ["submission_id","project_id"]
isOneToOne: false
      referencedRelation: "submission"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"reviewer_state": {
                  Row: {
                    "changed_at": string,"expected": boolean,"expected_since": string | null,"kind": Database["public"]['Enums']["reviewer_kind"],"label": string,"project_id": string,"reviewer_id": string,"withdrawn": boolean
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "reviewer_version_reviewer_id_project_id_fkey"
      columns: ["reviewer_id","project_id"]
isOneToOne: false
      referencedRelation: "reviewer"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"revision_stage": {
                  Row: {
                    "action": string,"author_id": string,"created_at": string,"project_id": string,"revision_id": string,"stage": Database["public"]['Enums']["workflow_stage"]
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "revision_transition_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "revision_transition_revision_id_project_id_fkey"
      columns: ["revision_id","project_id"]
isOneToOne: false
      referencedRelation: "revision"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"site_decision_current": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"item_id": string,"kind": Database["public"]['Enums']["site_decision_kind"],"model": string | null,"origin": Database["public"]['Enums']["assessment_origin"],"project_id": string,"prompt_version": string | null,"review": Database["public"]['Enums']["site_decision_review"],"revises_id": string | null,"seq": number,"text": string,"work_package_id": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "site_decision_version_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_version_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "project"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "site_decision_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision_current"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_version_revises_id_project_id_fkey"
      columns: ["revises_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision_version"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_version_work_package_id_project_id_fkey"
      columns: ["work_package_id","project_id"]
isOneToOne: false
      referencedRelation: "work_package"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"site_decision_due_current": {
                  Row: {
                    "decided_at": string,"decided_by": string,"due_on": string | null,"id": string,"item_id": string,"project_id": string,"seq": number
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "site_decision_due_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"site_decision_status_current": {
                  Row: {
                    "decided_at": string,"decided_by": string,"id": string,"item_id": string,"project_id": string,"reason": string | null,"seq": number,"status": Database["public"]['Enums']["site_decision_state"],"version_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "site_decision_status_item_id_project_id_fkey"
      columns: ["item_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_status_version_id_project_id_fkey"
      columns: ["version_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision_current"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "site_decision_status_version_id_project_id_fkey"
      columns: ["version_id","project_id"]
isOneToOne: false
      referencedRelation: "site_decision_version"
      referencedColumns: ["id","project_id"]
    }
                  ]
                }
          }
          Functions: {
            "accept_due_proposal":
{ Args: { "p_comment_id": string,"p_expected_on": string }; Returns: string
                           },
"accept_invitation":
{ Args: { "p_token": string }; Returns: string
                           },
"access_level":
{ Args: { "p_project_id": string }; Returns: string
                           },
"account_active":
{ Args: { "p_user_id": string }; Returns: boolean
                           },
"account_full_access":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: boolean
                           },
"account_has_role":
{ Args: { "p_project_id": string,"p_roles": (Database["public"]['Enums']["project_role"])[],"p_user_id": string }; Returns: boolean
                           },
"account_reads_tender":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: boolean
                           },
"account_reads_tender_any_session":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: boolean
                           },
"account_writes_tender_any_session":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: boolean
                           },
"acknowledge_fire_safety":
{ Args: { "p_result_ids": (string)[],"p_revision_id": string }; Returns: string
                           },
"acknowledge_order":
{ Args: { "p_order_id": string }; Returns: string
                           },
"across_index_counts":
{ Args: { "p_project_id": string }; Returns: {
              "new_on_unchanged": number,"re_raised": number
            }[]
                           },
"add_design_office_entry":
{ Args: { "p_byte_size": number,"p_code": string,"p_file_name": string,"p_index": string,"p_kind": Database["public"]['Enums']["register_kind"],"p_project_id": string,"p_sha256": string,"p_title": string,"p_work_package_id": string }; Returns: {
              "code_taken": boolean,"entry_id": string,"file_id": string
            }[]
                           },
"add_party_member":
{ Args: { "p_confirmed_ids"?: (string)[],"p_email": string,"p_party_id": string,"p_work_package_ids"?: (string)[] }; Returns: string
                           },
"add_prerequisite":
{ Args: { "p_prerequisite_entry_id": string,"p_waiting_entry_id"?: string,"p_waiting_item_id"?: string }; Returns: string
                           },
"add_search_glossary_term":
{ Args: { "p_equivalent": string,"p_language": Database["public"]['Enums']["document_language"],"p_term": string }; Returns: string
                           },
"added_entry_decision":
{ Args: { "p_entry_id": string }; Returns: string
                           },
"administers_project":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"anchor_place":
{ Args: { "p_anchor": Json }; Returns: {
              "cell": string,"page": number,"row_number": number,"sheet": string
            }[]
                           },
"answer_question":
{ Args: { "p_body": string,"p_question_id": string }; Returns: string
                           },
"api_call_begin":
{ Args: { "p_operation": string,"p_project_id": string,"p_scope": Database["public"]['Enums']["api_scope"] }; Returns: {
              "id": string,"model_allowed": boolean,"refused": string,"retry_after": number
            }[]
                           },
"api_call_end":
{ Args: { "p_call_id": string,"p_duration_ms": number,"p_items": number,"p_model_calls": number,"p_response_bytes": number,"p_status": number }; Returns: undefined
                           },
"api_call_spend":
{ Args: { "p_call_id": string }; Returns: boolean
                           },
"api_calls":
{ Args: { "p_all"?: boolean,"p_before"?: number,"p_limit"?: number }; Returns: {
              "duration_ms": number,"id": string,"items": number,"model_calls": number,"operation": string,"owner_name": string,"project_id": string,"refused": string,"response_bytes": number,"scope": Database["public"]['Enums']["api_scope"],"seq": number,"started_at": string,"status": number,"token_id": string,"token_name": string,"token_prefix": string,"user_id": string
            }[]
                           },
"api_day_used":
{ Args: { "p_daily": number,"p_day": string,"p_user": string }; Returns: number
                           },
"api_enabled":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"api_limits":
{ Args: Record<PropertyKey, never>; Returns: Record<string, unknown>
                           },
"api_members_allowed":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"api_reaches":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"api_request_writes_allowed":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"api_scopes_valid":
{ Args: { "p_scopes": (Database["public"]['Enums']["api_scope"])[] }; Returns: boolean
                           },
"api_session_analyses":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"api_session_live":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"api_session_tender_uploads":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"api_session_uploads":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"api_stages_deposits":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"api_stages_tender":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"api_token_live":
{ Args: { "p_token_id": string }; Returns: boolean
                           },
"api_token_resolve":
{ Args: { "p_token": string }; Returns: {
              "expires_at": string,"project_ids": (string)[],"scopes": (Database["public"]['Enums']["api_scope"])[],"token_id": string,"user_id": string
            }[]
                           },
"api_tokens":
{ Args: { "p_all"?: boolean }; Returns: {
              "created_at": string,"expires_at": string,"id": string,"live": boolean,"name": string,"owner_name": string,"prefix": string,"project_ids": (string)[],"revoked_at": string,"revoked_by_admin": boolean,"scopes": (Database["public"]['Enums']["api_scope"])[],"user_id": string
            }[]
                           },
"api_tokens_by_person":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"approval_cell_valid":
{ Args: { "p": Json }; Returns: boolean
                           },
"approval_form_lines_in_force":
{ Args: { "p_document_id": string }; Returns: {
              "article": string,"datasheet_row_id": string,"difference": string,"ordinal": number,"proposed": string,"required": string
            }[]
                           },
"approval_form_lines_unread":
{ Args: { "p_document_id": string }; Returns: number
                           },
"approval_form_valid":
{ Args: { "p_columns": Json,"p_first_row": number,"p_header_cells": Json,"p_last_row": number }; Returns: boolean
                           },
"approval_text_valid":
{ Args: { "p": string }; Returns: boolean
                           },
"approve_revision":
{ Args: { "p_action": string,"p_content_digest": string,"p_reason": string,"p_revision_id": string }; Returns: undefined
                           },
"arrival_depositor_reads":
{ Args: { "p_analysis_id": string,"p_document_id": string }; Returns: boolean
                           },
"arrival_lease_held":
{ Args: { "p_analysis_id": string,"p_token": string }; Returns: {
              "created_at": string,
"depositor_id": string,
"document_id": string,
"entry_id": string,
"file_id": string,
"id": string,
"kind": string,
"project_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "arrival_analysis"
        isOneToOne: true
        isSetofReturn: false
      } },
"arrival_model_on":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"arrival_readable_documents":
{ Args: { "p_analysis_id": string,"p_document_ids": (string)[],"p_token": string }; Returns: string[]
                           },
"arrival_readings_due":
{ Args: { "p_file_id"?: string,"p_limit"?: number }; Returns: {
              "entry_id": string,"file_id": string,"index_label": string
            }[]
                           },
"arrival_superseded":
{ Args: { "p_document_id": string,"p_entry_id": string }; Returns: boolean
                           },
"ask_question":
{ Args: { "p_body": string,"p_due_on": string,"p_entry_id"?: string,"p_fragment_id"?: string,"p_order_id"?: string,"p_party_id": string,"p_passage"?: string }; Returns: string
                           },
"assign_register_entry":
{ Args: { "p_entry_id": string,"p_party_id": string }; Returns: string
                           },
"assign_remark":
{ Args: { "p_assignee_id"?: string,"p_comment_id": string }; Returns: string
                           },
"assign_remark_theme":
{ Args: { "p_comment_ids": (string)[],"p_name": string,"p_theme_id": string }; Returns: string
                           },
"assign_snag":
{ Args: { "p_assignee_id"?: string,"p_due_on"?: string,"p_snag_id": string,"p_work_package_id"?: string }; Returns: string
                           },
"assistant_preset":
{ Args: { "p_as_of"?: string,"p_entry_id": string,"p_recorded_at"?: string }; Returns: string
                           },
"assistant_search":
{ Args: { "p_arms"?: (Database["public"]['Enums']["search_arm"])[],"p_as_of"?: string,"p_by_coverage"?: boolean,"p_limit"?: number,"p_min_matched"?: number,"p_phases"?: (Database["public"]['Enums']["fragment_phase"])[],"p_piece_kinds"?: (Database["public"]['Enums']["piece_kind"])[],"p_project_id": string,"p_question": string,"p_recorded_at"?: string,"p_work_package_id"?: string }; Returns: {
              "article": string,"document_id": string,"file_name": string,"fragment_id": string,"label_date": string,"label_number": string,"label_revision": string,"matched": number,"page": number,"phase": Database["public"]['Enums']["fragment_phase"],"piece_kind": Database["public"]['Enums']["piece_kind"],"piece_kind_label": string,"rank": number,"row_number": number,"sheet": string,"text": string
            }[]
                           },
"assistant_sources":
{ Args: { "p_as_of"?: string,"p_phases"?: (Database["public"]['Enums']["fragment_phase"])[],"p_piece_kinds"?: (Database["public"]['Enums']["piece_kind"])[],"p_project_id": string,"p_recorded_at"?: string,"p_work_package_id"?: string }; Returns: {
              "document_id": string,"label_date": string,"label_number": string,"label_revision": string,"phase": Database["public"]['Enums']["fragment_phase"],"piece_kind": Database["public"]['Enums']["piece_kind"]
            }[]
                           },
"assistant_sources_at":
{ Args: { "p_as_of": string,"p_phases"?: (Database["public"]['Enums']["fragment_phase"])[],"p_piece_kinds"?: (Database["public"]['Enums']["piece_kind"])[],"p_project_id": string,"p_recorded_at": string,"p_work_package_id"?: string }; Returns: {
              "document_id": string,"label_date": string,"label_number": string,"label_revision": string,"phase": Database["public"]['Enums']["fragment_phase"],"piece_kind": Database["public"]['Enums']["piece_kind"]
            }[]
                           },
"attach_review_return":
{ Args: { "p_document_code": string,"p_document_id": string,"p_returned_on"?: string,"p_review_code"?: string,"p_reviewer_id"?: string,"p_revision": string }; Returns: string
                           },
"audit_population":
{ Args: { "p_period_end": string,"p_period_start": string,"p_project_id": string }; Returns: {
              "result_id": string,"result_kind": Database["public"]['Enums']["result_kind"],"stratum": Database["public"]['Enums']["audit_stratum"],"subject_key": string,"subject_kind": Database["public"]['Enums']["subject_kind"],"subject_version": number
            }[]
                           },
"audit_result_trade":
{ Args: { "p_id": string,"p_kind": Database["public"]['Enums']["result_kind"] }; Returns: Database["public"]['Enums']["trade"]
                           },
"audits_tender":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"baseline_entry_digest":
{ Args: { "p": Omit<Database["public"]['Tables']["baseline_entry"]['Row'], Database["public"]['Tables']["baseline_entry"]['ComputedFields']> }; Returns: string
                           },
"baseline_in_force":
{ Args: { "p_effective_on"?: string,"p_project_id": string,"p_recorded_at"?: string }; Returns: {
              "document_id": string,"effective_on": string,"entry_id": string,"piece_kind": Database["public"]['Enums']["piece_kind"]
            }[]
                           },
"baseline_rows":
{ Args: { "p_effective_on": string,"p_project_id": string,"p_recorded_at": string }; Returns: {
              "document_id": string,"effective_on": string,"entry_id": string,"imported_at": string,"piece_kind": Database["public"]['Enums']["piece_kind"]
            }[]
                           },
"begin_bug_report_send":
{ Args: { "p_action": string,"p_app_version": string,"p_bug_report_id": string,"p_comment": string,"p_locale": string,"p_screen": string }; Returns: number
                           },
"begin_classification_report_send":
{ Args: { "p_body": Json }; Returns: number
                           },
"bind_note_item_input":
{ Args: { "p_check_id": string,"p_input_name": string,"p_item_id": string }; Returns: string
                           },
"blocking_results":
{ Args: { "p_revision_id": string }; Returns: string[]
                           },
"bug_report_text_ok":
{ Args: { "p": string }; Returns: boolean
                           },
"calibrate_scopes":
{ Args: { "p_k": number,"p_m": number,"p_obs": (Database["public"]['CompositeTypes']["duration_observation"])[] }; Returns: {
              "duration": Database["public"]['Enums']["project_duration"],"excluded": number,"kind": Database["public"]['Enums']["register_kind"],"n": number,"open_counted": number,"total": number,"value": number,"wide": boolean,"work_package_id": string
            }[]
                           },
"can_read_document":
{ Args: { "p_document_id": string }; Returns: boolean
                           },
"can_read_entry":
{ Args: { "p_entry_id": string }; Returns: boolean
                           },
"can_read_intake":
{ Args: { "p_project_id": string,"p_work_package_ids": (string)[] }; Returns: boolean
                           },
"can_read_note":
{ Args: { "p_document_id": string }; Returns: boolean
                           },
"can_read_object":
{ Args: { "p_name": string }; Returns: boolean
                           },
"can_reissue_link":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: boolean
                           },
"cancel_baseline_review":
{ Args: { "p_review_id": string }; Returns: undefined
                           },
"carry_note_items":
{ Args: { "p_document_id": string,"p_items": Json }; Returns: number
                           },
"change_impact":
{ Args: { "p_requirement_id": string }; Returns: {
              "detail": string,"id": string,"kind": string,"label": string
            }[]
                           },
"change_order_in_force":
{ Args: { "p_document_id": string,"p_effective_on": string,"p_recorded_at": string }; Returns: boolean
                           },
"change_order_retroactive":
{ Args: { "p_document_id": string }; Returns: {
              "id": string,"kind": string,"recorded_at": string
            }[]
                           },
"change_order_status_at":
{ Args: { "p_document_id": string,"p_recorded_at": string }; Returns: {
              "author_id": string,
"document_id": string,
"effective_on": string | null,
"id": string,
"project_id": string,
"reason": string,
"recorded_at": string,
"seq": number,
"status": Database["public"]['Enums']["change_order_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "change_order_status_entry"
        isOneToOne: true
        isSetofReturn: false
      } },
"check_approval_hold":
{ Args: { "p_check_id": string }; Returns: string
                           },
"check_design_office_addition":
{ Args: { "p_code": string,"p_index"?: string,"p_kind": Database["public"]['Enums']["register_kind"],"p_project_id": string,"p_title": string,"p_work_package_id": string }; Returns: string
                           },
"check_fire_safety":
{ Args: { "p_deliverable_id": string,"p_requirement_id": string,"p_version_id"?: string }; Returns: string
                           },
"check_is_smoke":
{ Args: { "p_deliverable_id": string,"p_requirement_id": string }; Returns: boolean
                           },
"check_revision":
{ Args: { "p_action": string,"p_content_digest": string,"p_reason": string,"p_revision_id": string }; Returns: undefined
                           },
"check_snapshot":
{ Args: { "p_check_id": string }; Returns: Json
                           },
"checks_as_of":
{ Args: { "p_as_of"?: string,"p_project_id": string }; Returns: {
              "assurance": Database["public"]['Enums']["assurance_level"],"check_id": string,"deliverable_id": string,"indicative": boolean,"object_label": string,"requirement_version_id": string,"result_at": string,"result_id": string,"revalidation_reason": string,"rule": Database["public"]['Enums']["check_rule"],"rule_version": number,"state": string,"unit": string,"value_decimal": string,"value_den": string,"value_num": string
            }[]
                           },
"cites_reference":
{ Args: { "p_reference": string,"p_text": string }; Returns: boolean
                           },
"claim_arrival_analysis":
{ Args: { "p_document_id"?: string,"p_model"?: boolean,"p_seconds"?: number }; Returns: {
              "analysis_id": string,"document_id": string,"entry_id": string,"kind": string,"project_id": string,"token": string
            }[]
                           },
"claim_reverse_question_call":
{ Args: { "p_document_id": string,"p_max": number,"p_model": string,"p_prompt_version": number }; Returns: {
              "call_id": string,"fragment_id": string,"text": string
            }[]
                           },
"claim_review_lease":
{ Args: { "p_review_id": string,"p_seconds": number }; Returns: string
                           },
"claim_setup_link":
{ Args: { "p_token": string,"p_user_id": string }; Returns: boolean
                           },
"claim_tender_item_call":
{ Args: { "p_model": string,"p_prompt_version": string,"p_run_id": string }; Returns: {
              "call_id": string,"fragment_id": string,"reason": Database["public"]['Enums']["tender_run_end_reason"],"state": string
            }[]
                           },
"claim_tender_quote_call":
{ Args: { "p_model": string,"p_piece_id": string,"p_prompt_version": string }; Returns: string
                           },
"claim_totp_code":
{ Args: { "p_code": string,"p_factor_id": string }; Returns: boolean
                           },
"classification_examples":
{ Args: { "p_name": string,"p_text": string }; Returns: {
              "file_name": string,"first_lines": string,"kind": Database["public"]['Enums']["piece_kind"]
            }[]
                           },
"classification_pattern_proposals":
{ Args: Record<PropertyKey, never>; Returns: {
              "agreeing": number,"corrections": number,"disagreeing": number,"kind": Database["public"]['Enums']["piece_kind"],"position": number,"token": string
            }[]
                           },
"classification_patterns":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,"id": string,"in_force": boolean,"kind": Database["public"]['Enums']["piece_kind"],"operator_name": string,"position": number,"token": string
            }[]
                           },
"classification_reports_sent":
{ Args: Record<PropertyKey, never>; Returns: {
              "body": Json,"id": number,"receipt": string,"sent_at": string,"state": string
            }[]
                           },
"clean_label":
{ Args: { "p": string,"p_max": number }; Returns: boolean
                           },
"clear_entry_flag":
{ Args: { "p_flag_id": string,"p_note"?: string,"p_outcome": Database["public"]['Enums']["entry_flag_outcome"] }; Returns: string
                           },
"clear_equipment_flag":
{ Args: { "p_flag_id": string,"p_note"?: string,"p_outcome": Database["public"]['Enums']["equipment_flag_outcome"] }; Returns: string
                           },
"close_question":
{ Args: { "p_question_id": string }; Returns: string
                           },
"close_upload_file":
{ Args: { "p_batch_id": string,"p_ordinal": number,"p_received_sha256": string }; Returns: Database["public"]['Enums']["upload_refusal"]
                           },
"code_key":
{ Args: { "p_code": string }; Returns: string
                           },
"confirm_remark_due":
{ Args: { "p_comment_id": string }; Returns: string
                           },
"content_digest":
{ Args: { "p_content": Json }; Returns: string
                           },
"content_for_digest":
{ Args: { "p_content": Json }; Returns: Json
                           },
"copy_project_settings":
{ Args: { "p_settings": (Database["public"]['Enums']["project_setting"])[],"p_source": string,"p_target": string }; Returns: Json
                           },
"correct_piece_kind":
{ Args: { "p_confirm_external"?: boolean,"p_confirmed_parties"?: (string)[],"p_document_id": string,"p_kind": Database["public"]['Enums']["piece_kind"],"p_kind_label": string,"p_reason": string }; Returns: string
                           },
"correct_work_package_trade":
{ Args: { "p_confirm_readers"?: boolean,"p_reason": string,"p_trade": Database["public"]['Enums']["trade"],"p_work_package_id": string }; Returns: string
                           },
"correctable_kind":
{ Args: { "p_kind": Database["public"]['Enums']["piece_kind"] }; Returns: boolean
                           },
"create_api_token":
{ Args: { "p_days": number,"p_name": string,"p_project_ids": (string)[],"p_scopes": (Database["public"]['Enums']["api_scope"])[] }; Returns: {
              "expires_at": string,"id": string,"prefix": string,"token": string
            }[]
                           },
"create_check":
{ Args: { "p_deliverable_id": string,"p_object_label": string,"p_requirement_id": string,"p_rule": Database["public"]['Enums']["check_rule"] }; Returns: string
                           },
"create_check_from_finding":
{ Args: { "p_deliverable_id": string,"p_finding_id": string }; Returns: string
                           },
"create_checklist_item":
{ Args: { "p_entry_kind"?: Database["public"]['Enums']["register_kind"],"p_text": string,"p_theme_id": string,"p_trade"?: Database["public"]['Enums']["trade"] }; Returns: string
                           },
"create_deliverable":
{ Args: { "p_project_id": string,"p_title": string,"p_work_package_id"?: string }; Returns: string
                           },
"create_entry_link":
{ Args: { "p_from_entry_id": string,"p_kind": Database["public"]['Enums']["entry_link_kind"],"p_origin"?: Database["public"]['Enums']["entry_link_origin"],"p_to_entry_id": string }; Returns: string
                           },
"create_interface_item":
{ Args: { "p_citations": Json,"p_location"?: string,"p_project_id": string,"p_provides_a"?: string,"p_provides_b"?: string,"p_side_a": string,"p_side_b": string,"p_subject": string }; Returns: string
                           },
"create_invitation":
{ Args: { "p_confirmed_ids"?: (string)[],"p_email": string,"p_locale"?: string,"p_party_id": string,"p_role"?: Database["public"]['Enums']["project_role"],"p_work_package_ids"?: (string)[] }; Returns: string
                           },
"create_note_check":
{ Args: { "p_input_name"?: string,"p_item_id": string,"p_object_label": string,"p_requirement_id": string,"p_rule": Database["public"]['Enums']["check_rule"] }; Returns: string
                           },
"create_party":
{ Args: { "p_name": string,"p_project_id": string }; Returns: string
                           },
"create_precedence_group":
{ Args: { "p_project_id": string,"p_requirement_ids": (string)[],"p_subject": string }; Returns: string
                           },
"create_sampled_audit":
{ Args: { "p_period_end"?: string,"p_period_start"?: string,"p_project_id": string,"p_seed"?: number,"p_sizes"?: Json }; Returns: string
                           },
"create_site_decision":
{ Args: { "p_citations": Json,"p_document_id": string,"p_kind": Database["public"]['Enums']["site_decision_kind"],"p_text": string,"p_work_package_id"?: string }; Returns: string
                           },
"create_tender_sampled_audit":
{ Args: { "p_project_id": string }; Returns: string
                           },
"create_work_package":
{ Args: { "p_code": string,"p_name": string,"p_project_id": string,"p_trade": Database["public"]['Enums']["trade"] }; Returns: string
                           },
"current_mail_settings":
{ Args: Record<PropertyKey, never>; Returns: {
              "from_address": string,"from_name": string,"host": string,"password_ciphertext": string,"port": number,"security": Database["public"]['Enums']["mail_security"],"username": string
            }[]
                           },
"current_model_provider":
{ Args: Record<PropertyKey, never>; Returns: {
              "base_url": string,"default_model": string,"key_ciphertext": string,"monthly_call_cap": number,"task_models": Json
            }[]
                           },
"dashboard_counts":
{ Args: { "p_project_id": string }; Returns: {
              "count": number,"key": string,"metric": string
            }[]
                           },
"dashboard_items":
{ Args: { "p_project_id": string }; Returns: Database["public"]['CompositeTypes']["dashboard_item"][]
                          SetofOptions: {
        from: "*"
        to: "dashboard_item"
        isOneToOne: false
        isSetofReturn: true
      } },
"datasheet_flag_of":
{ Args: { "p_unit": string,"p_value": string,"p_version_id": string }; Returns: Database["public"]['Enums']["datasheet_flag"]
                           },
"datasheet_unit":
{ Args: { "p_unit": string }; Returns: Record<string, unknown>
                           },
"datasheet_value_written":
{ Args: { "p_passage": string,"p_unit": string,"p_value": string }; Returns: boolean
                           },
"decide_added_entry":
{ Args: { "p_decision": string,"p_entry_id": string,"p_reason": string }; Returns: string
                           },
"decide_approval_form_line":
{ Args: { "p_article": string,"p_difference": string,"p_proposed": string,"p_required": string,"p_row_id": string,"p_status": Database["public"]['Enums']["approval_line_status"] }; Returns: string
                           },
"decide_check_input":
{ Args: { "p_revises_id": string,"p_status": Database["public"]['Enums']["requirement_status"] }; Returns: string
                           },
"decide_class_requirement":
{ Args: { "p_fragment_id"?: string,"p_passage": string,"p_required": (string)[],"p_revises_id": string,"p_scales": Json,"p_text": string }; Returns: string
                           },
"decide_hours_clause":
{ Args: { "p_decision": Database["public"]['Enums']["clause_decision"],"p_order_id": string }; Returns: string
                           },
"decide_index_remark_link":
{ Args: { "p_decision": Database["public"]['Enums']["link_decision"],"p_evidence"?: Json,"p_from_remark_id": string,"p_score"?: number,"p_to_remark_id": string }; Returns: string
                           },
"decide_interface_item":
{ Args: { "p_citations": Json,"p_location"?: string,"p_provides_a"?: string,"p_provides_b"?: string,"p_review": Database["public"]['Enums']["interface_review"],"p_revises_id": string,"p_side_a": string,"p_side_b": string,"p_subject": string }; Returns: string
                           },
"decide_not_applicable":
{ Args: { "p_check_id": string,"p_reason": string }; Returns: string
                           },
"decide_note_item":
{ Args: { "p_passage"?: string,"p_quantity"?: string,"p_revises_id": string,"p_status": Database["public"]['Enums']["requirement_status"],"p_unit"?: string,"p_value"?: string }; Returns: string
                           },
"decide_pairing":
{ Args: { "p_candidate_id": string,"p_decision": string }; Returns: string
                           },
"decide_remark_impact":
{ Args: { "p_comment_id": string,"p_kept": boolean,"p_link_id": string }; Returns: string
                           },
"decide_remark_novelty":
{ Args: { "p_comment_id": string,"p_decision": Database["public"]['Enums']["novelty_decision"],"p_evidence": Json }; Returns: string
                           },
"decide_requirement":
{ Args: { "p_comparator"?: Database["public"]['Enums']["comparator"],"p_fragment_id"?: string,"p_passage": string,"p_quantity_kind"?: Database["public"]['Enums']["quantity_kind"],"p_revises_id": string,"p_status": Database["public"]['Enums']["requirement_status"],"p_text": string,"p_threshold"?: string,"p_tolerance"?: string,"p_unit"?: string }; Returns: string
                           },
"decide_site_decision":
{ Args: { "p_citations": Json,"p_kind": Database["public"]['Enums']["site_decision_kind"],"p_review": Database["public"]['Enums']["site_decision_review"],"p_revises_id": string,"p_text": string,"p_work_package_id"?: string }; Returns: string
                           },
"decide_tender_item":
{ Args: { "p_article"?: string,"p_equipment_tag"?: string,"p_item_id": string,"p_kind"?: Database["public"]['Enums']["tender_item_kind"],"p_status": Database["public"]['Enums']["tender_item_status"],"p_text"?: string,"p_work_package_ids": (string)[] }; Returns: string
                           },
"decide_validation":
{ Args: { "p_basis"?: string,"p_key": string,"p_kind": Database["public"]['Enums']["subject_kind"],"p_scope"?: string,"p_status": Database["public"]['Enums']["validation_status"],"p_version": number }; Returns: string
                           },
"decisions_as_of":
{ Args: { "p_as_of"?: string,"p_project_id": string }; Returns: {
              "action": string,"author_id": string,"content_digest": string,"decided_at": string,"deliverable_id": string,"label": string,"revision_id": string,"stage": Database["public"]['Enums']["workflow_stage"]
            }[]
                           },
"default_external_kind":
{ Args: { "p_kind": Database["public"]['Enums']["piece_kind"],"p_type": Database["public"]['Enums']["document_type"] }; Returns: boolean
                           },
"deliverable_content":
{ Args: { "p_deliverable_id": string }; Returns: Json
                           },
"deliverable_digest":
{ Args: { "p_deliverable_id": string }; Returns: string
                           },
"deployment_admin_of":
{ Args: { "p_user": string }; Returns: boolean
                           },
"deposit_index_file":
{ Args: { "p_byte_size": number,"p_declared_hours"?: number,"p_entry_id": string,"p_file_name": string,"p_index": string,"p_sha256": string }; Returns: string
                           },
"deposit_uploaded_file":
{ Args: { "p_batch_id": string,"p_ordinal": number }; Returns: string
                           },
"deposits_waiting":
{ Args: { "p_batch_id"?: string,"p_ordinal"?: number,"p_project_id": string }; Returns: {
              "batch_id": string,"byte_size": number,"declared_hours": number,"entry_id": string,"expires_at": string,"index_label": string,"ordinal": number,"path": string,"sent_at": string,"sha256": string,"token_name": string
            }[]
                           },
"design_office_additions":
{ Args: { "p_project_id": string }; Returns: {
              "added_at": string,"code": string,"decided_at": string,"decision": string,"entry_id": string,"kind": Database["public"]['Enums']["register_kind"],"reason": string,"title": string,"work_package_id": string
            }[]
                           },
"design_office_additions_used":
{ Args: { "p_party_id": string,"p_project_id": string }; Returns: number
                           },
"design_office_findings":
{ Args: { "p_project_id": string }; Returns: {
              "analysis_id": string,"at": string,"counts": Json,"differences": Json,"entry_id": string,"findings": Json,"index_label": string,"items": Json,"kind": string,"occurrences": number,"state": string
            }[]
                           },
"design_office_readings":
{ Args: { "p_project_id": string }; Returns: {
              "deposit_seq": number,"entry_id": string,"file_id": string,"form_check": Json,"index_label": string,"not_read_count": number,"outcome": string,"read_at": string,"reason": string
            }[]
                           },
"design_office_work":
{ Args: { "p_project_id": string }; Returns: {
              "due": boolean,"entry_id": string,"holder": string,"index_label": string
            }[]
                           },
"detection_zones_valid":
{ Args: { "p_zones": (string)[] }; Returns: boolean
                           },
"displayed_check_state":
{ Args: { "p_rule": Database["public"]['Enums']["check_rule"],"p_rule_version": number,"p_state": string }; Returns: string
                           },
"displayed_result_state":
{ Args: { "p_check_id": string,"p_rule": Database["public"]['Enums']["check_rule"],"p_rule_version": number,"p_state": string,"p_version_id": string }; Returns: string
                           },
"document_in_trade":
{ Args: { "p_document_id": string,"p_trade": Database["public"]['Enums']["trade"] }; Returns: boolean
                           },
"document_remark_routes":
{ Args: { "p_document_id": string }; Returns: {
              "about": boolean,"comment_id": string,"return_id": string
            }[]
                           },
"domain_limited":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: boolean
                           },
"duration_observation_rows":
{ Args: { "p_project_id": string,"p_today": string }; Returns: Database["public"]['CompositeTypes']["duration_observation"][]
                          SetofOptions: {
        from: "*"
        to: "duration_observation"
        isOneToOne: false
        isSetofReturn: true
      } },
"duration_observations":
{ Args: { "p_all_packages"?: boolean,"p_duration": Database["public"]['Enums']["project_duration"],"p_kind": Database["public"]['Enums']["register_kind"],"p_project_id": string,"p_today"?: string,"p_work_package_id"?: string }; Returns: {
              "code": string,"completed": boolean,"end_on": string,"entry_id": string,"excluded": boolean,"start_on": string,"value": number
            }[]
                           },
"duration_resolution":
{ Args: { "p_every_package": boolean,"p_project_id": string,"p_today": string }; Returns: {
              "calibrated_level": string,"calibrated_value": number,"components": Json,"duration": Database["public"]['Enums']["project_duration"],"entered_at": string,"entered_by": string,"entered_days": number,"entered_fragment_id": string,"entered_passage": string,"entered_source": string,"excluded": number,"kind": Database["public"]['Enums']["register_kind"],"kind_n": number,"kind_total": number,"level": string,"minimum_m": number,"n": number,"open_counted": number,"override_at": string,"override_by": string,"override_id": string,"override_reason": string,"total": number,"value": number,"window_k": number,"work_package_id": string
            }[]
                           },
"edition_on_date":
{ Args: { "p_on": string,"p_project_id": string,"p_reference_code": string }; Returns: string
                           },
"edition_proposal":
{ Args: { "p_project_id": string }; Returns: {
              "basis": string,"basis_document_id": string,"basis_on": string,"piece_kind": Database["public"]['Enums']["piece_kind"],"proposed_document_id": string,"recorded_document_id": string,"recorded_id": string,"recorded_stale": boolean,"reference_code": string
            }[]
                           },
"emergency_illuminance_takes":
{ Args: { "p_requirement_id": string,"p_version_id": string }; Returns: boolean
                           },
"end_bug_report_send":
{ Args: { "p_receipt"?: string,"p_sent_id": number,"p_state": string }; Returns: undefined
                           },
"end_classification_report_send":
{ Args: { "p_receipt"?: string,"p_sent_id": number,"p_state": string }; Returns: undefined
                           },
"end_tender_item_run":
{ Args: { "p_reason": Database["public"]['Enums']["tender_run_end_reason"],"p_run_id": string }; Returns: undefined
                           },
"engine_rule":
{ Args: { "p_rule": Database["public"]['Enums']["check_rule"] }; Returns: string
                           },
"enter_check_input":
{ Args: { "p_check_id": string,"p_document_id"?: string,"p_fragment_id"?: string,"p_name": string,"p_note"?: string,"p_page"?: number,"p_passage"?: string,"p_rect"?: Json,"p_source": Database["public"]['Enums']["value_source"],"p_unit": string,"p_value": string }; Returns: string
                           },
"enter_check_label":
{ Args: { "p_check_id": string,"p_fragment_id"?: string,"p_label": string,"p_name": string,"p_note"?: string,"p_passage"?: string,"p_source": Database["public"]['Enums']["value_source"] }; Returns: string
                           },
"entry_check_states":
{ Args: { "p_entry_id": string }; Returns: {
              "blocking": number,"checks": number,"index_label": string,"state": string
            }[]
                           },
"entry_checklist":
{ Args: { "p_entry_id": string }; Returns: {
              "item_id": string,"mark": Database["public"]['Enums']["checklist_mark"],"marked_at": string,"marked_by": string,"note": string,"text": string,"theme_id": string
            }[]
                           },
"entry_checklist_items":
{ Args: { "p_entry_id": string }; Returns: {
              "decided_at": string,
"decided_by": string,
"entry_kind": Database["public"]['Enums']["register_kind"] | null,
"id": string,
"text": string,
"theme_id": string,
"trade": Database["public"]['Enums']["trade"] | null
            }[]
                          SetofOptions: {
        from: "*"
        to: "checklist_item"
        isOneToOne: false
        isSetofReturn: true
      } },
"entry_has_submission":
{ Args: { "p_entry_id": string }; Returns: boolean
                           },
"entry_party":
{ Args: { "p_entry_id": string }; Returns: string
                           },
"entry_refused":
{ Args: { "p_entry_id": string }; Returns: boolean
                           },
"extend_baseline_review":
{ Args: { "p_calls": number,"p_review_id": string }; Returns: undefined
                           },
"external_pieces_in_force":
{ Args: { "p_project_id": string }; Returns: {
              "document_id": string,"imported_at": string,"piece_kind": Database["public"]['Enums']["piece_kind"]
            }[]
                           },
"external_projects":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"external_remarks":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"external_return_entries":
{ Args: Record<PropertyKey, never>; Returns: {
              "code": string,"document_id": string,"packages": (string)[],"return_id": string
            }[]
                           },
"external_returns":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"feedback_export":
{ Args: { "p_project_id": string,"p_reviewed_comments"?: boolean }; Returns: Json
                           },
"file_returns_code":
{ Args: { "p_code": string,"p_document_id": string }; Returns: boolean
                           },
"file_reviewer":
{ Args: { "p_document_id": string }; Returns: string
                           },
"finding_pass":
{ Args: { "p_kind": Database["public"]['Enums']["review_finding_kind"] }; Returns: Database["public"]['Enums']["review_pass"]
                           },
"finish_arrival_analysis":
{ Args: { "p_analysis_id": string,"p_counts"?: Json,"p_error_code"?: string,"p_findings"?: Json,"p_outcome": string,"p_token": string }; Returns: undefined
                           },
"fire_safety_alias":
{ Args: { "p_rule": Database["public"]['Enums']["check_rule"] }; Returns: Database["public"]['Enums']["check_rule"]
                           },
"fire_safety_reason":
{ Args: { "p_requirement_id": string,"p_version_id"?: string }; Returns: string
                           },
"fire_safety_requirements":
{ Args: { "p_project_id": string }; Returns: {
              "marked": boolean,"marked_at": string,"reason": string,"requirement_id": string
            }[]
                           },
"fire_safety_rule_for":
{ Args: { "p_deliverable_id": string,"p_requirement_id": string,"p_rule": Database["public"]['Enums']["check_rule"],"p_version_id": string }; Returns: Database["public"]['Enums']["check_rule"]
                           },
"flag_equipment":
{ Args: { "p_author_id": string,"p_cause": Database["public"]['Enums']["equipment_flag_cause"],"p_comment_id": string,"p_entry_id": string,"p_event_id": string,"p_index_label": string,"p_index_remark_id": string,"p_text": string }; Returns: undefined
                           },
"fold_label":
{ Args: { "p_label": string }; Returns: string
                           },
"fold_text":
{ Args: { "p_text": string }; Returns: string
                           },
"follows_remark":
{ Args: { "p_comment_id": string }; Returns: boolean
                           },
"follows_theme":
{ Args: { "p_theme_id": string }; Returns: boolean
                           },
"fragment_held":
{ Args: { "p_fragment_id": string }; Returns: boolean
                           },
"fragment_text_spaced":
{ Args: { "p_text": string }; Returns: string
                           },
"freeze_exported_due":
{ Args: { "p_comment_ids": (string)[],"p_project_id": string }; Returns: number
                           },
"full_projects":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"general_rule":
{ Args: { "p_rule": Database["public"]['Enums']["check_rule"] }; Returns: Database["public"]['Enums']["check_rule"]
                           },
"grant_derogation":
{ Args: { "p_check_id": string,"p_reason": string,"p_revision_id": string }; Returns: string
                           },
"grant_role":
{ Args: { "p_email": string,"p_project_id": string,"p_role": Database["public"]['Enums']["project_role"] }; Returns: string
                           },
"grant_tender_reader":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: string
                           },
"has_role":
{ Args: { "p_project_id": string,"p_roles": (Database["public"]['Enums']["project_role"])[] }; Returns: boolean
                           },
"holds_hidden_row":
{ Args: { "p_document_id": string }; Returns: boolean
                           },
"hours_clause_accepted":
{ Args: { "p_entry_id": string }; Returns: boolean
                           },
"import_change_order":
{ Args: { "p_file_name": string,"p_fragments": Json,"p_language"?: Database["public"]['Enums']["document_language"],"p_number": string,"p_project_id": string,"p_sha256": string,"p_storage_path": string,"p_work_package_ids"?: (string)[] }; Returns: string
                           },
"import_comments":
{ Args: { "p_comments": Json,"p_file_name": string,"p_project_id": string,"p_sha256": string,"p_skipped_entries": Json,"p_source_entry_count": number,"p_storage_path": string,"p_type": Database["public"]['Enums']["document_type"] }; Returns: string
                           },
"import_execution_document":
{ Args: { "p_entry_id": string,"p_file_name": string,"p_fragments": Json,"p_index": string,"p_language"?: Database["public"]['Enums']["document_language"],"p_project_id": string,"p_sha256": string,"p_skipped_entries"?: Json,"p_source_entry_count"?: number,"p_storage_path": string }; Returns: string
                           },
"import_reference_text":
{ Args: { "p_clauses": (string)[],"p_edition_on"?: string,"p_file_name": string,"p_fragments": Json,"p_in_force_on"?: string,"p_language"?: Database["public"]['Enums']["document_language"],"p_piece_kind": Database["public"]['Enums']["piece_kind"],"p_project_id": string,"p_reference_code": string,"p_reference_title"?: string,"p_sha256": string,"p_storage_path": string,"p_withdrawn_on"?: string }; Returns: string
                           },
"import_register_list":
{ Args: { "p_need"?: Database["public"]['Enums']["needed_by_need"],"p_project_id": string,"p_rows": Json }; Returns: Json
                           },
"import_reply_sheet":
{ Args: { "p_file_name": string,"p_replies": Json,"p_review_return_id": string,"p_sha256": string,"p_skipped_entries": Json,"p_source_entry_count": number,"p_storage_path": string }; Returns: string
                           },
"import_review_return":
{ Args: { "p_comments": Json,"p_document_code": string,"p_file_name": string,"p_project_id": string,"p_returned_on"?: string,"p_review_code"?: string,"p_reviewer_id"?: string,"p_revision": string,"p_sha256": string,"p_skipped_entries": Json,"p_source_entry_count": number,"p_storage_path": string,"p_type"?: Database["public"]['Enums']["document_type"] }; Returns: string
                           },
"import_site_minutes":
{ Args: { "p_file_name": string,"p_fragments": Json,"p_language"?: Database["public"]['Enums']["document_language"],"p_meeting_number": string,"p_meeting_on"?: string,"p_project_id": string,"p_sha256": string,"p_storage_path": string,"p_work_package_ids"?: (string)[] }; Returns: string
                           },
"import_specification":
{ Args: { "p_effective_on"?: string,"p_file_name": string,"p_fragments": Json,"p_language"?: Database["public"]['Enums']["document_language"],"p_piece_kind"?: Database["public"]['Enums']["piece_kind"],"p_piece_kind_label"?: string,"p_project_id": string,"p_sha256": string,"p_skipped_entries"?: Json,"p_source_entry_count"?: number,"p_storage_path": string,"p_superseded_by"?: string,"p_work_package_ids"?: (string)[] }; Returns: string
                           },
"import_tender_piece":
{ Args: { "p_dated_on"?: string,"p_file_name": string,"p_fragments": Json,"p_kind": Database["public"]['Enums']["tender_kind"],"p_kind_label"?: string,"p_language"?: Database["public"]['Enums']["document_language"],"p_page_count"?: number,"p_pages_without_text"?: (number)[],"p_piece_index"?: string,"p_piece_kind"?: Database["public"]['Enums']["piece_kind"],"p_project_id": string,"p_sha256": string,"p_skipped_entries"?: Json,"p_source_entry_count"?: number,"p_standing": Database["public"]['Enums']["tender_standing"],"p_work_package_ids"?: (string)[] }; Returns: string
                           },
"in_scope":
{ Args: { "p_project_id": string,"p_work_package_id": string }; Returns: boolean
                           },
"index_note_documents":
{ Args: { "p_entry_id": string,"p_index": string }; Returns: string[]
                           },
"insert_datasheet_comparison":
{ Args: { "p_arrival_analysis_id": string,"p_author_id": string,"p_document_id": string,"p_model": string,"p_outcome": Database["public"]['Enums']["datasheet_outcome"],"p_prompt_version": string,"p_removed": number,"p_requirement_count": number,"p_rows": Json }; Returns: string
                           },
"insert_prerequisite":
{ Args: { "p_origin": Database["public"]['Enums']["register_value_source"],"p_prerequisite": string,"p_project_id": string,"p_waiting_entry": string,"p_waiting_item": string }; Returns: Record<string, unknown>
                           },
"insert_tag_reading":
{ Args: { "p_arrival_analysis_id": string,"p_author_id": string,"p_document_id": string,"p_engine": string,"p_mode": string,"p_occurrences": Json,"p_pages": Json,"p_pattern_id": string,"p_project_id": string }; Returns: string
                           },
"installation_key":
{ Args: { "p": string }; Returns: string
                           },
"intake_agreement":
{ Args: { "p_project_id"?: string }; Returns: {
              "confirmed_kind": Database["public"]['Enums']["piece_kind"],"files": number,"model": string,"origin": Database["public"]['Enums']["intake_origin"],"outcome": string,"prompt_version": string,"proposed_kind": Database["public"]['Enums']["piece_kind"]
            }[]
                           },
"intake_expired_objects":
{ Args: { "p_older_than"?: string }; Returns: string[]
                           },
"interface_flags":
{ Args: { "p_documents"?: (string)[],"p_project_id": string }; Returns: {
              "assigned": (string)[],"citations": Json,"flag": string,"hidden": number,"item_id": string,"stale": number,"uncited_sides": (string)[]
            }[]
                           },
"invited_external":
{ Args: { "p_user_id": string }; Returns: boolean
                           },
"is_api_session":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_celsius":
{ Args: { "p_unit": string }; Returns: boolean
                           },
"is_current_register_document":
{ Args: { "p_document": string }; Returns: boolean
                           },
"is_deployment_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_emergency_lighting_version":
{ Args: { "p_version_id": string }; Returns: boolean
                           },
"is_external_account":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_fire_safety_package":
{ Args: { "p_work_package_id": string }; Returns: boolean
                           },
"is_fire_safety_rule":
{ Args: { "p_rule": Database["public"]['Enums']["check_rule"] }; Returns: boolean
                           },
"is_label_input":
{ Args: { "p_name": string }; Returns: boolean
                           },
"is_member":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"is_note_pending":
{ Args: { "p_state": string }; Returns: boolean
                           },
"is_reference_kind":
{ Args: { "p_kind": Database["public"]['Enums']["piece_kind"] }; Returns: boolean
                           },
"is_smoke_package":
{ Args: { "p_work_package_id": string }; Returns: boolean
                           },
"is_smoke_rule":
{ Args: { "p_rule": Database["public"]['Enums']["check_rule"] }; Returns: boolean
                           },
"is_standard_kind":
{ Args: { "p_kind": Database["public"]['Enums']["piece_kind"] }; Returns: boolean
                           },
"is_written_value":
{ Args: { "p_text": string }; Returns: boolean
                           },
"keep_reviewer":
{ Args: { "p_expected": boolean,"p_kind": Database["public"]['Enums']["reviewer_kind"],"p_label": string,"p_project_id": string,"p_reviewer_id": string,"p_withdrawn": boolean }; Returns: string
                           },
"keeps_reviewers":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"kind_exposure":
{ Args: { "p_document_id": string,"p_kind": Database["public"]['Enums']["piece_kind"] }; Returns: {
              "name": string,"party_id": string
            }[]
                           },
"latest_datasheet_comparison":
{ Args: { "p_document_id": string }; Returns: string
                           },
"limited_projects":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"link_change_order_remark":
{ Args: { "p_comment_id": string,"p_document_id": string,"p_linked"?: boolean }; Returns: string
                           },
"link_document_work_package":
{ Args: { "p_confirm_external"?: boolean,"p_confirmed_parties"?: (string)[],"p_document_id": string,"p_work_package_id": string }; Returns: undefined
                           },
"link_exposure":
{ Args: { "p_document_id": string,"p_work_package_id": string }; Returns: {
              "name": string,"party_id": string
            }[]
                           },
"link_interface_item":
{ Args: { "p_item_id": string,"p_linked"?: boolean,"p_target_id": string,"p_target_kind": string }; Returns: string
                           },
"link_pm_question_change_order":
{ Args: { "p_document_id": string,"p_linked"?: boolean,"p_question_id": string }; Returns: string
                           },
"list_entry_of":
{ Args: { "p_name": string,"p_rule": Database["public"]['Enums']["check_rule"] }; Returns: string
                           },
"lock_account_kind":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"lock_project_access":
{ Args: { "p_project_id": string }; Returns: undefined
                           },
"mail_entry_party":
{ Args: { "p_entry_id": string }; Returns: string
                           },
"mail_event_candidates":
{ Args: { "p_event_id": string }; Returns: string[]
                           },
"mail_event_write":
{ Args: { "p_actor_id": string,"p_kind": Database["public"]['Enums']["mail_event_kind"],"p_object_id": string,"p_party_id": string,"p_project_id": string,"p_table": string }; Returns: undefined
                           },
"mail_events_due":
{ Args: { "p_before": string,"p_limit": number,"p_project_id"?: string }; Returns: {
              "actor_id": string | null,
"created_at": string,
"id": string,
"kind": Database["public"]['Enums']["mail_event_kind"],
"object_id": string,
"object_table": string,
"party_id": string | null,
"project_id": string,
"seq": number
            }[]
                          SetofOptions: {
        from: "*"
        to: "mail_event"
        isOneToOne: false
        isSetofReturn: true
      } },
"mail_events_expire":
{ Args: { "p_before": string,"p_project_id"?: string }; Returns: number
                           },
"mail_kind_to_us":
{ Args: { "p_kind": Database["public"]['Enums']["mail_event_kind"] }; Returns: boolean
                           },
"mail_office_member":
{ Args: { "p_party_id": string,"p_user_id": string }; Returns: boolean
                           },
"mail_settings_status":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"mark_checklist_item":
{ Args: { "p_entry_id": string,"p_item_id": string,"p_mark": Database["public"]['Enums']["checklist_mark"],"p_note"?: string }; Returns: string
                           },
"mark_fragment_examined":
{ Args: { "p_fragment_id": string,"p_model": string,"p_outcome": string,"p_prompt_version": string }; Returns: undefined
                           },
"mark_interface_examined":
{ Args: { "p_fragment_id": string,"p_model": string,"p_outcome": string,"p_prompt_version": string }; Returns: undefined
                           },
"mark_pm_answer_contract":
{ Args: { "p_changes_contract": boolean,"p_question_id": string }; Returns: string
                           },
"mark_site_decision_examined":
{ Args: { "p_fragment_id": string,"p_model": string,"p_outcome": string,"p_prompt_version": string }; Returns: undefined
                           },
"match_piece_list_line":
{ Args: { "p_document_id": string,"p_list_id": string,"p_rank": number }; Returns: string
                           },
"may_audit":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"may_be_negative":
{ Args: { "p_unit": string }; Returns: boolean
                           },
"may_import":
{ Args: { "p_entry_id"?: string,"p_project_id": string,"p_source": string }; Returns: boolean
                           },
"may_own":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: boolean
                           },
"member_domains":
{ Args: { "p_project_id": string }; Returns: {
              "domains": (Database["public"]['Enums']["trade_domain"])[],"narrowed": boolean,"user_id": string
            }[]
                           },
"member_packages":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: (string)[]
                           },
"member_projects":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"model_call_month":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"model_settings_status":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"my_access":
{ Args: { "p_project_id": string }; Returns: {
              "party_id": string,"party_kind": Database["public"]['Enums']["party_kind"],"scope_all": boolean,"work_package_ids": (string)[]
            }[]
                           },
"my_listed_work_packages":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"my_parties":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"my_party":
{ Args: { "p_project_id": string }; Returns: string
                           },
"my_roles":
{ Args: { "p_project_id": string }; Returns: (Database["public"]['Enums']["project_role"])[]
                           },
"my_work_packages":
{ Args: { "p_project_id": string }; Returns: (string)[]
                           },
"name_file_reviewer":
{ Args: { "p_document_id": string,"p_reviewer_id": string }; Returns: string
                           },
"name_tokens":
{ Args: { "p_name": string }; Returns: (string)[]
                           },
"names_fire_safety":
{ Args: { "p_text": string }; Returns: boolean
                           },
"names_tender_readers":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"no_gap_hidden":
{ Args: { "p_rule": Database["public"]['Enums']["check_rule"],"p_rule_version": number }; Returns: boolean
                           },
"note_blocking_checks":
{ Args: { "p_entry_id": string,"p_index": string }; Returns: string[]
                           },
"note_carry_check_reason":
{ Args: { "p_check_id": string,"p_document_id": string }; Returns: string
                           },
"note_carry_checks":
{ Args: { "p_document_id": string }; Returns: {
              "check_id": string,"earlier_check_id": string,"object_label": string,"reason": string,"requirement_id": string,"rule": Database["public"]['Enums']["check_rule"]
            }[]
                           },
"note_carry_pending":
{ Args: { "p_document_id": string }; Returns: number
                           },
"note_carry_sources":
{ Args: { "p_document_id": string }; Returns: {
              "carried_item_id": string,"check_id": string,"earlier_document_id": string,"earlier_index": string,"fragment_id": string,"fragment_ordinal": number,"input_name": string,"inputs": (string)[],"item_id": string,"passage": string,"quantity": string,"row_id": string,"unit": string,"value": string,"word": Database["public"]['Enums']["note_carry_word_kind"],"word_item_id": string
            }[]
                           },
"note_coverage":
{ Args: { "p_project_id": string }; Returns: {
              "document_id": string,"examined": number,"with_number": number,"without_item": number
            }[]
                           },
"note_is_current":
{ Args: { "p_document_id": string }; Returns: boolean
                           },
"note_item_states":
{ Args: { "p_document_id": string }; Returns: {
              "check_id": string,"item_id": string,"outcome_id": string,"result_id": string,"row_id": string,"state": string
            }[]
                           },
"note_items":
{ Args: { "p_document_id": string }; Returns: {
              "anchor": Json,"assurance": Database["public"]['Enums']["assurance_level"],"carried_from_index": string,"check_id": string,"decided_by": string,"fragment_id": string,"indicative": boolean,"input_name": string,"inputs": (string)[],"item_id": string,"model": string,"object_label": string,"origin": string,"outcome": Database["public"]['Enums']["note_item_outcome_kind"],"passage": string,"quantity": string,"reason": string,"result_state": string,"row_id": string,"rule": Database["public"]['Enums']["check_rule"],"seq": number,"state": string,"status": Database["public"]['Enums']["requirement_status"],"unit": string,"value": string
            }[]
                           },
"note_list":
{ Args: { "p_project_id": string }; Returns: {
              "checked": number,"code": string,"document_id": string,"entry_id": string,"file_name": string,"imported_at": string,"index_label": string,"items": number,"not_applicable": number,"pending": number,"producer": string,"rejected": number,"reviewed": number,"title": string
            }[]
                           },
"note_passages":
{ Args: { "p_document_id": string }; Returns: {
              "examined": number,"with_number": number,"without_item": number
            }[]
                           },
"note_previous_document":
{ Args: { "p_document_id": string }; Returns: string
                           },
"note_stored_file":
{ Args: { "p_project_id": string; "p_sha256": string; "p_stored_for": string }; Returns: undefined
                           },
"note_superseded":
{ Args: { "p_document_id": string }; Returns: boolean
                           },
"open_upload_batch":
{ Args: { "p_files": Json,"p_kind": Database["public"]['Enums']["upload_kind"],"p_project_id": string,"p_target"?: Database["public"]['Enums']["upload_target"] }; Returns: {
              "batch_id": string,"resumed": boolean
            }[]
                           },
"order_input_changes":
{ Args: { "p_project_id": string }; Returns: {
              "document_id": string,"file_name": string,"order_id": string,"revised_at": string
            }[]
                           },
"other_label_groups":
{ Args: Record<PropertyKey, never>; Returns: {
              "label": string,"label_key": string,"pieces": number,"projects": number
            }[]
                           },
"other_label_key":
{ Args: { "p_label": string }; Returns: string
                           },
"owned_projects":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"owns_project":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"pairing_actor":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"pairing_source_readable":
{ Args: { "p_fragment_id": string,"p_project_id": string }; Returns: string
                           },
"paris_today":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"party_members":
{ Args: { "p_project_id": string }; Returns: {
              "email": string,"party_id": string,"revoked_at": string,"scope_all": boolean,"user_id": string,"work_package_ids": (string)[]
            }[]
                           },
"party_read_list":
{ Args: { "p_party_id": string,"p_work_package_ids"?: (string)[] }; Returns: {
              "id": string,"item": string,"kind": string,"label": string,"work_package_ids": (string)[]
            }[]
                           },
"party_reads_document":
{ Args: { "p_document_id": string,"p_party_id": string }; Returns: boolean
                           },
"passage_letters":
{ Args: { "p_text": string }; Returns: number
                           },
"pending_links":
{ Args: { "p_project_id": string }; Returns: {
              "document_id": string,"file_name": string,"requested_at": string,"work_package_id": string
            }[]
                           },
"piece_revised":
{ Args: { "p_document_id": string }; Returns: boolean
                           },
"place_equipment_tag":
{ Args: { "p_document_id": string,"p_equipment_id": string,"p_page": number,"p_x": number,"p_y": number }; Returns: string
                           },
"pm_fragment_readable":
{ Args: { "p_fragment_id": string,"p_project_id": string }; Returns: boolean
                           },
"pm_question_actor":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"pm_question_has_change_order":
{ Args: { "p_question_id": string }; Returns: boolean
                           },
"pm_question_readable":
{ Args: { "p_question_id": string }; Returns: boolean
                           },
"pm_question_status_of":
{ Args: { "p_question_id": string }; Returns: Database["public"]['Enums']["pm_question_status"]
                           },
"pm_relay_states":
{ Args: { "p_project_id": string }; Returns: {
              "answer_received_on": string,"question_id": string,"relayed_on": string
            }[]
                           },
"pm_sheet_columns_valid":
{ Args: { "p_columns": Json }; Returns: boolean
                           },
"pm_source_readable":
{ Args: { "p_comment_id": string,"p_entry_id": string,"p_finding_id": string,"p_fragment_id": string,"p_project_id": string,"p_relayed_question_id": string }; Returns: boolean
                           },
"pm_waiting_entries":
{ Args: { "p_project_id": string }; Returns: string[]
                           },
"precedence_proposal":
{ Args: { "p_group_id": string }; Returns: {
              "applicable": boolean,"applies": boolean,"citing_fragment_id": string,"document_id": string,"piece_kind": Database["public"]['Enums']["piece_kind"],"reason_code": string,"requirement_id": string,"version_id": string
            }[]
                           },
"prepare_check_run":
{ Args: { "p_check_id": string }; Returns: Json
                           },
"project_archive_files":
{ Args: { "p_project_id": string }; Returns: {
              "bytes": number,"name": string,"package": string,"sha256": string,"source": string
            }[]
                           },
"project_archive_part":
{ Args: { "p_archive_id": string,"p_part": number }; Returns: Json
                           },
"project_archive_results":
{ Args: { "p_archive_id": string }; Returns: {
              "actor_id": string,"assurance": Database["public"]['Enums']["assurance_level"],"certificate": Json,"check_id": string,"computed_indicative": boolean,"created_at": string,"displayed_computed_state": string,"displayed_state": string,"engine_output": Json,"id": string,"indicative": boolean,"input_ids": (string)[],"is_current": boolean,"project_id": string,"proof": Json,"reason": string,"requirement_version_id": string,"rule": Database["public"]['Enums']["check_rule"],"rule_version": number,"seq": number,"snapshot": Json,"snapshot_digest": string,"unit": string,"validation_status": Database["public"]['Enums']["validation_status"],"value_decimal": string,"value_den": string,"value_num": string
            }[]
                           },
"project_archive_revision_checks":
{ Args: { "p_archive_id": string }; Returns: {
              "acknowledged": boolean,"assurance": Database["public"]['Enums']["assurance_level"],"check_id": string,"computed_assurance": Database["public"]['Enums']["assurance_level"],"computed_indicative": boolean,"computed_state": string,"indicative": boolean,"object": string,"ordinal": number,"result_id": string,"revision_id": string,"state": string,"unstated": boolean
            }[]
                           },
"project_archive_shown":
{ Args: { "p_result_id": string }; Returns: {
              "assurance": Database["public"]['Enums']["assurance_level"],"certificate": Json,"computed_assurance": Database["public"]['Enums']["assurance_level"],"computed_indicative": boolean,"displayed_computed_state": string,"displayed_state": string,"engine_output": Json,"proof": Json,"reason": string,"snapshot": Json,"unit": string,"value_decimal": string,"value_den": string,"value_num": string
            }[]
                           },
"project_archive_standard_objects":
{ Args: { "p_project_id": string }; Returns: string[]
                           },
"project_invitations":
{ Args: { "p_project_id": string }; Returns: {
              "email": string,"expires_at": string,"id": string,"party_id": string,"role": Database["public"]['Enums']["project_role"],"work_package_ids": (string)[]
            }[]
                           },
"project_members":
{ Args: { "p_project_id": string }; Returns: {
              "email": string,"granted_at": string,"role": Database["public"]['Enums']["project_role"],"user_id": string
            }[]
                           },
"project_memory":
{ Args: { "p_exchange_ids": (string)[],"p_per_kind"?: number }; Returns: {
              "context": string,"coverage": number,"decided_at": string,"decided_by": string,"document_id": string,"exchange_id": string,"item_id": string,"kind": string,"matched": number,"meeting_on": string,"status": string,"text": string,"total": number
            }[]
                           },
"project_owner_changes":
{ Args: { "p_project_id": string }; Returns: {
              "author_email": string,"by_deployment_admin": boolean,"created_at": string,"from_email": string,"id": string,"reason": string,"to_email": string
            }[]
                           },
"prompt_number":
{ Args: { "p_prompt_version": string }; Returns: number
                           },
"propose_clause_requirement":
{ Args: { "p_clause_id": string,"p_comparator"?: Database["public"]['Enums']["comparator"],"p_quantity_kind"?: Database["public"]['Enums']["quantity_kind"],"p_text": string,"p_threshold"?: string,"p_unit"?: string }; Returns: string
                           },
"propose_interface_item":
{ Args: { "p_assigns"?: string,"p_fragment_id": string,"p_location"?: string,"p_model": string,"p_passage": string,"p_prompt_version": string,"p_provides_a"?: string,"p_provides_b"?: string,"p_side_a": string,"p_side_b": string,"p_subject": string }; Returns: string
                           },
"propose_note_item":
{ Args: { "p_anchor"?: Json,"p_document_id": string,"p_fragment_id": string,"p_inputs": (string)[],"p_model"?: string,"p_origin"?: string,"p_passage": string,"p_prompt_version"?: string,"p_quantity": string,"p_unit": string,"p_value": string }; Returns: string
                           },
"propose_requirement":
{ Args: { "p_comparator"?: Database["public"]['Enums']["comparator"],"p_fragment_id": string,"p_model"?: string,"p_origin": Database["public"]['Enums']["assessment_origin"],"p_passage": string,"p_prompt_version"?: string,"p_quantity_kind"?: Database["public"]['Enums']["quantity_kind"],"p_text": string,"p_threshold"?: string,"p_unit"?: string }; Returns: string
                           },
"propose_site_decision":
{ Args: { "p_fragment_id": string,"p_kind": Database["public"]['Enums']["site_decision_kind"],"p_model": string,"p_passage": string,"p_prompt_version": string,"p_text": string,"p_work_package_id"?: string }; Returns: string
                           },
"pure_number_input_pattern":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"question_side_in_scope":
{ Args: { "p_question_id": string }; Returns: Database["public"]['Enums']["question_side"]
                           },
"question_side_on":
{ Args: { "p_party_id": string }; Returns: Database["public"]['Enums']["question_side"]
                           },
"raise_pm_question":
{ Args: { "p_body": string,"p_comment_id"?: string,"p_due_on": string,"p_entry_id"?: string,"p_finding_id"?: string,"p_fragment_id"?: string,"p_passage"?: string,"p_project_id": string,"p_relayed_question_id"?: string,"p_work_package_ids": (string)[] }; Returns: string
                           },
"re_raised_remarks":
{ Args: { "p_project_id": string }; Returns: {
              "comment_id": string,"entry_id": string,"party_id": string,"raised_as_id": string,"sent_at": string
            }[]
                           },
"read_deposit_on_arrival":
{ Args: { "p_file_id": string,"p_form_check"?: Json,"p_fragments"?: Json,"p_language"?: Database["public"]['Enums']["document_language"],"p_outcome": string,"p_reason"?: string,"p_skipped_entries"?: Json,"p_source_entry_count"?: number }; Returns: string
                           },
"readable_documents":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"readable_entries":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"readable_interface_items":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"readable_replies":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"readable_site_decisions":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"reads_check":
{ Args: { "p_check_id": string }; Returns: boolean
                           },
"reads_equipment":
{ Args: { "p_equipment_id": string }; Returns: boolean
                           },
"reads_points_reading":
{ Args: { "p_reading_id": string }; Returns: boolean
                           },
"reads_reply":
{ Args: { "p_reply_id": string }; Returns: boolean
                           },
"reads_revision":
{ Args: { "p_revision_id": string }; Returns: boolean
                           },
"reads_tender":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"record_account_action":
{ Args: { "p_action": Database["public"]['Enums']["account_action_kind"],"p_user_id": string }; Returns: string
                           },
"record_arrival_datasheet_comparison":
{ Args: { "p_analysis_id": string,"p_model": string,"p_outcome": Database["public"]['Enums']["datasheet_outcome"],"p_prompt_version": string,"p_removed": number,"p_requirement_count": number,"p_rows": Json,"p_token": string }; Returns: string
                           },
"record_arrival_note_examined":
{ Args: { "p_analysis_id": string,"p_fragment_ids": (string)[],"p_token": string }; Returns: number
                           },
"record_arrival_note_item":
{ Args: { "p_analysis_id": string,"p_anchor": Json,"p_fragment_id": string,"p_inputs": (string)[],"p_model": string,"p_passage": string,"p_prompt_version": string,"p_quantity": string,"p_token": string,"p_unit": string,"p_value": string }; Returns: string
                           },
"record_arrival_tag_reading":
{ Args: { "p_analysis_id": string,"p_engine": string,"p_mode": string,"p_occurrences": Json,"p_pages": Json,"p_pattern_id": string,"p_token": string }; Returns: string
                           },
"record_assessment":
{ Args: { "p_citations"?: Json,"p_comment_id": string,"p_contract_status": Database["public"]['Enums']["contract_status"],"p_duration_ms"?: number,"p_input_tokens"?: number,"p_missing_information"?: string,"p_model"?: string,"p_origin": Database["public"]['Enums']["assessment_origin"],"p_output_tokens"?: number,"p_prompt_version"?: string,"p_proposed_reply": string,"p_revises_id"?: string,"p_run_id"?: string,"p_status": Database["public"]['Enums']["assessment_status"],"p_technical_merit": Database["public"]['Enums']["technical_merit"],"p_undetermined_reason"?: string }; Returns: string
                           },
"record_baseline_entry":
{ Args: { "p_document_id": string,"p_effective_on": string,"p_in_baseline": boolean,"p_reason"?: string }; Returns: string
                           },
"record_baseline_finding":
{ Args: { "p_actor_id": string,"p_counterparts"?: (string)[],"p_detail": Json,"p_kind": Database["public"]['Enums']["review_finding_kind"],"p_object_key": string,"p_packages"?: (string)[],"p_review_id": string,"p_sources": Json,"p_token": string,"p_work_package_id": string }; Returns: string
                           },
"record_change_order_status":
{ Args: { "p_document_id": string,"p_effective_on"?: string,"p_reason": string,"p_status": Database["public"]['Enums']["change_order_status"] }; Returns: string
                           },
"record_check_result":
{ Args: { "p_actor_id": string,"p_assurance": Database["public"]['Enums']["assurance_level"],"p_certificate": Json,"p_check_id": string,"p_engine_output": Json,"p_proof": Json,"p_reason": string,"p_rule_version": number,"p_snapshot_digest": string,"p_state": Database["public"]['Enums']["check_state"],"p_unit": string,"p_value_decimal": string,"p_value_den": string,"p_value_num": string }; Returns: string
                           },
"record_correspondence_row":
{ Args: { "p_detection_zones": (string)[],"p_devices": (string)[],"p_document_id": string,"p_fragment_id"?: string,"p_passage"?: string,"p_safety_zone": string,"p_withdrawn"?: boolean }; Returns: string
                           },
"record_datasheet_comparison":
{ Args: { "p_document_id": string,"p_model": string,"p_outcome": Database["public"]['Enums']["datasheet_outcome"],"p_prompt_version": string,"p_removed": number,"p_requirement_count": number,"p_rows": Json }; Returns: string
                           },
"record_equipment_line":
{ Args: { "p_datasheet_entry_id"?: string,"p_designation": string,"p_origin"?: Database["public"]['Enums']["equipment_origin"],"p_source_id"?: string,"p_tag": string,"p_work_package_id": string }; Returns: string
                           },
"record_equipment_supply":
{ Args: { "p_equipment_id": string,"p_lead_weeks": number,"p_needed_on": string,"p_ordered_on"?: string }; Returns: string
                           },
"record_index_event":
{ Args: { "p_entry_id": string,"p_index"?: string,"p_kind": Database["public"]['Enums']["index_event_kind"],"p_occurred_on"?: string,"p_reason"?: string }; Returns: string
                           },
"record_licence_declaration":
{ Args: { "p_covers_external_party": boolean,"p_covers_model_provider": boolean,"p_covers_shared_storage": boolean,"p_declared_by_name": string,"p_holder": string,"p_licence_reference": string,"p_scope": string }; Returns: string
                           },
"record_lighting_zone":
{ Args: { "p_document_id": string,"p_fragment_id"?: string,"p_passage"?: string,"p_units": (string)[],"p_withdrawn"?: boolean,"p_zone": string }; Returns: string
                           },
"record_link_request":
{ Args: { "p_action": string,"p_document_id": string,"p_work_package_id": string }; Returns: string
                           },
"record_model_call":
{ Args: { "p_model": string,"p_task": Database["public"]['Enums']["model_task"] }; Returns: undefined
                           },
"record_model_price":
{ Args: { "p_currency"?: string,"p_input_price_per_million": string,"p_model": string,"p_output_price_per_million": string }; Returns: string
                           },
"record_note_carry_word":
{ Args: { "p_document_id": string,"p_earlier_item_id": string,"p_item_id"?: string,"p_word": Database["public"]['Enums']["note_carry_word_kind"] }; Returns: string
                           },
"record_note_examined":
{ Args: { "p_document_id": string,"p_fragment_ids": (string)[] }; Returns: number
                           },
"record_note_item_outcome":
{ Args: { "p_item_id": string,"p_kind": Database["public"]['Enums']["note_item_outcome_kind"],"p_reason"?: string }; Returns: string
                           },
"record_pairing_proposal":
{ Args: { "p_contract": (string)[],"p_contract_fallback"?: string,"p_fragment_id": string,"p_mode": string,"p_reference": (string)[],"p_reference_fallback"?: string }; Returns: {
              "candidate_id": string,"rank": number,"side": string,"source_fragment_id": string
            }[]
                           },
"record_piece_list":
{ Args: { "p_citation_fragment_id": string,"p_citation_passage": string,"p_lines": Json,"p_project_id": string }; Returns: string
                           },
"record_piece_reference":
{ Args: { "p_document_id": string,"p_index_label"?: string,"p_number": string }; Returns: string
                           },
"record_piece_revision":
{ Args: { "p_document_id": string,"p_revised_by_document_id": string }; Returns: string
                           },
"record_pm_question_state":
{ Args: { "p_body"?: string,"p_due_on"?: string,"p_fragment_id"?: string,"p_passage"?: string,"p_question_id": string,"p_stated_on"?: string,"p_status": Database["public"]['Enums']["pm_question_status"] }; Returns: string
                           },
"record_points_reading":
{ Args: { "p_document_id": string,"p_header_row": number,"p_rows": Json,"p_scope": (string)[],"p_sheet": string,"p_tag_column": string }; Returns: string
                           },
"record_precedence":
{ Args: { "p_group_id": string,"p_reason"?: string,"p_requirement_id"?: string }; Returns: string
                           },
"record_precedence_order":
{ Args: { "p_citation_fragment_id"?: string,"p_citation_passage"?: string,"p_note"?: string,"p_project_id": string,"p_ranks": Json }; Returns: string
                           },
"record_reference_edition":
{ Args: { "p_document_id": string,"p_project_id": string,"p_reason"?: string,"p_reference_code": string }; Returns: string
                           },
"record_remark_status":
{ Args: { "p_comment_id": string,"p_note"?: string,"p_review_code"?: string,"p_source": Database["public"]['Enums']["remark_status_source"],"p_source_document_id"?: string,"p_status": Database["public"]['Enums']["remark_follow_status"] }; Returns: string
                           },
"record_replies_sent":
{ Args: { "p_comment_ids": (string)[] }; Returns: number
                           },
"record_reproposals":
{ Args: { "p_project_id": string,"p_rows": Json }; Returns: number
                           },
"record_return_code":
{ Args: { "p_code": string,"p_entry_id": string }; Returns: string
                           },
"record_reverse_questions":
{ Args: { "p_call_id": string,"p_items": Json,"p_outcome"?: Database["public"]['Enums']["reverse_question_outcome"] }; Returns: {
              "dropped": number,"written": number
            }[]
                           },
"record_review_reading":
{ Args: { "p_actor_id": string,"p_document_id": string,"p_fragments": number,"p_pages": number,"p_pages_without_text": (number)[],"p_review_id": string,"p_rows_read": number,"p_rows_skipped": number,"p_tags"?: Json,"p_token": string,"p_unreadable": string }; Returns: undefined
                           },
"record_review_step":
{ Args: { "p_actor_id": string,"p_calls": number,"p_counts": Json,"p_input_tokens": number,"p_output_tokens": number,"p_pass": Database["public"]['Enums']["review_pass"],"p_reason": string,"p_review_id": string,"p_state": Database["public"]['Enums']["review_step_state"],"p_token": string }; Returns: undefined
                           },
"record_sampled_audit_verdict":
{ Args: { "p_item_id": string,"p_verdict": Database["public"]['Enums']["audit_verdict"] }; Returns: string
                           },
"record_smoke_zone":
{ Args: { "p_devices": (string)[],"p_document_id": string,"p_fans": (string)[],"p_fragment_id"?: string,"p_passage"?: string,"p_withdrawn"?: boolean,"p_zone": string }; Returns: string
                           },
"record_snag_list":
{ Args: { "p_file_name": string,"p_lines": Json,"p_mapping_id": string,"p_project_id": string,"p_sha256": string,"p_source_rows": number,"p_unread": Json }; Returns: string
                           },
"record_snag_state":
{ Args: { "p_note"?: string,"p_snag_id": string,"p_state": Database["public"]['Enums']["snag_status"],"p_stated_on": string }; Returns: string
                           },
"record_sprinkler_installation_row":
{ Args: { "p_document_id": string,"p_fragment_id"?: string,"p_heads"?: number,"p_installation": string,"p_passage"?: string,"p_source"?: string,"p_withdrawn"?: boolean }; Returns: string
                           },
"record_tag_reading":
{ Args: { "p_document_id": string,"p_engine": string,"p_mode": string,"p_occurrences": Json,"p_pages": Json,"p_pattern_id": string }; Returns: string
                           },
"record_tender_coverage":
{ Args: { "p_counts"?: Json,"p_effective_on": string,"p_findings"?: Json,"p_project_id": string }; Returns: string
                           },
"record_tender_item":
{ Args: { "p_article"?: string,"p_equipment_tag"?: string,"p_kind": Database["public"]['Enums']["tender_item_kind"],"p_passage"?: string,"p_piece_id"?: string,"p_project_id": string,"p_text": string,"p_work_package_ids"?: (string)[] }; Returns: string
                           },
"record_tender_item_fate":
{ Args: { "p_document_id"?: string,"p_fate": Database["public"]['Enums']["tender_item_fate_kind"],"p_item_id": string,"p_passage"?: string }; Returns: string
                           },
"record_tender_item_scan":
{ Args: { "p_call_id": string,"p_input_tokens"?: number,"p_items": Json,"p_output_tokens"?: number,"p_refused"?: number }; Returns: Json
                           },
"record_tender_pair":
{ Args: { "p_decision": Database["public"]['Enums']["tender_pair_decision"],"p_document_id"?: string,"p_piece_id": string }; Returns: string
                           },
"record_tender_priced_reference":
{ Args: { "p_equipment_id": string,"p_reference": string }; Returns: string
                           },
"record_tender_quote_comparison":
{ Args: { "p_call_id": string,"p_equipment_ids": (string)[],"p_not_shown": number,"p_outcome": Database["public"]['Enums']["datasheet_outcome"],"p_removed": number,"p_requirement_count": number,"p_rows": Json }; Returns: string
                           },
"record_tender_quote_detail":
{ Args: { "p_piece_id": string,"p_quoted_on"?: string,"p_supplier_reference"?: string,"p_valid_until"?: string }; Returns: string
                           },
"record_tender_reading":
{ Args: { "p_compared"?: Json,"p_counts"?: Json,"p_effective_on": string,"p_findings"?: Json,"p_pass": Database["public"]['Enums']["tender_pass"],"p_project_id": string }; Returns: string
                           },
"record_tender_sampled_audit_verdict":
{ Args: { "p_item_id": string,"p_verdict": Database["public"]['Enums']["audit_verdict"] }; Returns: string
                           },
"record_tender_standing":
{ Args: { "p_piece_id": string,"p_standing": Database["public"]['Enums']["tender_standing"] }; Returns: string
                           },
"record_upload_part":
{ Args: { "p_batch_id": string,"p_byte_size": number,"p_ordinal": number,"p_part_no": number }; Returns: undefined
                           },
"record_upload_purge":
{ Args: { "p_batch_ids": (string)[] }; Returns: undefined
                           },
"recorded_edition":
{ Args: { "p_project_id": string,"p_reference_code": string }; Returns: {
              "basis": Database["public"]['Enums']["edition_basis"],
"basis_document_id": string | null,
"basis_on": string | null,
"decided_at": string,
"decided_by": string,
"document_id": string,
"id": string,
"project_id": string,
"reason": string | null,
"reference_code": string,
"seq": number
            }
                          SetofOptions: {
        from: "*"
        to: "reference_edition"
        isOneToOne: true
        isSetofReturn: false
      } },
"reference_settings":
{ Args: Record<PropertyKey, never>; Returns: {
              "external_party_reads": boolean,"mode": Database["public"]['Enums']["reference_mode"],"model_passages": boolean
            }[]
                           },
"refusal_cause_fits":
{ Args: { "p_cause": Database["public"]['Enums']["refusal_cause"],"p_kind": Database["public"]['Enums']["refusal_kind"] }; Returns: boolean
                           },
"refuse_classification_pattern":
{ Args: { "p_kind": Database["public"]['Enums']["piece_kind"],"p_operator_name": string,"p_position": number,"p_token": string }; Returns: string
                           },
"refuse_remark":
{ Args: { "p_cause": Database["public"]['Enums']["refusal_cause"],"p_comment_id": string,"p_note"?: string }; Returns: string
                           },
"register_change_order":
{ Args: { "p_document_id": string,"p_number": string }; Returns: undefined
                           },
"register_waiting":
{ Args: { "p_project_id": string }; Returns: {
              "entry_id": string,"hidden": number,"open_entries": number,"open_items": number,"recorded": number
            }[]
                           },
"reject_link_suggestion":
{ Args: { "p_evidence": (string)[],"p_from_entry_id": string,"p_to_entry_id": string }; Returns: string
                           },
"release_review_lease":
{ Args: { "p_review_id": string,"p_token": string }; Returns: undefined
                           },
"remark_assignable":
{ Args: { "p_document_id": string,"p_project_id": string,"p_user_id": string,"p_work_package_id": string }; Returns: boolean
                           },
"remark_follow_up":
{ Args: { "p_project_id": string }; Returns: {
              "assignee_id": string,"comment_id": string,"due_days": number,"due_from": string,"due_on": string,"due_origin": string,"due_source": string,"mapped_due_text": string,"mapped_work_package": string,"proposed_days": number,"proposed_from": string,"proposed_on": string,"status": string,"status_at": string,"status_by": string,"status_document_id": string,"status_note": string,"status_review_code": string,"status_source": string,"work_package_id": string
            }[]
                           },
"remark_returns":
{ Args: { "p_comment_ids": (string)[] }; Returns: {
              "about": boolean,"comment_id": string,"return_id": string
            }[]
                           },
"remark_rule_due":
{ Args: { "p_project_id": string,"p_today"?: string }; Returns: {
              "basis_days": number,"basis_from": string,"comment_id": string,"due_on": string,"source": string
            }[]
                           },
"remark_theme_breakdown":
{ Args: Record<PropertyKey, never>; Returns: {
              "axis": string,"deliverables": number,"key": string,"theme_id": string
            }[]
                           },
"remark_theme_counts":
{ Args: Record<PropertyKey, never>; Returns: {
              "deliverables": number,"occurrences": number,"projects": number,"theme_id": string
            }[]
                           },
"remark_theme_samples":
{ Args: Record<PropertyKey, never>; Returns: {
              "original_text": string,"theme_id": string
            }[]
                           },
"remarked_entry":
{ Args: { "p_comment_id": string }; Returns: string
                           },
"rename_party":
{ Args: { "p_name": string,"p_party_id": string }; Returns: undefined
                           },
"rename_remark_theme":
{ Args: { "p_name": string,"p_theme_id": string }; Returns: undefined
                           },
"rename_work_package":
{ Args: { "p_name": string,"p_work_package_id": string }; Returns: undefined
                           },
"renew_review_lease":
{ Args: { "p_actor_id": string,"p_review_id": string,"p_token": string }; Returns: undefined
                           },
"replace_piece":
{ Args: { "p_by_document_id": string,"p_document_id": string,"p_reason"?: string }; Returns: string
                           },
"replace_work_packages":
{ Args: { "p_project_id": string,"p_user_id": string,"p_work_package_ids": (string)[] }; Returns: undefined
                           },
"replies_to_record":
{ Args: { "p_document_id"?: string,"p_project_id": string }; Returns: {
              "comment_id": string
            }[]
                           },
"reply_columns_valid":
{ Args: { "p_columns": Json }; Returns: boolean
                           },
"reply_index_remark":
{ Args: { "p_body": string,"p_remark_id": string }; Returns: string
                           },
"report_bug":
{ Args: { "p_action": string,"p_app_version": string,"p_comment": string,"p_project_id": string,"p_screen": string }; Returns: string
                           },
"request_arrival_analysis":
{ Args: { "p_analysis_id": string }; Returns: string
                           },
"request_project_archive":
{ Args: { "p_project_id": string }; Returns: string
                           },
"request_upgrade":
{ Args: { "p_tag": string }; Returns: number
                           },
"require_aal2":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"require_approval_datasheet":
{ Args: { "p_document_id": string }; Returns: string
                           },
"require_approval_form_actor":
{ Args: { "p_project_id": string }; Returns: undefined
                           },
"require_archive_reader":
{ Args: { "p_archive_id": string }; Returns: string
                           },
"require_confirmed_list":
{ Args: { "p_confirmed_ids": (string)[],"p_party_id": string,"p_work_package_ids": (string)[] }; Returns: undefined
                           },
"require_dated_minutes":
{ Args: { "p_document_id": string,"p_project_id": string }; Returns: undefined
                           },
"require_duration_manager":
{ Args: { "p_project_id": string }; Returns: undefined
                           },
"require_entry_office":
{ Args: { "p_entry_id": string }; Returns: string
                           },
"require_entry_steerer":
{ Args: { "p_entry_id": string }; Returns: string
                           },
"require_equipment_writer":
{ Args: { "p_work_package_id": string }; Returns: string
                           },
"require_fresh":
{ Args: { "p_revision": Omit<Database["public"]['Tables']["revision"]['Row'], Database["public"]['Tables']["revision"]['ComputedFields']>,"p_seen_digest": string }; Returns: undefined
                           },
"require_full_access":
{ Args: { "p_project_id": string }; Returns: undefined
                           },
"require_importer":
{ Args: { "p_entry_id"?: string,"p_project_id": string,"p_source": string }; Returns: undefined
                           },
"require_interface_sides":
{ Args: { "p_a": string,"p_b": string,"p_project_id": string }; Returns: undefined
                           },
"require_interface_writer":
{ Args: { "p_project_id": string }; Returns: undefined
                           },
"require_note_checker":
{ Args: { "p_document_id": string }; Returns: string
                           },
"require_note_settled":
{ Args: { "p_document_id": string }; Returns: undefined
                           },
"require_order_party":
{ Args: { "p_order_id": string }; Returns: {
              "author_id": string,
"created_at": string,
"formats": (Database["public"]['Enums']["order_format"])[],
"hours_clause": boolean,
"id": string,
"instructions": string,
"party_id": string,
"project_id": string,
"seq": number
            }
                          SetofOptions: {
        from: "*"
        to: "party_order"
        isOneToOne: true
        isSetofReturn: false
      } },
"require_pattern_admin":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"require_pattern_rows":
{ Args: { "p_files": Json }; Returns: undefined
                           },
"require_pm_question":
{ Args: { "p_question_id": string }; Returns: string
                           },
"require_project_archiver":
{ Args: { "p_project_id": string }; Returns: undefined
                           },
"require_remark_follower":
{ Args: { "p_comment_id": string }; Returns: string
                           },
"require_report_admin":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"require_role":
{ Args: { "p_project_id": string,"p_roles": (Database["public"]['Enums']["project_role"])[] }; Returns: undefined
                           },
"require_scope_of":
{ Args: { "p_id": string,"p_table": string }; Returns: undefined
                           },
"require_site_decision_package":
{ Args: { "p_project_id": string,"p_work_package_id": string }; Returns: undefined
                           },
"require_site_decision_writer":
{ Args: { "p_project_id": string }; Returns: undefined
                           },
"require_tender_writer":
{ Args: { "p_project_id": string }; Returns: undefined
                           },
"requirement_version_applicable":
{ Args: { "p_effective_on"?: string,"p_recorded_at"?: string,"p_requirement_id": string }; Returns: string
                           },
"requirements_applying_another":
{ Args: { "p_project_id": string }; Returns: {
              "requirement_id": string,"version_id": string
            }[]
                           },
"requirements_as_of":
{ Args: { "p_as_of"?: string,"p_project_id": string }; Returns: {
              "author_id": string,
"cause": Database["public"]['Enums']["requirement_cause"],
"change_order_id": string | null,
"clause_id": string | null,
"comparator": Database["public"]['Enums']["comparator"] | null,
"created_at": string,
"fragment_id": string | null,
"id": string,
"model": string | null,
"origin": Database["public"]['Enums']["assessment_origin"],
"passage": string | null,
"project_id": string,
"prompt_version": string | null,
"quantity_kind": Database["public"]['Enums']["quantity_kind"] | null,
"requirement_id": string,
"revises_id": string | null,
"seq": number,
"status": Database["public"]['Enums']["requirement_status"],
"text": string,
"threshold": string | null,
"tolerance": string | null,
"unit": string | null,
"version": number | null
            }[]
                          SetofOptions: {
        from: "*"
        to: "requirement_version"
        isOneToOne: false
        isSetofReturn: true
      } },
"resolved_durations":
{ Args: { "p_project_id": string,"p_today"?: string }; Returns: {
              "calibrated_level": string,"calibrated_value": number,"components": Json,"duration": Database["public"]['Enums']["project_duration"],"entered_at": string,"entered_by": string,"entered_days": number,"entered_fragment_id": string,"entered_passage": string,"entered_source": string,"excluded": number,"kind": Database["public"]['Enums']["register_kind"],"kind_n": number,"kind_total": number,"level": string,"minimum_m": number,"n": number,"open_counted": number,"override_at": string,"override_by": string,"override_id": string,"override_reason": string,"total": number,"value": number,"window_k": number,"work_package_id": string
            }[]
                           },
"resplit_candidates":
{ Args: { "p_after"?: string,"p_cap": number,"p_limit"?: number }; Returns: {
              "document_id": string,"fragment_id": string,"text": string
            }[]
                           },
"resplit_fragment":
{ Args: { "p_fragment_id": string,"p_texts": (string)[] }; Returns: number
                           },
"restore_party_member":
{ Args: { "p_confirmed_ids"?: (string)[],"p_project_id": string,"p_user_id": string }; Returns: undefined
                           },
"result_outside_fire_safety":
{ Args: { "p_check_id": string,"p_rule": Database["public"]['Enums']["check_rule"],"p_version_id": string }; Returns: boolean
                           },
"result_stale":
{ Args: { "p_as_of"?: string,"p_result_id": string }; Returns: boolean
                           },
"retire_search_glossary_term":
{ Args: { "p_term_id": string }; Returns: undefined
                           },
"return_index":
{ Args: { "p_cause"?: Database["public"]['Enums']["refusal_cause"],"p_entry_id": string,"p_kind": Database["public"]['Enums']["index_event_kind"],"p_reason": string,"p_remarks"?: (string)[] }; Returns: string
                           },
"reverse_question_coverage":
{ Args: { "p_prompt_version": number }; Returns: {
              "documents": number,"failed": number,"fragments": number,"to_write": number,"written": number
            }[]
                           },
"reverse_question_documents":
{ Args: { "p_prompt_version": number }; Returns: {
              "document_id": string,"failed": number,"project_id": string,"to_write": number
            }[]
                           },
"reverse_question_failures":
{ Args: { "p_fragment_id": string,"p_language": Database["public"]['Enums']["document_language"],"p_prompt_version": number }; Returns: number
                           },
"reverse_question_lease":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"reverse_question_pending":
{ Args: { "p_fragment_ids": (string)[] }; Returns: {
              "fragment_id": string,"pending": boolean
            }[]
                           },
"reverse_question_ranks":
{ Args: { "p_en": unknown,"p_en_words"?: (string)[],"p_fr": unknown,"p_fr_words"?: (string)[],"p_project_id": string }; Returns: {
              "fragment_id": string,"rank": number,"words": number
            }[]
                           },
"review_actor":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: boolean
                           },
"review_code_meaning_for":
{ Args: { "p_code": string,"p_project_id": string,"p_reviewer_id": string }; Returns: Database["public"]['Enums']["review_meaning"]
                           },
"review_code_meaning_of":
{ Args: { "p_code": string,"p_project_id": string }; Returns: Database["public"]['Enums']["review_meaning"]
                           },
"review_lease_held":
{ Args: { "p_actor_id": string,"p_review_id": string,"p_token": string }; Returns: string
                           },
"review_open":
{ Args: { "p_review_id": string }; Returns: boolean
                           },
"review_sheet_columns_valid":
{ Args: { "p_columns": Json }; Returns: boolean
                           },
"reviewer_current":
{ Args: { "p_project_id": string,"p_reviewer_id": string }; Returns: boolean
                           },
"revised_pieces":
{ Args: { "p_project_id": string }; Returns: string[]
                           },
"revision_acknowledged":
{ Args: { "p_revision_id": string }; Returns: string[]
                           },
"revision_authors":
{ Args: { "p_revision_id": string }; Returns: string[]
                           },
"revision_checks":
{ Args: { "p_project_id": string }; Returns: {
              "acknowledged": boolean,"assurance": Database["public"]['Enums']["assurance_level"],"check_id": string,"computed_assurance": Database["public"]['Enums']["assurance_level"],"computed_indicative": boolean,"computed_state": string,"indicative": boolean,"object": string,"ordinal": number,"result_id": string,"revision_id": string,"state": string,"unstated": boolean
            }[]
                           },
"revision_fresh":
{ Args: { "p_revision": Omit<Database["public"]['Tables']["revision"]['Row'], Database["public"]['Tables']["revision"]['ComputedFields']> }; Returns: boolean
                           },
"revision_unstated":
{ Args: { "p_revision_id": string }; Returns: {
              "check_id": string,"result_id": string
            }[]
                           },
"revisions_of_requirement":
{ Args: { "p_requirement_id": string }; Returns: string[]
                           },
"revoke_api_token":
{ Args: { "p_token_id": string }; Returns: string
                           },
"revoke_party_member":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: undefined
                           },
"revoke_role":
{ Args: { "p_project_id": string,"p_role": Database["public"]['Enums']["project_role"],"p_user_id": string }; Returns: undefined
                           },
"role_bundle":
{ Args: { "p_role": Database["public"]['Enums']["project_role"] }; Returns: (Database["public"]['Enums']["project_role"])[]
                           },
"rule_applies":
{ Args: { "p_rule": Database["public"]['Enums']["check_rule"],"p_version": string }; Returns: boolean
                           },
"rule_input_allowed":
{ Args: { "p_name": string,"p_rule": Database["public"]['Enums']["check_rule"] }; Returns: boolean
                           },
"rule_inputs":
{ Args: { "p_rule": Database["public"]['Enums']["check_rule"] }; Returns: (string)[]
                           },
"rule_list_inputs":
{ Args: { "p_rule": Database["public"]['Enums']["check_rule"] }; Returns: (string)[]
                           },
"rule_optional_inputs":
{ Args: { "p_rule": Database["public"]['Enums']["check_rule"] }; Returns: (string)[]
                           },
"rule_superseded":
{ Args: { "p_as_of"?: string,"p_rule": Database["public"]['Enums']["check_rule"],"p_version": number }; Returns: boolean
                           },
"safety_zone_key":
{ Args: { "p": string }; Returns: string
                           },
"sampled_audit_report":
{ Args: { "p_audit_id": string }; Returns: {
              "agreed": number,"drawn": number,"missed": number,"population": number,"reviewed": number,"revised": number,"stratum": Database["public"]['Enums']["audit_stratum"],"subject_key": string,"subject_kind": Database["public"]['Enums']["subject_kind"],"subject_version": number,"wrong": number
            }[]
                           },
"sampled_audit_report_by_trade":
{ Args: { "p_audit_id": string,"p_trades": (Database["public"]['Enums']["trade"])[] }; Returns: {
              "agreed": number,"drawn": number,"missed": number,"population": number,"reviewed": number,"revised": number,"stratum": Database["public"]['Enums']["audit_stratum"],"subject_key": string,"subject_kind": Database["public"]['Enums']["subject_kind"],"subject_version": number,"wrong": number
            }[]
                           },
"save_approval_form_request":
{ Args: { "p_designation": string,"p_document_id": string,"p_make_model": string }; Returns: string
                           },
"save_approval_form_template":
{ Args: { "p_columns": Json,"p_first_row": number,"p_header_cells": Json,"p_last_row": number,"p_project_id": string,"p_sheet": string }; Returns: string
                           },
"save_mail_settings":
{ Args: { "p_from_address": string,"p_from_name"?: string,"p_host": string,"p_password_action"?: string,"p_password_ciphertext"?: string,"p_password_fingerprint"?: string,"p_port": number,"p_security": Database["public"]['Enums']["mail_security"],"p_username": string }; Returns: string
                           },
"save_model_settings":
{ Args: { "p_base_url": string,"p_default_model": string,"p_key_action"?: string,"p_key_ciphertext"?: string,"p_key_fingerprint"?: string,"p_monthly_call_cap"?: number,"p_task_models"?: Json }; Returns: string
                           },
"save_pm_question_sheet_template":
{ Args: { "p_columns": Json,"p_project_id": string }; Returns: string
                           },
"save_reply_sheet_template":
{ Args: { "p_author_name": string,"p_columns": Json,"p_project_id": string,"p_unvalidated": Database["public"]['Enums']["unvalidated_reply"] }; Returns: string
                           },
"save_snag_sheet_mapping":
{ Args: { "p_columns": Json,"p_header_row": number,"p_project_id": string,"p_sheet_name": string }; Returns: string
                           },
"search_arm_on":
{ Args: { "p_arm": Database["public"]['Enums']["search_arm"] }; Returns: boolean
                           },
"search_arms":
{ Args: Record<PropertyKey, never>; Returns: (Database["public"]['Enums']["search_arm"])[]
                           },
"search_fold_query":
{ Args: { "p_query": unknown }; Returns: unknown
                           },
"search_fragments":
{ Args: { "p_arms"?: (Database["public"]['Enums']["search_arm"])[],"p_articles"?: (string)[],"p_limit"?: number,"p_project_id": string,"p_query": string }; Returns: {
              "article": string,"id": string,"page": number,"piece_kind": Database["public"]['Enums']["piece_kind"],"quoted": boolean,"rank": number,"row_number": number,"section_path": (string)[],"sheet": string,"text": string
            }[]
                           },
"search_glossary_matches":
{ Args: { "p_text": string }; Returns: {
              "found": string,"language": Database["public"]['Enums']["document_language"],"other": string
            }[]
                           },
"search_glossary_query":
{ Args: { "p_arms": (Database["public"]['Enums']["search_arm"])[],"p_config": unknown,"p_query": unknown,"p_text": string }; Returns: unknown
                           },
"search_glossary_words":
{ Args: { "p_language": Database["public"]['Enums']["document_language"],"p_text": string }; Returns: (string)[]
                           },
"search_project_fragments":
{ Args: { "p_arms"?: (Database["public"]['Enums']["search_arm"])[],"p_effective_on"?: string,"p_limit"?: number,"p_phase"?: Database["public"]['Enums']["fragment_phase"],"p_piece_kind"?: Database["public"]['Enums']["piece_kind"],"p_project_id": string,"p_query": string,"p_work_package_id"?: string }; Returns: {
              "article": string,"document_id": string,"effective_on": string,"file_name": string,"id": string,"in_force": boolean,"page": number,"phase": Database["public"]['Enums']["fragment_phase"],"piece_index": string,"piece_kind": Database["public"]['Enums']["piece_kind"],"piece_kind_label": string,"rank": number,"review_code": string,"row_number": number,"sheet": string,"source_code": string,"source_date": string,"source_index": string,"text": string,"work_package_ids": (string)[]
            }[]
                           },
"search_project_fragments_by_ids":
{ Args: { "p_effective_on"?: string,"p_ids": (string)[],"p_limit"?: number,"p_phase"?: Database["public"]['Enums']["fragment_phase"],"p_piece_kind"?: Database["public"]['Enums']["piece_kind"],"p_project_id": string,"p_work_package_id"?: string }; Returns: {
              "article": string,"document_id": string,"effective_on": string,"file_name": string,"id": string,"in_force": boolean,"page": number,"phase": Database["public"]['Enums']["fragment_phase"],"piece_index": string,"piece_kind": Database["public"]['Enums']["piece_kind"],"piece_kind_label": string,"rank": number,"review_code": string,"row_number": number,"sheet": string,"source_code": string,"source_date": string,"source_index": string,"text": string,"work_package_ids": (string)[]
            }[]
                           },
"search_query_text":
{ Args: { "p_arms": (Database["public"]['Enums']["search_arm"])[],"p_text": string }; Returns: string
                           },
"search_reference_passages":
{ Args: { "p_arms"?: (Database["public"]['Enums']["search_arm"])[],"p_limit"?: number,"p_project_id": string,"p_query": string }; Returns: {
              "id": string,"rank": number
            }[]
                           },
"search_unaccent":
{ Args: { "p_text": string }; Returns: string
                           },
"search_vector_french":
{ Args: { "p_text": string }; Returns: unknown
                           },
"search_words":
{ Args: { "p_text": string }; Returns: (string)[]
                           },
"second_factor_required":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"send_feedback":
{ Args: { "p_category": Database["public"]['Enums']["feedback_category"],"p_comment"?: string,"p_subject_id": string,"p_subject_kind": Database["public"]['Enums']["result_kind"] }; Returns: string
                           },
"send_fire_detection_feedback":
{ Args: { "p_anchor_id": string,"p_category": Database["public"]['Enums']["feedback_category"],"p_comment"?: string,"p_locator": Json }; Returns: string
                           },
"send_item_feedback":
{ Args: { "p_anchor_id": string,"p_category": Database["public"]['Enums']["feedback_category"],"p_comment"?: string,"p_locator": Json,"p_subject_kind": Database["public"]['Enums']["result_kind"] }; Returns: string
                           },
"send_loads_feedback":
{ Args: { "p_anchor_id": string,"p_category": Database["public"]['Enums']["feedback_category"],"p_comment"?: string,"p_locator": Json }; Returns: string
                           },
"send_order":
{ Args: { "p_document_ids": (string)[],"p_entries": Json,"p_formats": (Database["public"]['Enums']["order_format"])[],"p_hours_clause"?: boolean,"p_instructions": string,"p_party_id": string }; Returns: string
                           },
"send_points_feedback":
{ Args: { "p_anchor_id": string,"p_category": Database["public"]['Enums']["feedback_category"],"p_comment"?: string,"p_locator": Json }; Returns: string
                           },
"send_rework_package":
{ Args: { "p_entry_id": string }; Returns: string
                           },
"send_sprinkler_feedback":
{ Args: { "p_anchor_id": string,"p_category": Database["public"]['Enums']["feedback_category"],"p_comment"?: string,"p_locator": Json }; Returns: string
                           },
"set_account_domains":
{ Args: { "p_domains": (Database["public"]['Enums']["trade_domain"])[],"p_user_id": string }; Returns: undefined
                           },
"set_api_enabled":
{ Args: { "p_enabled": boolean,"p_operator_name": string }; Returns: string
                           },
"set_api_limits":
{ Args: { "p_analyses_per_day": number,"p_calls_per_minute": number,"p_operator_name": string }; Returns: string
                           },
"set_api_members_allowed":
{ Args: { "p_allowed": boolean,"p_operator_name": string }; Returns: string
                           },
"set_arrival_model_analyses":
{ Args: { "p_on": boolean }; Returns: string
                           },
"set_calibration_setting":
{ Args: { "p_minimum_m": number,"p_project_id": string,"p_window_k": number }; Returns: string
                           },
"set_checklist_item_active":
{ Args: { "p_active": boolean,"p_item_id": string }; Returns: undefined
                           },
"set_document_language":
{ Args: { "p_document_id": string,"p_language": Database["public"]['Enums']["document_language"] }; Returns: undefined
                           },
"set_duration_override":
{ Args: { "p_duration": Database["public"]['Enums']["project_duration"],"p_entry_id"?: string,"p_kind"?: Database["public"]['Enums']["register_kind"],"p_project_id": string,"p_reason": string,"p_value": number,"p_work_package_id"?: string }; Returns: string
                           },
"set_fire_safety_equipment":
{ Args: { "p_document_id": string,"p_equipment": boolean }; Returns: string
                           },
"set_interface_due":
{ Args: { "p_due_on": string,"p_item_id": string }; Returns: string
                           },
"set_interface_status":
{ Args: { "p_item_id": string,"p_reason"?: string,"p_status": Database["public"]['Enums']["interface_state"] }; Returns: string
                           },
"set_member_scope":
{ Args: { "p_confirmed_ids"?: (string)[],"p_project_id": string,"p_user_id": string,"p_work_package_ids": (string)[] }; Returns: undefined
                           },
"set_needed_by":
{ Args: { "p_entry_id": string,"p_need"?: Database["public"]['Enums']["needed_by_need"],"p_needed_on": string,"p_note"?: string }; Returns: string
                           },
"set_project_duration":
{ Args: { "p_days": number,"p_duration": Database["public"]['Enums']["project_duration"],"p_fragment_id"?: string,"p_passage"?: string,"p_project_id": string }; Returns: string
                           },
"set_project_manager":
{ Args: { "p_label": string,"p_project_id": string }; Returns: undefined
                           },
"set_reference_settings":
{ Args: { "p_external_party_reads": boolean,"p_mode": Database["public"]['Enums']["reference_mode"],"p_model_passages": boolean,"p_operator_name": string }; Returns: string
                           },
"set_remark_due":
{ Args: { "p_comment_id": string,"p_due_on"?: string }; Returns: string
                           },
"set_remark_due_rule":
{ Args: { "p_basis": Database["public"]['Enums']["remark_due_basis"],"p_delay_days"?: number,"p_project_id": string }; Returns: string
                           },
"set_requirement_concern":
{ Args: { "p_kinds": (Database["public"]['Enums']["register_kind"])[],"p_requirement_id": string }; Returns: string
                           },
"set_requirement_fire_safety":
{ Args: { "p_fire_safety": boolean,"p_reason"?: string,"p_requirement_id": string }; Returns: string
                           },
"set_search_arm":
{ Args: { "p_arm": Database["public"]['Enums']["search_arm"],"p_enabled": boolean,"p_operator_name": string }; Returns: string
                           },
"set_site_decision_due":
{ Args: { "p_due_on": string,"p_item_id": string }; Returns: string
                           },
"set_site_decision_status":
{ Args: { "p_item_id": string,"p_reason"?: string,"p_status": Database["public"]['Enums']["site_decision_state"] }; Returns: string
                           },
"set_steering_setting":
{ Args: { "p_due_soon_days": number,"p_out_of_scope_days": number,"p_project_id": string }; Returns: string
                           },
"set_tag_pattern":
{ Args: { "p_digits_max": number,"p_digits_min": number,"p_prefixes": (string)[],"p_project_id": string,"p_separators": (string)[],"p_suffix_letters": number }; Returns: string
                           },
"set_tender_model_setting":
{ Args: { "p_enabled": boolean,"p_operator_name": string }; Returns: string
                           },
"set_tender_quote_line":
{ Args: { "p_equipment_id": string,"p_linked": boolean,"p_piece_id": string }; Returns: undefined
                           },
"set_tender_upload_api_enabled":
{ Args: { "p_enabled": boolean,"p_operator_name": string }; Returns: string
                           },
"set_up_carried_check":
{ Args: { "p_document_id": string,"p_earlier_check_id": string }; Returns: string
                           },
"set_upload_api_enabled":
{ Args: { "p_enabled": boolean,"p_operator_name": string }; Returns: string
                           },
"set_upload_limits":
{ Args: { "p_max_bytes": number,"p_max_files": number,"p_operator_name": string }; Returns: string
                           },
"set_upload_person_limits":
{ Args: { "p_bytes_per_day": number,"p_files_per_day": number,"p_operator_name": string,"p_parts_in_flight": number }; Returns: string
                           },
"set_work_package":
{ Args: { "p_row_id": string,"p_table": string,"p_work_package_id": string }; Returns: undefined
                           },
"settings_source_projects":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,"id": string,"name": string
            }[]
                           },
"setup_link_open":
{ Args: { "p_token": string }; Returns: boolean
                           },
"share_document":
{ Args: { "p_action": Database["public"]['Enums']["share_action"],"p_document_id": string,"p_party_id": string,"p_reason"?: string }; Returns: string
                           },
"shareable_kind":
{ Args: { "p_kind": Database["public"]['Enums']["piece_kind"],"p_type": Database["public"]['Enums']["document_type"] }; Returns: boolean
                           },
"shared_with":
{ Args: { "p_document_id": string,"p_party_id": string }; Returns: boolean
                           },
"shown_result":
{ Args: { "p_result_id": string }; Returns: {
              "assurance": Database["public"]['Enums']["assurance_level"],"certificate": Json,"computed_assurance": Database["public"]['Enums']["assurance_level"],"computed_indicative": boolean,"displayed_computed_state": string,"displayed_state": string,"engine_output": Json,"proof": Json,"reason": string,"snapshot": Json,"unit": string,"value_decimal": string,"value_den": string,"value_num": string
            }[]
                           },
"sign_in_mail_target":
{ Args: { "p_email": string }; Returns: string
                           },
"signed_in_recently":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"similar_validated_replies":
{ Args: { "p_comment_id": string,"p_limit"?: number }; Returns: {
              "assessment_id": string,"comment_id": string,"coverage": number,"decided_at": string,"matched": number,"project_id": string,"project_name": string,"remark": string,"reply": string
            }[]
                           },
"smoke_alias":
{ Args: { "p_rule": Database["public"]['Enums']["check_rule"] }; Returns: Database["public"]['Enums']["check_rule"]
                           },
"smoke_tags_valid":
{ Args: { "p_tags": (string)[] }; Returns: boolean
                           },
"snag_actor":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"snag_assignable":
{ Args: { "p_project_id": string,"p_user_id": string,"p_work_package_id": string }; Returns: boolean
                           },
"snag_importer":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"snag_may_import":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"snag_package":
{ Args: { "p_snag_id": string }; Returns: string
                           },
"snag_readable":
{ Args: { "p_snag_id": string }; Returns: boolean
                           },
"snag_reader":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"snag_rows":
{ Args: { "p_project_id": string }; Returns: {
              "assignee_id": string,"description": string,"due_on": string,"imported_due_on": string,"imported_due_text": string,"in_latest_list": boolean,"list_id": string,"location": string,"reference": string,"row_number": number,"snag_id": string,"state": string,"stated_on": string,"work_package_id": string,"work_package_text": string
            }[]
                           },
"snag_sheet_columns_valid":
{ Args: { "p_columns": Json }; Returns: boolean
                           },
"snag_sheet_writeback":
{ Args: { "p_list_id": string }; Returns: Json
                           },
"snag_status_of":
{ Args: { "p_snag_id": string }; Returns: {
              "state": Database["public"]['Enums']["snag_status"],"stated_on": string
            }[]
                           },
"snag_value_in_force":
{ Args: { "p_assigned": boolean,"p_assigned_at": string,"p_assigned_value": unknown,"p_line_at": string,"p_line_then": unknown,"p_line_value": unknown }; Returns: unknown
                           },
"snapshot_digest":
{ Args: { "p_snapshot": Json }; Returns: string
                           },
"sort_remarks":
{ Args: { "p_action": Database["public"]['Enums']["remark_action"],"p_comment_ids": (string)[] }; Returns: number
                           },
"sprinkler_current_rows":
{ Args: { "p_project": string }; Returns: {
              "author_id": string,
"created_at": string,
"document_id": string,
"fragment_id": string | null,
"heads": number | null,
"id": string,
"installation": string,
"passage": string | null,
"project_id": string,
"seq": number,
"source": string,
"withdrawn": boolean
            }[]
                          SetofOptions: {
        from: "*"
        to: "sprinkler_installation_row"
        isOneToOne: false
        isSetofReturn: true
      } },
"stage_intake":
{ Args: { "p_batch_id": string,"p_files": Json,"p_project_id": string }; Returns: undefined
                           },
"stage_upload_slice":
{ Args: { "p_batch_id": string,"p_files": Json,"p_ordinals": (number)[] }; Returns: undefined
                           },
"stale_revisions":
{ Args: { "p_project_id": string }; Returns: string[]
                           },
"stamp_exchange":
{ Args: { "p_row": Json; "p_table": string }; Returns: undefined
                           },
"start_baseline_review":
{ Args: { "p_call_cap": number,"p_effective_on": string,"p_passes": (Database["public"]['Enums']["review_pass"])[],"p_project_id": string,"p_versions": Json,"p_work_package_ids": (string)[] }; Returns: string
                           },
"start_reviewer_codes":
{ Args: { "p_reviewer_id": string }; Returns: number
                           },
"start_tender_item_run":
{ Args: { "p_call_cap": number,"p_model": string,"p_piece_ids": (string)[],"p_project_id": string,"p_prompt_version": string }; Returns: string
                           },
"subject_status":
{ Args: { "p_key": string,"p_kind": Database["public"]['Enums']["subject_kind"],"p_version": number }; Returns: Database["public"]['Enums']["validation_status"]
                           },
"submit_revision":
{ Args: { "p_deliverable_id": string,"p_label": string }; Returns: string
                           },
"tag_prefixes_valid":
{ Args: { "p_prefixes": (string)[] }; Returns: boolean
                           },
"tender_assistant_search":
{ Args: { "p_limit"?: number,"p_min_matched"?: number,"p_project_id": string,"p_question": string }; Returns: {
              "dated_on": string,"file_name": string,"fragment_id": string,"kind": Database["public"]['Enums']["tender_kind"],"matched": number,"ordinal": number,"piece_id": string,"piece_kind": Database["public"]['Enums']["piece_kind"],"rank": number,"row_number": number,"standing": Database["public"]['Enums']["tender_standing"],"text": string
            }[]
                           },
"tender_audit_population":
{ Args: { "p_period_end": string,"p_period_start": string,"p_project_id": string }; Returns: {
              "exchange_id": string,"finding_id": string,"offer_item_id": string,"scan_id": string,"stratum": Database["public"]['Enums']["audit_stratum"],"subject_key": string,"subject_kind": Database["public"]['Enums']["subject_kind"],"subject_version": number
            }[]
                           },
"tender_baseline_pieces":
{ Args: { "p_effective_on": string,"p_project_id": string,"p_recorded_at": string }; Returns: {
              "document_id": string,"sha256": string
            }[]
                           },
"tender_counts_ok":
{ Args: { "p_counts": Json }; Returns: boolean
                           },
"tender_detail_ok":
{ Args: { "p_detail": Json }; Returns: boolean
                           },
"tender_finding_contract_sided":
{ Args: { "p_finding_id": string }; Returns: boolean
                           },
"tender_finding_informative":
{ Args: { "p_kind": Database["public"]['Enums']["tender_finding_kind"] }; Returns: boolean
                           },
"tender_finding_pass":
{ Args: { "p_kind": Database["public"]['Enums']["tender_finding_kind"] }; Returns: Database["public"]['Enums']["tender_pass"]
                           },
"tender_finding_subject_version":
{ Args: { "p_finding_id": string }; Returns: number
                           },
"tender_holds_amount":
{ Args: { "p": string }; Returns: boolean
                           },
"tender_item_fields":
{ Args: { "p_article": string,"p_equipment_tag": string,"p_text": string }; Returns: undefined
                           },
"tender_item_packages":
{ Args: { "p_project_id": string,"p_version_id": string,"p_work_package_ids": (string)[] }; Returns: undefined
                           },
"tender_item_people":
{ Args: { "p_project_id": string }; Returns: {
              "email": string,"user_id": string
            }[]
                           },
"tender_item_remaining":
{ Args: { "p_model": string,"p_piece_ids": (string)[],"p_project_id": string,"p_prompt_version": string }; Returns: number
                           },
"tender_item_rows":
{ Args: { "p_project_id": string }; Returns: Json
                           },
"tender_model_enabled":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"tender_model_on":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"tender_normal_text":
{ Args: { "p_text": string }; Returns: string
                           },
"tender_pairs_at":
{ Args: { "p_effective_on"?: string,"p_project_id": string,"p_recorded_at"?: string }; Returns: {
              "document_id": string,"piece_id": string,"state": Database["public"]['Enums']["tender_pair_state"]
            }[]
                           },
"tender_piece_counts":
{ Args: { "p_project_id": string }; Returns: {
              "empty": number,"filled": number,"fragments": number,"mention": number,"piece_id": string,"unread": number
            }[]
                           },
"tender_priced_reading":
{ Args: { "p_project_id": string }; Returns: string
                           },
"tender_projects":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"tender_quote_for_writer":
{ Args: { "p_piece_id": string }; Returns: {
              "created_at": string,
"created_by": string,
"dated_on": string | null,
"file_name": string,
"id": string,
"kind": Database["public"]['Enums']["tender_kind"],
"kind_label": string | null,
"language": Database["public"]['Enums']["document_language"],
"page_count": number | null,
"pages_without_text": (number)[],
"piece_index": string | null,
"piece_kind": Database["public"]['Enums']["piece_kind"] | null,
"project_id": string,
"seq": number,
"sha256": string,
"skipped_entries": NonNullable<Json>,
"source_entry_count": number | null,
"storage_path": string
            }
                          SetofOptions: {
        from: "*"
        to: "tender_piece"
        isOneToOne: true
        isSetofReturn: false
      } },
"tender_quote_links":
{ Args: { "p_project_id": string }; Returns: {
              "equipment_id": string,"piece_id": string
            }[]
                           },
"tender_quote_validity":
{ Args: { "p_project_id": string }; Returns: {
              "file_name": string,"piece_id": string,"supplier_reference": string,"valid_until": string
            }[]
                           },
"tender_reader_named":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: boolean
                           },
"tender_reader_recheck":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: undefined
                           },
"tender_readers":
{ Args: { "p_project_id": string }; Returns: {
              "basis": string,"email": string,"named": boolean,"named_at": string,"reads": boolean,"user_id": string
            }[]
                           },
"tender_register":
{ Args: { "p_project_id": string }; Returns: {
              "change": string,"contract_sided": boolean,"decided_at": string,"detail": Json,"document_id": string,"earlier_note": string,"earlier_reason": Database["public"]['Enums']["tender_dismiss_reason"],"earlier_status": Database["public"]['Enums']["tender_triage"],"finding_id": string,"informative": boolean,"kind": Database["public"]['Enums']["tender_finding_kind"],"note": string,"pass": Database["public"]['Enums']["tender_pass"],"piece_id": string,"reading_id": string,"reason": Database["public"]['Enums']["tender_dismiss_reason"],"status": Database["public"]['Enums']["tender_triage"],"work_package_id": string
            }[]
                           },
"tender_register_rows":
{ Args: { "p_project_id": string }; Returns: Json
                           },
"tender_sampled_audit_report":
{ Args: { "p_audit_id": string }; Returns: {
              "agreed": number,"drawn": number,"missed": number,"population": number,"reviewed": number,"revised": number,"stratum": Database["public"]['Enums']["audit_stratum"],"subject_key": string,"subject_kind": Database["public"]['Enums']["subject_kind"],"subject_version": number,"wrong": number
            }[]
                           },
"tender_upload_api_enabled":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"tender_uploads_waiting":
{ Args: { "p_project_id": string }; Returns: {
              "batch_id": string,"byte_size": number,"expires_at": string,"ordinal": number,"path": string,"sent_at": string,"sha256": string,"token_name": string
            }[]
                           },
"text_names_tag":
{ Args: { "p_tag": string,"p_text": string }; Returns: boolean
                           },
"theme_has_remarks":
{ Args: { "p_theme_id": string }; Returns: boolean
                           },
"trade_domain_of":
{ Args: { "p_trade": Database["public"]['Enums']["trade"] }; Returns: Database["public"]['Enums']["trade_domain"]
                           },
"transfer_project_ownership":
{ Args: { "p_project_id": string,"p_reason": string,"p_to": string }; Returns: string
                           },
"transferable_projects":
{ Args: Record<PropertyKey, never>; Returns: {
              "candidates": Json,"name": string,"owner_email": string,"owner_id": string,"project_id": string
            }[]
                           },
"triage_baseline_finding":
{ Args: { "p_comment"?: string,"p_finding_id": string,"p_reason"?: Database["public"]['Enums']["review_dismiss_reason"],"p_requirement_version_id"?: string,"p_status": Database["public"]['Enums']["review_triage"] }; Returns: string
                           },
"triage_feedback":
{ Args: { "p_comment_reviewed"?: boolean,"p_decision": Database["public"]['Enums']["triage_decision"],"p_feedback_id": string,"p_regression_test"?: string }; Returns: string
                           },
"triage_tender_finding":
{ Args: { "p_finding_id": string,"p_note"?: string,"p_reason"?: Database["public"]['Enums']["tender_dismiss_reason"],"p_status": Database["public"]['Enums']["tender_triage"] }; Returns: string
                           },
"unassign_remark_theme":
{ Args: { "p_comment_ids": (string)[] }; Returns: undefined
                           },
"unlink_document_work_package":
{ Args: { "p_confirm_common"?: boolean,"p_document_id": string,"p_reason": string,"p_work_package_id": string }; Returns: string
                           },
"upgrade_request_open":
{ Args: { "p_id": number }; Returns: boolean
                           },
"upgrade_status":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"upload_api_enabled":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"upload_batch_files":
{ Args: { "p_batch_id": string }; Returns: {
              "byte_size": number,"ended": boolean,"intake_rows": number,"ordinal": number,"parts": number,"path": string,"received": (number)[],"refusal": Database["public"]['Enums']["upload_refusal"],"sha256": string,"skip": Database["public"]['Enums']["upload_skip"],"staged": boolean
            }[]
                           },
"upload_batch_of_caller":
{ Args: { "p_batch_id": string,"p_lock"?: boolean }; Returns: {
              "api_token_id": string | null,
"created_at": string,
"created_by": string,
"declared_bytes": number,
"declared_files": number,
"id": string,
"kind": Database["public"]['Enums']["upload_kind"],
"manifest_sha256": string,
"part_bytes": number,
"project_id": string,
"seq": number,
"target": Database["public"]['Enums']["upload_target"]
            }
                          SetofOptions: {
        from: "*"
        to: "upload_batch"
        isOneToOne: true
        isSetofReturn: false
      } },
"upload_batch_open":
{ Args: { "p_batch_id": string }; Returns: boolean
                           },
"upload_batch_summary":
{ Args: { "p_batch_id": string }; Returns: {
              "complete": boolean,"declared_files": number,"gaps": Json,"kind": Database["public"]['Enums']["upload_kind"],"purged": boolean,"staged": number,"token_name": string
            }[]
                           },
"upload_expired_objects":
{ Args: Record<PropertyKey, never>; Returns: {
              "batch_id": string,"name": string
            }[]
                           },
"upload_limits":
{ Args: Record<PropertyKey, never>; Returns: Record<string, unknown>
                           },
"upload_part_expected":
{ Args: { "p_batch_id": string,"p_byte_size": number,"p_ordinal": number,"p_part_no": number }; Returns: string
                           },
"upload_part_size":
{ Args: { "p_byte_size": number,"p_part_bytes": number,"p_part_no": number }; Returns: number
                           },
"upload_person_limits":
{ Args: Record<PropertyKey, never>; Returns: Record<string, unknown>
                           },
"upload_ttl":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"upper_median":
{ Args: { "p_values": (number)[] }; Returns: number
                           },
"url_origin":
{ Args: { "p_url": string }; Returns: string
                           },
"utf8_sha256":
{ Args: { "p_text": string }; Returns: string
                           },
"validate_classification_pattern":
{ Args: { "p_kind": Database["public"]['Enums']["piece_kind"],"p_operator_name": string,"p_position": number,"p_token": string }; Returns: string
                           },
"validated_interface_version":
{ Args: { "p_item_id": string }; Returns: {
              "decided_at": string,
"decided_by": string,
"id": string,
"item_id": string,
"location": string | null,
"model": string | null,
"origin": Database["public"]['Enums']["assessment_origin"],
"project_id": string,
"prompt_version": string | null,
"provides_a": string | null,
"provides_b": string | null,
"review": Database["public"]['Enums']["interface_review"],
"revises_id": string | null,
"seq": number,
"side_a_work_package_id": string,
"side_b_work_package_id": string,
"subject": string
            }
                          SetofOptions: {
        from: "*"
        to: "interface_item_version"
        isOneToOne: true
        isSetofReturn: false
      } },
"validated_note_item":
{ Args: { "p_item_id": string }; Returns: {
              "anchor": Json | null,
"arrival_analysis_id": string | null,
"author_id": string | null,
"created_at": string,
"document_id": string,
"fragment_id": string,
"id": string,
"inputs": (string)[],
"item_id": string,
"model": string | null,
"origin": string,
"passage": string,
"project_id": string,
"prompt_version": string | null,
"quantity": string,
"revises_id": string | null,
"seq": number,
"status": Database["public"]['Enums']["requirement_status"],
"unit": string | null,
"value": string
            }
                          SetofOptions: {
        from: "*"
        to: "note_item"
        isOneToOne: true
        isSetofReturn: false
      } },
"validated_requirement_version":
{ Args: { "p_requirement_id": string }; Returns: string
                           },
"validated_site_decision_version":
{ Args: { "p_item_id": string }; Returns: {
              "decided_at": string,
"decided_by": string,
"id": string,
"item_id": string,
"kind": Database["public"]['Enums']["site_decision_kind"],
"model": string | null,
"origin": Database["public"]['Enums']["assessment_origin"],
"project_id": string,
"prompt_version": string | null,
"review": Database["public"]['Enums']["site_decision_review"],
"revises_id": string | null,
"search": unknown,
"search_english": unknown,
"seq": number,
"text": string,
"work_package_id": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "site_decision_version"
        isOneToOne: true
        isSetofReturn: false
      } },
"withdraw_classification_pattern":
{ Args: { "p_operator_name": string,"p_pattern_id": string }; Returns: undefined
                           },
"withdraw_entry_link":
{ Args: { "p_link_id": string,"p_reason": string }; Returns: string
                           },
"withdraw_invitation":
{ Args: { "p_invitation_id": string }; Returns: undefined
                           },
"withdraw_prerequisite":
{ Args: { "p_prerequisite_id": string,"p_reason": string }; Returns: string
                           },
"withdraw_refusal":
{ Args: { "p_reason": string,"p_refusal_id": string }; Returns: string
                           },
"withdraw_tender_reader":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: string
                           },
"work_package_named":
{ Args: { "p_project_id": string,"p_text": string }; Returns: string
                           },
"write_interface_citations":
{ Args: { "p_citations": Json,"p_project_id": string,"p_version_id": string }; Returns: number
                           },
"write_site_decision_citations":
{ Args: { "p_citations": Json,"p_project_id": string,"p_version_id": string }; Returns: number
                           },
"writes_tender":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"written_value_number":
{ Args: { "p_text": string }; Returns: number
                           }
          }
          Enums: {
            "account_action_kind": "disable"|"reset_factor","api_scope": "read"|"analyse"|"upload"|"tender_upload","approval_line_status": "validated"|"dropped","assessment_origin": "llm"|"human","assessment_status": "proposed"|"validated"|"rejected","assurance_level": "calculation"|"formal_proof","audit_stratum": "finding"|"no_gap"|"not_found"|"other","audit_verdict": "agreed"|"wrong"|"missed","baseline_origin": "human"|"migration","change_order_status": "draft"|"submitted"|"accepted"|"refused"|"withdrawn","check_rule": "duct_air_velocity_max"|"pipe_water_velocity_max"|"threshold"|"ratio_min"|"ratio_max"|"sum_balance"|"supply_extract_overpressure"|"supply_extract_underpressure"|"fan_pressure_vs_network"|"installed_power_vs_load"|"stated_duct_velocity"|"coil_power_consistency"|"water_flow_consistency"|"heat_recovery_efficiency"|"classification_match"|"smoke_threshold"|"smoke_ratio_min"|"smoke_ratio_max"|"smoke_opening_velocity"|"smoke_class_match"|"power_balance"|"device_rating_vs_design_current"|"permissible_current_vs_device"|"voltage_drop"|"breaking_capacity_vs_short_circuit"|"breaking_capacity_vs_impedance"|"emergency_illuminance"|"sound_level_sum"|"sound_room_level"|"sound_attenuation_chain"|"friction_loss_consistency"|"heat_loss_consistency"|"power_budget"|"battery_autonomy"|"loop_capacity"|"sprinkler_design_flow"|"head_discharge"|"sprinkler_pressure_vs_path"|"hazen_williams_consistency"|"water_supply_vs_demand"|"tank_volume"|"fire_safety_threshold"|"fire_safety_ratio_min"|"fire_safety_ratio_max"|"fire_safety_sum_balance"|"fire_safety_class_match"|"fire_safety_pipe_velocity"|"transported_power_vs_emitters"|"pump_pressure_vs_network"|"expansion_vessel"|"domestic_simultaneity"|"gravity_flow"|"insulation_heat_loss_consistency"|"fire_safety_duct_air_velocity_max"|"fire_safety_supply_extract_overpressure"|"fire_safety_supply_extract_underpressure"|"fire_safety_fan_pressure_vs_network"|"fire_safety_installed_power_vs_load"|"fire_safety_stated_duct_velocity"|"fire_safety_coil_power_consistency"|"fire_safety_water_flow_consistency"|"fire_safety_heat_recovery_efficiency"|"fire_safety_power_balance"|"fire_safety_device_rating_vs_design_current"|"fire_safety_permissible_current_vs_device"|"fire_safety_voltage_drop"|"fire_safety_breaking_capacity_vs_short_circuit"|"fire_safety_breaking_capacity_vs_impedance"|"fire_safety_sound_level_sum"|"fire_safety_sound_room_level"|"fire_safety_sound_attenuation_chain"|"fire_safety_friction_loss_consistency"|"fire_safety_heat_loss_consistency"|"fire_safety_transported_power_vs_emitters"|"fire_safety_pump_pressure_vs_network"|"fire_safety_expansion_vessel"|"fire_safety_domestic_simultaneity"|"fire_safety_gravity_flow"|"fire_safety_insulation_heat_loss_consistency"|"coil_enthalpy_consistency"|"cumulated_voltage_drop"|"valve_pressure_drop_consistency"|"sprinkler_heads_flow"|"nr_band_limit"|"conductor_thermal_withstand"|"conductor_section_vs_table"|"fire_safety_coil_enthalpy_consistency"|"fire_safety_cumulated_voltage_drop"|"fire_safety_valve_pressure_drop_consistency"|"fire_safety_nr_band_limit"|"fire_safety_conductor_thermal_withstand"|"fire_safety_conductor_section_vs_table","check_state": "satisfied"|"violated"|"not_verifiable"|"not_checked"|"not_applicable","checklist_mark": "handled"|"not_applicable"|"cleared","clause_decision": "accepted"|"refused","comparator": "le"|"lt"|"ge"|"gt","contract_status": "in_scope"|"potentially_out_of_scope"|"disputed"|"undetermined","datasheet_flag": "gap"|"within"|"to_compare","datasheet_outcome": "compared"|"nothing_found"|"model_error","datasheet_row_kind": "pair"|"no_requirement"|"no_characteristic","document_language": "french"|"english","document_type": "specification"|"review_sheet"|"annotated_pdf"|"bcf"|"reply_sheet"|"execution_document"|"site_minutes","due_source": "manual","edition_basis": "cited_piece_date"|"in_force_today"|"human","entry_flag_outcome": "checked"|"new_index_started","entry_link_kind": "sizes"|"represents"|"specifies_equipment_of"|"refers_to","entry_link_origin": "manual"|"template"|"suggestion","equipment_flag_cause": "new_index"|"remark","equipment_flag_outcome": "updated"|"no_change","equipment_flag_via": "datasheet"|"link"|"tag","equipment_origin": "manual"|"schedule"|"dpgf"|"note"|"drawing","feedback_category": "wrong"|"missed"|"unclear","fragment_phase": "contract"|"change_order"|"execution"|"review"|"site_meeting"|"reference","grant_action": "grant"|"revoke","index_event_kind": "drafted"|"verified"|"verification_returned"|"approved"|"approval_returned"|"deposited","intake_origin": "rule"|"model"|"pattern","interface_due_source": "entered","interface_review": "proposed"|"validated"|"rejected","interface_state": "to_agree"|"agreed"|"done"|"disputed","link_decision": "confirmed"|"rejected","mail_event_kind": "order_sent"|"index_returned"|"rework_sent"|"question_asked"|"question_answered"|"question_closed"|"index_deposited"|"order_acknowledged"|"clause_decided"|"party_question_asked"|"party_question_answered","mail_security": "tls"|"starttls"|"none","model_task": "default"|"assistant"|"datasheet_comparison"|"reply_proposal"|"requirement_extraction"|"note_inventory"|"piece_classification"|"interface_proposal"|"remark_sort"|"offer_item_proposal"|"reverse_question"|"reformulation"|"site_decision_proposal","needed_by_need": "site"|"work_package"|"schedule","note_carry_word_kind": "withdrawn"|"found","note_item_outcome_kind": "check"|"not_checked"|"reviewed"|"not_applicable","novelty_decision": "confirmed"|"rejected","ocr_zone_origin": "callout"|"rectangle","order_format": "pdf_text_layer"|"xlsx"|"docx"|"dwg","party_kind": "internal"|"external_design_office","piece_kind": "cctp"|"ccap"|"dpgf"|"drawing"|"schedule"|"equipment_schedule"|"technical_note"|"meeting_minutes"|"change_order"|"document_list"|"other"|"regulation"|"mandatory_standard"|"voluntary_standard","pm_question_source": "passage"|"remark"|"entry"|"finding"|"relay","pm_question_status": "open"|"sent"|"answered"|"closed","precedence_basis": "rule"|"human","project_duration": "client_review"|"resubmission_margin"|"reply_time"|"review_cycles","project_duration_source": "entered"|"contract","project_role": "change_manager"|"producer"|"checker"|"approver"|"compliance_officer"|"management"|"administrator","project_setting": "review_codes"|"review_sheet_mapping"|"reply_sheet_template"|"tag_pattern"|"durations"|"remark_due_rule"|"steering_windows"|"calibration","quantity_kind": "length"|"area"|"volume_flow"|"velocity"|"pressure"|"power"|"sound_level"|"ratio"|"flow_per_occupant"|"flow_per_area"|"air_change_rate"|"power_per_area"|"pressure_per_length"|"current"|"voltage"|"apparent_power"|"illuminance"|"device_count"|"duration"|"electric_charge"|"k_factor"|"volume"|"power_per_length"|"specific_fan_power"|"specific_enthalpy"|"adiabatic_factor"|"let_through_energy","question_side": "contractor"|"party","question_status": "open"|"answered"|"closed","reference_mode": "reference_only"|"licensed_text","refusal_cause": "incomplete"|"calculation_to_redo"|"contract_requirement_not_taken_up"|"remark_not_taken_up"|"inconsistent_with_other_document"|"presentation"|"outside_contract"|"already_answered"|"contradicted_by_contract_piece"|"technical_basis_missing"|"request_unclear"|"other","refusal_kind": "index_returned"|"remark_not_accepted","register_kind": "drawing"|"calculation_note"|"datasheet"|"method_statement"|"other"|"points_list","register_status": "to_do"|"in_progress"|"validated","register_value_source": "entered"|"imported","remark_action": "reply_only"|"rework","remark_due_basis": "sheet"|"delay"|"calibrated","remark_due_origin": "entered"|"exported"|"confirmed"|"accepted","remark_follow_status": "open"|"answered"|"closed"|"reopened","remark_sort_origin": "model"|"human","remark_status_source": "review_code"|"written_acceptance"|"meeting_minutes"|"note"|"reply_sent","reply_link_decision": "attached"|"confirmed"|"rejected","reply_link_method": "reference"|"similarity","requirement_cause": "reading"|"change_order","requirement_status": "proposed"|"validated"|"rejected"|"withdrawn","result_kind": "check_result"|"assessment"|"requirement_version"|"intake_file"|"datasheet_row"|"interface_item_version"|"assistant_exchange"|"note_item"|"precedence_decision"|"tag_reading"|"duration_value"|"smoke_reconciliation_item"|"remark_sort"|"lighting_reconciliation_item"|"fire_detection_reconciliation_item"|"sprinkler_reconciliation_item"|"baseline_finding"|"tender_finding"|"tender_item"|"tender_quote_row"|"tender_assistant_exchange"|"load_reconciliation_item"|"points_reconciliation_item"|"site_decision_version"|"deliverable_pairing"|"arrival_finding","reverse_question_outcome": "written"|"failed"|"refused","review_dismiss_reason": "legitimate_difference"|"general_clause"|"covered_elsewhere"|"other","review_finding_kind": "piece_not_received"|"piece_not_listed"|"piece_index_differs"|"article_without_row"|"row_without_article"|"tag_gap"|"index_cited_differs"|"differing_values"|"interface_gap"|"interface_overlap"|"table_total"|"table_velocity"|"table_balance","review_meaning": "accepted"|"resubmit"|"refused","review_pass": "reading"|"piece_list"|"cctp_dpgf"|"tags"|"indices"|"requirements"|"differing_values"|"interfaces"|"tables","review_step_state": "progress"|"done"|"stopped"|"cancelled"|"extended"|"finished","review_triage": "to_triage"|"dismissed"|"question"|"decided","reviewer_kind": "project_manager"|"technical_inspector"|"architect"|"fire_safety_coordinator"|"client_adviser"|"other","search_arm": "glossary"|"reverse_questions"|"reformulation","share_action": "share"|"withdraw","site_decision_kind": "decision"|"action","site_decision_review": "proposed"|"validated"|"rejected","site_decision_state": "open"|"done"|"cancelled","snag_status": "cleared"|"accepted"|"refused"|"reopened","subject_kind": "rule"|"feature","technical_merit": "justified"|"partially_justified"|"unjustified"|"undetermined","tender_dismiss_reason": "legitimate_difference"|"covered_elsewhere"|"out_of_scope"|"other","tender_finding_kind": "piece_differs"|"piece_only_in_tender"|"piece_only_in_baseline"|"article_only_in_tender"|"article_only_in_baseline"|"article_changed"|"row_only_in_tender"|"row_only_in_baseline"|"row_quantity_changed"|"quantity_not_compared"|"row_designation_differs"|"article_without_pricing_line"|"pricing_line_without_price"|"pricing_line_with_mention"|"pricing_line_without_article"|"quantity_differs"|"quantity_units_differ"|"pricing_quantity_not_compared"|"priced_value_differs"|"priced_value_to_compare"|"priced_requirement_unanswered","tender_item_fate_kind": "retained"|"not_retained"|"unknown","tender_item_kind": "assumption"|"exclusion"|"reserve"|"variant"|"option"|"supplier_condition","tender_item_origin": "person"|"llm","tender_item_status": "proposed"|"validated"|"rejected","tender_kind": "tender_document"|"pricing_study"|"takeoff"|"supplier_quote"|"subcontractor_quote"|"technical_memo"|"consultation_qa"|"offer_letter"|"other","tender_pair_decision": "paired"|"no_counterpart"|"undecided","tender_pair_state": "identical"|"different"|"only_in_tender"|"only_in_baseline"|"undecided","tender_pass": "documents_as_priced"|"pricing_coverage"|"priced_equipment","tender_price_state": "filled"|"empty"|"mention"|"unread","tender_reader_cause": "person"|"access_changed","tender_run_end_reason": "done"|"cap"|"stopped_by_person"|"superseded"|"setting_off"|"model_changed"|"no_provider"|"monthly_cap"|"provider_error","tender_scan_outcome": "none"|"proposed"|"refused","tender_source_side": "tender"|"baseline","tender_standing": "internal"|"submitted","tender_triage": "to_triage"|"dismissed"|"watch_point"|"question","trade": "hvac"|"smoke_control"|"electrical_power"|"low_current"|"sprinkler"|"piping"|"other","trade_domain": "hvac_smoke_control"|"electrical_power"|"low_current"|"sprinkler"|"piping","triage_decision": "confirmed"|"rejected"|"duplicate","unvalidated_reply": "empty"|"marked","upload_kind": "drop"|"batch","upload_refusal": "hash_mismatch"|"parts_missing","upload_skip": "known"|"too_large","upload_target": "intake"|"tender"|"deposit","validation_status": "not_validated"|"validated"|"withdrawn","value_source": "passage"|"drawing_zone"|"manual","workflow_stage": "checking"|"approval"|"approved"|"returned"
          }
          CompositeTypes: {
            "dashboard_item": {
                        "metric": string | null,"key": string | null,"item_id": string | null,"label": string | null,"detail": string | null
                      },"duration_observation": {
                        "duration": Database["public"]['Enums']["project_duration"] | null,"work_package_id": string | null,"kind": Database["public"]['Enums']["register_kind"] | null,"start_on": string | null,"end_on": string | null,"value": number | null,"completed": boolean | null,"excluded": boolean | null,"source_id": string | null
                      }
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "account_action_kind": ["disable", "reset_factor"],"api_scope": ["read", "analyse", "upload", "tender_upload"],"approval_line_status": ["validated", "dropped"],"assessment_origin": ["llm", "human"],"assessment_status": ["proposed", "validated", "rejected"],"assurance_level": ["calculation", "formal_proof"],"audit_stratum": ["finding", "no_gap", "not_found", "other"],"audit_verdict": ["agreed", "wrong", "missed"],"baseline_origin": ["human", "migration"],"change_order_status": ["draft", "submitted", "accepted", "refused", "withdrawn"],"check_rule": ["duct_air_velocity_max", "pipe_water_velocity_max", "threshold", "ratio_min", "ratio_max", "sum_balance", "supply_extract_overpressure", "supply_extract_underpressure", "fan_pressure_vs_network", "installed_power_vs_load", "stated_duct_velocity", "coil_power_consistency", "water_flow_consistency", "heat_recovery_efficiency", "classification_match", "smoke_threshold", "smoke_ratio_min", "smoke_ratio_max", "smoke_opening_velocity", "smoke_class_match", "power_balance", "device_rating_vs_design_current", "permissible_current_vs_device", "voltage_drop", "breaking_capacity_vs_short_circuit", "breaking_capacity_vs_impedance", "emergency_illuminance", "sound_level_sum", "sound_room_level", "sound_attenuation_chain", "friction_loss_consistency", "heat_loss_consistency", "power_budget", "battery_autonomy", "loop_capacity", "sprinkler_design_flow", "head_discharge", "sprinkler_pressure_vs_path", "hazen_williams_consistency", "water_supply_vs_demand", "tank_volume", "fire_safety_threshold", "fire_safety_ratio_min", "fire_safety_ratio_max", "fire_safety_sum_balance", "fire_safety_class_match", "fire_safety_pipe_velocity", "transported_power_vs_emitters", "pump_pressure_vs_network", "expansion_vessel", "domestic_simultaneity", "gravity_flow", "insulation_heat_loss_consistency", "fire_safety_duct_air_velocity_max", "fire_safety_supply_extract_overpressure", "fire_safety_supply_extract_underpressure", "fire_safety_fan_pressure_vs_network", "fire_safety_installed_power_vs_load", "fire_safety_stated_duct_velocity", "fire_safety_coil_power_consistency", "fire_safety_water_flow_consistency", "fire_safety_heat_recovery_efficiency", "fire_safety_power_balance", "fire_safety_device_rating_vs_design_current", "fire_safety_permissible_current_vs_device", "fire_safety_voltage_drop", "fire_safety_breaking_capacity_vs_short_circuit", "fire_safety_breaking_capacity_vs_impedance", "fire_safety_sound_level_sum", "fire_safety_sound_room_level", "fire_safety_sound_attenuation_chain", "fire_safety_friction_loss_consistency", "fire_safety_heat_loss_consistency", "fire_safety_transported_power_vs_emitters", "fire_safety_pump_pressure_vs_network", "fire_safety_expansion_vessel", "fire_safety_domestic_simultaneity", "fire_safety_gravity_flow", "fire_safety_insulation_heat_loss_consistency", "coil_enthalpy_consistency", "cumulated_voltage_drop", "valve_pressure_drop_consistency", "sprinkler_heads_flow", "nr_band_limit", "conductor_thermal_withstand", "conductor_section_vs_table", "fire_safety_coil_enthalpy_consistency", "fire_safety_cumulated_voltage_drop", "fire_safety_valve_pressure_drop_consistency", "fire_safety_nr_band_limit", "fire_safety_conductor_thermal_withstand", "fire_safety_conductor_section_vs_table"],"check_state": ["satisfied", "violated", "not_verifiable", "not_checked", "not_applicable"],"checklist_mark": ["handled", "not_applicable", "cleared"],"clause_decision": ["accepted", "refused"],"comparator": ["le", "lt", "ge", "gt"],"contract_status": ["in_scope", "potentially_out_of_scope", "disputed", "undetermined"],"datasheet_flag": ["gap", "within", "to_compare"],"datasheet_outcome": ["compared", "nothing_found", "model_error"],"datasheet_row_kind": ["pair", "no_requirement", "no_characteristic"],"document_language": ["french", "english"],"document_type": ["specification", "review_sheet", "annotated_pdf", "bcf", "reply_sheet", "execution_document", "site_minutes"],"due_source": ["manual"],"edition_basis": ["cited_piece_date", "in_force_today", "human"],"entry_flag_outcome": ["checked", "new_index_started"],"entry_link_kind": ["sizes", "represents", "specifies_equipment_of", "refers_to"],"entry_link_origin": ["manual", "template", "suggestion"],"equipment_flag_cause": ["new_index", "remark"],"equipment_flag_outcome": ["updated", "no_change"],"equipment_flag_via": ["datasheet", "link", "tag"],"equipment_origin": ["manual", "schedule", "dpgf", "note", "drawing"],"feedback_category": ["wrong", "missed", "unclear"],"fragment_phase": ["contract", "change_order", "execution", "review", "site_meeting", "reference"],"grant_action": ["grant", "revoke"],"index_event_kind": ["drafted", "verified", "verification_returned", "approved", "approval_returned", "deposited"],"intake_origin": ["rule", "model", "pattern"],"interface_due_source": ["entered"],"interface_review": ["proposed", "validated", "rejected"],"interface_state": ["to_agree", "agreed", "done", "disputed"],"link_decision": ["confirmed", "rejected"],"mail_event_kind": ["order_sent", "index_returned", "rework_sent", "question_asked", "question_answered", "question_closed", "index_deposited", "order_acknowledged", "clause_decided", "party_question_asked", "party_question_answered"],"mail_security": ["tls", "starttls", "none"],"model_task": ["default", "assistant", "datasheet_comparison", "reply_proposal", "requirement_extraction", "note_inventory", "piece_classification", "interface_proposal", "remark_sort", "offer_item_proposal", "reverse_question", "reformulation", "site_decision_proposal"],"needed_by_need": ["site", "work_package", "schedule"],"note_carry_word_kind": ["withdrawn", "found"],"note_item_outcome_kind": ["check", "not_checked", "reviewed", "not_applicable"],"novelty_decision": ["confirmed", "rejected"],"ocr_zone_origin": ["callout", "rectangle"],"order_format": ["pdf_text_layer", "xlsx", "docx", "dwg"],"party_kind": ["internal", "external_design_office"],"piece_kind": ["cctp", "ccap", "dpgf", "drawing", "schedule", "equipment_schedule", "technical_note", "meeting_minutes", "change_order", "document_list", "other", "regulation", "mandatory_standard", "voluntary_standard"],"pm_question_source": ["passage", "remark", "entry", "finding", "relay"],"pm_question_status": ["open", "sent", "answered", "closed"],"precedence_basis": ["rule", "human"],"project_duration": ["client_review", "resubmission_margin", "reply_time", "review_cycles"],"project_duration_source": ["entered", "contract"],"project_role": ["change_manager", "producer", "checker", "approver", "compliance_officer", "management", "administrator"],"project_setting": ["review_codes", "review_sheet_mapping", "reply_sheet_template", "tag_pattern", "durations", "remark_due_rule", "steering_windows", "calibration"],"quantity_kind": ["length", "area", "volume_flow", "velocity", "pressure", "power", "sound_level", "ratio", "flow_per_occupant", "flow_per_area", "air_change_rate", "power_per_area", "pressure_per_length", "current", "voltage", "apparent_power", "illuminance", "device_count", "duration", "electric_charge", "k_factor", "volume", "power_per_length", "specific_fan_power", "specific_enthalpy", "adiabatic_factor", "let_through_energy"],"question_side": ["contractor", "party"],"question_status": ["open", "answered", "closed"],"reference_mode": ["reference_only", "licensed_text"],"refusal_cause": ["incomplete", "calculation_to_redo", "contract_requirement_not_taken_up", "remark_not_taken_up", "inconsistent_with_other_document", "presentation", "outside_contract", "already_answered", "contradicted_by_contract_piece", "technical_basis_missing", "request_unclear", "other"],"refusal_kind": ["index_returned", "remark_not_accepted"],"register_kind": ["drawing", "calculation_note", "datasheet", "method_statement", "other", "points_list"],"register_status": ["to_do", "in_progress", "validated"],"register_value_source": ["entered", "imported"],"remark_action": ["reply_only", "rework"],"remark_due_basis": ["sheet", "delay", "calibrated"],"remark_due_origin": ["entered", "exported", "confirmed", "accepted"],"remark_follow_status": ["open", "answered", "closed", "reopened"],"remark_sort_origin": ["model", "human"],"remark_status_source": ["review_code", "written_acceptance", "meeting_minutes", "note", "reply_sent"],"reply_link_decision": ["attached", "confirmed", "rejected"],"reply_link_method": ["reference", "similarity"],"requirement_cause": ["reading", "change_order"],"requirement_status": ["proposed", "validated", "rejected", "withdrawn"],"result_kind": ["check_result", "assessment", "requirement_version", "intake_file", "datasheet_row", "interface_item_version", "assistant_exchange", "note_item", "precedence_decision", "tag_reading", "duration_value", "smoke_reconciliation_item", "remark_sort", "lighting_reconciliation_item", "fire_detection_reconciliation_item", "sprinkler_reconciliation_item", "baseline_finding", "tender_finding", "tender_item", "tender_quote_row", "tender_assistant_exchange", "load_reconciliation_item", "points_reconciliation_item", "site_decision_version", "deliverable_pairing", "arrival_finding"],"reverse_question_outcome": ["written", "failed", "refused"],"review_dismiss_reason": ["legitimate_difference", "general_clause", "covered_elsewhere", "other"],"review_finding_kind": ["piece_not_received", "piece_not_listed", "piece_index_differs", "article_without_row", "row_without_article", "tag_gap", "index_cited_differs", "differing_values", "interface_gap", "interface_overlap", "table_total", "table_velocity", "table_balance"],"review_meaning": ["accepted", "resubmit", "refused"],"review_pass": ["reading", "piece_list", "cctp_dpgf", "tags", "indices", "requirements", "differing_values", "interfaces", "tables"],"review_step_state": ["progress", "done", "stopped", "cancelled", "extended", "finished"],"review_triage": ["to_triage", "dismissed", "question", "decided"],"reviewer_kind": ["project_manager", "technical_inspector", "architect", "fire_safety_coordinator", "client_adviser", "other"],"search_arm": ["glossary", "reverse_questions", "reformulation"],"share_action": ["share", "withdraw"],"site_decision_kind": ["decision", "action"],"site_decision_review": ["proposed", "validated", "rejected"],"site_decision_state": ["open", "done", "cancelled"],"snag_status": ["cleared", "accepted", "refused", "reopened"],"subject_kind": ["rule", "feature"],"technical_merit": ["justified", "partially_justified", "unjustified", "undetermined"],"tender_dismiss_reason": ["legitimate_difference", "covered_elsewhere", "out_of_scope", "other"],"tender_finding_kind": ["piece_differs", "piece_only_in_tender", "piece_only_in_baseline", "article_only_in_tender", "article_only_in_baseline", "article_changed", "row_only_in_tender", "row_only_in_baseline", "row_quantity_changed", "quantity_not_compared", "row_designation_differs", "article_without_pricing_line", "pricing_line_without_price", "pricing_line_with_mention", "pricing_line_without_article", "quantity_differs", "quantity_units_differ", "pricing_quantity_not_compared", "priced_value_differs", "priced_value_to_compare", "priced_requirement_unanswered"],"tender_item_fate_kind": ["retained", "not_retained", "unknown"],"tender_item_kind": ["assumption", "exclusion", "reserve", "variant", "option", "supplier_condition"],"tender_item_origin": ["person", "llm"],"tender_item_status": ["proposed", "validated", "rejected"],"tender_kind": ["tender_document", "pricing_study", "takeoff", "supplier_quote", "subcontractor_quote", "technical_memo", "consultation_qa", "offer_letter", "other"],"tender_pair_decision": ["paired", "no_counterpart", "undecided"],"tender_pair_state": ["identical", "different", "only_in_tender", "only_in_baseline", "undecided"],"tender_pass": ["documents_as_priced", "pricing_coverage", "priced_equipment"],"tender_price_state": ["filled", "empty", "mention", "unread"],"tender_reader_cause": ["person", "access_changed"],"tender_run_end_reason": ["done", "cap", "stopped_by_person", "superseded", "setting_off", "model_changed", "no_provider", "monthly_cap", "provider_error"],"tender_scan_outcome": ["none", "proposed", "refused"],"tender_source_side": ["tender", "baseline"],"tender_standing": ["internal", "submitted"],"tender_triage": ["to_triage", "dismissed", "watch_point", "question"],"trade": ["hvac", "smoke_control", "electrical_power", "low_current", "sprinkler", "piping", "other"],"trade_domain": ["hvac_smoke_control", "electrical_power", "low_current", "sprinkler", "piping"],"triage_decision": ["confirmed", "rejected", "duplicate"],"unvalidated_reply": ["empty", "marked"],"upload_kind": ["drop", "batch"],"upload_refusal": ["hash_mismatch", "parts_missing"],"upload_skip": ["known", "too_large"],"upload_target": ["intake", "tender", "deposit"],"validation_status": ["not_validated", "validated", "withdrawn"],"value_source": ["passage", "drawing_zone", "manual"],"workflow_stage": ["checking", "approval", "approved", "returned"]
          }
        }
} as const
