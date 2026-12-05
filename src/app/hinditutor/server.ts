import { parentContext } from '@/modules/hinditutor';

/** The signed-in parent, or null. A page that is not signed in shows the sign-in; it never throws. */
export async function contextForParentSafe() {
  try { return await parentContext(); } catch { return null; }
}
