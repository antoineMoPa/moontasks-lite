// The decoy repo the demo board sits on: a small weather app. Every file lives in memory, and
// the decoy shell, the file tabs and the palette's file search all read this one map.

export const DECOY_REPO_NAME = "lunar-weather";
export const DECOY_REPO_PATH = `/home/you/${DECOY_REPO_NAME}`;

const README = `# lunar-weather

A tiny forecast app: a city search, an hourly chart and a 7-day outlook.

## Run it

    npm install
    npm run dev

## Layout

- \`src/server/\` - the /forecast API, with a 10 minute cache
- \`src/web/\` - the pages and the hourly chart
`;

const PACKAGE_JSON = `{
  "name": "lunar-weather",
  "version": "0.4.2",
  "type": "module",
  "scripts": {
    "dev": "node src/server/main.js",
    "test": "node --test src/**/*_tests.js"
  },
  "dependencies": {
    "luxon": "^3.5.0"
  }
}
`;

const HOURLY_CHART = `// The hourly chart: one point per hour of the next day, in the city's own time.

import { DateTime } from "luxon";

export function placeHourlyPoints(hours, zone) {
  return hours.map((hour) => ({
    label: DateTime.fromSeconds(hour.at, { zone }).toFormat("HH:mm"),
    temperature: Math.round(hour.celsius),
  }));
}
`;

const FORECAST_ROUTE = `// GET /forecast?city=<name>: the next 7 days, from the provider, cached 10 minutes.

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map();

export async function answerForecast(city, fetchProvider) {
  const kept = cache.get(city);
  if (kept && Date.now() - kept.at < CACHE_MS) return kept.days;
  const days = await fetchProvider(city);
  cache.set(city, { at: Date.now(), days });
  return days;
}
`;

const NOTES_TODO = `# Ideas

- dark mode on the forecast page
- rate limit /forecast per IP
- a "feels like" line under each day
`;

/** Path (from the repo root) to content. */
export const DECOY_FILES: ReadonlyMap<string, string> = new Map([
  ["README.md", README],
  ["package.json", PACKAGE_JSON],
  ["src/web/hourly_chart.js", HOURLY_CHART],
  ["src/web/forecast_page.js", "// The forecast page: the city search above, the chart and the week below.\n\nexport function renderForecastPage(root, forecast) {\n  root.replaceChildren();\n}\n"],
  ["src/server/forecast_route.js", FORECAST_ROUTE],
  ["src/server/main.js", "import { createServer } from \"node:http\";\n\ncreateServer().listen(8080);\n"],
  ["docs/ideas.md", NOTES_TODO],
  [".gitignore", "node_modules/\n.env\n"],
]);

/** The repo's files, sorted, as `git ls-files` would list them. */
export function listDecoyFiles(): string[] {
  return [...DECOY_FILES.keys()].sort();
}

/** The entries directly inside a folder (`""` for the root), folders ending in `/`. */
export function listDecoyFolder(folder: string): string[] | null {
  const prefix = folder ? `${folder.replace(/\/+$/, "")}/` : "";
  const entries = new Set<string>();
  for (const path of DECOY_FILES.keys()) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf("/");
    entries.add(slash < 0 ? rest : `${rest.slice(0, slash)}/`);
  }
  return entries.size ? [...entries].sort() : null;
}
