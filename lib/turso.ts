import { createClient, Client } from '@libsql/client/web';

function sanitizeTableName(tableName: string): string {
  return tableName.replace(/[^a-zA-Z0-9_]/g, '');
}

/** Row identity = primary key columns (`IS ?` handles NULL-safe equality). */
export function getRowIdentifier(columns: { name: string; pk: number }[], row: Record<string, any>): { whereSql: string; args: any[]; columnNames: string[] } | null {
  const pkCols = columns.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk);
  if (pkCols.length === 0) return null;
  return {
    whereSql: pkCols.map((c) => `"${c.name}" IS ?`).join(' AND '),
    args: pkCols.map((c) => row[c.name]),
    columnNames: pkCols.map((c) => c.name),
  };
}

export async function insertRow(url: string, authToken: string, tableName: string, columns: string[], values: any[]) {
  const client = getTursoClient(url, authToken);
  try {
    const quoted = columns.map((c) => `"${c}"`).join(', ');
    const placeholders = columns.map(() => '?').join(', ');
    return await client.execute({
      sql: `INSERT INTO "${sanitizeTableName(tableName)}" (${quoted}) VALUES (${placeholders});`,
      args: values,
    });
  } finally {
    client.close();
  }
}

export async function updateRow(
  url: string,
  authToken: string,
  tableName: string,
  pkWhereSql: string,
  pkArgs: any[],
  setColumns: string[],
  setValues: any[]
) {
  const client = getTursoClient(url, authToken);
  try {
    const sets = setColumns.map((c) => `"${c}" = ?`).join(', ');
    return await client.execute({
      sql: `UPDATE "${sanitizeTableName(tableName)}" SET ${sets} WHERE ${pkWhereSql};`,
      args: [...setValues, ...pkArgs],
    });
  } finally {
    client.close();
  }
}

export async function deleteRow(url: string, authToken: string, tableName: string, pkWhereSql: string, pkArgs: any[]) {
  const client = getTursoClient(url, authToken);
  try {
    return await client.execute({
      sql: `DELETE FROM "${sanitizeTableName(tableName)}" WHERE ${pkWhereSql};`,
      args: pkArgs,
    });
  } finally {
    client.close();
  }
}

export function getTursoClient(url: string, authToken: string): Client {
  let cleanUrl = url.trim();
  if (cleanUrl.startsWith('libsql://')) {
    cleanUrl = cleanUrl.replace('libsql://', 'https://');
  } else if (!cleanUrl.startsWith('https://') && !cleanUrl.startsWith('http://')) {
    cleanUrl = `https://${cleanUrl}`;
  }
  return createClient({
    url: cleanUrl,
    authToken: authToken.trim(),
  });
}

export interface TableColumn {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: any;
  pk: number;
}

export async function fetchTables(url: string, authToken: string): Promise<string[]> {
  const client = getTursoClient(url, authToken);
  try {
    const result = await client.execute(`
      SELECT name FROM sqlite_master 
      WHERE type='table' 
        AND name NOT LIKE 'sqlite_%' 
        AND name NOT LIKE '_prisma_%'
      ORDER BY name ASC;
    `);
    return result.rows.map((row) => String(row.name));
  } finally {
    client.close();
  }
}

export async function fetchTableData(
  url: string,
  authToken: string,
  tableName: string,
  page = 1,
  pageSize = 50
) {
  const client = getTursoClient(url, authToken);
  try {
    // Sanitize table name to prevent basic SQL injection
    const safeTable = tableName.replace(/[^a-zA-Z0-9_]/g, '');
    
    // 1. Get Table Schema Info
    const schemaResult = await client.execute(`PRAGMA table_info("${safeTable}");`);
    const columns: TableColumn[] = schemaResult.rows.map((row) => ({
      cid: Number(row.cid),
      name: String(row.name),
      type: String(row.type),
      notnull: Number(row.notnull),
      dflt_value: row.dflt_value,
      pk: Number(row.pk),
    }));

    // 2. Count Total Rows
    const countResult = await client.execute(`SELECT COUNT(*) as total FROM "${safeTable}";`);
    const totalRows = Number(countResult.rows[0]?.total || 0);

    // 3. Fetch Rows with Offset
    const offset = (page - 1) * pageSize;
    const dataResult = await client.execute(`SELECT * FROM "${safeTable}" LIMIT ${pageSize} OFFSET ${offset};`);

    return {
      tableName: safeTable,
      columns,
      totalRows,
      page,
      pageSize,
      totalPages: Math.ceil(totalRows / pageSize) || 1,
      rows: dataResult.rows,
    };
  } finally {
    client.close();
  }
}

export interface ForeignKeyInfo {
  id: number;
  seq: number;
  table: string;
  from: string;
  to: string;
  onUpdate: string;
  onDelete: string;
}

export interface SchemaTable {
  name: string;
  columns: TableColumn[];
  foreignKeys: ForeignKeyInfo[];
}

export async function fetchDatabaseSchema(url: string, authToken: string): Promise<SchemaTable[]> {
  const client = getTursoClient(url, authToken);
  try {
    const tablesResult = await client.execute(`
      SELECT name FROM sqlite_master 
      WHERE type='table' 
        AND name NOT LIKE 'sqlite_%' 
        AND name NOT LIKE '_prisma_%'
      ORDER BY name ASC;
    `);
    const tableNames = tablesResult.rows.map((row) => String(row.name));

    const schemas = await Promise.all(
      tableNames.map(async (tableName) => {
        const safeTable = sanitizeTableName(tableName);
        const [colRes, fkRes] = await Promise.all([
          client.execute(`PRAGMA table_info("${safeTable}");`),
          client.execute(`PRAGMA foreign_key_list("${safeTable}");`),
        ]);

        const columns: TableColumn[] = colRes.rows.map((row) => ({
          cid: Number(row.cid),
          name: String(row.name),
          type: String(row.type || ''),
          notnull: Number(row.notnull),
          dflt_value: row.dflt_value,
          pk: Number(row.pk),
        }));

        const foreignKeys: ForeignKeyInfo[] = fkRes.rows.map((row) => ({
          id: Number(row.id),
          seq: Number(row.seq),
          table: String(row.table),
          from: String(row.from),
          to: String(row.to || ''),
          onUpdate: String(row.on_update || ''),
          onDelete: String(row.on_delete || ''),
        }));

        return {
          name: tableName,
          columns,
          foreignKeys,
        };
      })
    );

    return schemas;
  } finally {
    client.close();
  }
}

export async function executeRawSql(url: string, authToken: string, queryText: string) {
  const startTime = Date.now();
  const client = getTursoClient(url, authToken);
  try {
    const result = await client.execute(queryText);
    const executionTimeMs = Date.now() - startTime;

    return {
      columns: result.columns || [],
      rows: result.rows || [],
      affectedRows: result.rowsAffected || 0,
      executionTimeMs,
    };
  } catch (error: any) {
    throw new Error(error.message || 'Error executing SQL query');
  } finally {
    client.close();
  }
}
