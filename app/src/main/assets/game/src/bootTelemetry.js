// Imported FIRST by game.js so JS errors thrown while the rest of the module graph
// evaluates (three.js, world builders, …) are already forwarded to AndroidBridge.reportJsError.
import { installErrorForwarding } from "./telemetry.js";

installErrorForwarding();
