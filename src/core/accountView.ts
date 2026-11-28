import type { AccountKind, AccountView } from './protocol';

/** The words of each plan, one place: the providers list, the provider page and the account page. */
export const ACCOUNT_LABELS: Record<AccountKind, { title: string; plan: string; signIn: string }> = {
  codex: { title: 'ChatGPT', plan: 'Plus or Pro plan', signIn: 'Sign in with ChatGPT' },
  claude: { title: 'Claude', plan: 'Pro or Max plan', signIn: 'Sign in with Claude' },
};

/** The badge a plan provider wears in a list row. */
export function accountKindLabel(kind: AccountKind): string {
  return `${ACCOUNT_LABELS[kind].title} plan`;
}

/** One line under the account's name: who is signed in, or what signing in gives. */
export function accountSummary(kind: AccountKind, view: AccountView | undefined): string {
  if (!view?.connected) return view?.login ? 'Sign-in in progress' : 'Not signed in';
  if (kind === 'codex') {
    return ['Connected', view.email, view.plan && `${view.plan[0]!.toUpperCase()}${view.plan.slice(1)}`]
      .filter(Boolean)
      .join(' · ');
  }
  // The account's identity is what tells two Claude plans apart: the email read at sign-in
  // (server 0.7.118+). Without it the line said the same thing for both accounts.
  return ['Connected', view.email, view.source === 'token' ? 'long-lived token' : undefined]
    .filter(Boolean)
    .join(' · ');
}
