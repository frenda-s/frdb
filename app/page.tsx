'use client';

import { useState, useEffect, useRef } from 'react';
import { fetchTables, fetchTableData, fetchDatabaseSchema, SchemaTable, executeRawSql, insertRow, updateRow, deleteRow, getRowIdentifier } from '@/lib/turso';
import SchemaDiagram from '@/app/components/SchemaDiagram';
import {
  Database,
  Plus,
  Trash2,
  Table as TableIcon,
  Play,
  RefreshCw,
  Search,
  CheckCircle2,
  AlertCircle,
  Layers,
  ChevronLeft,
  ChevronRight,
  Code2,
  Eye,
  X,
  Sparkles,
  Terminal,
  Server,
  Pencil,
  KeyRound,
  Loader2,
  GitFork,
} from 'lucide-react';

interface Profile {
  id: string;
  name: string;
  url: string;
  authToken: string;
  createdAt: string;
}

interface TableColumn {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  pk: number;
}

interface TableDataResponse {
  tableName: string;
  columns: TableColumn[];
  totalRows: number;
  page: number;
  pageSize: number;
  totalPages: number;
  rows: Record<string, any>[];
}

type RowFormField = { text: string; isNull: boolean };
type RowModalState = { mode: 'insert' | 'edit'; row: Record<string, any> | null };

/** Coerce user text input into a DB value based on the column's declared affinity. */
function parseCellValue(raw: string, declType: string | null | undefined, colName: string): any {
  const t = (declType || '').toUpperCase();
  const trimmed = raw.trim();

  if (trimmed.toLowerCase() === 'null') return null;

  if (t.includes('INT')) {
    if (trimmed === '') return null;
    if (!/^[+-]?\d+$/.test(trimmed)) {
      throw new Error(`Invalid integer for column "${colName}": "${raw}"`);
    }
    return Number(trimmed);
  }

  if (t.includes('REAL') || t.includes('FLOA') || t.includes('DOUB') || t.includes('NUM') || t.includes('DEC')) {
    if (trimmed === '') return null;
    const n = Number(trimmed);
    if (Number.isNaN(n)) {
      throw new Error(`Invalid number for column "${colName}": "${raw}"`);
    }
    return n;
  }

  if (t.includes('BOOL')) {
    if (trimmed === '') return null;
    const low = trimmed.toLowerCase();
    if (low === 'true' || low === '1') return 1;
    if (low === 'false' || low === '0') return 0;
    throw new Error(`Invalid boolean for column "${colName}": "${raw}"`);
  }

  // TEXT / CHAR / CLOB / BLOB / untyped → keep as string
  return raw;
}

function primaryKeyColumns(cols: TableColumn[]): TableColumn[] {
  return cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk);
}

const renderSqlHighlighted = (code: string) => {
  if (!code) return null;

  const tokenRegex = /(--[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:SELECT|FROM|WHERE|INSERT|INTO|UPDATE|SET|DELETE|JOIN|LEFT|RIGHT|INNER|OUTER|ON|GROUP|BY|ORDER|LIMIT|OFFSET|AND|OR|NOT|IN|IS|NULL|LIKE|AS|CREATE|TABLE|DROP|ALTER|ADD|COLUMN|PRAGMA|PRIMARY|KEY|FOREIGN|REFERENCES|DEFAULT|UNIQUE|CHECK|VALUES|ASC|DESC|COUNT|SUM|AVG|MIN|MAX|DISTINCT|HAVING|UNION|ALL|CASE|WHEN|THEN|ELSE|END|EXISTS|IF)\b|\b\d+(?:\.\d+)?\b|[=><!+\-*/%,;()])/gi;

  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(code)) !== null) {
    if (match.index > lastIndex) {
      parts.push(code.slice(lastIndex, match.index));
    }

    const token = match[0];
    const upper = token.toUpperCase();

    if (token.startsWith('--') || token.startsWith('/*')) {
      parts.push(<span key={match.index} className="text-zinc-500 italic">{token}</span>);
    } else if (token.startsWith("'") || token.startsWith('"')) {
      parts.push(<span key={match.index} className="text-emerald-400 font-medium">{token}</span>);
    } else if (/^\d+(?:\.\d+)?$/.test(token)) {
      parts.push(<span key={match.index} className="text-amber-400 font-medium">{token}</span>);
    } else if (
      [
        'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'UPDATE', 'SET', 'DELETE',
        'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'ON', 'GROUP', 'BY',
        'ORDER', 'LIMIT', 'OFFSET', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL',
        'LIKE', 'AS', 'CREATE', 'TABLE', 'DROP', 'ALTER', 'ADD', 'COLUMN',
        'PRAGMA', 'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES', 'DEFAULT',
        'UNIQUE', 'CHECK', 'VALUES', 'ASC', 'DESC', 'COUNT', 'SUM', 'AVG',
        'MIN', 'MAX', 'DISTINCT', 'HAVING', 'UNION', 'ALL', 'CASE', 'WHEN',
        'THEN', 'ELSE', 'END', 'EXISTS', 'IF'
      ].includes(upper)
    ) {
      parts.push(<span key={match.index} className="text-[#3894ff] font-bold">{token}</span>);
    } else {
      parts.push(<span key={match.index} className="text-sky-300 font-semibold">{token}</span>);
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < code.length) {
    parts.push(code.slice(lastIndex));
  }

  return parts;
};

export default function FrdbDashboard() {
  const highlightRef = useRef<HTMLDivElement>(null);
  // Profiles State
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [activeProfile, setActiveProfile] = useState<Profile | null>(null);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);

  // New Profile Form
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileUrl, setNewProfileUrl] = useState('');
  const [newProfileToken, setNewProfileToken] = useState('');

  // Navigation & View State
  const [activeTab, setActiveTab] = useState<'explorer' | 'query' | 'diagram'>('explorer');
  const [schemaTables, setSchemaTables] = useState<SchemaTable[]>([]);
  const [loadingSchema, setLoadingSchema] = useState(false);
  const [tables, setTables] = useState<string[]>([]);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [tableSearch, setTableSearch] = useState('');

  // Table Data State
  const [tableData, setTableData] = useState<TableDataResponse | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [loadingTableData, setLoadingTableData] = useState(false);

  // SQL Query State
  const [sqlQuery, setSqlQuery] = useState<string>('SELECT * FROM sqlite_master WHERE type="table";');
  const [queryResult, setQueryResult] = useState<{
    columns: string[];
    rows: Record<string, any>[];
    affectedRows: number;
    executionTimeMs: number;
  } | null>(null);
  const [loadingQuery, setLoadingQuery] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);

  // Cell Modal
  const [cellModalValue, setCellModalValue] = useState<string | null>(null);

  // Row Insert / Edit Modal
  const [rowModal, setRowModal] = useState<RowModalState | null>(null);
  const [rowForm, setRowForm] = useState<Record<string, RowFormField>>({});
  const [savingRow, setSavingRow] = useState(false);

  // Common UI State
  const [loadingTables, setLoadingTables] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // 1. Load Profiles on mount from localStorage
  useEffect(() => {
    loadProfiles();
  }, []);

  const loadProfiles = () => {
    try {
      const stored = localStorage.getItem('frdb_profiles');
      if (stored) {
        const parsed: Profile[] = JSON.parse(stored);
        setProfiles(parsed);
        if (parsed.length > 0 && !activeProfile) {
          handleSelectProfile(parsed[0]);
        }
      } else {
        setProfiles([]);
      }
    } catch (err) {
      console.error('Failed to load profiles from localStorage', err);
    }
  };

  const handleSelectProfile = (profile: Profile) => {
    setActiveProfile(profile);
    setSelectedTable(null);
    setTableData(null);
    setQueryResult(null);
    setQueryError(null);
    loadTablesForProfile(profile.url, profile.authToken);
  };

  const loadTablesForProfile = async (url: string, authToken: string) => {
    setLoadingTables(true);
    setStatusMessage(null);
    try {
      const tableList = await fetchTables(url, authToken);
      setTables(tableList || []);
      if (tableList && tableList.length > 0) {
        handleSelectTable(tableList[0], 1, url, authToken);
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Failed to connect to database' });
      setTables([]);
    } finally {
      setLoadingTables(false);
    }
  };

  const handleCreateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProfileName || !newProfileUrl) return;

    try {
      const newProfile: Profile = {
        id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(),
        name: newProfileName.trim(),
        url: newProfileUrl.trim(),
        authToken: newProfileToken.trim(),
        createdAt: new Date().toISOString(),
      };

      const updated = [newProfile, ...profiles];
      setProfiles(updated);
      localStorage.setItem('frdb_profiles', JSON.stringify(updated));

      setNewProfileName('');
      setNewProfileUrl('');
      setNewProfileToken('');
      setIsProfileModalOpen(false);

      handleSelectProfile(newProfile);
    } catch (err) {
      alert('Error creating profile');
    }
  };

  const handleDeleteProfile = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('Are you sure you want to delete this profile?')) return;

    try {
      const updated = profiles.filter((p) => p.id !== id);
      setProfiles(updated);
      localStorage.setItem('frdb_profiles', JSON.stringify(updated));

      if (activeProfile?.id === id) {
        if (updated.length > 0) {
          handleSelectProfile(updated[0]);
        } else {
          setActiveProfile(null);
          setTables([]);
          setTableData(null);
        }
      }
    } catch (err) {
      alert('Failed to delete profile');
    }
  };

  const handleSelectTable = async (tableName: string, page = 1, url = activeProfile?.url, token = activeProfile?.authToken) => {
    if (!url) return;
    setSelectedTable(tableName);
    setCurrentPage(page);
    setLoadingTableData(true);
    try {
      const data = await fetchTableData(url, token || '', tableName, page, 50);
      setTableData(data as any);
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Failed to fetch table rows' });
    } finally {
      setLoadingTableData(false);
    }
  };

  const handleRunQuery = async () => {
    if (!activeProfile || !sqlQuery.trim()) return;
    setLoadingQuery(true);
    setQueryError(null);
    setQueryResult(null);
    try {
      const res = await executeRawSql(activeProfile.url, activeProfile.authToken, sqlQuery);
      setQueryResult(res as any);
    } catch (err: any) {
      setQueryError(err.message || 'Error executing query');
    } finally {
      setLoadingQuery(false);
    }
  };

  const openInsertRow = () => {
    if (!tableData) return;
    const form: Record<string, RowFormField> = {};
    tableData.columns.forEach((col) => {
      form[col.name] = { text: '', isNull: false };
    });
    setRowForm(form);
    setRowModal({ mode: 'insert', row: null });
  };

  const openEditRow = (row: Record<string, any>) => {
    if (!tableData) return;
    if (primaryKeyColumns(tableData.columns).length === 0) {
      setStatusMessage({
        type: 'error',
        text: 'Table has no primary key — cannot edit rows. Use the SQL Runner instead.',
      });
      return;
    }
    const form: Record<string, RowFormField> = {};
    tableData.columns.forEach((col) => {
      const val = row[col.name];
      if (val === null || val === undefined) {
        form[col.name] = { text: '', isNull: true };
      } else if (typeof val === 'object') {
        form[col.name] = { text: JSON.stringify(val), isNull: false };
      } else {
        form[col.name] = { text: String(val), isNull: false };
      }
    });
    setRowForm(form);
    setRowModal({ mode: 'edit', row });
  };

  const closeRowModal = () => {
    if (savingRow) return;
    setRowModal(null);
    setRowForm({});
  };

  const updateRowFormField = (name: string, patch: Partial<RowFormField>) => {
    setRowForm((prev) => ({
      ...prev,
      [name]: { ...(prev[name] || { text: '', isNull: false }), ...patch },
    }));
  };

  const handleSaveRow = async () => {
    if (!activeProfile || !tableData || !rowModal) return;
    const { mode, row } = rowModal;
    const columns = tableData.columns;
    setSavingRow(true);
    setStatusMessage(null);
    try {
      if (mode === 'insert') {
        const values = columns.map((col) => {
          const f = rowForm[col.name];
          if (!f || f.isNull) return null;
          return parseCellValue(f.text, col.type, col.name);
        });
        const res = await insertRow(
          activeProfile.url,
          activeProfile.authToken,
          tableData.tableName,
          columns.map((c) => c.name),
          values
        );
        setRowModal(null);
        setRowForm({});
        setStatusMessage({
          type: 'success',
          text: `Inserted ${res.rowsAffected ?? 1} row(s) into "${tableData.tableName}"`,
        });
        // New rows land at the end → jump to last page
        await handleSelectTable(tableData.tableName, Math.max(1, tableData.totalPages));
      } else {
        const ident = row ? getRowIdentifier(columns, row) : null;
        if (!ident) {
          setStatusMessage({ type: 'error', text: 'Cannot update: table has no primary key.' });
          return;
        }
        const setColumns: string[] = [];
        const setValues: any[] = [];
        columns.forEach((col) => {
          if (col.pk > 0) return;
          const f = rowForm[col.name];
          setColumns.push(col.name);
          setValues.push(!f || f.isNull ? null : parseCellValue(f.text, col.type, col.name));
        });
        const res = await updateRow(
          activeProfile.url,
          activeProfile.authToken,
          tableData.tableName,
          ident.whereSql,
          ident.args,
          setColumns,
          setValues
        );
        setRowModal(null);
        setRowForm({});
        if (res.rowsAffected === 0) {
          setStatusMessage({
            type: 'error',
            text: 'No rows updated — row may have been deleted or primary key changed by another client.',
          });
        } else {
          setStatusMessage({
            type: 'success',
            text: `Updated ${res.rowsAffected} row(s) in "${tableData.tableName}"`,
          });
        }
        await handleSelectTable(tableData.tableName, tableData.page);
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Failed to save row' });
    } finally {
      setSavingRow(false);
    }
  };

  const handleDeleteRow = async (row: Record<string, any>) => {
    if (!activeProfile || !tableData) return;
    const ident = getRowIdentifier(tableData.columns, row);
    if (!ident) {
      setStatusMessage({
        type: 'error',
        text: 'Cannot delete: table has no primary key. Use the SQL Runner instead.',
      });
      return;
    }
    if (!confirm(`Delete this row from "${tableData.tableName}"?\n\nWHERE ${ident.whereSql}`)) return;
    try {
      const res = await deleteRow(
        activeProfile.url,
        activeProfile.authToken,
        tableData.tableName,
        ident.whereSql,
        ident.args
      );
      if (res.rowsAffected === 0) {
        setStatusMessage({ type: 'error', text: 'Row not found — it may already have been deleted.' });
      } else {
        setStatusMessage({ type: 'success', text: `Deleted ${res.rowsAffected} row(s) from "${tableData.tableName}"` });
      }
      // If the last row on the page was removed, step back one page
      const goTo = tableData.rows.length === 1 && tableData.page > 1 ? tableData.page - 1 : tableData.page;
      await handleSelectTable(tableData.tableName, goTo);
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Failed to delete row' });
    }
  };

  const filteredTables = tables.filter((t) =>
    t.toLowerCase().includes(tableSearch.toLowerCase())
  );

  const tableHasPk = tableData ? primaryKeyColumns(tableData.columns).length > 0 : false;

  const fillProjectEnvSample = () => {
    setNewProfileName('Demo Turso DB');
    setNewProfileUrl('libsql://my-demo-db-user.turso.io');
    setNewProfileToken('eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.example_sample_token_here');
  };

  return (
    <div className="flex flex-col h-screen w-screen bg-[#121215] text-zinc-100 font-sans select-none overflow-hidden">
      {/* WINDOW FRAME / APPLICATION WRAPPER */}
      <div className="flex flex-col h-full w-full bg-[#1c1c20] border border-zinc-800/80 shadow-2xl overflow-hidden">
        
        {/* MACOS / GNOME HEADERBAR */}
        <header className="h-11 bg-[#242428] border-b border-zinc-800/90 px-4 flex items-center justify-between shrink-0 select-none">
          {/* LEFT: ACTIVE PROFILE BADGE */}
          <div className="flex items-center gap-6">
            {/* ACTIVE PROFILE BADGE IN HEADER */}
            {activeProfile ? (
              <div className="flex items-center gap-2 bg-zinc-800/80 hover:bg-zinc-700/60 px-2.5 py-1 rounded-md border border-zinc-700/50 text-xs transition">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="font-medium text-zinc-200">{activeProfile.name}</span>
                <span className="text-[11px] text-zinc-400 font-mono hidden md:inline">
                  ({activeProfile.url.replace(/^libsql:\/\//, '')})
                </span>
              </div>
            ) : (
              <span className="text-xs text-zinc-500 italic">No connection active</span>
            )}
          </div>

          {/* CENTER: APP TITLE */}
          <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-zinc-300">
            <Server className="w-4 h-4 text-[#007aff]" />
            <span>Frdb</span>
            <span className="text-[10px] text-zinc-400 bg-zinc-800 px-1.5 py-0.5 rounded font-mono">v1.0</span>
          </div>

          {/* RIGHT: ACTION BUTTONS */}
          <div className="flex items-center gap-2">
            {activeProfile && (
              <button
                onClick={() => loadTablesForProfile(activeProfile.url, activeProfile.authToken)}
                disabled={loadingTables}
                className="flex items-center gap-1.5 text-xs bg-zinc-800 hover:bg-zinc-700/90 active:scale-95 text-zinc-300 px-2.5 py-1 rounded-md border border-zinc-700/60 transition shadow-sm"
                title="Reload Tables"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingTables ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            )}

            <button
              onClick={() => setIsProfileModalOpen(true)}
              className="flex items-center gap-1.5 text-xs bg-[#007aff] hover:bg-[#0066cc] active:scale-95 text-white font-medium px-3 py-1 rounded-md shadow-sm transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Connection</span>
            </button>
          </div>
        </header>

        {/* MAIN BODY AREA */}
        <div className="flex flex-1 overflow-hidden bg-[#18181c]">
          
          {/* SIDEBAR (MACOS / GNOME STYLE) */}
          <aside className="w-64 bg-[#1e1e22]/90 border-r border-zinc-800/80 flex flex-col shrink-0">
            
            {/* SAVED CONNECTIONS / PROFILES */}
            <div className="p-3 border-b border-zinc-800/70">
              <div className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-2">
                Saved Profiles
              </div>
              <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                {profiles.map((p) => (
                  <div
                    key={p.id}
                    onClick={() => handleSelectProfile(p)}
                    className={`group flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs cursor-pointer transition ${
                      activeProfile?.id === p.id
                        ? 'bg-[#007aff] text-white font-medium shadow-sm'
                        : 'hover:bg-zinc-800/70 text-zinc-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 truncate">
                      <Database className={`w-3.5 h-3.5 shrink-0 ${activeProfile?.id === p.id ? 'text-white' : 'text-zinc-400'}`} />
                      <span className="truncate">{p.name}</span>
                    </div>
                    <button
                      onClick={(e) => handleDeleteProfile(p.id, e)}
                      className={`opacity-0 group-hover:opacity-100 p-1 rounded transition ${
                        activeProfile?.id === p.id ? 'hover:bg-blue-700 text-white' : 'hover:bg-zinc-700 text-zinc-400 hover:text-rose-400'
                      }`}
                      title="Delete Profile"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                {profiles.length === 0 && (
                  <div className="text-xs text-zinc-500 italic px-2 py-1">
                    No profiles saved.
                  </div>
                )}
              </div>
            </div>

            {/* SEGMENTED TAB SWITCHER (MACOS / GNOME PILL TOGGLE) */}
            <div className="p-2 border-b border-zinc-800/70">
              <div className="bg-zinc-900/80 p-0.5 rounded-lg flex border border-zinc-800">
                <button
                  onClick={() => setActiveTab('explorer')}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition ${
                    activeTab === 'explorer'
                      ? 'bg-zinc-800 text-white shadow-sm border border-zinc-700/50'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <TableIcon className="w-3.5 h-3.5" />
                  <span>Explorer</span>
                </button>
                <button
                  onClick={() => setActiveTab('query')}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition ${
                    activeTab === 'query'
                      ? 'bg-zinc-800 text-white shadow-sm border border-zinc-700/50'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>SQL</span>
                </button>
                <button
                  onClick={() => {
                    setActiveTab('diagram');
                    if (activeProfile && schemaTables.length === 0) {
                      setLoadingSchema(true);
                      fetchDatabaseSchema(activeProfile.url, activeProfile.authToken)
                        .then(setSchemaTables)
                        .catch((err) => setStatusMessage({ type: 'error', text: err?.message || 'Failed to load schema' }))
                        .finally(() => setLoadingSchema(false));
                    }
                  }}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition ${
                    activeTab === 'diagram'
                      ? 'bg-zinc-800 text-white shadow-sm border border-zinc-700/50'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <GitFork className="w-3.5 h-3.5" />
                  <span>Diagram</span>
                </button>
              </div>
            </div>

            {/* TABLE EXPLORER SEARCH & LIST */}
            <div className="flex-1 flex flex-col overflow-hidden p-3">
              <div className="relative mb-2">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-zinc-500" />
                <input
                  type="text"
                  placeholder="Filter tables..."
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  className="w-full bg-zinc-900/90 border border-zinc-800 rounded-md pl-8 pr-3 py-1.5 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-[#007aff]"
                />
              </div>

              <div className="flex items-center justify-between mb-2 px-1">
                <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                  Tables ({filteredTables.length})
                </span>
              </div>

              <div className="flex-1 overflow-y-auto space-y-0.5 pr-1">
                {filteredTables.map((t) => (
                  <button
                    key={t}
                    onClick={() => {
                      setActiveTab('explorer');
                      handleSelectTable(t, 1);
                    }}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-left transition ${
                      selectedTable === t && activeTab === 'explorer'
                        ? 'bg-[#007aff]/20 text-[#3b99ff] font-medium border border-[#007aff]/30'
                        : 'text-zinc-300 hover:bg-zinc-800/60'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5 opacity-70 shrink-0" />
                    <span className="truncate">{t}</span>
                  </button>
                ))}

                {filteredTables.length === 0 && !loadingTables && (
                  <div className="text-xs text-zinc-500 italic p-3 text-center">
                    {tables.length === 0 ? 'No tables in DB' : 'No matches'}
                  </div>
                )}

                {loadingTables && (
                  <div className="text-xs text-zinc-400 italic p-3 text-center flex items-center justify-center gap-2">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#007aff]" />
                    <span>Loading...</span>
                  </div>
                )}
              </div>
            </div>
          </aside>

          {/* MAIN CONTENT AREA */}
          <main className="flex-1 bg-[#141417] flex flex-col overflow-hidden">
            {statusMessage && (
              <div
                className={`px-4 py-2 text-xs flex items-center gap-2 border-b ${
                  statusMessage.type === 'error'
                    ? 'bg-rose-950/40 border-rose-800/60 text-rose-300'
                    : 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
                }`}
              >
                {statusMessage.type === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                )}
                <span className="flex-1">{statusMessage.text}</span>
                <button onClick={() => setStatusMessage(null)} className="text-zinc-400 hover:text-zinc-200">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* TAB 1: DATA EXPLORER */}
            {activeTab === 'explorer' && (
              <div className="flex-1 flex flex-col overflow-hidden">
                {selectedTable && tableData ? (
                  <>
                    {/* MACOS STYLE TABLE TOOLBAR */}
                    <div className="px-4 py-2.5 border-b border-zinc-800/80 bg-[#1c1c20]/80 flex items-center justify-between shrink-0">
                      <div className="flex items-center gap-3">
                        <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                          <TableIcon className="w-4 h-4 text-[#007aff]" />
                          {tableData.tableName}
                        </h2>
                        <span className="text-xs bg-zinc-800 text-zinc-400 px-2 py-0.5 rounded-full border border-zinc-700/60 font-mono">
                          {tableData.totalRows} rows
                        </span>
                      </div>

                      {/* NEW ROW + PAGINATION */}
                      <div className="flex items-center gap-4">
                        <button
                          onClick={openInsertRow}
                          className="flex items-center gap-1.5 text-xs bg-[#007aff] hover:bg-[#0066cc] active:scale-95 text-white font-medium px-3 py-1.5 rounded-md shadow-sm transition"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          New Row
                        </button>
                        <div className="h-6 w-px bg-zinc-800" />
                        <div className="flex items-center gap-3">
                          <span className="text-xs text-zinc-400 font-mono">
                            Page {tableData.page} of {tableData.totalPages}
                        </span>
                        <div className="flex gap-1">
                          <button
                            disabled={tableData.page <= 1 || loadingTableData}
                            onClick={() => handleSelectTable(selectedTable, tableData.page - 1)}
                            className="p-1 text-zinc-300 hover:bg-zinc-700 disabled:opacity-30 rounded-md border border-zinc-700/60 transition"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <button
                            disabled={tableData.page >= tableData.totalPages || loadingTableData}
                            onClick={() => handleSelectTable(selectedTable, tableData.page + 1)}
                            className="p-1 text-zinc-300 hover:bg-zinc-700 disabled:opacity-30 rounded-md border border-zinc-700/60 transition"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                        </div>
                      </div>
                    </div>

                    {/* DATA GRID */}
                    <div className="flex-1 overflow-auto bg-[#121215]">
                      {loadingTableData ? (
                        <div className="h-full flex items-center justify-center text-zinc-400 text-xs gap-2">
                          <RefreshCw className="w-4 h-4 animate-spin text-[#007aff]" />
                          Fetching rows...
                        </div>
                      ) : (
                        <table className="w-full text-left text-xs border-collapse font-mono">
                          <thead className="bg-[#1c1c20] text-zinc-300 sticky top-0 border-b border-zinc-800 z-10">
                            <tr>
                              <th className="p-2.5 border-r border-zinc-800 w-12 text-center text-zinc-500 font-sans">#</th>
                              {tableData.columns.map((col) => (
                                <th key={col.name} className="p-2.5 border-r border-zinc-800 font-semibold min-w-[130px]">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-zinc-200">{col.name}</span>
                                    <span className="text-[10px] text-zinc-500 bg-zinc-900 px-1.5 py-0.5 rounded uppercase font-sans border border-zinc-800">
                                      {col.type || 'TEXT'}
                                      {col.pk ? ' 🔑' : ''}
                                    </span>
                                  </div>
                                </th>
                              ))}
                              <th className="p-2.5 text-center text-zinc-500 font-sans w-24">
                                {tableHasPk ? 'Actions' : 'Actions *'}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-800/60 text-zinc-200">
                            {tableData.rows.map((row, idx) => (
                              <tr key={idx} className="hover:bg-[#007aff]/10 transition-colors">
                                <td className="p-2 border-r border-zinc-800/60 text-center text-zinc-500 font-sans select-none">
                                  {(tableData.page - 1) * tableData.pageSize + idx + 1}
                                </td>
                                {tableData.columns.map((col) => {
                                  const val = row[col.name];
                                  const isNull = val === null || val === undefined;
                                  const strVal = isNull ? 'NULL' : typeof val === 'object' ? JSON.stringify(val) : String(val);
                                  return (
                                    <td
                                      key={col.name}
                                      className="p-2 border-r border-zinc-800/60 max-w-xs truncate cursor-pointer hover:bg-zinc-800/40"
                                      onClick={() => !isNull && setCellModalValue(strVal)}
                                    >
                                      <span className={isNull ? 'text-zinc-600 italic font-sans text-[11px]' : 'text-zinc-200'}>
                                        {strVal}
                                      </span>
                                    </td>
                                  );
                                })}
                                <td className="p-1.5 border-l border-zinc-800/60 text-center whitespace-nowrap">
                                  <div className="flex items-center justify-center gap-0.5">
                                    <button
                                      title={
                                        tableHasPk
                                          ? 'Edit Row'
                                          : 'Table has no primary key — editing disabled (use SQL Runner)'
                                      }
                                      disabled={!tableHasPk}
                                      onClick={() => openEditRow(row)}
                                      className="p-1.5 rounded-md text-zinc-400 hover:bg-[#007aff]/20 hover:text-[#3b99ff] disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-zinc-400 transition"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      title={
                                        tableHasPk
                                          ? 'Delete Row'
                                          : 'Table has no primary key — delete disabled (use SQL Runner)'
                                      }
                                      disabled={!tableHasPk}
                                      onClick={() => handleDeleteRow(row)}
                                      className="p-1.5 rounded-md text-zinc-400 hover:bg-rose-500/20 hover:text-rose-400 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-zinc-400 transition"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                            {tableData.rows.length === 0 && (
                              <tr>
                                <td colSpan={tableData.columns.length + 2} className="p-12 text-center">
                                  <div className="text-zinc-500 italic mb-1">Table is empty</div>
                                  <button
                                    onClick={openInsertRow}
                                    className="text-xs text-[#3b99ff] hover:underline font-medium"
                                  >
                                    + Insert first row
                                  </button>
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-zinc-500 text-xs gap-3">
                    <TableIcon className="w-12 h-12 stroke-1 text-zinc-700" />
                    <p className="text-zinc-400">Select a table from the sidebar to inspect records</p>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: SQL RUNNER */}
            {activeTab === 'diagram' && (
              <SchemaDiagram
                tables={schemaTables}
                loading={loadingSchema}
                onRefresh={() => {
                  if (!activeProfile) return;
                  setLoadingSchema(true);
                  fetchDatabaseSchema(activeProfile.url, activeProfile.authToken)
                    .then(setSchemaTables)
                    .catch((err) => setStatusMessage({ type: 'error', text: err?.message || 'Failed to load schema' }))
                    .finally(() => setLoadingSchema(false));
                }}
                onSelectTable={(tableName) => {
                  setActiveTab('explorer');
                  handleSelectTable(tableName, 1);
                }}
              />
            )}

            {activeTab === 'query' && (
              <div className="flex-1 flex flex-col overflow-hidden p-4 gap-4">
                {/* MACOS CODE EDITOR PANEL */}
                <div className="flex flex-col border border-zinc-800 bg-[#1c1c20] rounded-xl overflow-hidden shrink-0 shadow-lg">
                  <div className="bg-[#242428] px-3.5 py-2 border-b border-zinc-800 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 text-zinc-300 font-medium">
                      <Terminal className="w-4 h-4 text-[#007aff]" />
                      <span>SQL Terminal Query Editor</span>
                    </div>
                    <div className="flex gap-2">
                      {selectedTable && (
                        <button
                          onClick={() => setSqlQuery(`SELECT * FROM "${selectedTable}" LIMIT 50;`)}
                          className="text-[11px] bg-zinc-800 hover:bg-zinc-700 text-zinc-300 px-2.5 py-1 rounded-md border border-zinc-700/60 transition"
                        >
                          SELECT FROM {selectedTable}
                        </button>
                      )}
                      <button
                        onClick={() => setSqlQuery('SELECT name FROM sqlite_master WHERE type="table";')}
                        className="text-[11px] bg-zinc-800 hover:bg-zinc-700 text-zinc-300 px-2.5 py-1 rounded-md border border-zinc-700/60 transition"
                      >
                        List Tables
                      </button>
                    </div>
                  </div>

                  <div className="relative flex bg-[#121215] h-40">
                    {/* Line Numbers Sidebar */}
                    <div className="w-9 select-none py-3 text-right pr-2 text-zinc-600 font-mono text-xs bg-[#17171b] border-r border-zinc-800/60 shrink-0 leading-relaxed">
                      {sqlQuery.split('\n').map((_, i) => (
                        <div key={i}>{i + 1}</div>
                      ))}
                    </div>

                    <div className="relative flex-1 overflow-hidden">
                      {/* Syntax Highlight Backdrop */}
                      <div
                        ref={highlightRef}
                        className="absolute inset-0 p-3 overflow-auto whitespace-pre-wrap break-words pointer-events-none text-zinc-100 font-mono text-xs leading-relaxed select-none"
                        aria-hidden="true"
                      >
                        {renderSqlHighlighted(sqlQuery)}
                        {sqlQuery.endsWith('\n') ? '\n' : ''}
                      </div>

                      {/* Transparent Textarea Overlay */}
                      <textarea
                        value={sqlQuery}
                        onChange={(e) => setSqlQuery(e.target.value)}
                        onScroll={(e) => {
                          if (highlightRef.current) {
                            highlightRef.current.scrollTop = e.currentTarget.scrollTop;
                            highlightRef.current.scrollLeft = e.currentTarget.scrollLeft;
                          }
                        }}
                        placeholder="Enter SQL query (e.g. SELECT * FROM User;)..."
                        className="absolute inset-0 w-full h-full p-3 bg-transparent text-transparent caret-white resize-none outline-none font-mono text-xs leading-relaxed whitespace-pre-wrap break-words border-none focus:ring-1 focus:ring-[#007aff]/40 placeholder-zinc-600"
                        spellCheck={false}
                      />
                    </div>
                  </div>

                  <div className="bg-[#202024] px-3.5 py-2 border-t border-zinc-800 flex items-center justify-between">
                    <span className="text-[11px] text-zinc-500">Supports standard Turso / SQLite dialect.</span>
                    <button
                      onClick={handleRunQuery}
                      disabled={loadingQuery || !activeProfile}
                      className="flex items-center gap-1.5 bg-[#007aff] hover:bg-[#0066cc] active:scale-95 text-white text-xs font-medium px-4 py-1.5 rounded-md shadow-sm disabled:opacity-50 transition"
                    >
                      <Play className={`w-3.5 h-3.5 fill-current ${loadingQuery ? 'animate-spin' : ''}`} />
                      <span>Execute Query</span>
                    </button>
                  </div>
                </div>

                {/* QUERY ERROR DISPLAY */}
                {queryError && (
                  <div className="p-3 bg-rose-950/40 border border-rose-800/80 rounded-xl text-xs text-rose-300 font-mono flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold block text-rose-200">Execution Error:</span>
                      {queryError}
                    </div>
                  </div>
                )}

                {/* QUERY RESULTS CONTAINER */}
                <div className="flex-1 border border-zinc-800 bg-[#121215] rounded-xl overflow-hidden flex flex-col shadow-lg">
                  <div className="bg-[#1c1c20] px-3.5 py-2 border-b border-zinc-800 text-xs flex items-center justify-between">
                    <span className="font-medium text-zinc-300">
                      Query Output {queryResult ? `(${queryResult.rows.length} rows)` : ''}
                    </span>
                    {queryResult && (
                      <span className="text-[11px] text-emerald-400 font-mono bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-800/50">
                        ⚡ {queryResult.executionTimeMs}ms • {queryResult.affectedRows} affected
                      </span>
                    )}
                  </div>

                  <div className="flex-1 overflow-auto">
                    {queryResult && queryResult.columns.length > 0 ? (
                      <table className="w-full text-left text-xs border-collapse font-mono">
                        <thead className="bg-[#1c1c20] text-zinc-300 sticky top-0 border-b border-zinc-800">
                          <tr>
                            {queryResult.columns.map((col) => (
                              <th key={col} className="p-2.5 border-r border-zinc-800 font-semibold text-zinc-200">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-800/60 text-zinc-200">
                          {queryResult.rows.map((row, rIdx) => (
                            <tr key={rIdx} className="hover:bg-[#007aff]/10 transition-colors">
                              {queryResult.columns.map((col) => {
                                const val = row[col];
                                const isNull = val === null || val === undefined;
                                const strVal = isNull ? 'NULL' : typeof val === 'object' ? JSON.stringify(val) : String(val);
                                return (
                                  <td key={col} className="p-2 border-r border-zinc-800/60 max-w-xs truncate">
                                    <span className={isNull ? 'text-zinc-600 italic font-sans' : ''}>{strVal}</span>
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <div className="h-full flex flex-col items-center justify-center text-zinc-500 text-xs italic">
                        {loadingQuery ? (
                          <div className="flex items-center gap-2 text-[#007aff]">
                            <RefreshCw className="w-4 h-4 animate-spin" /> Running SQL query...
                          </div>
                        ) : (
                          'Execute a query above to inspect results'
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </main>
        </div>
      </div>

      {/* MACOS DIALOG MODAL 1: NEW CONNECTION PROFILE */}
      {isProfileModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
          <div className="bg-[#222226] border border-zinc-700/60 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <h3 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                <Database className="w-4 h-4 text-[#007aff]" />
                Add Connection Profile
              </h3>
              <button
                onClick={() => setIsProfileModalOpen(false)}
                className="text-zinc-400 hover:text-white p-1 hover:bg-zinc-800 rounded-full transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateProfile} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-zinc-300 font-medium mb-1">Profile Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Production Turso DB"
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  className="w-full bg-zinc-900/90 border border-zinc-700/70 rounded-lg px-3 py-2 text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-[#007aff]"
                  required
                />
              </div>

              <div>
                <label className="block text-zinc-300 font-medium mb-1">Database URL (libsql://...) *</label>
                <input
                  type="text"
                  placeholder="libsql://mmoshop-frenda.aws-ap-northeast-1.turso.io"
                  value={newProfileUrl}
                  onChange={(e) => setNewProfileUrl(e.target.value)}
                  className="w-full bg-zinc-900/90 border border-zinc-700/70 rounded-lg px-3 py-2 text-zinc-100 font-mono placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-[#007aff]"
                  required
                />
              </div>

              <div>
                <label className="block text-zinc-300 font-medium mb-1">Auth Token (JWT Key)</label>
                <textarea
                  placeholder="eyJhbGciOiJFZERTQSIsInR5cCI6..."
                  value={newProfileToken}
                  onChange={(e) => setNewProfileToken(e.target.value)}
                  className="w-full bg-zinc-900/90 border border-zinc-700/70 rounded-lg px-3 py-2 text-zinc-100 font-mono text-[11px] placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-[#007aff] h-20"
                />
              </div>

              <div className="pt-3 flex items-center justify-between border-t border-zinc-800">
                <button
                  type="button"
                  onClick={fillProjectEnvSample}
                  className="text-xs text-[#3b99ff] hover:underline flex items-center gap-1 font-medium"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Auto-fill sample
                </button>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setIsProfileModalOpen(false)}
                    className="px-3.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-lg font-medium transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 bg-[#007aff] hover:bg-[#0066cc] text-white font-medium rounded-lg shadow-sm transition"
                  >
                    Save Profile
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MACOS DIALOG MODAL 2: CELL VALUE INSPECTOR */}
      {cellModalValue !== null && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
          <div className="bg-[#222226] border border-zinc-700/60 rounded-2xl w-full max-w-2xl p-6 shadow-2xl flex flex-col max-h-[80vh]">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3 mb-3">
              <h3 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                <Eye className="w-4 h-4 text-[#007aff]" />
                Cell Value Inspector
              </h3>
              <button
                onClick={() => setCellModalValue(null)}
                className="text-zinc-400 hover:text-white p-1 hover:bg-zinc-800 rounded-full transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="flex-1 overflow-auto bg-[#121215] p-4 rounded-xl border border-zinc-800 text-xs font-mono text-zinc-200 whitespace-pre-wrap break-all select-text">
              {cellModalValue}
            </pre>
            <div className="pt-3 border-t border-zinc-800 flex justify-end">
              <button
                onClick={() => setCellModalValue(null)}
                className="px-4 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs rounded-lg font-medium transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MACOS DIALOG MODAL 3: ROW INSERT / EDIT */}
      {rowModal && tableData && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
          <div className="bg-[#222226] border border-zinc-700/60 rounded-2xl w-full max-w-2xl p-5 shadow-2xl flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3 mb-4">
              <div>
                <h3 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                  {rowModal.mode === 'insert' ? (
                    <Plus className="w-4 h-4 text-[#007aff]" />
                  ) : (
                    <Pencil className="w-4 h-4 text-[#007aff]" />
                  )}
                  {rowModal.mode === 'insert' ? 'Insert Row' : 'Edit Row'}
                </h3>
                <p className="text-[11px] text-zinc-500 font-mono mt-0.5">
                  {tableData.tableName}
                  {rowModal.mode === 'edit' && !tableHasPk ? ' (no primary key — editing disabled)' : ''}
                </p>
              </div>
              <button
                onClick={closeRowModal}
                disabled={savingRow}
                className="text-zinc-400 hover:text-white p-1 hover:bg-zinc-800 rounded-full transition disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto pr-1 space-y-3 min-h-0">
              {tableData.columns.map((col) => {
                const field = rowForm[col.name] || { text: '', isNull: false };
                const isPkReadonly = rowModal.mode === 'edit' && col.pk > 0;
                const originalVal = rowModal.row ? rowModal.row[col.name] : undefined;
                return (
                  <div key={col.name}>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-xs font-medium text-zinc-200 font-sans">{col.name}</span>
                      <span className="text-[10px] text-zinc-500 bg-zinc-900 px-1.5 py-0.5 rounded uppercase font-mono border border-zinc-800">
                        {col.type || 'TEXT'}
                      </span>
                      {col.pk > 0 && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-amber-400/90 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/30 font-mono">
                          <KeyRound className="w-3 h-3" />
                          PK
                        </span>
                      )}
                    </div>

                    {isPkReadonly ? (
                      <div className="w-full bg-zinc-900/70 border border-zinc-700/50 rounded-lg px-3 py-2 text-zinc-500 font-mono text-xs flex items-center justify-between">
                        <span className="truncate">
                          {originalVal === null || originalVal === undefined
                            ? 'NULL'
                            : typeof originalVal === 'object'
                              ? JSON.stringify(originalVal)
                              : String(originalVal)}
                        </span>
                        <span className="text-[10px] text-zinc-600 italic font-sans shrink-0 ml-2">read-only</span>
                      </div>
                    ) : (
                      <div className="flex items-stretch gap-2">
                        <input
                          type="text"
                          value={field.isNull ? '' : field.text}
                          disabled={field.isNull || savingRow}
                          placeholder={field.isNull ? 'NULL' : col.type && /INT|REAL|NUM|DEC|BOOL/i.test(col.type) ? 'value…' : 'value'}
                          onChange={(e) => updateRowFormField(col.name, { text: e.target.value, isNull: false })}
                          className="flex-1 bg-zinc-900/90 border border-zinc-700/70 rounded-lg px-3 py-2 text-zinc-100 font-mono text-xs placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-[#007aff] disabled:opacity-50 disabled:cursor-not-allowed"
                        />
                        <button
                          type="button"
                          disabled={savingRow}
                          onClick={() => updateRowFormField(col.name, { isNull: !field.isNull })}
                          className={`px-3 py-1.5 rounded-lg border text-[11px] font-medium transition shrink-0 ${
                            field.isNull
                              ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                              : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          NULL
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="pt-4 mt-4 border-t border-zinc-800 flex items-center justify-between">
              <p className="text-[11px] text-zinc-500 font-sans">
                {rowModal.mode === 'insert'
                  ? 'Leave primary key empty to auto-assign (if autoincrement).'
                  : 'Primary key is read-only and used to identify the row.'}
              </p>
              <div className="flex gap-2">
                <button
                  onClick={closeRowModal}
                  disabled={savingRow}
                  className="px-3.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-lg text-xs font-medium transition disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveRow}
                  disabled={savingRow}
                  className="flex items-center gap-1.5 px-4 py-1.5 bg-[#007aff] hover:bg-[#0066cc] text-white text-xs font-medium rounded-lg shadow-sm transition disabled:opacity-60"
                >
                  {savingRow ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : rowModal.mode === 'insert' ? (
                    <Plus className="w-3.5 h-3.5" />
                  ) : (
                    <Pencil className="w-3.5 h-3.5" />
                  )}
                  {rowModal.mode === 'insert' ? 'Insert Row' : 'Save Changes'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
