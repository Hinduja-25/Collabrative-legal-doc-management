// Findings can cite either an exact source file version (file_id + paragraph)
// or an exact saved version of an editable draft (revision_id + block_id).
// `location` is the human label of where the sentence is ("1. Effective date").
// Lawyer corrections can be withdrawn; they stay in history.
export async function up(knex) {
  await knex.schema.alterTable('findings', (t) => {
    t.string('location', 255);
    t.string('document_id', 36).nullable().references('documents.id');
    t.string('branch_id', 36).nullable().references('branches.id');
    t.string('revision_id', 36).nullable().references('revisions.id');
    t.string('block_id', 64);
    t.timestamp('withdrawn_at', { precision: 3 }).nullable();
    t.string('withdrawn_by', 36);
    t.index(['matter_id', 'withdrawn_at']);
  });
}

export async function down(knex) {
  await knex.schema.alterTable('findings', (t) => {
    t.dropForeign(['document_id']);
    t.dropForeign(['branch_id']);
    t.dropForeign(['revision_id']);
    t.dropIndex(['matter_id', 'withdrawn_at']);
    t.dropColumns('location', 'document_id', 'branch_id', 'revision_id', 'block_id', 'withdrawn_at', 'withdrawn_by');
  });
}
