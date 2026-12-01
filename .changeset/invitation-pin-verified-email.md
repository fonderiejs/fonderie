---
'@fonderie/workspaces': minor
---

An invitation PIN now redeems only for a VERIFIED email address. The 6-digit PIN is guessable on its own, so it is bound to the accepting account's email — but an account could be registered with the invited address, never verify it, and then guess the six digits: the binding was to something typed, not owned. `POST /workspaces/invitations/accept { pin }` from an unverified account now answers `403 EMAIL_NOT_VERIFIED`; the invitation stays pending, and the account verifies first or opens the link (a 32-byte secret only the inbox received, so it needs no such proof and is unchanged). An app with no email verification at all sets `invitationPinRequiresVerifiedEmail: false`.
