# 0011: Passkeys as another way to sign in

**Status:** Accepted, 2026-12-24

## Decision

Offer passkeys next to email, GitHub, and Google, through Better Auth's passkey plugin on the server and `@simplewebauthn/browser` on the website. A passkey is always added from Account, never at sign-up. It has to be one the device can list by itself, and it always asks for a fingerprint, a face, or the screen lock.

The passkey belongs to the web app's exact host, taken from `WEB_ORIGIN`.

Our own API routes rename, delete, and list passkeys. Better Auth's routes for those stay closed.

Resetting a password by email removes every passkey on the account. So does joining by a GitHub or Google email. Neither does when the account had no password.

## Why

A passkey can't be typed into a fake site, and it's one step instead of a password. Keeping it to Account means every account still starts with an email we've confirmed.

It stands in for a password, so a device that skips the check on who's holding it isn't enough.

Better Auth's delete route doesn't know about an account's other ways in, so it could remove the last one. Ours checks under a lock, asks for a recent sign-in, and emails the owner.

A reset is what someone does when they think another person got in. That person could have added a passkey with the old password, and it would keep working after the reset. Listing passkeys and asking which to keep was the other choice, but it puts the decision on someone who may not know what a passkey is, at the worst time. Adding one again takes a few seconds.

Without a password there was nothing to steal that way, so the passkeys stay, and the email says to check them.

## Consequences

Changing the web app's host strands every saved passkey, because devices tie a passkey to the host it was made for. Move the host only with a plan for the people who have no other way in.

Passkeys saved in one environment never work in another.

Someone who only forgot their password loses their passkeys too. The email with the link says so before they choose, and the one after says how to add them again. Changing the password from Account keeps them, because that takes the current password.

The Sign in page asks for a challenge when it opens, and a new one every 4 minutes, so a browser can offer saved passkeys under the email field. The reply names no account. Tabs share one challenge, so a tab asks again when someone comes back to it and another tab asked last.

The Android app can use the same passkeys only once the web host serves a file that names the app and its signing key.
