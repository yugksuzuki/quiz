// Adapta o cliente do Turso (libSQL) à mesma interface do D1 usada em worker/index.js.
export function d1(client) {
  const plain = row => (row ? Object.fromEntries(Object.entries(row)) : null);
  return {
    prepare(sql) {
      let args = [];
      const statement = {
        bind(...values) {
          args = values;
          return statement;
        },
        async first() {
          const result = await client.execute({ sql, args });
          return plain(result.rows[0]);
        },
        async all() {
          const result = await client.execute({ sql, args });
          return { results: result.rows.map(plain) };
        },
        async run() {
          const result = await client.execute({ sql, args });
          return { meta: { changes: result.rowsAffected } };
        },
      };
      return statement;
    },
  };
}
