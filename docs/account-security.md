# Account and security plan

This note describes the boundary between the current static Atelier and any
future hosted account service. It is not a claim that those services already
exist.

## Current release

- Atelier runs as static HTML, CSS, and JavaScript.
- It has no account database, login endpoint, or application server.
- Conversation and prompt data are stored in browser `localStorage`.
- The local data and Groq key are not encrypted by Atelier.
- Google sign-in, cloud synchronization, administrator roles, and billing are
  not available.
- Do not put production credentials, service-role keys, or payment secrets in
  the repository or browser code.

## Proposed hosted foundation

Use a managed identity provider such as Supabase Auth for Google OAuth, with a
small trusted server or edge-function layer for privileged operations. Keep
the current static-only mode available as a separate local mode.

### Identity and sessions

1. Register an OAuth application in the identity provider and Google Cloud
   Console.
2. Configure exact local-development and production callback URLs. Do not use
   broad wildcard redirect URLs in production.
3. Keep the public/anonymous project key in browser configuration only. It is
   not a secret and must be restricted by database policies.
4. Validate tokens on the server for every privileged request. Do not trust a
   user ID or role sent in a request body.
5. Provide sign-out, session expiry, account deletion, and provider disconnect
   flows before inviting real users.
6. Never store Google passwords. Google OAuth delegates authentication to
   Google's consent and identity flow.

### Data isolation

Every cloud record must include an owner identifier supplied from the
verified session. Row-level security must be enabled for every user table.

Policies should allow a signed-in user to read, create, update, and delete
only rows whose owner matches the verified user ID. Test policies with at
least two separate accounts before enabling cloud storage.

Provider API keys should remain on the device by default. A future sync feature
must not upload those keys unless a separate, explicit, informed setting is
designed and reviewed.

### Encryption model

Transport encryption (HTTPS) is required but is not end-to-end encryption.
Server-side database encryption protects storage media but does not prevent
the service operator from reading database contents.

For private cloud sync, encrypt conversation content in the browser before
upload:

1. Generate a random data-encryption key with the Web Crypto API.
2. Encrypt each record with AES-GCM and a fresh random 96-bit nonce.
3. Include a format version and nonce with the ciphertext. Never reuse a
   nonce with the same AES-GCM key.
4. Wrap the random data key using a key derived from a user-held recovery
   secret. Keep the recovery secret separate from the Google OAuth session.
5. Store only ciphertext, nonce, format metadata, and the wrapped key in the
   cloud database.
6. Make recovery behavior explicit. If the user loses every recovery secret,
   encrypted content cannot be restored by support.

Web Crypto's PBKDF2-HMAC-SHA-256 can be used as a browser-native key
derivation fallback, with a unique random salt and a deliberately expensive
work factor. Benchmark on low-end devices and version the KDF parameters so
they can be upgraded. A native Argon2id implementation would need additional
review and increases the dependency footprint.

Do not claim content is end-to-end encrypted until encryption, key lifecycle,
recovery, sharing, deletion, backups, logs, and metadata exposure have all
been reviewed and tested. Encryption does not hide account identifiers,
timestamps, record sizes, or network metadata by itself.

### Administrator role

There must be no browser-side “make me superuser” switch. The role should be
assigned only through a trusted server operation using an administrator-only
secret that is stored in the deployment's secret manager.

The server must:

- verify the requester's session and current administrator role;
- grant only the narrow permissions required;
- require multi-factor authentication for administrator accounts;
- record role changes and sensitive operations in an audit log;
- support immediate role revocation and account suspension;
- avoid returning service-role credentials to any client.

Create the first administrator through a documented, one-time deployment
procedure. Do not ship a shared default password or seed an administrator
account in a public repository.

### Paid plans

No paid plan or payment processing is active in Atelier. Before adding one,
define what is included, cancellation and refund terms, support, privacy
changes, taxes, and account deletion behavior.

If billing is later approved, use a payment processor such as Stripe through a
server-controlled checkout flow. Treat signed webhooks as the source of truth
for plan entitlements; never let a browser choose its own premium flag. Do not
store card numbers. Test subscription creation, renewal, cancellation,
chargeback, failed payment, duplicate webhook, and account deletion paths.

Billing and provider usage may have age, contract, tax, and regional
requirements. An adult responsible for the project should review those
requirements before accepting payments or publishing a paid offer.

## Release checklist

- [ ] Choose and create the identity-provider project.
- [ ] Configure Google OAuth consent and exact redirect URLs.
- [ ] Add a server-side authorization boundary and secret storage.
- [ ] Write and test row-level policies with separate user accounts.
- [ ] Implement client encryption, recovery, migration, and account deletion.
- [ ] Update the privacy notice and describe what remains visible as metadata.
- [ ] Add administrator MFA, audit records, and a one-time bootstrap procedure.
- [ ] Review applicable privacy, age, billing, and consumer-protection rules.
- [ ] Run a security review before storing real user conversations.
- [ ] Keep local-only mode working when the account service is unavailable.
