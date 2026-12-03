import {identity,scopePage} from '@/lib/auth';
import {StaffSignIn} from '../staff-sign-in';

/**
 * Operations pages are for signed-in staff. Anyone else sees the staff sign-in (email, then a code), not an error or the old
 * demo-identity choice. Signing in refreshes the page, which then opens.
 */
export default async function OperationsLayout({children}:{children:React.ReactNode}) {
  const who=await identity();
  if(!who||(who.role!=='ADMIN'&&who.role!=='OPERATIONS'))return (
    <main className="page" style={{maxWidth:520}}>
      <div className="page-head"><div className="nd-section-kicker">NayiDisha</div><h1>Staff sign-in</h1>
        <p>This page is for the NayiDisha team. Enter your email: if you are on the staff list we send you a code, so there is no password to remember.</p></div>
      <StaffSignIn />
    </main>
  );
  await scopePage('ops');
  return <>{children}</>;
}
