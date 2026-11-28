'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { SchemaTable } from '@/lib/turso';
import {
  KeyRound,
  Link2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  RefreshCw,
  Table as TableIcon,
  LayoutGrid,
  Loader2,
  GitFork,
} from 'lucide-react';

interface SchemaDiagramProps {
  tables: SchemaTable[];
  loading: boolean;
  onRefresh: () => void;
  onSelectTable: (tableName: string) => void;
}

interface NodePos {
  x: number;
  y: number;
}

const CARD_WIDTH = 260;
const HEADER_HEIGHT = 38;
const ROW_HEIGHT = 28;
const CARD_PADDING_BOTTOM = 8;

function computeGridLayout(tables: SchemaTable[]): Record<string, NodePos> {
  const positions: Record<string, NodePos> = {};
  const cols = Math.max(1, Math.ceil(Math.sqrt(tables.length)));
  const gapX = 80;
  const gapY = 60;

  // Track max height per row so cards don't overlap vertically
  const rowHeights: number[] = [];
  tables.forEach((t, idx) => {
    const r = Math.floor(idx / cols);
    const h = HEADER_HEIGHT + Math.max(1, t.columns.length) * ROW_HEIGHT + CARD_PADDING_BOTTOM;
    rowHeights[r] = Math.max(rowHeights[r] || 0, h);
  });

  const rowY: number[] = [40];
  for (let r = 1; r < rowHeights.length; r++) {
    rowY[r] = rowY[r - 1] + rowHeights[r - 1] + gapY;
  }

  tables.forEach((t, idx) => {
    const c = idx % cols;
    const r = Math.floor(idx / cols);
    positions[t.name] = {
      x: 40 + c * (CARD_WIDTH + gapX),
      y: rowY[r],
    };
  });

  return positions;
}

export default function SchemaDiagram({
  tables,
  loading,
  onRefresh,
  onSelectTable,
}: SchemaDiagramProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [positions, setPositions] = useState<Record<string, NodePos>>({});
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState<number>(1);
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null);

  const draggingNode = useRef<{ name: string; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const panningCanvas = useRef<{ startX: number; startY: number; origPanX: number; origPanY: number } | null>(null);

  // Initialize positions when tables change
  useEffect(() => {
    if (tables.length === 0) return;
    setPositions((prev) => {
      const next = { ...prev };
      const missing = tables.filter((t) => !next[t.name]);
      if (missing.length === tables.length) {
        return computeGridLayout(tables);
      }
      if (missing.length > 0) {
        const fallback = computeGridLayout(tables);
        missing.forEach((t) => {
          next[t.name] = fallback[t.name];
        });
      }
      return next;
    });
  }, [tables]);

  const handleAutoLayout = useCallback(() => {
    setPositions(computeGridLayout(tables));
    setPan({ x: 0, y: 0 });
    setZoom(1);
  }, [tables]);

  const handleResetView = useCallback(() => {
    setPan({ x: 0, y: 0 });
    setZoom(1);
  }, []);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      setZoom((z) => Math.min(2, Math.max(0.25, Number((z + delta).toFixed(2)))));
    } else {
      setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
    }
  }, []);

  const handleMouseDownCanvas = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    panningCanvas.current = {
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
    };
  };

  const handleMouseDownNode = (e: React.MouseEvent, tableName: string) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const pos = positions[tableName] || { x: 0, y: 0 };
    draggingNode.current = {
      name: tableName,
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    };
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (draggingNode.current) {
        const { name, startX, startY, origX, origY } = draggingNode.current;
        const dx = (e.clientX - startX) / zoom;
        const dy = (e.clientY - startY) / zoom;
        setPositions((prev) => ({
          ...prev,
          [name]: { x: Math.round(origX + dx), y: Math.round(origY + dy) },
        }));
      } else if (panningCanvas.current) {
        const { startX, startY, origPanX, origPanY } = panningCanvas.current;
        setPan({
          x: origPanX + (e.clientX - startX),
          y: origPanY + (e.clientY - startY),
        });
      }
    };

    const handleMouseUp = () => {
      draggingNode.current = null;
      panningCanvas.current = null;
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [zoom]);

  // Build FK edges
  const edges = React.useMemo(() => {
    const list: {
      id: string;
      fromTable: string;
      fromCol: string;
      toTable: string;
      toCol: string;
    }[] = [];

    tables.forEach((t) => {
      t.foreignKeys.forEach((fk, idx) => {
        if (positions[t.name] && positions[fk.table]) {
          list.push({
            id: `${t.name}.${fk.from}->${fk.table}.${fk.to || 'pk'}-${idx}`,
            fromTable: t.name,
            fromCol: fk.from,
            toTable: fk.table,
            toCol: fk.to,
          });
        }
      });
    });

    return list;
  }, [tables, positions]);

  const getColumnYOffset = (tableName: string, colName: string) => {
    const table = tables.find((t) => t.name === tableName);
    if (!table) return HEADER_HEIGHT / 2;
    const idx = table.columns.findIndex((c) => c.name === colName);
    if (idx === -1) return HEADER_HEIGHT / 2;
    return HEADER_HEIGHT + idx * ROW_HEIGHT + ROW_HEIGHT / 2;
  };

  if (loading && tables.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-zinc-400 gap-3">
        <Loader2 className="w-6 h-6 animate-spin text-[#007aff]" />
        <p className="text-xs">Loading database schema...</p>
      </div>
    );
  }

  if (!loading && tables.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-zinc-500 gap-2">
        <GitFork className="w-8 h-8 opacity-40" />
        <p className="text-sm font-medium text-zinc-400">No tables found</p>
        <p className="text-xs">Select a profile with tables to view its ER diagram.</p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden relative bg-[#09090b]">
      {/* TOP TOOLBAR */}
      <div className="h-11 border-b border-zinc-800/80 bg-zinc-950/90 px-4 flex items-center justify-between shrink-0 z-10">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <GitFork className="w-3.5 h-3.5 text-[#007aff]" />
            <span>Schema Diagram</span>
          </div>
          <span className="text-[11px] text-zinc-500">
            {tables.length} table{tables.length === 1 ? '' : 's'} · {edges.length} relation{edges.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.15).toFixed(2))))}
            title="Zoom Out"
            className="p-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-mono text-zinc-400 w-11 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
            title="Zoom In"
            className="p-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleResetView}
            title="Reset View"
            className="p-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-4 bg-zinc-800 mx-1" />
          <button
            onClick={handleAutoLayout}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 transition"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Auto Layout</span>
          </button>
          <button
            onClick={onRefresh}
            disabled={loading}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* INTERACTIVE CANVAS */}
      <div
        ref={containerRef}
        onMouseDown={handleMouseDownCanvas}
        onWheel={handleWheel}
        className="flex-1 overflow-hidden relative cursor-grab active:cursor-grabbing select-none"
        style={{
          backgroundImage: 'radial-gradient(circle, #27272a 1px, transparent 1px)',
          backgroundSize: `${24 * zoom}px ${24 * zoom}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
      >
        <div
          className="absolute inset-0 origin-top-left"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
        >
          {/* SVG RELATIONSHIP LINES */}
          <svg
            className="absolute top-0 left-0 overflow-visible pointer-events-none"
            width="1"
            height="1"
          >
            <defs>
              <marker
                id="fk-arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#3894ff" />
              </marker>
              <marker
                id="fk-arrow-muted"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#52525b" />
              </marker>
            </defs>

            {edges.map((edge) => {
              const fromPos = positions[edge.fromTable];
              const toPos = positions[edge.toTable];
              if (!fromPos || !toPos) return null;

              const fromY = fromPos.y + getColumnYOffset(edge.fromTable, edge.fromCol);
              const toY = toPos.y + getColumnYOffset(edge.toTable, edge.toCol);

              const fromCenterX = fromPos.x + CARD_WIDTH / 2;
              const toCenterX = toPos.x + CARD_WIDTH / 2;

              let startX: number;
              let endX: number;
              let cp1X: number;
              let cp2X: number;

              if (fromCenterX <= toCenterX) {
                startX = fromPos.x + CARD_WIDTH;
                endX = toPos.x;
                const dist = Math.max(50, Math.abs(endX - startX) * 0.5);
                cp1X = startX + dist;
                cp2X = endX - dist;
              } else {
                startX = fromPos.x;
                endX = toPos.x + CARD_WIDTH;
                const dist = Math.max(50, Math.abs(startX - endX) * 0.5);
                cp1X = startX - dist;
                cp2X = endX + dist;
              }

              const isHovered = hoveredEdge === edge.id;
              const pathD = `M ${startX} ${fromY} C ${cp1X} ${fromY}, ${cp2X} ${toY}, ${endX} ${toY}`;

              return (
                <g key={edge.id}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                    className="pointer-events-auto cursor-pointer"
                    onMouseEnter={() => setHoveredEdge(edge.id)}
                    onMouseLeave={() => setHoveredEdge(null)}
                  />
                  <path
                    d={pathD}
                    fill="none"
                    stroke={isHovered ? '#3894ff' : '#52525b'}
                    strokeWidth={isHovered ? 2.5 : 1.5}
                    markerEnd={isHovered ? 'url(#fk-arrow)' : 'url(#fk-arrow-muted)'}
                    className="transition-colors duration-150"
                  />
                </g>
              );
            })}
          </svg>

          {/* TABLE CARDS */}
          {tables.map((table) => {
            const pos = positions[table.name] || { x: 40, y: 40 };
            const fkCols = new Set(table.foreignKeys.map((fk) => fk.from));

            return (
              <div
                key={table.name}
                style={{
                  transform: `translate(${pos.x}px, ${pos.y}px)`,
                  width: `${CARD_WIDTH}px`,
                }}
                className="absolute top-0 left-0 rounded-lg border border-zinc-800 bg-zinc-950/95 shadow-xl overflow-hidden hover:border-zinc-700 transition-colors"
              >
                {/* Card Header (Draggable) */}
                <div
                  onMouseDown={(e) => handleMouseDownNode(e, table.name)}
                  style={{ height: `${HEADER_HEIGHT}px` }}
                  className="px-3 bg-zinc-900/90 border-b border-zinc-800 flex items-center justify-between cursor-move"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <TableIcon className="w-3.5 h-3.5 text-[#007aff] shrink-0" />
                    <span className="text-xs font-semibold text-zinc-100 truncate">
                      {table.name}
                    </span>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectTable(table.name);
                    }}
                    title="Open in Explorer"
                    className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition shrink-0"
                  >
                    Data
                  </button>
                </div>

                {/* Columns List */}
                <div className="py-1">
                  {table.columns.length === 0 ? (
                    <div className="px-3 py-2 text-[11px] text-zinc-500 italic">No columns</div>
                  ) : (
                    table.columns.map((col) => {
                      const isPk = col.pk > 0;
                      const isFk = fkCols.has(col.name);

                      return (
                        <div
                          key={col.name}
                          style={{ height: `${ROW_HEIGHT}px` }}
                          className="px-3 flex items-center justify-between text-[11px] hover:bg-zinc-900/60"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            {isPk ? (
                              <span title="Primary Key" className="shrink-0 flex items-center">
                                <KeyRound className="w-3 h-3 text-amber-400" />
                              </span>
                            ) : isFk ? (
                              <span title="Foreign Key" className="shrink-0 flex items-center">
                                <Link2 className="w-3 h-3 text-[#3894ff]" />
                              </span>
                            ) : (
                              <span className="w-3 shrink-0" />
                            )}
                            <span
                              className={`truncate ${
                                isPk ? 'font-semibold text-zinc-100' : 'text-zinc-300'
                              }`}
                            >
                              {col.name}
                            </span>
                            {col.notnull === 1 && !isPk && (
                              <span className="text-[9px] text-rose-400/80 font-mono">*</span>
                            )}
                          </div>
                          <span className="text-[10px] font-mono text-zinc-500 ml-2 shrink-0">
                            {col.type || 'ANY'}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* HINT OVERLAY */}
        <div className="absolute bottom-3 right-3 px-2.5 py-1 rounded-md bg-zinc-900/80 border border-zinc-800 text-[10px] text-zinc-400 pointer-events-none">
          Drag cards to arrange · Drag canvas to pan · Ctrl+Scroll to zoom
        </div>
      </div>
    </div>
  );
}
