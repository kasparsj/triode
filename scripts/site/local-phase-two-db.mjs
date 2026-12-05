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
    const migrations = await Promise.all(["0001_accounts.sql", "0002_private_sketches.sql", "0003_publications.sql"].map((name) =>
      readFile(new URL("../../site/accounts/migrations/" + name, import.meta.url), "utf8")
    ));
    database.exec("BEGIN IMMEDIATE");
    try {
      const { user_version: version } = database.prepare("PRAGMA user_version").get();
      if (version > migrations.length) throw new Error("Unsupported local account database version");
      for (let index = version; index < migrations.length; index++) database.exec(migrations[index]);
      database.exec("PRAGMA user_version = " + migrations.length);
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
    return { DB: sqliteD1(database), close: () => database.close() };
  } catch (error) {
    database.close();
    throw error;
  }
}
