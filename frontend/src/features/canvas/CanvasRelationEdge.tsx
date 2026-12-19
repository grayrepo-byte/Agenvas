import {
  BaseEdge,
  getBezierPath,
  getSmoothStepPath,
  Position,
  useStore,
  type ConnectionLineComponentProps,
  type GetBezierPathParams,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import { memo, useId, useSyncExternalStore } from "react";

export type CanvasDisplayEdge = Edge<{ connectionFlowEnabled: boolean }, "canvasRelation">;

const FLOW_DURATION = "2.8s";
const FLOW_HALF_LENGTH = 44;
const FLOW_HALF_WIDTH = 16;
const FLOW_ENDPOINT_FADE_FRACTION = 0.08;
const FLOW_OPACITY_KEY_TIMES = `0;${FLOW_ENDPOINT_FADE_FRACTION};${1 - FLOW_ENDPOINT_FADE_FRACTION};1`;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const FLOW_OPACITY_PROFILE = [
  { offset: "0%", opacity: 1 },
  { offset: "25%", opacity: 0.85 },
  { offset: "55%", opacity: 0.4 },
  { offset: "80%", opacity: 0.08 },
  { offset: "100%", opacity: 0 },
] as const;

function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia?.(REDUCED_MOTION_QUERY);
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}
function prefersReducedMotion() {
  return window.matchMedia?.(REDUCED_MOTION_QUERY).matches ?? false;
}

// A reverse Bezier crosses both cards when the input is above or below the output.
// Route through the available gap, leaving room for the lower card's title.
function channelY(sourceY: number, targetY: number, sourceHeight?: number, targetHeight?: number) {
  if (!sourceHeight || !targetHeight) return;
  const down = targetY > sourceY;
  const top = down ? sourceY + sourceHeight / 2 : targetY + targetHeight / 2;
  const bottom = down ? targetY - targetHeight / 2 : sourceY - sourceHeight / 2;
  const gap = bottom - top;
  if (gap < 24) return;
  return top + (gap - Math.min(32, gap / 2)) / 2;
}

function relationPath(params: GetBezierPathParams, centerY?: number) {
  if (
    centerY === undefined ||
    params.sourceX <= params.targetX ||
    params.sourcePosition !== Position.Right ||
    params.targetPosition !== Position.Left
  )
    return getBezierPath(params)[0];
  return getSmoothStepPath({ ...params, centerY, offset: 26, borderRadius: 18 })[0];
}

export function CanvasConnectionPreview({
  fromX,
  fromY,
  fromNode,
  fromPosition,
  fromHandle,
  toX,
  toY,
  toPosition,
  toNode,
  connectionStatus,
  connectionLineStyle,
  card,
}: ConnectionLineComponentProps & { card: { itemId: string; valid: boolean } | null }) {
  // React Flow snaps near a port. The canvas also accepts the rest of the card.
  // Match the committed edge at the outer rim of each handle in both cases.
  const hovered = useStore(state => (card?.valid ? state.nodeLookup.get(card.itemId) : undefined));
  const target = toNode ? (connectionStatus === "valid" ? toNode : null) : hovered;
  const status = toNode ? connectionStatus : card ? (card.valid ? "valid" : "invalid") : connectionStatus;
  const input = target?.internals.handleBounds?.target?.find(handle => handle.id === "artifact-input");
  const targetX = target && input ? target.internals.positionAbsolute.x + input.x : toX;
  const targetY = target && input ? target.internals.positionAbsolute.y + input.y + input.height / 2 : toY;
  const path = relationPath(
    {
      sourceX: fromPosition === Position.Right ? fromX + fromHandle.width / 2 : fromX,
      sourceY: fromY,
      sourcePosition: fromPosition,
      targetX,
      targetY,
      targetPosition: input?.position ?? toPosition,
    },
    channelY(fromY, targetY, fromNode.measured.height, target?.measured.height),
  );
  return (
    <path d={path} fill="none" className="react-flow__connection-path" data-drop={status} style={connectionLineStyle} />
  );
}

/** Keep React Flow's hit path and static relation style; the light never captures pointer events. */
export const CanvasRelationEdge = memo(function CanvasRelationEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerStart,
  markerEnd,
  interactionWidth,
  data,
}: EdgeProps<CanvasDisplayEdge>) {
  // Subscribe only to the resulting channel, never to the entire node list or viewport.
  const centerY = useStore(state =>
    sourceX > targetX
      ? channelY(
          sourceY,
          targetY,
          state.nodeLookup.get(source)?.measured.height,
          state.nodeLookup.get(target)?.measured.height,
        )
      : undefined,
  );
  const path = relationPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }, centerY);
  const effectId = useId();
  const gradientId = `canvas-flow-gradient-${effectId}`;
  const maskId = `canvas-flow-mask-${effectId}`;
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion);
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        style={style}
        markerStart={markerStart}
        markerEnd={markerEnd}
        interactionWidth={interactionWidth}
      />
      {data?.connectionFlowEnabled && !reducedMotion ? (
        <g className="canvas-relation-flow" aria-hidden="true" pointerEvents="none">
          <defs>
            <radialGradient id={gradientId}>
              {FLOW_OPACITY_PROFILE.map(({ offset, opacity }) => (
                <stop key={offset} offset={offset} stopColor="white" stopOpacity={opacity} />
              ))}
            </radialGradient>
            <mask id={maskId} style={{ maskType: "alpha" }}>
              <ellipse rx={FLOW_HALF_LENGTH} ry={FLOW_HALF_WIDTH} fill={`url(#${gradientId})`}>
                <animateMotion path={path} dur={FLOW_DURATION} repeatCount="indefinite" rotate="auto" />
                <animate
                  attributeName="opacity"
                  values="0;1;1;0"
                  keyTimes={FLOW_OPACITY_KEY_TIMES}
                  dur={FLOW_DURATION}
                  repeatCount="indefinite"
                />
              </ellipse>
            </mask>
          </defs>
          <g mask={`url(#${maskId})`}>
            {/* Nonzero geometry keeps the object-bounding-box mask valid for perfectly straight edges.
            The paths themselves extend that box to include all of the Bezier curve. */}
            <rect
              x={Math.min(sourceX, targetX) - FLOW_HALF_LENGTH}
              y={Math.min(sourceY, targetY) - FLOW_HALF_WIDTH}
              width={Math.abs(targetX - sourceX) + FLOW_HALF_LENGTH * 2}
              height={Math.abs(targetY - sourceY) + FLOW_HALF_WIDTH * 2}
              fill="none"
            />
            <path d={path} className="canvas-relation-flow__glow" />
            <path d={path} className="canvas-relation-flow__core" />
          </g>
        </g>
      ) : null}
    </>
  );
});
