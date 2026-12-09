// The live training program, for the brief tools. Since the cutover the program lives in the
// design-system repo (apps/workout/plan.ts, served at workout.calebsponheim.com); public/plan.js
// stays only with the retired app, for rollback. Node loads the TypeScript file directly
// (type stripping, Node ≥ 22.18). Set WORKOUT_PLAN to use a plan.ts somewhere else.
import {existsSync} from "node:fs";
import {fileURLToPath, pathToFileURL} from "node:url";

const fallback = fileURLToPath(new URL("../../../visuals/design-system/apps/workout/plan.ts", import.meta.url));
export const PLAN_PATH = process.env.WORKOUT_PLAN ?? fallback;

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18)) throw new Error(`The brief needs Node 22.18 or later to read ${PLAN_PATH} (this is ${process.versions.node}).`);
if (!existsSync(PLAN_PATH)) throw new Error(`No plan at ${PLAN_PATH}. Clone the design-system repo beside this one, or set WORKOUT_PLAN to its apps/workout/plan.ts.`);

const plan = await import(pathToFileURL(PLAN_PATH).href);
export const {START, RACE, today, move, prescription, nextLift, makeSession, warmupFor, loadOf, totalWeight} = plan;
