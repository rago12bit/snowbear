import { useEffect, useState } from 'react';
import { Hub } from 'aws-amplify/utils';
import { getCurrentUser } from 'aws-amplify/auth';

export type AuthState = { status: 'configuring' } | { status: 'signedOut' } | { status: 'signedIn'; account?: string };

/**
 * Whether someone is signed in, without loading the sign-in form's library:
 * that only loads when the form is shown.
 */
export function useAuthState(): AuthState {
  const [state, setState] = useState<AuthState>({ status: 'configuring' });
  useEffect(() => {
    let alive = true;
    const check = () =>
      getCurrentUser()
        .then((u) => alive && setState({ status: 'signedIn', account: u.signInDetails?.loginId ?? u.username }))
        .catch(() => alive && setState({ status: 'signedOut' }));
    void check();
    const stop = Hub.listen('auth', ({ payload }) => {
      if (payload.event === 'signedIn' || payload.event === 'signedOut' || payload.event === 'tokenRefresh_failure') void check();
    });
    return () => {
      alive = false;
      stop();
    };
  }, []);
  return state;
}
