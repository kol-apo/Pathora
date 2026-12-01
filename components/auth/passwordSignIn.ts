import { signIn } from 'next-auth/react';

/**
 * Sign in with an email and password.
 *
 * If the form is sent while the page's first session check is still running,
 * each answer can set its own security (CSRF) cookie. The later one replaces
 * the one this sign-in is using, and Auth.js rightly refuses it. Trying once
 * more gets a token that matches the cookie. Nothing else is tried again, so
 * a wrong password is still checked only once.
 */
export async function passwordSignIn(email: string, password: string) {
  const attempt = () => signIn('credentials', { email, password, redirect: false });
  const first = await attempt();
  return first?.error === 'MissingCSRF' ? attempt() : first;
}
