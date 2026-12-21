// Swimlanes, shared by the server and the browser. A lane is board.json's own, like a column: an
// id and a label. A card names its lane in its metadata's `lane`; a card that names none, or a
// lane that is gone, sits in the default lane, which every board has.
/** The lane every board starts with and keeps: it holds every card until other lanes exist. */
export const DEFAULT_LANE_ID = "tasks";
export const DEFAULT_LANE_LABEL = "TASKS";
export function createDefaultLane() {
    return { id: DEFAULT_LANE_ID, label: DEFAULT_LANE_LABEL };
}
/** The lane a card sits in: the one its `lane` names, if the board has it, else the default lane. */
export function findLaneOfTask(lane, lanes) {
    return lane && lanes.some((each) => each.id === lane) ? lane : DEFAULT_LANE_ID;
}
