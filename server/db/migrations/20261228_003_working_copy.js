// Working copy: autosaves update ONE row per branch instead of adding a version
// each time. The row is a normal revision with working = true until it is fixed
// (see docs/revisions.js); after that it never changes. Existing rows are fixed.
export async function up(knex) {
  await knex.schema.alterTable('revisions', (t) => {
    t.boolean('working').notNullable().defaultTo(false);
    // Goes up on every autosave, so browsers can order updates that share a version number.
    t.integer('save_count').unsigned().notNullable().defaultTo(0);
    t.timestamp('started_at', { precision: 3 }).nullable(); // first autosave in this working copy
    t.json('editor_ids').nullable(); // everyone whose edits it contains
  });
}

export async function down(knex) {
  await knex.schema.alterTable('revisions', (t) => t.dropColumns('working', 'save_count', 'started_at', 'editor_ids'));
}
