# 0011: Passkeys as another way to sign in

**Status:** Accepted, 2026-12-24

## Decision

Offer passkeys next to email, GitHub, and Google, through Better Auth's passkey plugin on the server and `@simplewebauthn/browser` on the website. A passkey is always added from Account, never at sign-up. It has to be one the device can list by itself, and it always asks for a fingerprint, a face, or the screen lock.

The passkey belongs to the web app's exact host, taken from `WEB_ORIGIN`.

Our own API routes rename, delete, and list passkeys. Better Auth's routes for those stay closed.

## Why

A passkey can't be typed into a fake site, and it's one step instead of a password. Keeping it to Account means every account still starts with an email we've confirmed.

It stands in for a password, so a device that skips the check on who's holding it isn't enough.

Better Auth's delete route doesn't know about an account's other ways in, so it could remove the last one. Ours checks under a lock, asks for a recent sign-in, and emails the owner.

## Consequences

Changing the web app's host strands every saved passkey, because devices tie a passkey to the host it was made for. Move the host only with a plan for the people who have no other way in.

Passkeys saved in one environment never work in another.

The Sign in page asks for a challenge when it opens, and a new one every 4 minutes, so a browser can offer saved passkeys under the email field. The reply names no account.

The Android app can use the same passkeys only once the web host serves a file that names the app and its signing key.
