import { test, expect } from './fixtures';

/** The staff menu is split into named groups, and every page the old flat list reached is still reachable. */
const GROUPS: Record<string, string[]> = {
  People: ['Candidates', 'Employers', 'Partners', 'WhatsApp invites', 'Staff access'],
  'Jobs & hiring': ['Jobs', 'Job matches', 'Applications', 'Replacements'],
  'Practice coaches': ['Conversation coach', 'Hindi Tutor', 'Sales practice', 'Assessments'],
  Money: ['Credit requests', 'Referrals'],
  'Trust & safety': ['Exceptions', 'Fraud review', 'Data requests', 'Audit trail'],
  'Settings & tools': ['Configurations', 'Manage & catalogue', 'AI usage', 'AI training', 'Simulated candidates'],
};

test('operations menu: grouped, nothing lost, folded groups open on click', async ({ admin: page }) => {
  await page.goto('/ops');
  const nav = page.getByRole('navigation', { name: 'Operations navigation' });
  await expect(nav.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Reports' })).toBeVisible();
  for (const [title, labels] of Object.entries(GROUPS)) {
    const fold = nav.locator('details', { hasText: title }).first();
    if (await fold.count()) { await expect(fold).not.toHaveAttribute('open', ''); await fold.locator('summary').click(); }
    const group = fold.or(nav.getByRole('group', { name: title })).first();
    for (const label of labels) await expect(group.getByRole('link', { name: label, exact: true }), `${title} > ${label}`).toBeVisible();
  }
  // Opening a page inside a folded group keeps that group open.
  await nav.getByRole('link', { name: 'Fraud review' }).click();
  await expect(page).toHaveURL(/\/ops\/fraud/);
  await expect(page.getByRole('navigation', { name: 'Operations navigation' }).getByRole('link', { name: 'Fraud review' })).toBeVisible();
  // The old second row of the same links is gone from the page.
  await expect(page.getByRole('navigation', { name: 'Section' })).toHaveCount(0);
});

test('platform and role menus are grouped too', async ({ admin: page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Platform navigation' });
  for (const l of ['Platform overview', 'Operations', 'Employer', 'Partner', 'Finance', 'Candidate journey', 'Sales practice coach', 'Conversation coach', 'Hindi Tutor', 'Demo identities', 'Sign in / out']) await expect(nav.getByRole('link', { name: l, exact: true }), l).toBeVisible();
  await expect(nav.getByRole('group', { name: 'Practice coaches' })).toBeVisible();
  await page.goto('/employer');
  const emp = page.getByRole('navigation', { name: 'Employer navigation' });
  for (const l of ['Dashboard', 'Jobs', 'Interviews & onboarding', 'Outcomes', 'My organisation', 'Billing & credits', 'Credit requests']) await expect(emp.getByRole('link', { name: l, exact: true }), l).toBeVisible();
  await expect(emp.getByRole('group', { name: 'Hiring' })).toBeVisible();
});

test('phone width: the menu opens, shows the groups and closes after a choice', async ({ admin: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/ops');
  const nav = page.getByRole('navigation', { name: 'Operations navigation' });
  await expect(nav).toBeHidden();
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(nav.getByRole('group', { name: 'People' })).toBeVisible();
  await nav.getByRole('link', { name: 'Candidates', exact: true }).click();
  await expect(page).toHaveURL(/\/ops\/candidates/);
  await expect(nav).toBeHidden();
});
