/** Screens that are only a sign-in, shown without the workspace menu. `role` is the signed-in identity's role, or null. The main page is one until an administrator is signed in, and so is any operations page until staff are signed in. A practice learner (signed in at /practice, nobody else) sees every page this way: no menu, no links into the rest of the app. */
export function isCleanScreen(path: string, role: string | null, practiceOnly = false) {
  return practiceOnly || path === '/sign-in' || path.startsWith('/sign-in/') || path === '/practice' || path === '/hinditutor' || path.startsWith('/hinditutor/') || (path === '/' && role !== 'ADMIN') || ((path === '/ops' || path.startsWith('/ops/')) && role !== 'ADMIN' && role !== 'OPERATIONS');
}
