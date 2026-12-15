// The demo page: the real lite app over the in-memory backend. Import order matters: the
// backend goes in before the app's modules run.

import "./install_demo_backend.js";
import "../../src/browser/main.js";
import { arrangeDemoWorkspace } from "./demo_workspace.js";

void arrangeDemoWorkspace();
