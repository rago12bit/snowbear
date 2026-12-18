// The sign-in form and its styles, loaded only when someone asks to sign in.
import { Authenticator } from '@aws-amplify/ui-react';
import './signin.css';

export default function SignIn() {
  return <Authenticator />;
}
