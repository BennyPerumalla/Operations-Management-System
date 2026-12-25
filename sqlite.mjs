import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function localStore(filename) {
  mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3500');
  const migration = readFileSync(
    new URL('./drizzle/0000_military_nemesis.sql', import.meta.url),
    'utf8',
  );
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version === 0) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration);
      db.exec('PRAGMA user_version=2;COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } else if (version === 1) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const col of [
        "ALTER TABLE workspaces ADD COLUMN mode text DEFAULT 'demo' NOT NULL",
        'ALTER TABLE workspaces ADD COLUMN tms_key text',
        'ALTER TABLE workspaces ADD COLUMN tms_base_url text',
      ]) {
        try {
          db.exec(col);
        } catch {
          // column already exists
        }
      }
      db.exec(migration);
      db.exec('PRAGMA user_version=2;COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } else if (version !== 2) {
    throw Error('Incompatible database version');
  }
  return {
    prepare(query) {
      const st = db.prepare(query);
      return {
        bind(...args) {
          return {
            first: () => st.get(...args) ?? null,
            run: () => ({ meta: st.run(...args) }),
            all: () => ({ results: st.all(...args) }),
          };
        },
      };
    },
    batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => s.run());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close() {
      db.close();
    },
  };
}
