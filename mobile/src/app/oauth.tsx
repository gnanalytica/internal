import { Redirect } from "expo-router";

/** Safety net for the sign-in redirect (see +native-intent.tsx): never a screen of its own. */
export default function OAuthRedirect() {
  return <Redirect href="/" />;
}
