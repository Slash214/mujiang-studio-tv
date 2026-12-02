import { expect, test } from "bun:test";
import { appendSubShot, moveSubShot, removeSubShot, subShotIssues } from "../src/mujiang/storyboard/sub-shots";

test("reordering keeps cut times and deleting the opening shot keeps the new opening at zero", () => {
    const first = appendSubShot([], 8);
    const two = appendSubShot(first, 8).map((shot, index) => ({ ...shot, action: "走位", angleRefNodeId: "angle-" + index }));
    const swapped = moveSubShot(two, two[1].id, -1);
    expect(swapped.map(shot => [shot.angleRefNodeId, shot.startSec])).toEqual([["angle-1", 0], ["angle-0", 4]]);
    const remaining = removeSubShot(swapped, swapped[0].id);
    expect(remaining.map(shot => [shot.angleRefNodeId, shot.startSec])).toEqual([["angle-0", 0]]);
    expect(subShotIssues(remaining, 8)).toEqual([]);
    expect(swapped[1].startSec).toBe(4);
});
