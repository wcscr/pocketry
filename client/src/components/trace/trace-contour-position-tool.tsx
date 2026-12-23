import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Maximize, Move, RotateCcw, RotateCw, Scaling, ZoomIn, ZoomOut } from "lucide-react";
import { Item as RadioGroupItem } from "@radix-ui/react-radio-group";

import { curvePath, mapCurves, type CurveOutline } from "@shared/geometry/curves";
import { mmPerPixel, type Calibration } from "@shared/geometry/scale";
import type { Outline, Point } from "@shared/geometry/types";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DraftNumberInput } from "@/components/ui/draft-number-input";
import { HelpHint } from "@/components/ui/help-hint";
import { Label } from "@/components/ui/label";
import { RadioGroup } from "@/components/ui/radio-group";
import { changeSizeScale, SizeAndScaleInputs, type SizeScale } from "@/components/ui/size-and-scale-inputs";
import { useElementSize } from "@/hooks/use-element-size";
import { useViewportTransform } from "@/hooks/use-viewport-transform";
import { outlineToPathData } from "@/lib/export/svg";
import { mapOutline, normalizeOutline, outlineBounds } from "@/lib/geometry/outline";
import { rigidPoint, type RigidTransform } from "@/lib/geometry/outline-fit";
import { hasPendingManualCalibration, useTrace } from "@/state/trace-store";

import { SourceImage } from "./trace-scene";

interface Session { outline: Outline; curves?: CurveOutline; calibration: Calibration | null; sourceRevision: number; shapeIndex: number }
/** A turn about the contour's center, then a shift, in working-image pixels. */
interface Pose { dx: number; dy: number; radians: number }
type Drag = { kind: "move" | "turn"; pointerId: number; start: Point; pose: Pose };

const ORIGINAL_SIZE: SizeScale = { scaleX: 1, scaleY: 1, aspectRatioLocked: true };
const REST: Pose = { dx: 0, dy: 0, radians: 0 };
const segmentClass = "flex h-11 min-w-0 flex-1 items-center justify-center rounded-sm px-2 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:bg-background data-[state=checked]:text-foreground data-[state=checked]:shadow-sm";
const wrapDegrees = (degrees: number) => ((degrees + 180) % 360 + 360) % 360 - 180;

export function TraceContourPositionTool(): JSX.Element {
  return <ContourTool resize={false} />;
}

export function TraceOutlineSizeTool(): JSX.Element {
  return <ContourTool resize />;
}

/** Both tools preview against a fixed photo. Apply is one ordinary, undoable outline edit. */
function ContourTool({ resize }: { resize: boolean }): JSX.Element {
  const trace = useTrace();
  const [session, setSession] = useState<Session | null>(null);
  const cancelDrag = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (session && (trace.outline !== session.outline || trace.curves !== session.curves || trace.calibration !== session.calibration || trace.sourceRevision !== session.sourceRevision)) setSession(null);
  }, [trace.outline, trace.curves, trace.calibration, trace.sourceRevision, session]);
  const needsScale = !mmPerPixel(trace.calibration) || trace.pendingAutoCalibration || hasPendingManualCalibration(trace) || trace.mode === "perspective";
  const resizeHint = !resize ? null : needsScale ? "Set the photo scale before resizing."
    : trace.margin ? "Reset Margin to zero before resizing. You can add it back afterward." : null;
  const title = resize ? "Size & scale" : "Move & rotate outline";
  const Icon = resize ? Scaling : Move;
  return <>
    <div className="flex items-center gap-1">
      <Button variant="outline" size="sm" className="min-w-0 flex-1" disabled={trace.processing || !trace.outline.length || !!resizeHint}
        data-testid={resize ? "button-resize-outline" : "button-position-contour"}
        onClick={() => setSession({ outline: trace.outline, curves: trace.curves, calibration: trace.calibration, sourceRevision: trace.sourceRevision,
          shapeIndex: trace.selection && trace.outline[trace.selection.shapeIndex] ? trace.selection.shapeIndex : 0 })}>
        <Icon className="h-4 w-4" />{title}
      </Button>
      {resize ? <HelpHint label="resizing the outline">Enter dimensions from a ruler or calipers to correct the traced size. Add clearance separately in Bin.</HelpHint>
        : <HelpHint label="moving and rotating the outline">Move or turn contours over the photo to align an imported or manually drawn outline. The photo stays fixed and the outline keeps its size.</HelpHint>}
    </div>
    {resizeHint && <p className="text-xs text-muted-foreground">{resizeHint}</p>}
    <Dialog open={session !== null} onOpenChange={open => { if (!open) setSession(null); }}>
      {session && <DialogContent className="trace-contour-dialog max-w-4xl gap-3 p-4 sm:p-6" onEscapeKeyDown={event => {
        if (cancelDrag.current) { event.preventDefault(); cancelDrag.current(); }
      }}>
        <ContourEditor resize={resize} title={title} resizeHint={resizeHint} session={session} onClose={() => setSession(null)} cancelDrag={cancelDrag} />
      </DialogContent>}
    </Dialog>
  </>;
}

function ContourEditor({ resize, title, resizeHint, session, onClose, cancelDrag }: {
  resize: boolean; title: string; resizeHint: string | null;
  session: Session; onClose: () => void; cancelDrag: { current: (() => void) | null };
}): JSX.Element {
  const trace = useTrace();
  const [scope, setScope] = useState<"one" | "all">("one");
  const [size, setSize] = useState(ORIGINAL_SIZE);
  const [pose, setPose] = useState<Pose>(REST);
  const [svg, previewSize] = useElementSize<SVGSVGElement>();
  const scene = useRef<SVGGElement>(null);
  const drag = useRef<Drag | null>(null);
  const touchPointers = useRef(new Set<number>());

  const moves = (index: number) => scope === "all" || index === session.shapeIndex;
  const moving = useMemo(() => session.outline.filter((_, index) => scope === "all" || index === session.shapeIndex), [session, scope]);
  const bounds = useMemo(() => outlineBounds(moving)!, [moving]);
  // Keep the center of the selection fixed when resizing or turning it.
  const pivot = useMemo(() => ({ x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }), [bounds]);
  const transform: RigidTransform = { radians: pose.radians, pivot, shift: { x: pose.dx, y: pose.dy } };
  const width = bounds.maxX - bounds.minX, length = bounds.maxY - bounds.minY;
  const place = (point: Point) => resize ? {
    x: pivot.x + (point.x - pivot.x) * size.scaleX,
    y: pivot.y + (point.y - pivot.y) * size.scaleY,
  } : rigidPoint(point, transform);
  const pathOf = (map: (point: Point) => Point, wanted: (index: number) => boolean) => session.curves
    ? mapCurves(session.curves.filter((_, index) => wanted(index)), map).flatMap(shape => [shape.outer, ...shape.holes]).map(ring => curvePath(ring)).join(" ")
    : outlineToPathData(mapOutline(session.outline.filter((_, index) => wanted(index)), map));
  const originalPath = pathOf(point => point, moves);
  const previewPath = pathOf(place, moves);
  const restPath = pathOf(point => point, index => !moves(index));

  const viewport = useViewportTransform({ contentWidth: trace.imageSize.width, contentHeight: trace.imageSize.height,
    containerWidth: previewSize.width, containerHeight: previewSize.height, padding: 0, maxScale: 30, wheelMode: "zoom" });
  useEffect(() => { viewport.attachWheel(svg.current); return () => viewport.attachWheel(null); }, [viewport.attachWheel, svg]);
  // Frame both outlines when resizing. Leave room for dragging in the position tool.
  const frame = () => {
    if (resize) {
      const w = width * Math.max(1, size.scaleX), h = length * Math.max(1, size.scaleY);
      const pad = Math.max(w, h) * 0.1 + 2;
      viewport.fitToRect({ x: pivot.x - w / 2 - pad, y: pivot.y - h / 2 - pad, width: w + 2 * pad, height: h + 2 * pad });
      return;
    }
    const all = outlineBounds(session.outline)!, region = trace.region;
    const minX = Math.min(all.minX, region?.x ?? all.minX), minY = Math.min(all.minY, region?.y ?? all.minY);
    const maxX = Math.max(all.maxX, region ? region.x + region.width : all.maxX), maxY = Math.max(all.maxY, region ? region.y + region.height : all.maxY);
    const pad = Math.max(maxX - minX, maxY - minY) * 0.2 + 4;
    viewport.fitToRect({ x: minX - pad, y: minY - pad, width: maxX - minX + 2 * pad, height: maxY - minY + 2 * pad });
  };
  // Keep the zoom steady while typing so the amount of change is visible.
  useEffect(() => { if (previewSize.width > 0 && previewSize.height > 0) frame(); }, [previewSize.width, previewSize.height, resize && scope]);

  const handleRadius = 8 / viewport.transform.scale;
  const reach = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) / 2 + 28 / viewport.transform.scale;
  const center = { x: pivot.x + pose.dx, y: pivot.y + pose.dy };
  // "Up" from the contour in its own turned frame; the image is y-down.
  const handle = { x: center.x + reach * Math.sin(pose.radians), y: center.y - reach * Math.cos(pose.radians) };

  const photoPoint = (event: ReactPointerEvent): Point | null => {
    const ctm = scene.current?.getScreenCTM();
    if (!ctm || !svg.current) return null;
    const point = svg.current.createSVGPoint();
    point.x = event.clientX; point.y = event.clientY;
    const mapped = point.matrixTransform(ctm.inverse());
    return { x: mapped.x, y: mapped.y };
  };
  const finishDrag = (cancelled: boolean) => {
    if (cancelled && drag.current) setPose(drag.current.pose);
    drag.current = null;
    cancelDrag.current = null;
  };
  const startDrag = (kind: Drag["kind"]) => (event: ReactPointerEvent<SVGElement>) => {
    if (event.button !== 0 || drag.current || viewport.isPanning || event.shiftKey || viewport.isSpaceHeld) return;
    const start = photoPoint(event);
    if (!start) return;
    event.preventDefault();
    drag.current = { kind, pointerId: event.pointerId, start, pose };
    cancelDrag.current = () => finishDrag(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const dragTo = (point: Point) => {
    const active = drag.current;
    if (!active) return;
    if (active.kind === "move") {
      setPose({ ...active.pose, dx: active.pose.dx + point.x - active.start.x, dy: active.pose.dy + point.y - active.start.y });
      return;
    }
    const about = { x: pivot.x + active.pose.dx, y: pivot.y + active.pose.dy };
    const from = Math.atan2(active.start.y - about.y, active.start.x - about.x), to = Math.atan2(point.y - about.y, point.x - about.x);
    setPose({ ...active.pose, radians: active.pose.radians + to - from });
  };
  const nudge = (event: React.KeyboardEvent, kind: Drag["kind"]) => {
    const step = event.shiftKey ? 5 : 1;
    const horizontal = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    const vertical = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!horizontal && !vertical) return;
    event.preventDefault();
    if (kind === "move") setPose(previous => ({ ...previous, dx: previous.dx + horizontal * step, dy: previous.dy + vertical * step }));
    // Half a degree, or five with Shift; right and down turn clockwise.
    else setPose(previous => ({ ...previous, radians: previous.radians + (horizontal || vertical) * (event.shiftKey ? 5 : 0.5) * Math.PI / 180 }));
  };

  const mmPerPx = mmPerPixel(session.calibration), unit = mmPerPx ? "mm" : "px", perUnit = mmPerPx ?? 1;
  const widthMm = width * perUnit, lengthMm = length * perUnit;
  const degrees = wrapDegrees(pose.radians * 180 / Math.PI);
  const turned = Math.abs(degrees) > 1e-9, shifted = Math.hypot(pose.dx, pose.dy) > 1e-9;
  const changed = resize ? Math.abs(size.scaleX - 1) > 1e-12 || Math.abs(size.scaleY - 1) > 1e-12 : turned || shifted;
  const stale = trace.processing || trace.outline !== session.outline || trace.curves !== session.curves || trace.calibration !== session.calibration || trace.sourceRevision !== session.sourceRevision;
  // Editable curves cannot carry a trace margin; the store would decline the edit.
  const blocked = resize ? resizeHint ?? (width > 0 && length > 0 ? null : "The outline must have both width and length.")
    : session.curves && trace.margin ? "Set Margin to zero to move editable curves." : null;
  const [error, setError] = useState<string | null>(null);
  const apply = () => {
    if (stale || blocked || !changed) return;
    const what = scope === "all" && session.outline.length > 1 ? "outline" : "contour";
    const label = `${resize ? "Resize" : turned && shifted ? "Move and rotate" : turned ? "Rotate" : "Move"} ${what}`;
    if (session.curves) trace.dispatch({ type: "CURVES_COMMITTED", label,
      curves: session.curves.map((shape, index) => moves(index) ? mapCurves([shape], place)[0] : shape) });
    else {
      // Normalize one shape at a time to keep the selection and contour order intact.
      const outline = session.outline.map((shape, index) => {
        if (!moves(index)) return shape;
        const mapped = mapOutline([shape], place);
        return resize ? normalizeOutline(mapped)[0] : mapped[0];
      });
      if (outline.some((shape, index) => !shape || shape.holes.length !== session.outline[index].holes.length)) {
        setError("This size would remove a contour or hole. Try a larger size.");
        return;
      }
      trace.dispatch({ type: "OUTLINE_COMMITTED", label, outline });
    }
    onClose();
  };

  useEffect(() => () => { cancelDrag.current = null; }, [cancelDrag]);

  return <>
    <DialogHeader>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>{resize
        ? "Enter the tool’s measurements before adding clearance. The photo scale stays fixed."
        : "Move the outline over the photo, which stays fixed. Drag the contour to move it and the round handle to turn it, then apply."}</DialogDescription>
    </DialogHeader>
    <div className={resize ? "grid gap-4 sm:grid-cols-[minmax(0,1fr)_260px]" : "grid gap-4 sm:grid-cols-[minmax(0,1fr)_220px]"}>
      <div className="min-w-0 overflow-hidden rounded-md border bg-muted/30">
        <div className="flex items-center gap-1 border-b px-2 py-1" role="group" aria-label="Preview controls">
          <Button variant="ghost" size="icon" aria-label={resize ? "Zoom out size preview" : "Zoom out position preview"} onClick={() => viewport.zoomBy(1 / 1.5)}><ZoomOut className="h-4 w-4" /></Button>
          <span className="min-w-12 text-center text-xs tabular-nums">{resize && "Zoom "}{Math.round(100 * viewport.transform.scale / viewport.fitScale)}%</span>
          <Button variant="ghost" size="icon" aria-label={resize ? "Zoom in size preview" : "Zoom in position preview"} onClick={() => viewport.zoomBy(1.5)}><ZoomIn className="h-4 w-4" /></Button>
          <Button variant="ghost" size="sm" className="gap-1 px-2" aria-label="Fit" onClick={frame}><Maximize className="h-4 w-4" /><span className="hidden sm:inline">Fit</span></Button>
          {!resize && <>
            <Button variant="ghost" size="sm" className="ml-auto gap-1 px-2" aria-label="Reset position" disabled={!turned && !shifted} onClick={() => setPose(REST)}><RotateCcw className="h-4 w-4" /><span className="hidden sm:inline">Reset</span></Button>
            <HelpHint label="moving and rotating">Drag the purple contour to move it, and the round handle to turn it; arrow keys make small adjustments. Its size never changes. Scroll or pinch to zoom, and drag the photo to pan.</HelpHint>
          </>}
        </div>
        <svg ref={svg} data-testid={resize ? "size-preview" : "position-preview"} aria-label={resize ? "Outline size preview" : "Contour position preview"}
          className={`w-full touch-none ${resize ? "h-[30dvh] min-h-36 sm:h-[52dvh]" : "h-[42dvh] min-h-52 sm:h-[60dvh]"} ${viewport.isPanning ? "cursor-grabbing" : "cursor-grab"}`}
          onPointerDown={event => {
            if (event.pointerType === "touch") touchPointers.current.add(event.pointerId);
            if (touchPointers.current.size > 1) finishDrag(true);
            viewport.handlers.onPointerDown(event, { pan: !(event.target as Element).closest("[data-position-handle]") });
          }}
          onPointerMove={event => {
            viewport.handlers.onPointerMove(event);
            if (!drag.current || event.pointerId !== drag.current.pointerId) return;
            const point = photoPoint(event);
            if (point) dragTo(point);
          }}
          onPointerUp={event => { viewport.handlers.onPointerUp(event); touchPointers.current.delete(event.pointerId);
            if (drag.current?.pointerId === event.pointerId) finishDrag(false);
          }}
          onPointerCancel={event => { viewport.handlers.onPointerCancel(event); touchPointers.current.delete(event.pointerId); finishDrag(true); }}>
          <g data-testid="position-viewport" transform={`translate(${viewport.transform.translateX} ${viewport.transform.translateY}) scale(${viewport.transform.scale})`}>
          <g ref={scene}>
            {trace.imageUrl && <SourceImage url={trace.imageUrl} width={trace.imageSize.width}
              height={trace.imageSize.height} rotation={trace.imageRotation} alignment={trace.imageAlignment} />}
            {restPath && <path d={restPath} fill="none" stroke="#475569" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
            <path d={originalPath} fill="none" stroke="white" strokeWidth={4} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
            <path d={originalPath} data-testid="position-original" fill="none" stroke="#475569" strokeWidth={1.5} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
            {resize ? <path d={previewPath} data-testid="size-result" fillRule="evenodd" fill="#c026d31c" stroke="#c026d3" strokeWidth={2} vectorEffect="non-scaling-stroke" pointerEvents="none" /> : <>
              <path d={previewPath} data-testid="position-result" fillRule="evenodd" fill="#c026d31c" stroke="#c026d3" strokeWidth={2} vectorEffect="non-scaling-stroke"
                pointerEvents="all" className="cursor-move focus:outline-none" tabIndex={0} role="button" data-position-handle
                aria-label="Contour: drag or use arrow keys to move"
                onKeyDown={event => nudge(event, "move")} onPointerDown={startDrag("move")} onLostPointerCapture={() => finishDrag(true)} />
              <line x1={center.x} y1={center.y} x2={handle.x} y2={handle.y} stroke="white" strokeWidth={4} vectorEffect="non-scaling-stroke" pointerEvents="none" />
              <line x1={center.x} y1={center.y} x2={handle.x} y2={handle.y} stroke="#0284c7" strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" pointerEvents="none" />
              <circle cx={handle.x} cy={handle.y} r={handleRadius} fill="#0284c7" stroke="white" strokeWidth={2} vectorEffect="non-scaling-stroke" pointerEvents="none" />
              <circle cx={handle.x} cy={handle.y} r={handleRadius} fill="transparent" stroke="transparent" strokeWidth={30} vectorEffect="non-scaling-stroke"
                pointerEvents="all" className="cursor-grab focus:outline-none focus:stroke-sky-400/20" tabIndex={0} role="button" data-position-handle
                aria-label="Turn handle: drag or use arrow keys to rotate"
                onKeyDown={event => nudge(event, "turn")} onPointerDown={startDrag("turn")} onLostPointerCapture={() => finishDrag(true)} />
            </>}
          </g></g>
        </svg>
      </div>
      <div className="space-y-3">
        {session.outline.length > 1 && <div className="space-y-1">
          <span id="position-scope-label" className="text-sm font-medium">{resize ? "Resize" : "Move"}</span>
          <RadioGroup value={scope} orientation="horizontal" aria-labelledby="position-scope-label" className="flex gap-0 rounded-md border bg-muted p-0.5"
            onValueChange={(value: typeof scope) => { finishDrag(true); setScope(value); setPose(REST); setSize(ORIGINAL_SIZE); setError(null); }}>
            <RadioGroupItem value="one" className={segmentClass}>Shape {session.shapeIndex + 1}</RadioGroupItem>
            <RadioGroupItem value="all" className={segmentClass}>All contours</RadioGroupItem>
          </RadioGroup>
        </div>}
        {resize ? <>
          <SizeAndScaleInputs subject="outline" size={size}
            widthMm={widthMm} lengthMm={lengthMm}
            sizeHint="W spans left to right and L spans top to bottom. Straighten a tilted tool first. Turn off Keep proportions to adjust the two measurements separately."
            scaleHint="100% is the size when you opened this preview. The outline scales about its center."
            toggleLock={() => setSize(previous => ({ ...previous, aspectRatioLocked: !previous.aspectRatioLocked }))}
            reset={() => { setError(null); setSize(previous => ({ ...previous, scaleX: 1, scaleY: 1 })); }}
            setScale={(axis, percent) => {
              setError(null);
              setSize(previous => {
                const patch = changeSizeScale(previous, axis, percent);
                return patch ? { ...previous, ...patch } : previous;
              });
            }} />
          <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1 text-xs tabular-nums text-muted-foreground">
            <span className="w-6 border-t-2 border-dashed border-slate-500" />
            <span>Original</span><span>{widthMm.toFixed(2)} × {lengthMm.toFixed(2)} mm</span>
            <span className="w-6 border-t-2 border-[#c026d3]" />
            <span>Preview</span><span>{(widthMm * size.scaleX).toFixed(2)} × {(lengthMm * size.scaleY).toFixed(2)} mm</span>
          </div>
        </> : <>
          <div className="grid grid-cols-[1fr_5.5rem] items-center gap-x-2 gap-y-2">
            <Label htmlFor="position-right" className="text-xs">Right ({unit})</Label>
            <DraftNumberInput id="position-right" inputMode="decimal" className="h-9" value={pose.dx * perUnit} displayPrecision={2}
              onValueChange={value => setPose(previous => ({ ...previous, dx: value / perUnit }))} />
            <Label htmlFor="position-down" className="text-xs">Down ({unit})</Label>
            <DraftNumberInput id="position-down" inputMode="decimal" className="h-9" value={pose.dy * perUnit} displayPrecision={2}
              onValueChange={value => setPose(previous => ({ ...previous, dy: value / perUnit }))} />
            <Label htmlFor="position-turn" className="text-xs">Turn clockwise (°)</Label>
            <DraftNumberInput id="position-turn" inputMode="decimal" className="h-9" value={degrees} displayPrecision={2} normalize={wrapDegrees}
              onValueChange={value => setPose(previous => ({ ...previous, radians: value * Math.PI / 180 }))} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" size="sm" onClick={() => setPose(previous => ({ ...previous, radians: previous.radians - Math.PI / 2 }))}>
              <RotateCcw className="h-4 w-4" />90° left
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPose(previous => ({ ...previous, radians: previous.radians + Math.PI / 2 }))}>
              <RotateCw className="h-4 w-4" />90° right
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Dashed is where it was; purple is where it will go. Apply is one undoable edit.</p>
        </>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {blocked && <p role="status" className="text-sm text-destructive">{blocked}</p>}
      </div>
    </div>
    <DialogFooter>
      <Button variant="outline" onClick={onClose}>Cancel</Button>
      <Button onClick={apply} disabled={stale || !!blocked || !changed}>Apply</Button>
    </DialogFooter>
  </>;
}
