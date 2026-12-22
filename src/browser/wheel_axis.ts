// Which way a trackpad gesture scrolls. A gesture keeps one axis through small wobbles, but its
// first event is often a stray pixel sideways: a clear move the other way takes over.

export type WheelAxis = "x" | "y";

/** A pause this long starts a new gesture. */
const WHEEL_GESTURE_GAP_MS = 200;

/** How much of the travel so far still counts at each new event. */
const TRAVEL_KEPT = 0.8;

/** The other axis takes over once its recent travel is this many times the current one's. */
const AXIS_SWITCH_RATIO = 2;

/** A tracker to call with each wheel event, in order: it names the axis the event scrolls. */
export function createWheelAxisTracker(): (event: WheelEvent) => WheelAxis | null {
  let axis: WheelAxis | null = null;
  let travelX = 0;
  let travelY = 0;
  let lastWheelAt = -Infinity;
  return function trackWheelAxis(event) {
    if (event.timeStamp - lastWheelAt > WHEEL_GESTURE_GAP_MS) {
      axis = null;
      travelX = 0;
      travelY = 0;
    }
    lastWheelAt = event.timeStamp;
    if (!event.deltaX && !event.deltaY) return axis;
    travelX = travelX * TRAVEL_KEPT + Math.abs(event.deltaX);
    travelY = travelY * TRAVEL_KEPT + Math.abs(event.deltaY);
    if (!axis) axis = travelX > travelY ? "x" : "y";
    else if (axis === "x" && travelY > travelX * AXIS_SWITCH_RATIO) axis = "y";
    else if (axis === "y" && travelX > travelY * AXIS_SWITCH_RATIO) axis = "x";
    return axis;
  };
}
