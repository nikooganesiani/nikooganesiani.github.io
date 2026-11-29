import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { StudioRepository } from '../server/studio-repository.mjs';

const argumentsByRpc = {
  enka_studio_edit: ['p_command_id', 'p_editor', 'p_message', 'p_changes', 'p_base_revision'],
  enka_studio_page: ['p_kind', 'p_after', 'p_limit', 'p_at_revision'],
  enka_studio_entry: ['p_kind', 'p_key', 'p_at_revision'],
  enka_studio_product_versions: ['p_entries'],
  enka_studio_catalog_page: ['p_page', 'p_limit', 'p_query', 'p_category', 'p_stock_only', 'p_sort', 'p_translation_only'],
  enka_studio_product_scope: ['p_ids', 'p_at_revision', 'p_include_position', 'p_check_remaining'],
  enka_studio_catalog_metadata: ['p_at_revision'],
  enka_studio_publication_review: ['p_published_revision'],
  enka_studio_history: ['p_before', 'p_limit'],
  enka_studio_legacy_history: ['p_revision'],
  enka_studio_archive_legacy_revision: ['p_revision', 'p_saved_at', 'p_saved_by', 'p_message', 'p_document'],
  enka_studio_changes: ['p_after', 'p_at_revision'],
  enka_studio_link_skus: ['p_products'],
  enka_studio_prepare_search: ['p_revision', 'p_cards'],
  enka_studio_search_candidates: ['p_revision', 'p_locale', 'p_queries', 'p_at', 'p_limit'],
  enka_studio_storefront_listing: ['p_revision', 'p_locale', 'p_at', 'p_filters'],
  enka_studio_enqueue_publication: [
    'p_id', 'p_draft_revision', 'p_template_version', 'p_parent_release_id', 'p_parent_etag', 'p_requested_by'
  ],
  enka_studio_publication: ['p_id'],
  enka_studio_claim_publication: ['p_template_version'],
  enka_studio_renew_publication: ['p_id', 'p_lease_id'],
  enka_studio_checkpoint_publication: ['p_id', 'p_lease_id', 'p_stage', 'p_result']
};

export async function localStudioDatabase(erpDirectory, { operational = false } = {}) {
  const loadERPDependency = createRequire(resolve(erpDirectory, 'package.json'));
  const { PGlite } = loadERPDependency('@electric-sql/pglite');
  const { pg_trgm } = loadERPDependency('@electric-sql/pglite/contrib/pg_trgm');
  const { pgcrypto } = loadERPDependency('@electric-sql/pglite/contrib/pgcrypto');
  const migrationDirectory = resolve(erpDirectory, 'supabase/migrations');
  const allMigrations = (await readdir(migrationDirectory)).filter(file => file.endsWith('.sql')).sort();
  const studioMigrations = allMigrations.filter(file => /^\d{14}_enka_studio_(?:drafts|publication_jobs|search|legacy_history|product_versions|product_directory|product_scope|publication_review|storefront_listing|template_claim|search_query_plans)\.sql$/.test(file));
  if (studioMigrations.length !== 11) throw new Error('Missing a Studio migration');
  const migrations = operational ? allMigrations.filter(file => file !== '20261106145347_enka_telegram_schedule.sql') : studioMigrations;
  const db = await PGlite.create({ extensions: { pg_trgm, ...(operational ? { pgcrypto } : {}) } });
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; create schema extensions;');
    if (operational) await db.exec(`
      create schema auth;
      create extension pgcrypto with schema extensions;
      create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}');
      create function auth.uid() returns uuid language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
          nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid
      $$;
      grant usage on schema auth to anon, authenticated, service_role;
      grant execute on function auth.uid() to anon, authenticated, service_role;
    `);
    for (const file of migrations) await db.exec(await readFile(join(migrationDirectory, file), 'utf8'));
    await db.exec('set role service_role');
  } catch (error) {
    await db.close();
    throw error;
  }
  const call = async (name, args) => {
    if (!Object.hasOwn(argumentsByRpc, name)) throw new Error('Unknown Studio RPC');
    const keys = name === 'enka_studio_claim_publication' && !Object.hasOwn(args, 'p_template_version') ? [] : argumentsByRpc[name];
    const values = keys.map(key => ['p_changes', 'p_cards', 'p_document', 'p_entries', 'p_ids', 'p_filters', 'p_products'].includes(key) ? JSON.stringify(args[key]) : (args[key] ?? null));
    const params = values.map((_, index) => '$' + (index + 1)).join(', ');
    return (await db.query(`select public.${name}(${params}) as result`, values)).rows[0].result;
  };
  return { db, call, repository: new StudioRepository(call) };
}
