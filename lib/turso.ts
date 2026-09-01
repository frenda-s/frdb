import { createClient, Client } from '@libsql/client/web';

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
