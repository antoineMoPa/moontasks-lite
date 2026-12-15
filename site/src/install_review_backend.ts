// Runs first in the review page's iframe: it shares the board page's in-memory backend.

import { installParentBackend } from "./fake_backend/fake_transport.js";

installParentBackend();
