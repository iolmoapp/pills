import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface ListingAssetsPayload {
  iconUri: string | null;
  media: Array<{ id: string; title: string; caption: string; uri: string }>;
  overview: string;
  version: string;
  description: string;
}

const DEFAULT_DESCRIPTION =
  "Show, hide, and reorder composer pills and + New tab menu items across every Paseo plugin and built-in control with instant live updates.";

let cachedAssets: ListingAssetsPayload | null = null;

function paseoHomeDir(): string {
  const configured = process.env.PASEO_HOME?.trim();
  return configured ? path.resolve(configured) : path.join(os.homedir(), ".paseo");
}

async function findPluginRoot(): Promise<string | null> {
  const candidates: string[] = [process.cwd()];
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    candidates.push(here, path.resolve(here, ".."), path.resolve(here, "../.."));
  } catch {
    // Ignore when bundled without file URL.
  }

  const home = paseoHomeDir();
  try {
    const cfg = JSON.parse(await readFile(path.join(home, "config.json"), "utf8")) as {
      plugins?: Record<string, { path?: string; directory?: string; source?: string }>;
    };
    for (const key of ["pillsly", "pills"]) {
      const entry = cfg.plugins?.[key];
      if (entry?.path) candidates.push(entry.path);
      if (entry?.directory) candidates.push(entry.directory);
      if (entry?.source && path.isAbsolute(entry.source)) candidates.push(entry.source);
    }
  } catch {
    // Ignore config read failures.
  }

  for (const dirName of ["pillsly", "pills"]) {
    const managedDir = path.join(home, "plugins", dirName);
    if (!existsSync(managedDir)) continue;
    try {
      const subdirs = await readdir(managedDir, { withFileTypes: true });
      for (const sub of subdirs) {
        if (!sub.isDirectory()) continue;
        candidates.push(
          path.join(managedDir, sub.name, "checkout"),
          path.join(managedDir, sub.name, "node_modules", "pillsly"),
          path.join(managedDir, sub.name, "node_modules", "pills"),
          path.join(managedDir, sub.name),
        );
      }
    } catch {
      // Ignore unreadable managed dir.
    }
  }

  for (const dir of candidates) {
    if (existsSync(path.join(dir, "paseo-plugin.json")) && existsSync(path.join(dir, "assets"))) {
      return dir;
    }
  }
  return null;
}

async function readPngDataUri(filePath: string): Promise<string | null> {
  if (!existsSync(filePath)) return null;
  const bytes = await readFile(filePath);
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

export async function getListingAssets(): Promise<ListingAssetsPayload> {
  if (cachedAssets) return cachedAssets;

  const root = await findPluginRoot();
  if (!root) {
    return {
      iconUri: null,
      media: [],
      overview: "",
      version: "1.2.4",
      description: DEFAULT_DESCRIPTION,
    };
  }

  const [iconUri, heroUri, newTabMenuUri, settingsUri, platformsUri, overview, manifestRaw, pkgRaw] =
    await Promise.all([
      readPngDataUri(path.join(root, "assets", "icon.png")),
      readPngDataUri(path.join(root, "assets", "hero.png")),
      readPngDataUri(path.join(root, "assets", "new-tab-menu.png")),
      readPngDataUri(path.join(root, "assets", "settings.png")),
      readPngDataUri(path.join(root, "assets", "platforms.png")),
      readFile(path.join(root, "OVERVIEW.md"), "utf8").catch(() => ""),
      readFile(path.join(root, "paseo-plugin.json"), "utf8").catch(() => "{}"),
      readFile(path.join(root, "package.json"), "utf8").catch(() => "{}"),
    ]);

  const manifest = JSON.parse(manifestRaw) as { description?: string };
  const pkg = JSON.parse(pkgRaw) as { version?: string; description?: string };

  const media: ListingAssetsPayload["media"] = [];
  if (heroUri) {
    media.push({
      id: "hero",
      title: "Before & After",
      caption:
        "Hide unwanted pills and put your favorite plugin and built-in pills in your exact left-to-right order with zero reloads.",
      uri: heroUri,
    });
  }
  if (newTabMenuUri) {
    media.push({
      id: "new-tab-menu",
      title: "New Tab Menu (+)",
      caption:
        "Show, hide, and reorder every item above Terminal profiles in the + New tab menu — from Agent through Archived agents and any plugin panel.",
      uri: newTabMenuUri,
    });
  }
  if (settingsUri) {
    media.push({
      id: "settings",
      title: "Auto-Discovery",
      caption:
        "Every declarative plugin pill, imperative plugin pill, and built-in Paseo pill appears automatically in one unified settings list.",
      uri: settingsUri,
    });
  }
  if (platformsUri) {
    media.push({
      id: "platforms",
      title: "Desktop, Web & Mobile",
      caption:
        "Changes apply instantly across open tabs and sync live across macOS, Windows, Linux, Web, iOS, and Android.",
      uri: platformsUri,
    });
  }

  cachedAssets = {
    iconUri,
    media,
    overview,
    version: pkg.version ?? "1.2.4",
    description: manifest.description ?? pkg.description ?? DEFAULT_DESCRIPTION,
  };
  return cachedAssets;
}
