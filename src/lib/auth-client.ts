"use client";
import { createAuthClient } from "better-auth/react";
import { emailOTPClient, twoFactorClient, usernameClient } from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";

export const authClient = createAuthClient({
  plugins: [
    usernameClient(),
    emailOTPClient(),
    twoFactorClient({
      onTwoFactorRedirect() {
        // Handled inline by the login form (it asks for the TOTP code).
      },
    }),
    passkeyClient(),
  ],
});
