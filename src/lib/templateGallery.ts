// Loads the bundled workflow templates (templates/*.json at the repo root) and re-exports the helpers.
import { validateTemplate, type Template } from './templateCore';
export * from './templateCore';

const files = import.meta.glob('../../templates/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;

const loaded: Template[] = [];
/** Problems found while loading; invalid templates are left out of the gallery. */
export const templateErrors: string[] = [];
for (const [path, t] of Object.entries(files)) {
  const errs = validateTemplate(t);
  if (errs.length) templateErrors.push(`${path}: ${errs.join('; ')}`);
  else loaded.push(t as Template);
}
if (templateErrors.length) console.warn('GP Flow templates skipped:', templateErrors);
loaded.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

export const TEMPLATES: readonly Template[] = loaded;
export const CATEGORIES: readonly string[] = [...new Set(loaded.map((t) => t.category))].sort();

export function searchTemplates(query: string, category = 'All'): Template[] {
  const q = query.trim().toLowerCase();
  return loaded.filter((t) => (category === 'All' || t.category === category) &&
    (!q || [t.name, t.description, t.category, ...t.flow.nodes.map((n) => n.data.label)].some((s) => s.toLowerCase().includes(q))));
}
