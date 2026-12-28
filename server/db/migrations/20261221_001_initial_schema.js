// Initial schema. MySQL 8 / InnoDB (row-level locks + transactions), utf8mb4.
// Ids are random UUIDs (char 36) so they cannot be guessed or enumerated.
// The JSON seed labels (e.g. "A-PARTNER") are kept in ext_ref columns only.

const id = (t) => t.string('id', 36).primary();
const ref = (t, name) => t.string(name, 36);

export async function up(knex) {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');
  const ts = (t, name = 'created_at') => t.timestamp(name, { precision: 3 }).notNullable().defaultTo(now);

  // ---------- identity, firms, cases ----------
  await knex.schema.createTable('firms', (t) => {
    id(t);
    t.string('ext_ref', 64).unique();
    t.string('name', 200).notNullable();
    ts(t);
  });

  await knex.schema.createTable('clients', (t) => {
    id(t);
    ref(t, 'firm_id').notNullable().references('firms.id');
    t.string('ext_ref', 64).unique();
    t.string('name', 200).notNullable();
    ts(t);
  });

  await knex.schema.createTable('users', (t) => {
    id(t);
    t.string('ext_ref', 64).unique();
    t.string('name', 200).notNullable();
    t.string('email', 255).notNullable().unique();
    t.string('password_hash', 100).notNullable();
    t.string('title', 100); // e.g. "senior lawyer (partner)" — display only
    ts(t);
  });

  // Firm membership is checked IN ADDITION to case membership.
  // kind=member (employee) or guest (invited outside reviewer).
  await knex.schema.createTable('firm_members', (t) => {
    ref(t, 'firm_id').notNullable().references('firms.id');
    ref(t, 'user_id').notNullable().references('users.id');
    t.enu('kind', ['member', 'guest']).notNullable().defaultTo('member');
    t.boolean('active').notNullable().defaultTo(true);
    ts(t);
    t.primary(['firm_id', 'user_id']);
  });

  await knex.schema.createTable('sessions', (t) => {
    id(t);
    t.string('token_hash', 64).notNullable().unique(); // sha256 of the cookie token
    ref(t, 'user_id').notNullable().references('users.id');
    ts(t);
    t.timestamp('expires_at', { precision: 3 }).notNullable();
    t.timestamp('revoked_at', { precision: 3 }).nullable();
  });

  await knex.schema.createTable('matters', (t) => {
    id(t);
    ref(t, 'firm_id').notNullable().references('firms.id');
    ref(t, 'client_id').notNullable().references('clients.id');
    t.string('ext_ref', 64).unique();
    t.string('name', 200).notNullable();
    t.string('description', 500);
    ts(t);
  });

  // Case permission. Removing a member deletes the row (logged in activity_log).
  await knex.schema.createTable('matter_members', (t) => {
    ref(t, 'matter_id').notNullable().references('matters.id');
    ref(t, 'user_id').notNullable().references('users.id');
    t.enu('role', ['partner', 'editor', 'invited_reviewer']).notNullable();
    ref(t, 'added_by');
    ts(t);
    t.timestamp('updated_at', { precision: 3 }).notNullable().defaultTo(now);
    t.primary(['matter_id', 'user_id']);
    t.index(['user_id']);
  });

  await knex.schema.createTable('invitations', (t) => {
    id(t);
    t.string('token_hash', 64).notNullable().unique(); // only the hash is stored
    ref(t, 'matter_id').notNullable().references('matters.id');
    t.string('email', 255).notNullable();
    t.string('name', 200);
    t.enu('role', ['partner', 'editor', 'invited_reviewer']).notNullable();
    ref(t, 'created_by').notNullable().references('users.id');
    ts(t);
    t.timestamp('expires_at', { precision: 3 }).notNullable();
    t.timestamp('used_at', { precision: 3 }).nullable();
    ref(t, 'used_by');
    t.timestamp('revoked_at', { precision: 3 }).nullable();
  });

  // ---------- files and folders ----------
  await knex.schema.createTable('folders', (t) => {
    id(t);
    ref(t, 'matter_id').notNullable().references('matters.id');
    ref(t, 'parent_id').nullable().references('folders.id');
    t.string('name', 200).notNullable();
    ref(t, 'created_by');
    ts(t);
    t.index(['matter_id', 'parent_id']);
  });

  // Uploaded originals are stored encrypted and never modified.
  await knex.schema.createTable('files', (t) => {
    id(t);
    ref(t, 'matter_id').notNullable().references('matters.id');
    ref(t, 'folder_id').nullable().references('folders.id');
    t.string('name', 255).notNullable();
    t.enu('kind', ['pdf', 'docx']).notNullable();
    t.string('mime', 120).notNullable();
    t.integer('size').unsigned().notNullable();
    t.string('sha256', 64).notNullable();
    t.string('source_id', 64); // logical source, e.g. SRC-AGREEMENT
    t.integer('source_revision').unsigned();
    ref(t, 'replaces_file_id').nullable().references('files.id');
    t.enu('status', ['active', 'superseded', 'archived']).notNullable().defaultTo('active');
    t.string('storage_key', 80).notNullable(); // random file name inside STORAGE_DIR
    t.text('wrapped_key').notNullable(); // per-file data key, encrypted with FILE_MASTER_KEY
    t.string('iv', 32).notNullable();
    t.string('auth_tag', 32).notNullable();
    t.json('import_report'); // what could / could not be imported (Task 2)
    ref(t, 'uploaded_by');
    ts(t);
    t.index(['matter_id', 'source_id']);
  });

  // Extracted text of each source, paragraph by paragraph, for citations + search.
  await knex.schema.createTable('source_paragraphs', (t) => {
    t.bigIncrements('id');
    ref(t, 'file_id').notNullable().references('files.id');
    ref(t, 'matter_id').notNullable().references('matters.id');
    t.integer('idx').unsigned().notNullable();
    t.string('kind', 20).notNullable().defaultTo('paragraph');
    t.text('text').notNullable();
    t.unique(['file_id', 'idx']);
    t.index(['matter_id']);
  });

  // ---------- documents, branches, revisions ----------
  await knex.schema.createTable('documents', (t) => {
    id(t);
    ref(t, 'matter_id').notNullable().references('matters.id');
    t.string('title', 255).notNullable();
    ref(t, 'origin_file_id').nullable().references('files.id');
    ref(t, 'main_branch_id');
    t.integer('next_seq').unsigned().notNullable().defaultTo(1);
    ref(t, 'created_by');
    ts(t);
  });

  await knex.schema.createTable('branches', (t) => {
    id(t);
    ref(t, 'document_id').notNullable().references('documents.id');
    ref(t, 'matter_id').notNullable().references('matters.id');
    t.string('name', 120).notNullable();
    ref(t, 'head_revision_id'); // current content of the branch
    ref(t, 'created_from_revision_id');
    ref(t, 'created_by');
    ts(t);
    t.unique(['document_id', 'name']);
  });

  // Immutable snapshots (since 20261228_003, a working copy may change until it is fixed).
  // kind: import | edit (live autosave) | checkpoint (named "Save version")
  //       | restore | merge | ai | revert | source_import
  await knex.schema.createTable('revisions', (t) => {
    id(t);
    ref(t, 'document_id').notNullable().references('documents.id');
    ref(t, 'branch_id').notNullable().references('branches.id');
    t.integer('seq').unsigned().notNullable(); // human-friendly number per document
    ref(t, 'parent1_id').nullable().references('revisions.id');
    ref(t, 'parent2_id').nullable().references('revisions.id'); // set only for merges
    ref(t, 'author_id').notNullable().references('users.id');
    t.string('kind', 20).notNullable();
    t.string('note', 500);
    t.json('content').notNullable(); // { blocks: [...] }
    t.string('content_hash', 64).notNullable();
    ref(t, 'restored_from_id');
    t.string('idempotency_key', 100).nullable().unique();
    ts(t);
    t.unique(['document_id', 'seq']);
    t.index(['branch_id', 'created_at']);
  });

  // Every live edit op is recorded once. A retried op (same op_id) returns this row.
  await knex.schema.createTable('edit_ops', (t) => {
    t.string('op_id', 64).primary();
    ref(t, 'branch_id').notNullable().references('branches.id');
    ref(t, 'user_id').notNullable().references('users.id');
    t.string('status', 20).notNullable(); // applied | merged | conflict | noop
    ref(t, 'revision_id').nullable();
    t.json('result').notNullable();
    ts(t);
  });

  // Overlapping edits that could not be merged automatically. Both texts are kept.
  await knex.schema.createTable('edit_conflicts', (t) => {
    id(t);
    ref(t, 'branch_id').notNullable().references('branches.id');
    ref(t, 'document_id').notNullable().references('documents.id');
    t.string('block_id', 64).notNullable();
    t.json('base_block');
    t.json('current_block'); // what the server had (already saved)
    t.json('incoming_block'); // what this user sent (kept here, not lost)
    ref(t, 'incoming_user_id').notNullable().references('users.id');
    t.string('op_id', 64);
    t.enu('status', ['open', 'resolved']).notNullable().defaultTo('open');
    t.json('resolution');
    ref(t, 'resolved_by');
    t.timestamp('resolved_at', { precision: 3 }).nullable();
    ts(t);
    t.index(['branch_id', 'status']);
  });

  // ---------- comments and findings ----------
  await knex.schema.createTable('comments', (t) => {
    id(t);
    ref(t, 'matter_id').notNullable().references('matters.id');
    ref(t, 'document_id').notNullable().references('documents.id');
    ref(t, 'branch_id').notNullable().references('branches.id');
    ref(t, 'revision_id').notNullable().references('revisions.id'); // version it was written on
    t.string('block_id', 64).notNullable();
    t.enu('target', ['paragraph', 'passage']).notNullable().defaultTo('paragraph');
    t.text('quote');
    t.integer('start_offset').unsigned();
    t.integer('end_offset').unsigned();
    t.integer('block_position').unsigned(); // position when written, to report moves
    t.text('body').notNullable();
    t.enu('status', ['open', 'resolved']).notNullable().defaultTo('open');
    // ok | moved | changed (quote no longer in the paragraph) | unresolved (paragraph gone)
    t.string('anchor_state', 20).notNullable().defaultTo('ok');
    ref(t, 'copied_from_id'); // when carried over by a merge
    ref(t, 'created_by').notNullable().references('users.id');
    ts(t);
    t.timestamp('updated_at', { precision: 3 }).notNullable().defaultTo(now);
    t.index(['document_id', 'branch_id']);
  });

  await knex.schema.createTable('comment_events', (t) => {
    t.bigIncrements('id');
    ref(t, 'comment_id').notNullable().references('comments.id');
    ref(t, 'actor_id').notNullable().references('users.id');
    t.string('action', 20).notNullable(); // created | resolved | reopened | replied
    t.text('body');
    ts(t);
  });

  // Review table values. kind=document (read from a source), lawyer_correction, unknown.
  await knex.schema.createTable('findings', (t) => {
    id(t);
    ref(t, 'matter_id').notNullable().references('matters.id');
    t.string('field', 40).notNullable();
    t.string('kind', 30).notNullable();
    t.string('value_text', 255); // as written in the source / by the lawyer (null when unknown)
    t.string('value_norm', 100); // normalised for comparison: 2027-06-15, 3000000, 30
    t.boolean('proposed').notNullable().defaultTo(false);
    ref(t, 'file_id').nullable().references('files.id'); // exact source file version
    t.integer('paragraph_idx').unsigned();
    t.text('sentence');
    t.string('note', 500);
    ref(t, 'created_by');
    ts(t);
    t.index(['matter_id', 'field']);
  });

  // ---------- reviews, previews, approvals, merges ----------
  await knex.schema.createTable('review_requests', (t) => {
    id(t);
    ref(t, 'matter_id').notNullable().references('matters.id');
    ref(t, 'document_id').notNullable().references('documents.id');
    ref(t, 'source_branch_id').notNullable().references('branches.id');
    ref(t, 'target_branch_id').notNullable().references('branches.id');
    t.string('title', 200).notNullable();
    t.text('description');
    t.enu('state', ['draft', 'in_review', 'changes_requested', 'approved', 'merged']).notNullable().defaultTo('draft');
    ref(t, 'merged_revision_id');
    ref(t, 'created_by').notNullable().references('users.id');
    ts(t);
    t.timestamp('updated_at', { precision: 3 }).notNullable().defaultTo(now);
  });

  await knex.schema.createTable('review_events', (t) => {
    t.bigIncrements('id');
    ref(t, 'review_request_id').notNullable().references('review_requests.id');
    ref(t, 'actor_id').notNullable().references('users.id');
    t.string('action', 40).notNullable(); // comment | submitted | changes_requested | approved | approval_superseded | merged ...
    t.text('body');
    t.json('meta');
    ts(t);
  });

  await knex.schema.createTable('merge_previews', (t) => {
    id(t);
    ref(t, 'review_request_id').notNullable().references('review_requests.id');
    ref(t, 'base_revision_id').notNullable().references('revisions.id');
    ref(t, 'left_revision_id').notNullable().references('revisions.id'); // target branch head
    ref(t, 'right_revision_id').notNullable().references('revisions.id'); // source branch head
    t.json('clauses').notNullable(); // clause-by-clause result incl. conflicts + resolutions
    t.json('combined'); // combined blocks, null while conflicts are unresolved
    t.string('combined_hash', 64);
    t.enu('status', ['open', 'superseded', 'merged']).notNullable().defaultTo('open');
    ref(t, 'created_by').notNullable().references('users.id');
    ts(t);
    t.timestamp('updated_at', { precision: 3 }).notNullable().defaultTo(now);
  });

  // An approval covers exactly: target head, source head, base and the combined text hash.
  await knex.schema.createTable('approvals', (t) => {
    id(t);
    ref(t, 'review_request_id').notNullable().references('review_requests.id');
    ref(t, 'preview_id').notNullable().references('merge_previews.id');
    ref(t, 'left_revision_id').notNullable();
    ref(t, 'right_revision_id').notNullable();
    ref(t, 'base_revision_id').notNullable();
    t.string('combined_hash', 64).notNullable();
    ref(t, 'approver_id').notNullable().references('users.id');
    t.enu('status', ['valid', 'superseded', 'used']).notNullable().defaultTo('valid');
    t.string('superseded_reason', 300);
    t.string('idempotency_key', 100).nullable().unique();
    ts(t);
  });

  await knex.schema.createTable('merges', (t) => {
    id(t);
    ref(t, 'review_request_id').notNullable().references('review_requests.id');
    ref(t, 'preview_id').notNullable().references('merge_previews.id');
    ref(t, 'approval_id').notNullable().references('approvals.id').unique(); // one merge per approval
    ref(t, 'result_revision_id').notNullable().references('revisions.id');
    ref(t, 'base_revision_id').notNullable();
    ref(t, 'left_revision_id').notNullable();
    ref(t, 'right_revision_id').notNullable();
    t.string('idempotency_key', 100).nullable().unique();
    ref(t, 'merged_by').notNullable().references('users.id');
    ts(t);
  });

  // ---------- AI ----------
  await knex.schema.createTable('ai_context_items', (t) => {
    id(t);
    ref(t, 'matter_id').notNullable().references('matters.id');
    t.string('title', 200).notNullable();
    t.text('text').notNullable();
    ref(t, 'source_file_id').nullable().references('files.id');
    t.integer('source_paragraph_idx').unsigned();
    t.integer('version').unsigned().notNullable().defaultTo(1);
    t.timestamp('deleted_at', { precision: 3 }).nullable();
    ref(t, 'created_by');
    ref(t, 'updated_by');
    ts(t);
    t.timestamp('updated_at', { precision: 3 }).notNullable().defaultTo(now);
  });

  await knex.schema.createTable('ai_requests', (t) => {
    id(t);
    ref(t, 'matter_id').notNullable().references('matters.id');
    ref(t, 'document_id').notNullable().references('documents.id');
    ref(t, 'branch_id').notNullable().references('branches.id');
    ref(t, 'input_revision_id').notNullable().references('revisions.id');
    t.string('block_id', 64).notNullable();
    t.text('block_text').notNullable(); // paragraph text when the request started
    t.text('selection_text').notNullable();
    t.integer('selection_start').unsigned().notNullable();
    t.integer('selection_end').unsigned().notNullable();
    t.string('instruction', 500).notNullable();
    t.json('context_snapshot').notNullable(); // [{id, version, title}] used for this request
    t.string('service', 60).notNullable();
    t.string('scenario', 40); // demo behaviour (ai_cases.json id)
    t.string('state', 30).notNullable();
    t.integer('current_attempt_no').unsigned().notNullable().defaultTo(1);
    t.string('status_reason', 500);
    ref(t, 'created_by').notNullable().references('users.id');
    ts(t);
    t.timestamp('updated_at', { precision: 3 }).notNullable().defaultTo(now);
  });

  await knex.schema.createTable('ai_attempts', (t) => {
    id(t);
    ref(t, 'request_id').notNullable().references('ai_requests.id');
    t.integer('attempt_no').unsigned().notNullable();
    t.string('attempt_token', 64).notNullable().unique(); // reply must carry this token
    t.string('state', 30).notNullable();
    t.integer('progress').unsigned().notNullable().defaultTo(0);
    t.string('error', 300);
    t.integer('replies_received').unsigned().notNullable().defaultTo(0);
    ts(t);
    t.timestamp('updated_at', { precision: 3 }).notNullable().defaultTo(now);
    t.unique(['request_id', 'attempt_no']);
  });

  await knex.schema.createTable('ai_proposals', (t) => {
    id(t);
    ref(t, 'request_id').notNullable().references('ai_requests.id');
    ref(t, 'attempt_id').notNullable().references('ai_attempts.id').unique(); // duplicate replies -> same proposal
    t.text('old_text').notNullable();
    t.text('proposed_text').notNullable();
    t.json('source_refs');
    t.enu('status', ['pending', 'accepted', 'rejected', 'stale', 'undone']).notNullable().defaultTo('pending');
    t.string('status_reason', 500);
    ref(t, 'applied_revision_id').nullable().unique(); // a proposal applies at most once
    ref(t, 'undo_revision_id').nullable();
    ref(t, 'decided_by');
    t.timestamp('decided_at', { precision: 3 }).nullable();
    ts(t);
  });

  await knex.schema.createTable('ai_feedback', (t) => {
    t.bigIncrements('id');
    ref(t, 'request_id').notNullable().references('ai_requests.id');
    ref(t, 'user_id').notNullable().references('users.id');
    t.enu('rating', ['up', 'down']).notNullable();
    t.string('note', 500);
    ts(t);
  });

  // Every outbound AI call (allowed or blocked). Ids and counts only, never text.
  await knex.schema.createTable('ai_outbound_log', (t) => {
    t.bigIncrements('id');
    ref(t, 'request_id');
    ref(t, 'matter_id');
    t.string('service', 60).notNullable();
    t.boolean('allowed').notNullable();
    t.json('data_summary');
    ts(t);
  });

  // ---------- audit ----------
  // Who did what, in which case, on which version. Never stores document text.
  await knex.schema.createTable('activity_log', (t) => {
    t.bigIncrements('id');
    ref(t, 'matter_id');
    ref(t, 'actor_id');
    t.string('action', 60).notNullable();
    t.string('target_type', 40);
    t.string('target_id', 64);
    ref(t, 'document_id');
    ref(t, 'branch_id');
    ref(t, 'revision_id');
    t.json('meta');
    ts(t);
    t.index(['matter_id', 'created_at']);
  });
}

export async function down(knex) {
  const tables = [
    'activity_log', 'ai_outbound_log', 'ai_feedback', 'ai_proposals', 'ai_attempts', 'ai_requests',
    'ai_context_items', 'merges', 'approvals', 'merge_previews', 'review_events', 'review_requests',
    'findings', 'comment_events', 'comments', 'edit_conflicts', 'edit_ops', 'revisions', 'branches',
    'documents', 'source_paragraphs', 'files', 'folders', 'invitations', 'matter_members', 'matters',
    'sessions', 'firm_members', 'users', 'clients', 'firms',
  ];
  for (const t of tables) await knex.schema.dropTableIfExists(t);
}
