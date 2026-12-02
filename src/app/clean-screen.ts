/** Screens that are only a sign-in, shown without the workspace menu. `role` is the signed-in identity's role, or null. The main page is one until an administrator is signed in. */
export function isCleanScreen(path: string, role: string | null) {
  return path === '/sign-in' || path.startsWith('/sign-in/') || path === '/practice' || path === '/hinditutor' || path.startsWith('/hinditutor/') || (path === '/' && role !== 'ADMIN');
}
