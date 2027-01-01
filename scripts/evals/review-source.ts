import { activeDefects } from "./discovery-fixture.js";
import type { Variant } from "./fixture.js";

export interface Place { requirement: string; from: number; to: number }

// A template holds the right and the wrong code of each requirement:
//
//   //<R1
//   right code
//   //|
//   wrong code
//   //>
//
// `//(R1 R2` and `//)` surround the code where a reader would point at a defect of those
// requirements, usually one function. The agent sees none of these marks.
export function renderReview(template: string, variant: Variant, active?: readonly string[]) {
  const defects = activeDefects(variant, active);
  const lines: string[] = [], places: Place[] = [], open: { ids: string[]; from: number }[] = [];
  let choice: { wanted: boolean; wrong: boolean } | undefined;
  for (const line of template.split("\n")) {
    const mark = /^\s*\/\/([<(|>)])([R\d ]*)$/.exec(line);
    if (!mark) {
      if (!choice || choice.wanted === choice.wrong) lines.push(line);
    } else if (mark[1] === "<") choice = { wanted: defects.includes(mark[2]!), wrong: false };
    else if (mark[1] === "|") choice!.wrong = true;
    else if (mark[1] === ">") choice = undefined;
    else if (mark[1] === "(") open.push({ ids: mark[2]!.split(" "), from: lines.length + 1 });
    else {
      const { ids, from } = open.pop()!;
      places.push(...ids.map(requirement => ({ requirement, from, to: lines.length })));
    }
  }
  return { source: lines.join("\n"), places };
}
