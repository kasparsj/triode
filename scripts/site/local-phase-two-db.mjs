import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

function sqliteD1(database) {
  function prepare(sql, params = []) {
    const statement = database.prepare(sql);
    const results = () => ({ results: statement.all(...params) });
    return {
      bind: (...values) => prepare(sql, values),
      first: () => statement.get(...params) ?? null,
      all: results,
      run: () => ({ meta: { changes: Number(statement.run(...params).changes) } }),
    };
  }
  return {
    prepare,
    batch(statements) {
      database.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.all());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

export async function openPhaseTwoDatabase(filename = ":memory:") {
  const database = new DatabaseSync(filename);
  try {
    const migration = await readFile(new URL("../../site/accounts/migrations/0001_accounts.sql", import.meta.url), "utf8");
    database.exec(migration);
    return { DB: sqliteD1(database), close: () => database.close() };
  } catch (error) {
    database.close();
    throw error;
  }
}
