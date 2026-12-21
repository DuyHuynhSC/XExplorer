import { create } from 'zustand';
import { isTauri, tauriApi } from '../services/tauriApi';
import {
  DEFAULT_CLEANUP_SETTINGS,
  type ProjectCleanupSettings,
  type ProjectEntry,
} from '../types/project';
import { cloneProject } from '../utils/projectHelpers';

const PROJECTS_KEY = 'projects';
const SETTINGS_KEY = 'project_cleanup_settings';

interface ProjectStore {
  loaded: boolean;
  projects: ProjectEntry[];
  settings: ProjectCleanupSettings;
  load: () => Promise<void>;
  /** Replace the whole list and persist. */
  setProjects: (next: ProjectEntry[]) => Promise<void>;
  upsert: (p: ProjectEntry) => Promise<void>;
  clone: (id: string) => Promise<void>;
  softDelete: (id: string) => Promise<void>;
  restore: (id: string) => Promise<void>;
  purge: (id: string) => Promise<void>;
  saveSettings: (s: ProjectCleanupSettings) => Promise<void>;
}

async function persist(projects: ProjectEntry[]) {
  if (!isTauri()) return;
  await tauriApi.saveAppData(PROJECTS_KEY, JSON.stringify(projects));
}

export const useProjectStore = create<ProjectStore>()((set, get) => ({
  loaded: false,
  projects: [],
  settings: DEFAULT_CLEANUP_SETTINGS,

  load: async () => {
    if (get().loaded) return;
    let projects: ProjectEntry[] = [];
    let settings = DEFAULT_CLEANUP_SETTINGS;
    if (isTauri()) {
      try {
        const raw = await tauriApi.loadAppData(PROJECTS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) projects = parsed as ProjectEntry[];
        }
      } catch {
        /* corrupted file: start empty */
      }
      try {
        const raw = await tauriApi.loadAppData(SETTINGS_KEY);
        if (raw) settings = { ...DEFAULT_CLEANUP_SETTINGS, ...JSON.parse(raw) };
      } catch {
        /* ignore */
      }
    }
    set({ projects, settings, loaded: true });
  },

  setProjects: async (next) => {
    set({ projects: next });
    await persist(next);
  },

  upsert: async (p) => {
    const list = get().projects;
    const now = new Date().toISOString();
    const exists = list.some((x) => x.id === p.id);
    const maxOrder = list.reduce((m, x) => Math.max(m, x.sortOrder), 0);
    const next = exists
      ? list.map((x) => (x.id === p.id ? { ...p, updatedAt: now } : x))
      : [...list, { ...p, sortOrder: maxOrder + 1 }];
    await get().setProjects(next);
  },

  clone: async (id) => {
    const src = get().projects.find((p) => p.id === id);
    if (!src) return;
    const maxOrder = get().projects.reduce((m, x) => Math.max(m, x.sortOrder), 0);
    await get().setProjects([...get().projects, { ...cloneProject(src), sortOrder: maxOrder + 1 }]);
  },

  softDelete: async (id) => {
    const now = new Date().toISOString();
    await get().setProjects(
      get().projects.map((p) => (p.id === id ? { ...p, isDeleted: true, deletedAt: now } : p)),
    );
  },

  restore: async (id) => {
    await get().setProjects(
      get().projects.map((p) =>
        p.id === id ? { ...p, isDeleted: false, deletedAt: undefined } : p,
      ),
    );
  },

  purge: async (id) => {
    await get().setProjects(get().projects.filter((p) => p.id !== id));
  },

  saveSettings: async (s) => {
    set({ settings: s });
    if (isTauri()) await tauriApi.saveAppData(SETTINGS_KEY, JSON.stringify(s));
  },
}));
