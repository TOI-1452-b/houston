"use client";
// Diagram block (React Flow). Stored in the note as {nodes, edges} JSON on the node attrs.
import "@xyflow/react/dist/style.css";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import {
  addEdge,
  Background,
  BackgroundVariant,
  BaseEdge,
  ConnectionMode,
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChangeset,
  type EdgeProps,
  type Node,
  type NodeChangeset,
  type NodeProps,
} from "@xyflow/react";
import { Circle, Diamond, Map as MapIcon, Maximize2, RectangleHorizontal, Spline, StickyNote, Trash2, Workflow, ArrowDownUp, X } from "lucide-react";
import type { DiagramEdge, DiagramNode, DiagramShape } from "@/server/notes/doc";
import { layoutDiagram } from "@/server/notes/diagram";
import { cn } from "@/lib/cn";

type NodeData = { label: string; sub?: string; tone?: DiagramNode["data"]["tone"] };
type RFNode = Node<NodeData, DiagramShape>;
type EdgeData = { dashed?: boolean };
type RFEdge = Edge<EdgeData>;

// Canvas chrome is tokens (dark and light); node tones are the user's choice but drawn from token hues.
const EDGE_COLOR = "var(--color-muted)";
const DASH_COLOR = "var(--color-accent)";
const SELECTED_COLOR = "var(--color-accent)";
const tint = (token: string, pct: number) => `color-mix(in oklab, var(--color-${token}) ${pct}%, transparent)`;

function toRFNodes(ns: DiagramNode[]): RFNode[] {
  return ns.map((n) => ({
    id: n.id,
    type: n.type,
    position: n.position,
    data: { label: n.data.label, sub: n.data.sub, tone: n.data.tone },
    ...(n.width ? { style: { width: n.width, ...(n.type === "decision" && n.height ? { height: n.height } : {}) } } : {}),
  }));
}

function toRFEdges(es: DiagramEdge[]): RFEdge[] {
  return es.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? null,
    targetHandle: e.targetHandle ?? null,
    label: e.label,
    type: "labeled",
    data: { dashed: !!e.dashed },
    markerEnd: { type: MarkerType.ArrowClosed, color: e.dashed ? DASH_COLOR : EDGE_COLOR, width: 16, height: 16 },
  }));
}

function strip(nodes: RFNode[], edges: RFEdge[]): { nodes: DiagramNode[]; edges: DiagramEdge[] } {
  return {
    nodes: nodes.map((n) => {
      const w = typeof n.style?.width === "number" ? n.style.width : undefined;
      const h = typeof n.style?.height === "number" ? n.style.height : undefined;
      const d: DiagramNode = {
        id: n.id,
        type: (n.type ?? "box") as DiagramShape,
        position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
        data: { label: n.data.label, ...(n.data.sub ? { sub: n.data.sub } : {}), ...(n.data.tone ? { tone: n.data.tone } : {}) },
      };
      if (w) d.width = w;
      if (h) d.height = h;
      return d;
    }),
    edges: edges.map((e) => {
      const d: DiagramEdge = { id: e.id, source: e.source, target: e.target };
      if (e.sourceHandle) d.sourceHandle = e.sourceHandle;
      if (e.targetHandle) d.targetHandle = e.targetHandle;
      if (typeof e.label === "string" && e.label) d.label = e.label;
      if (e.data?.dashed) d.dashed = true;
      return d;
    }),
  };
}

/* ---------- label editing context ---------- */

type EditCtx = {
  editable: boolean;
  editingId: string | null;
  setEditingId: (id: string | null) => void;
  commitNode: (id: string, label: string) => void;
  commitEdge: (id: string, label: string) => void;
};
const Ctx = createContext<EditCtx>({ editable: false, editingId: null, setEditingId: () => {}, commitNode: () => {}, commitEdge: () => {} });

function LabelInput({ initial, onDone, className }: { initial: string; onDone: (v: string | null) => void; className?: string }) {
  const [v, setV] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  // React Flow keeps new nodes invisible until measured, so autoFocus would miss; focus once shown.
  useEffect(() => {
    const t = setTimeout(() => {
      ref.current?.focus();
      ref.current?.select();
    }, 60);
    return () => clearTimeout(t);
  }, []);
  return (
    <input
      ref={ref}
      value={v}
      aria-label="Label"
      onChange={(e) => setV(e.target.value)}
      onBlur={() => onDone(v)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") onDone(v);
        if (e.key === "Escape") onDone(null);
      }}
      className={cn("nodrag nopan w-full min-w-[60px] bg-transparent text-center outline-none", className)}
    />
  );
}

/* ---------- node types ---------- */

const toneStyle: Record<string, { bg: string; border: string; color?: string; dashed?: boolean }> = {
  default: { bg: "var(--color-card)", border: "var(--color-border-strong)" },
  ok: { bg: tint("ok", 14), border: "var(--color-ok)" },
  accent: { bg: tint("accent", 12), border: "var(--color-accent)", color: "var(--color-accent-text)", dashed: true },
  blue: { bg: tint("blue", 14), border: "var(--color-blue)" },
};

function Handles() {
  return (
    <>
      <Handle type="source" position={Position.Top} id="t" />
      <Handle type="source" position={Position.Right} id="r" />
      <Handle type="source" position={Position.Bottom} id="b" />
      <Handle type="source" position={Position.Left} id="l" />
    </>
  );
}

function Label({ id, data }: { id: string; data: NodeData }) {
  const ctx = useContext(Ctx);
  if (ctx.editingId === id)
    return (
      <LabelInput
        initial={data.label}
        onDone={(v) => {
          if (v !== null && v.trim()) ctx.commitNode(id, v.trim());
          ctx.setEditingId(null);
        }}
      />
    );
  return (
    <>
      <span className="block leading-tight">{data.label}</span>
      {data.sub && <span className="text-muted mt-0.5 block text-[12px]">{data.sub}</span>}
    </>
  );
}

function ShapeNode({ id, data, type, selected }: NodeProps<RFNode>) {
  const tone = toneStyle[data.tone ?? (type === "note" ? "note" : "default")] ?? toneStyle.default;
  if (type === "decision") {
    return (
      <div className="relative grid h-full min-h-[80px] w-full min-w-[130px] place-items-center px-6 text-center text-[13px]">
        <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polygon
            points="50,2 98,50 50,98 2,50"
            style={{ fill: tone.bg, stroke: selected ? SELECTED_COLOR : tone.border }}
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative" style={{ color: tone.color }}>
          <Label id={id} data={data} />
        </div>
        <Handles />
      </div>
    );
  }
  const note = type === "note";
  return (
    <div
      className="h-full min-w-[120px] px-3 py-2.5 text-[13px]"
      style={{
        background: note ? "var(--color-chip)" : tone.bg,
        border: `1px ${note || tone.dashed ? "dashed" : "solid"} ${selected ? SELECTED_COLOR : note ? "var(--color-border-strong)" : tone.border}`,
        borderRadius: type === "rounded" ? 999 : "var(--radius-inner)",
        color: note ? "var(--color-text-soft)" : (tone.color ?? "var(--color-text)"),
        textAlign: type === "rounded" ? "center" : "left",
        paddingInline: type === "rounded" ? 18 : undefined,
      }}
    >
      <Label id={id} data={data} />
      <Handles />
    </div>
  );
}

const nodeTypes = { box: ShapeNode, rounded: ShapeNode, decision: ShapeNode, note: ShapeNode };

function LabeledEdge(p: EdgeProps<RFEdge>) {
  const ctx = useContext(Ctx);
  const [path, lx, ly] = getBezierPath(p);
  const dashed = !!p.data?.dashed;
  const editing = ctx.editingId === p.id;
  const label = typeof p.label === "string" ? p.label : "";
  return (
    <>
      <BaseEdge
        id={p.id}
        path={path}
        markerEnd={p.markerEnd}
        interactionWidth={16}
        style={{
          stroke: p.selected ? SELECTED_COLOR : dashed ? DASH_COLOR : EDGE_COLOR,
          strokeWidth: 1.5,
          strokeDasharray: dashed ? "4 4" : undefined,
        }}
      />
      {(label || editing) && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan bg-card border-border text-text-soft rounded-chip absolute border px-1.5 py-0.5 text-[12px]"
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, pointerEvents: "all" }}
            onDoubleClick={() => ctx.editable && ctx.setEditingId(p.id)}
          >
            {editing ? (
              <LabelInput
                initial={label}
                className="w-24 text-[12px]"
                onDone={(v) => {
                  if (v !== null) ctx.commitEdge(p.id, v.trim());
                  ctx.setEditingId(null);
                }}
              />
            ) : (
              label
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const edgeTypes = { labeled: LabeledEdge };

/* ---------- view ---------- */

export function DiagramView(props: NodeViewProps) {
  return (
    <NodeViewWrapper className="note-diagram my-1" data-type="diagram">
      <ReactFlowProvider>
        <DiagramInner {...props} />
      </ReactFlowProvider>
    </NodeViewWrapper>
  );
}

function DiagramInner({ node, updateAttributes, deleteNode, editor }: NodeViewProps) {
  const editable = editor.isEditable;
  const attrNodes = node.attrs.nodes as DiagramNode[];
  const attrEdges = node.attrs.edges as DiagramEdge[];
  const attrsKey = JSON.stringify([attrNodes, attrEdges]);
  const [nodes, setNodes, onNodesChangeBase] = useNodesState<RFNode>(toRFNodes(attrNodes));
  const [edges, setEdges, onEdgesChangeBase] = useEdgesState<RFEdge>(toRFEdges(attrEdges));
  const [synced, setSynced] = useState(attrsKey);
  const [dirty, setDirty] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [minimap, setMinimap] = useState(false);
  const [height, setHeight] = useState<number>(Number(node.attrs.height) || 260);
  const [connecting, setConnecting] = useState(false);
  const rf = useReactFlow<RFNode, RFEdge>();
  const wrap = useRef<HTMLDivElement>(null);
  const latest = useRef({ nodes, edges });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    latest.current = { nodes, edges };
  }, [nodes, edges]);

  // Outside changes (undo, another view, MCP) replace local state unless we have unsaved edits.
  if (!dirty && attrsKey !== synced) {
    setSynced(attrsKey);
    setNodes(toRFNodes(attrNodes));
    setEdges(toRFEdges(attrEdges));
  }

  const persist = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const s = strip(latest.current.nodes, latest.current.edges);
      setSynced(JSON.stringify([s.nodes, s.edges]));
      updateAttributes({ nodes: s.nodes, edges: s.edges });
      setDirty(false);
    }, 350);
  }, [updateAttributes]);

  const touch = useCallback(() => {
    setDirty(true);
    persist();
  }, [persist]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const onNodesChange = useCallback(
    (changes: NodeChangeset<RFNode>) => {
      const list = changes.toArray();
      onNodesChangeBase(changes);
      if (list.some((c) => c.type === "remove" || c.type === "add" || (c.type === "position" && !c.dragging))) touch();
    },
    [onNodesChangeBase, touch],
  );
  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<RFEdge>) => {
      const list = changes.toArray();
      onEdgesChangeBase(changes);
      if (list.some((c) => c.type === "remove" || c.type === "add")) touch();
    },
    [onEdgesChangeBase, touch],
  );
  const onConnect = useCallback(
    (c: Connection) => {
      setEdges((es) =>
        addEdge(
          {
            ...c,
            id: `e${Date.now().toString(36)}`,
            type: "labeled",
            data: {},
            markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_COLOR, width: 16, height: 16 },
          },
          es,
        ),
      );
      touch();
    },
    [setEdges, touch],
  );

  const ctx = useMemo<EditCtx>(
    () => ({
      editable,
      editingId,
      setEditingId,
      commitNode: (id, label) => {
        setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, label } } : n)));
        touch();
      },
      commitEdge: (id, label) => {
        setEdges((es) => es.map((e) => (e.id === id ? { ...e, label: label || undefined } : e)));
        touch();
      },
    }),
    [editable, editingId, setNodes, setEdges, touch],
  );

  const addNode = (type: DiagramShape) => {
    const r = wrap.current?.getBoundingClientRect();
    const center = r ? rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) : { x: 100, y: 100 };
    const id = `n${Date.now().toString(36)}`;
    const label = { box: "Step", rounded: "Start", decision: "Decision?", note: "Note" }[type];
    // Start at the view center; step down until the spot is free.
    const pos = { x: Math.round(center.x - 60), y: Math.round(center.y - 20) };
    const boxes = rf.getNodes().map((n) => ({ x: n.position.x, y: n.position.y, w: n.measured?.width ?? 140, h: n.measured?.height ?? 50 }));
    const hit = () => boxes.some((b) => pos.x < b.x + b.w + 16 && b.x < pos.x + 150 && pos.y < b.y + b.h + 16 && b.y < pos.y + 60);
    for (let i = 0; i < 12 && hit(); i++) pos.y += 80;
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), { id, type, position: pos, data: { label }, selected: true }]);
    setEditingId(id);
    touch();
  };

  const autoLayout = (dir: "LR" | "TB") => {
    const s = strip(nodes, edges);
    const sizes: Record<string, { width: number; height: number }> = {};
    for (const n of rf.getNodes()) if (n.measured?.width && n.measured.height) sizes[n.id] = { width: n.measured.width, height: n.measured.height };
    const out = layoutDiagram(
      { nodes: s.nodes, edges: s.edges.map((e) => ({ ...e, sourceHandle: null, targetHandle: null })) },
      dir,
      sizes,
    );
    setNodes(toRFNodes(out.nodes));
    setEdges(toRFEdges(out.edges));
    touch();
    requestAnimationFrame(() => rf.fitView({ padding: 0.2, duration: 200 }));
  };

  const toggleDashed = () => {
    setEdges((es) =>
      es.map((e) => {
        if (!e.selected) return e;
        const dashed = !e.data?.dashed;
        return {
          ...e,
          data: { ...e.data, dashed },
          markerEnd: { type: MarkerType.ArrowClosed, color: dashed ? DASH_COLOR : EDGE_COLOR, width: 16, height: 16 },
        };
      }),
    );
    touch();
  };

  const deleteSelected = () => {
    rf.deleteElements({ nodes: nodes.filter((n) => n.selected), edges: edges.filter((e) => e.selected) });
  };

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = height;
    let h = h0;
    const move = (ev: PointerEvent) => {
      h = Math.max(160, Math.min(900, h0 + ev.clientY - y0));
      setHeight(h);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      updateAttributes({ height: Math.round(h) });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const anyEdgeSelected = edges.some((e) => e.selected);
  const anySelected = anyEdgeSelected || nodes.some((n) => n.selected);

  return (
    <Ctx.Provider value={ctx}>
      <figure className="note-block m-0" aria-label="Diagram">
        <div className="note-block-bar">
          <span className="lbl mr-auto">Diagram</span>
          {editable && (
            <>
              <button type="button" className="tb" title="Add box" aria-label="Add box" onClick={() => addNode("box")}>
                <RectangleHorizontal size={15} />
              </button>
              <button type="button" className="tb" title="Add rounded node" aria-label="Add rounded node" onClick={() => addNode("rounded")}>
                <Circle size={14} />
              </button>
              <button type="button" className="tb" title="Add decision" aria-label="Add decision" onClick={() => addNode("decision")}>
                <Diamond size={15} />
              </button>
              <button type="button" className="tb" title="Add note" aria-label="Add note" onClick={() => addNode("note")}>
                <StickyNote size={15} />
              </button>
              <span className="bg-line mx-1 h-4 w-px" />
              <button
                type="button"
                className="tb"
                title="Dashed arrow (selected)"
                aria-label="Toggle dashed arrow"
                disabled={!anyEdgeSelected}
                onClick={toggleDashed}
              >
                <Spline size={15} />
              </button>
              <button type="button" className="tb" title="Delete selected" aria-label="Delete selected" disabled={!anySelected} onClick={deleteSelected}>
                <X size={15} />
              </button>
              <span className="bg-line mx-1 h-4 w-px" />
              <button type="button" className="tb" title="Auto layout, left to right" aria-label="Auto layout left to right" onClick={() => autoLayout("LR")}>
                <Workflow size={15} />
              </button>
              <button type="button" className="tb" title="Auto layout, top to bottom" aria-label="Auto layout top to bottom" onClick={() => autoLayout("TB")}>
                <ArrowDownUp size={15} />
              </button>
            </>
          )}
          <button type="button" className="tb" title="Fit view" aria-label="Fit view" onClick={() => rf.fitView({ padding: 0.2, duration: 200 })}>
            <Maximize2 size={14} />
          </button>
          <button type="button" className="tb" title="Minimap" aria-label="Toggle minimap" aria-pressed={minimap} onClick={() => setMinimap((m) => !m)}>
            <MapIcon size={15} />
          </button>
          {editable && (
            <button type="button" className="tb" title="Remove diagram" aria-label="Remove diagram" onClick={() => deleteNode()}>
              <Trash2 size={14} />
            </button>
          )}
        </div>
        <div
          ref={wrap}
          className={cn("notes-flow relative", connecting && "connecting")}
          style={{ height }}
          role="application"
          aria-label="Diagram canvas. Double-click a node or arrow to rename it. Arrow keys move selected nodes, Delete removes them."
        >
          <ReactFlow<RFNode, RFEdge>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onConnectStart={() => setConnecting(true)}
            onConnectEnd={() => setConnecting(false)}
            onNodeDoubleClick={(_, n) => editable && setEditingId(n.id)}
            onEdgeDoubleClick={(_, e) => editable && setEditingId(e.id)}
            connectionMode={ConnectionMode.Loose}
            nodesDraggable={editable}
            nodesConnectable={editable}
            elementsSelectable
            snapToGrid
            snapGrid={[16, 16]}
            deleteKeyCode={editable ? ["Backspace", "Delete"] : null}
            fitView
            fitViewOptions={{ padding: 0.2, maxZoom: 1.1 }}
            minZoom={0.3}
            maxZoom={2}
            zoomOnScroll={false}
            panOnScroll={false}
            preventScrolling={false}
            zoomOnDoubleClick={false}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="var(--color-border)" />
            {minimap && <MiniMap pannable zoomable />}
          </ReactFlow>
        </div>
        {editable && (
          <div
            className="hover:bg-chip border-line h-2 cursor-ns-resize border-t transition-colors duration-150"
            onPointerDown={startResize}
            role="separator"
            aria-label="Resize diagram"
          />
        )}
      </figure>
    </Ctx.Provider>
  );
}
