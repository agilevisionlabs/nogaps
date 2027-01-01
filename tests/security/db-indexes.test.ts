import './_env';

import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

interface PgIndexRow {
  tablename: string;
  indexname: string;
  indexdef: string;
}

const REQUIRED_INDEXES: ReadonlyArray<{
  table: string;
  name: string;
  expectedColumns: string;
}> = [
  {
    table: 'page_permissions',
    name: 'page_permissions_workspace_id_principal_id_principal_type_idx',
    expectedColumns: '(workspace_id, principal_id, principal_type)',
  },
  {
    table: 'attachments',
    name: 'attachments_workspace_id_file_path_idx',
    expectedColumns: '(workspace_id, file_path)',
  },
  {
    table: 'attachments',
    name: 'attachments_workspace_id_page_id_idx',
    expectedColumns: '(workspace_id, page_id)',
  },
  {
    table: 'share_links',
    name: 'share_links_page_id_mode_idx',
    expectedColumns: '(page_id, mode)',
  },
  {
    table: 'share_links',
    name: 'share_links_workspace_id_page_id_idx',
    expectedColumns: '(workspace_id, page_id)',
  },
  {
    table: 'workspace_members',
    name: 'workspace_members_user_id_idx',
    expectedColumns: '(user_id)',
  },
  {
    table: 'comments',
    name: 'comments_workspace_id_parent_id_idx',
    expectedColumns: '(workspace_id, parent_id)',
  },
  {
    table: 'webhook_deliveries',
    name: 'webhook_deliveries_workspace_id_endpoint_id_delivered_at_idx',
    expectedColumns: '(workspace_id, webhook_endpoint_id, delivered_at DESC)',
  },
  {
    table: 'github_sync_runs',
    name: 'github_sync_runs_workspace_id_integration_id_started_at_idx',
    expectedColumns: '(workspace_id, integration_id, started_at DESC)',
  },
];

describe('Database composite and lookup indexes', () => {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_ADMIN_URL,
  });

  after(async () => {
    await pool.end();
  });

  it('creates all required composite and lookup indexes in pg_indexes', async () => {
    const { rows } = await pool.query<PgIndexRow>(`
      SELECT tablename, indexname, indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
    `);

    const byName = new Map(rows.map((row) => [row.indexname, row]));

    for (const expected of REQUIRED_INDEXES) {
      const actual = byName.get(expected.name);
      assert.ok(
        actual,
        `Expected index "${expected.name}" on "${expected.table}" to exist in pg_indexes`
      );
      assert.equal(
        actual.tablename,
        expected.table,
        `Index "${expected.name}" should belong to table "${expected.table}"`
      );
      assert.ok(
        actual.indexdef.includes(expected.expectedColumns),
        `Index "${expected.name}" definition "${actual.indexdef}" should include "${expected.expectedColumns}"`
      );
    }
  });

  it('drops duplicate api_keys_key_hash_idx while retaining the unique key_hash index', async () => {
    const { rows } = await pool.query<PgIndexRow>(`
      SELECT tablename, indexname, indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'api_keys'
    `);

    const duplicate = rows.find(
      (row) => row.indexname === 'api_keys_key_hash_idx'
    );
    assert.equal(
      duplicate,
      undefined,
      'Duplicate non-unique index "api_keys_key_hash_idx" should be dropped'
    );

    const uniqueKeyHashIdx = rows.find(
      (row) =>
        row.indexdef.includes('UNIQUE INDEX') &&
        row.indexdef.includes('(key_hash)')
    );
    assert.ok(
      uniqueKeyHashIdx,
      'Unique constraint index on api_keys(key_hash) must remain present'
    );
  });
});
