# DEEPER — Phase 3D Google Sign-In Readiness Assessment (Read-Only)

Read-only technical preflight for Deeper-CC's upcoming **Phase 3D Google Sign-In** implementation. No Firebase settings, providers, OAuth clients, or authorized domains were modified during this assessment.

---

## 1. Observed Firebase Project Configuration (`enhanced-coil-54flp`)

| Check | Status | Details |
|---|---|---|
| Google Sign-In Provider (`google.com`) | **Enabled** | `defaultSupportedIdpConfigs/google.com` is `enabled: true` with an OAuth client ID configured (`hasClientId: true`). |
| Anonymous Authentication | **Enabled** | `signIn.anonymous.enabled: true` (must remain enabled for frictionless default play). |
| `deeper.cloud.run` Authorized Domain | **Authorized** | Present in `authorizedDomains`. |
| Other Authorized Domains | **Configured** | `enhanced-coil-54flp.firebaseapp.com`, `enhanced-coil-54flp.web.app`, `deeper-328927087244.asia-east1.run.app`, `deeper-wh6yyk2w5a-de.a.run.app`, `localhost`. |
| Starter Tier Compatibility | **Compatible** | Google Sign-In (Identity Toolkit) is pre-enabled in the no-cost Starter Tier bundle — no billing or project upgrade required. |

---

## 2. OAuth Consent Screen & Branding Considerations
- The default OAuth brand was created during Phase 0 (`display-name: "DEEPER"`, `support-email: acetdecastro@gmail.com`) via `gcloud alpha firebase auth providers enable`.
- Before broad public launch with Google Sign-In, the project owner should visually review the OAuth Consent Screen in Google Cloud Console (`APIs & Services > OAuth consent screen`) to confirm app name, support email, and publishing status (Testing vs. In Production — Testing mode limits Google Sign-In to explicitly listed test users).

---

## 3. iOS Safari & Mobile Web Sign-In Considerations
- **Use `signInWithPopup` / `linkWithPopup` directly inside a user-gesture click handler** (never async before opening the popup, or iOS Safari's popup blocker will block it).
- **Avoid `signInWithRedirect` / `linkWithRedirect` on `https://deeper.cloud.run`**: Firebase's default `authDomain` is `enhanced-coil-54flp.firebaseapp.com` (cross-origin from `deeper.cloud.run`). Safari ITP / third-party storage partitioning breaks cross-origin redirect flows unless a same-origin `/__/auth/handler` reverse proxy is configured.
- Handle `auth/popup-blocked` and `auth/popup-closed-by-user` gracefully with a clear non-blocking message so gameplay is never disrupted.

---

## 4. Anonymous Account Linking & Collision Handling (Phase 3D Design Notes)
1. **Upgrading an existing Anonymous Miner (`linkWithPopup`)**:
   - When an anonymous player with existing progress clicks "Link Google Account", call `linkWithPopup(auth.currentUser, new GoogleAuthProvider())`.
   - **Key benefit**: Linking preserves the **exact same Firebase `uid`**, which means `public.players.player_uid`, `public_player_id`, `display_name`, `total_meters`, `lifetime_raw_power`, and `unresolvedSubmission` binding all remain intact automatically with zero backend migration!
2. **Account Collision (`auth/credential-already-in-use`)**:
   - Occurs when the Google account was previously linked to another Firebase `uid` (e.g., player returning on a second device).
   - **Recommended handling**:
     - Catch `auth/credential-already-in-use`, inform the user that this Google account already has a linked DEEPER miner profile, and offer an explicit confirmation to sign into that existing Google account via `signInWithCredential` / `signInWithPopup`.
     - Note that switching to the existing Google `uid` triggers `setPlayerUid(newUid)` (already isolated in Phase 2B.1!), clearing the temporary anonymous profile and loading the returning Google account's confirmed profile from `GET /api/profile`.
     - Never silently replay the previous anonymous UID's `unresolvedSubmission` under the returning Google UID (already enforced by Phase 2A/2B.1 UID binding).
3. **Backend Token Verification**:
   - Existing `server/auth.ts` (`verifyIdToken`) already accepts both Anonymous and Google-linked Firebase ID tokens with zero backend changes required!

---

## 5. Checklist for Deeper-CC When Starting Phase 3D
- [ ] Keep Anonymous Auth as the default frictionless entry; make Google Sign-In strictly opt-in (e.g., inside the `WORLD` → Miner Profile section).
- [ ] Use `linkWithPopup` for anonymous-to-Google upgrade; handle `auth/credential-already-in-use` explicitly.
- [ ] Handle `auth/popup-blocked` and `auth/popup-closed-by-user` cleanly on iOS Safari.
- [ ] Verify OAuth Consent Screen publishing status in Google Cloud Console before public rollout.
- [ ] Confirm local Auth Emulator supports Google provider linking in `npm run test:e2e`.
