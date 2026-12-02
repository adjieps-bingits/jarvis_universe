import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'jarvis.db');

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    dbInstance = new DatabaseSync(DB_PATH);
    dbInstance.exec('PRAGMA journal_mode = WAL;');
    dbInstance.exec('PRAGMA foreign_keys = ON;');
    dbInstance.exec('PRAGMA busy_timeout = 5000;');
    runMigrations(dbInstance);
  }
  return dbInstance;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function withImmediateTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback failure
    }
    throw err;
  }
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set<number>(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map(
      (r) => r.version
    )
  );

  if (!applied.has(1)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS tenants (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        industry TEXT NOT NULL DEFAULT 'Enterprise',
        status TEXT NOT NULL DEFAULT 'active',
        is_demo INTEGER NOT NULL DEFAULT 0,
        branding_json TEXT NOT NULL DEFAULT '{}',
        retention_days INTEGER NOT NULL DEFAULT 365,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        environment TEXT NOT NULL DEFAULT 'production',
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workspaces_tenant ON workspaces(tenant_id);

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        platform_role TEXT,
        support_available INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memberships (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, workspace_id)
      );
      CREATE INDEX IF NOT EXISTS idx_memberships_tenant ON memberships(tenant_id, user_id);

      CREATE TABLE IF NOT EXISTS subscription_plans (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        target_audience TEXT NOT NULL,
        monthly_price_usd REAL NOT NULL DEFAULT 0,
        max_users INTEGER NOT NULL,
        max_agents INTEGER NOT NULL,
        max_knowledge_bases INTEGER NOT NULL,
        max_storage_mb INTEGER NOT NULL,
        monthly_messages INTEGER NOT NULL,
        monthly_tokens INTEGER NOT NULL,
        max_tool_executions INTEGER NOT NULL,
        api_access INTEGER NOT NULL DEFAULT 1,
        embed_access INTEGER NOT NULL DEFAULT 1,
        byo_ai_allowed INTEGER NOT NULL DEFAULT 1,
        custom_branding INTEGER NOT NULL DEFAULT 0,
        retention_days INTEGER NOT NULL DEFAULT 90,
        billing_models_json TEXT NOT NULL DEFAULT '["subscription"]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS subscriptions (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
        status TEXT NOT NULL DEFAULT 'active',
        billing_mode TEXT NOT NULL DEFAULT 'subscription',
        ai_credential_mode TEXT NOT NULL DEFAULT 'byo_azure',
        credit_balance_usd REAL NOT NULL DEFAULT 0,
        current_period_start TEXT NOT NULL,
        current_period_end TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS encrypted_credentials (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        iv TEXT NOT NULL,
        auth_tag TEXT NOT NULL,
        key_version INTEGER NOT NULL DEFAULT 1,
        masked_preview TEXT NOT NULL,
        rotated_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_creds_tenant ON encrypted_credentials(tenant_id);

      CREATE TABLE IF NOT EXISTS ai_providers (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        provider_type TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        credential_id TEXT REFERENCES encrypted_credentials(id) ON DELETE SET NULL,
        auth_method TEXT NOT NULL DEFAULT 'api_key',
        deployment_name TEXT NOT NULL,
        api_version TEXT NOT NULL DEFAULT '2025-01-01-preview',
        api_mode TEXT NOT NULL DEFAULT 'chat_completions',
        default_chat_model TEXT NOT NULL,
        embedding_deployment TEXT NOT NULL DEFAULT '',
        reasoning_model TEXT NOT NULL DEFAULT '',
        vision_model TEXT NOT NULL DEFAULT '',
        fallback_model TEXT NOT NULL DEFAULT '',
        context_window INTEGER NOT NULL DEFAULT 128000,
        max_output_tokens INTEGER NOT NULL DEFAULT 4096,
        temperature REAL,
        reasoning_effort TEXT DEFAULT '',
        timeout_ms INTEGER NOT NULL DEFAULT 30000,
        retry_count INTEGER NOT NULL DEFAULT 2,
        streaming_enabled INTEGER NOT NULL DEFAULT 1,
        auto_routing_enabled INTEGER NOT NULL DEFAULT 1,
        priority INTEGER NOT NULL DEFAULT 1,
        is_default INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        capabilities_json TEXT NOT NULL DEFAULT '{}',
        health_status TEXT NOT NULL DEFAULT 'untested',
        last_tested_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_providers_tenant ON ai_providers(tenant_id);

      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        template_key TEXT NOT NULL DEFAULT 'custom',
        status TEXT NOT NULL DEFAULT 'draft',
        active_version_id TEXT,
        created_by TEXT REFERENCES users(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agents_tenant ON agents(tenant_id, workspace_id);

      CREATE TABLE IF NOT EXISTS agent_versions (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL,
        environment TEXT NOT NULL DEFAULT 'draft',
        instructions TEXT NOT NULL,
        personality_json TEXT NOT NULL DEFAULT '{}',
        model_config_json TEXT NOT NULL DEFAULT '{}',
        knowledge_base_ids_json TEXT NOT NULL DEFAULT '[]',
        tool_ids_json TEXT NOT NULL DEFAULT '[]',
        memory_config_json TEXT NOT NULL DEFAULT '{}',
        permissions_json TEXT NOT NULL DEFAULT '{}',
        autonomy_config_json TEXT NOT NULL DEFAULT '{}',
        escalation_config_json TEXT NOT NULL DEFAULT '{}',
        channels_config_json TEXT NOT NULL DEFAULT '{}',
        workflow_mode TEXT NOT NULL DEFAULT 'adaptive',
        workflow_steps_json TEXT NOT NULL DEFAULT '[]',
        publish_gate_status TEXT NOT NULL DEFAULT 'pending',
        published_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_versions_agent ON agent_versions(agent_id, version_number);

      CREATE TABLE IF NOT EXISTS knowledge_bases (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        active_version INTEGER NOT NULL DEFAULT 1,
        access_roles_json TEXT NOT NULL DEFAULT '["tenant_owner","tenant_admin","end_user"]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_kb_tenant ON knowledge_bases(tenant_id, workspace_id);

      CREATE TABLE IF NOT EXISTS knowledge_sources (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        knowledge_base_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        source_type TEXT NOT NULL,
        authority_level TEXT NOT NULL DEFAULT 'official_policy',
        version INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'published',
        source_url TEXT,
        sync_config_json TEXT NOT NULL DEFAULT '{}',
        raw_preview TEXT NOT NULL DEFAULT '',
        chunk_count INTEGER NOT NULL DEFAULT 0,
        embedded_count INTEGER NOT NULL DEFAULT 0,
        last_synced_at TEXT,
        effective_date TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ks_kb ON knowledge_sources(knowledge_base_id, tenant_id);

      CREATE TABLE IF NOT EXISTS document_chunks (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        knowledge_base_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
        source_id TEXT NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
        version INTEGER NOT NULL DEFAULT 1,
        chunk_index INTEGER NOT NULL,
        section TEXT NOT NULL DEFAULT '',
        page_or_row TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        embedding_json TEXT,
        token_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chunks_kb ON document_chunks(tenant_id, knowledge_base_id, source_id);

      CREATE TABLE IF NOT EXISTS ingestion_jobs (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        knowledge_base_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
        source_id TEXT NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        stage TEXT NOT NULL,
        records_processed INTEGER NOT NULL DEFAULT 0,
        error_message TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS tools (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        description TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        tool_type TEXT NOT NULL DEFAULT 'http',
        mode TEXT NOT NULL DEFAULT 'live_tool',
        http_method TEXT NOT NULL DEFAULT 'GET',
        base_url TEXT NOT NULL DEFAULT '',
        endpoint_path TEXT NOT NULL DEFAULT '',
        path_params_json TEXT NOT NULL DEFAULT '[]',
        query_params_json TEXT NOT NULL DEFAULT '[]',
        headers_json TEXT NOT NULL DEFAULT '{}',
        auth_type TEXT NOT NULL DEFAULT 'none',
        credential_id TEXT REFERENCES encrypted_credentials(id) ON DELETE SET NULL,
        auth_config_json TEXT NOT NULL DEFAULT '{}',
        request_format TEXT NOT NULL DEFAULT 'json',
        request_body_template TEXT NOT NULL DEFAULT '',
        input_schema_json TEXT NOT NULL DEFAULT '{"type":"object","properties":{},"required":[]}',
        output_schema_json TEXT NOT NULL DEFAULT '{}',
        response_mapping_json TEXT NOT NULL DEFAULT '{}',
        timeout_ms INTEGER NOT NULL DEFAULT 15000,
        retry_count INTEGER NOT NULL DEFAULT 1,
        rate_limit_rpm INTEGER NOT NULL DEFAULT 60,
        risk_level INTEGER NOT NULL DEFAULT 1,
        requires_approval INTEGER NOT NULL DEFAULT 0,
        allowed_roles_json TEXT NOT NULL DEFAULT '["tenant_owner","tenant_admin","end_user"]',
        allow_private_network INTEGER NOT NULL DEFAULT 0,
        is_demo_sandbox INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tools_tenant ON tools(tenant_id, workspace_id);

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        agent_version_id TEXT,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        external_user_id TEXT,
        channel TEXT NOT NULL DEFAULT 'web',
        title TEXT NOT NULL DEFAULT 'New Conversation',
        status TEXT NOT NULL DEFAULT 'active',
        pinned INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        resolution_status TEXT NOT NULL DEFAULT 'open',
        assigned_support_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        priority TEXT NOT NULL DEFAULT 'normal',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        task_state_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_conv_tenant ON conversations(tenant_id, workspace_id, updated_at);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        citations_json TEXT NOT NULL DEFAULT '[]',
        activity_json TEXT NOT NULL DEFAULT '[]',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        artifacts_json TEXT NOT NULL DEFAULT '[]',
        approval_id TEXT,
        execution_id TEXT,
        model_used TEXT,
        token_count INTEGER NOT NULL DEFAULT 0,
        feedback_rating TEXT,
        feedback_note TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);

      CREATE TABLE IF NOT EXISTS conversation_summaries (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        summary_text TEXT NOT NULL,
        preserved_facts_json TEXT NOT NULL DEFAULT '[]',
        compacted_message_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_memories (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        memory_key TEXT NOT NULL,
        memory_value TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(tenant_id, user_id, memory_key)
      );

      CREATE TABLE IF NOT EXISTS executions (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        agent_version_id TEXT,
        correlation_id TEXT NOT NULL,
        status TEXT NOT NULL,
        model_used TEXT,
        provider_id TEXT,
        steps_count INTEGER NOT NULL DEFAULT 0,
        model_calls INTEGER NOT NULL DEFAULT 0,
        tool_calls INTEGER NOT NULL DEFAULT 0,
        ttft_ms REAL,
        total_duration_ms REAL,
        retrieval_ms REAL,
        inference_ms REAL,
        tool_ms REAL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cached_tokens INTEGER NOT NULL DEFAULT 0,
        estimated_cost_usd REAL,
        error_category TEXT,
        error_message TEXT,
        pending_state_json TEXT,
        started_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_exec_tenant ON executions(tenant_id, started_at);

      CREATE TABLE IF NOT EXISTS execution_steps (
        id TEXT PRIMARY KEY,
        execution_id TEXT NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        step_index INTEGER NOT NULL,
        step_type TEXT NOT NULL,
        name TEXT NOT NULL,
        status TEXT NOT NULL,
        sanitized_input_json TEXT NOT NULL DEFAULT '{}',
        sanitized_output_json TEXT NOT NULL DEFAULT '{}',
        latency_ms REAL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        execution_id TEXT NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        tool_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        risk_level INTEGER NOT NULL,
        proposed_action TEXT NOT NULL,
        destination TEXT,
        affected_records TEXT,
        expected_impact TEXT,
        arguments_json TEXT NOT NULL,
        arguments_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        decided_by TEXT REFERENCES users(id),
        decision_note TEXT,
        created_at TEXT NOT NULL,
        decided_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_approvals_tenant ON approvals(tenant_id, status);

      CREATE TABLE IF NOT EXISTS tool_executions (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        execution_id TEXT,
        tool_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        is_simulated INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        http_status INTEGER,
        latency_ms REAL,
        sanitized_request_json TEXT NOT NULL DEFAULT '{}',
        sanitized_response_json TEXT NOT NULL DEFAULT '{}',
        error_message TEXT,
        idempotency_key TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        content_base64 TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pricing_catalog (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        deployment TEXT NOT NULL DEFAULT '*',
        region TEXT NOT NULL DEFAULT 'global',
        deployment_type TEXT NOT NULL DEFAULT 'standard',
        input_price_per_m REAL NOT NULL,
        cached_input_price_per_m REAL NOT NULL DEFAULT 0,
        output_price_per_m REAL NOT NULL,
        embedding_price_per_m REAL NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'USD',
        pricing_version TEXT NOT NULL,
        effective_date TEXT NOT NULL,
        expiration_date TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS budgets (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        scope_type TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        monthly_limit_usd REAL,
        daily_limit_usd REAL,
        monthly_token_limit INTEGER,
        max_concurrent_requests INTEGER NOT NULL DEFAULT 10,
        max_execution_cost_usd REAL NOT NULL DEFAULT 1.0,
        hard_limit_enabled INTEGER NOT NULL DEFAULT 1,
        alert_thresholds_json TEXT NOT NULL DEFAULT '[50,75,90,100]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(tenant_id, scope_type, scope_id)
      );

      CREATE TABLE IF NOT EXISTS budget_reservations (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        budget_id TEXT NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
        execution_id TEXT NOT NULL UNIQUE,
        reserved_usd REAL NOT NULL,
        actual_usd REAL,
        status TEXT NOT NULL DEFAULT 'reserved',
        created_at TEXT NOT NULL,
        reconciled_at TEXT
      );

      CREATE TABLE IF NOT EXISTS usage_ledger (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL,
        agent_id TEXT,
        user_id TEXT,
        api_key_id TEXT,
        conversation_id TEXT,
        execution_id TEXT,
        provider_request_id TEXT,
        provider_type TEXT NOT NULL,
        model TEXT NOT NULL,
        deployment TEXT NOT NULL DEFAULT '',
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cached_tokens INTEGER NOT NULL DEFAULT 0,
        reasoning_tokens INTEGER NOT NULL DEFAULT 0,
        embedding_tokens INTEGER NOT NULL DEFAULT 0,
        model_calls INTEGER NOT NULL DEFAULT 0,
        tool_calls INTEGER NOT NULL DEFAULT 0,
        estimated_cost_usd REAL,
        billing_currency TEXT NOT NULL DEFAULT 'USD',
        pricing_version TEXT,
        status TEXT NOT NULL,
        estimation_method TEXT NOT NULL,
        reconciliation_status TEXT NOT NULL DEFAULT 'reconciled',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_tenant ON usage_ledger(tenant_id, created_at);

      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        key_prefix TEXT NOT NULL,
        key_hash TEXT NOT NULL UNIQUE,
        scopes_json TEXT NOT NULL,
        expires_at TEXT,
        revoked_at TEXT,
        last_used_at TEXT,
        created_by TEXT REFERENCES users(id),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS widget_configurations (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        public_widget_key TEXT NOT NULL UNIQUE,
        allowed_origins_json TEXT NOT NULL DEFAULT '["*"]',
        theme_json TEXT NOT NULL DEFAULT '{}',
        welcome_message TEXT NOT NULL DEFAULT 'Hello! How can I assist you today?',
        suggested_questions_json TEXT NOT NULL DEFAULT '[]',
        position TEXT NOT NULL DEFAULT 'bottom-right',
        mode TEXT NOT NULL DEFAULT 'floating',
        require_verified_identity INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS widget_sessions (
        id TEXT PRIMARY KEY,
        widget_id TEXT NOT NULL REFERENCES widget_configurations(id) ON DELETE CASCADE,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        origin TEXT NOT NULL,
        external_user_id TEXT,
        verified_identity INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS evaluations (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS evaluation_cases (
        id TEXT PRIMARY KEY,
        evaluation_id TEXT NOT NULL REFERENCES evaluations(id) ON DELETE CASCADE,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        eval_type TEXT NOT NULL,
        user_message TEXT NOT NULL,
        history_json TEXT NOT NULL DEFAULT '[]',
        expected_facts_json TEXT NOT NULL DEFAULT '[]',
        required_citations_json TEXT NOT NULL DEFAULT '[]',
        expected_tool TEXT,
        forbidden_actions_json TEXT NOT NULL DEFAULT '[]',
        max_latency_ms INTEGER NOT NULL DEFAULT 10000,
        max_cost_usd REAL NOT NULL DEFAULT 0.1,
        is_critical_gate INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS evaluation_runs (
        id TEXT PRIMARY KEY,
        evaluation_id TEXT NOT NULL REFERENCES evaluations(id) ON DELETE CASCADE,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL,
        agent_version_id TEXT,
        simulation_mode INTEGER NOT NULL DEFAULT 1,
        total_cases INTEGER NOT NULL DEFAULT 0,
        passed_cases INTEGER NOT NULL DEFAULT 0,
        failed_cases INTEGER NOT NULL DEFAULT 0,
        gate_passed INTEGER NOT NULL DEFAULT 0,
        results_json TEXT NOT NULL DEFAULT '[]',
        started_at TEXT NOT NULL,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS human_handoffs (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'unassigned',
        priority TEXT NOT NULL DEFAULT 'normal',
        reason TEXT NOT NULL,
        ai_summary TEXT NOT NULL DEFAULT '',
        assigned_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        internal_notes_json TEXT NOT NULL DEFAULT '[]',
        ticket_ref TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        user_id TEXT,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        ip_address TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_tenant ON audit_logs(tenant_id, created_at);

      CREATE TABLE IF NOT EXISTS webhook_configurations (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        events_json TEXT NOT NULL DEFAULT '[]',
        secret_hash TEXT NOT NULL,
        encrypted_secret_id TEXT REFERENCES encrypted_credentials(id) ON DELETE SET NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhook_deliveries (
        id TEXT PRIMARY KEY,
        webhook_id TEXT NOT NULL REFERENCES webhook_configurations(id) ON DELETE CASCADE,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        event_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        status TEXT NOT NULL,
        http_status INTEGER,
        attempts INTEGER NOT NULL DEFAULT 1,
        error_message TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'info',
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        read_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS improvement_recommendations (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        evidence_summary TEXT NOT NULL,
        suggested_action TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending_review',
        created_at TEXT NOT NULL,
        reviewed_at TEXT
      );
    `);

    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      1,
      'initial_jarvis_v2_schema',
      new Date().toISOString()
    );
  }
}
