export interface Route {
  project: number | null;
  file: string | null;
}

export function parseRoute(hash: string): Route {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const project = params.get('project') ?? '';
  return {
    project: /^[1-9]\d*$/.test(project) ? Number(project) : null,
    file: params.get('file') || null,
  };
}

export function formatRoute(route: Route): string {
  const params = new URLSearchParams();
  if (route.project !== null) params.set('project', String(route.project));
  if (route.file !== null) params.set('file', route.file);
  return `#${params.toString()}`;
}
