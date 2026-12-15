// Runs first, before any module of the app: the app's fetch and sockets go to memory.

import { seedDecoyRuns } from "./fake_backend/decoy_board.js";
import { installFakeBackend } from "./fake_backend/fake_transport.js";

installFakeBackend();
seedDecoyRuns();
// The demo keeps nothing worth a "leave this page?" question: reset reloads without one.
window.addEventListener("beforeunload", (event) => event.stopImmediatePropagation(), true);
