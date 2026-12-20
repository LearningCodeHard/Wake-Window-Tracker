# 2.5.0 · December 20, 2026

Cameron approved the day simulator and side-by-side comparison for production. Production sequence 12 uses the exact artifact from TEST sequence 20. All 244 JavaScript checks and 6 release checks passed.

SHA-256 `75dd42a4913232610f6cfc67a9e7a267efff2fa64f18c048bd5ef1f914f30dd7`

# 2.4.2 · December 20, 2026

Cameron approved TEST sequence 19 for production sequence 11. The widget redesign passed 241 JavaScript checks and 6 release checks.

SHA-256 `3b6ab024ee04d456bce1c35dbcafd1a009e9f0c591657704a79c6a48dea50305`

# 2.3.0 · December 20, 2026

User authorized promotion of TEST 16 to production 10. All 236 JavaScript and 6 release checks passed. Device validation of the widget and live history remains unconfirmed.

SHA-256 `bd484e515b87d0f93a9f884a25b5f34c239ea4d8fc70e5d6268427ec71c120c7`

# 2.2.0 · December 17, 2026

Approved promotion of TEST 15 to production 9. Appearance, profile choices, Undo and Quick View passed on iPhone. Quick View after edits passed in simulated folder mode. Persistent device check pending.

SHA-256 `ff5b99a1b24fbf0686be62bb720c855e270a129aff8d19e5bea48c3d4de7d0a0`

# 2.1.8 production hotfix

Cameron authorized promotion of TEST sequence 14 to production sequence 8 for on-device testing. The save recovery build passed 231 automated checks. The intermittent launch alert remains under investigation.

# V2.1.7 production acceptance

Cameron confirmed TEST 2.1.7 and approved promotion. Production sequence 7 and TEST sequence 13 select the same exact-nap-override build. All 229 automated checks passed in TEST.

SHA-256 `9945f178040c95c327cba17939ac92abe9bf1e263f28a85777ce5d0b647b1f22`

# V2.1.6 production acceptance

Cameron approved promotion of the audited TEST 2.1.6 build. All 228
automated checks passed. Production sequence **6** and TEST sequence **12**
point to the same immutable 148877-byte artifact.

SHA-256: `e10693636edefaf5d8585e1e1c6bd16ae48827debd13dc61fe4ba96c85a6f75d`

This release corrects wake-window labels and updates the Pinned badge when a
pin is released. The existing launcher picks up the new production manifest
on launch. On-device rollout and live iCloud sync confirmation are pending.

---

# V2.1.4 production acceptance — November 13, 2026

Cameron approved promotion of the TEST 2.1.4 build. The candidate passed 221
automated checks. Production sequence **5** and TEST sequence **10** now point
to the same immutable 147523-byte artifact.

SHA-256: `d32df17deafe6b1114dea0cdb6a309a032da8571f7121a0e5134ef5d09c727f9`

The production launcher reads the existing `WakeWindowShared` bookmark.
Reopen the production shortcut on each phone and check **2.1.4 · PRODUCTION**
in the footer, then confirm the existing records are visible. On-device rollout
confirmation is pending.

---

# V2.0.5 Production Acceptance — October 14, 2026

The user accepted the TEST candidate: “Looks great please prepare for the
migration up to production.”

- Accepted app version: **2.0.5**.
- Exact tested artifact SHA-256:
  `e1f6e481df25249f02ca047a51ec8431b0b3de6e3f197e85a2d0ac79e38f5fed`.
- App bytes: **109546**.
- Production sequence: **4**, previously sequence 3 / 2.0.3.
- Test remains sequence **5** / 2.0.5, selecting the same immutable artifact.

Promotion only changes the production pointer/channel metadata; no app rebuild,
sleep-data migration, shared-folder change, or test-data copy occurs. PROD uses
WakeWindowShared and TEST retains its isolated mode/bookmark. Graham’s Day
Planner is the common header; footer channel identity remains explicit.

The user accepted the flat menus and inline Settings controls on TEST. All 205
automated checks pass. Neither both phones’ full regression coverage nor the
production rollout is inferred from that report.

The app updates automatically on launch. Replace installed PROD launcher code
once with launcher **1.0.3** to enable direct Updates controls, retaining the
**Wake_Window_PROD** name and **WakeWindowShared** bookmark. The Huckleberry
Shortcut continues targeting that script. On both phones confirm **2.0.5 ·
PRODUCTION**, existing records/settings, and the usual import review. Revert
Update selects the phone’s verified previous cached release on reopening; it
does not undo sleep records. Briefly cached raw manifests may require retrying.

---

# V2.0.3 production acceptance — October 14, 2026

The user explicitly authorized promotion: “Okay I think I’m ready to promote
this version to prod.”

- Accepted app version: **2.0.3**.
- Exact tested artifact SHA-256:
  `e4f9f4b63c00ec53d8acf7442df75f1aad3adbcea99a352c8ececcb7e44e798d`.
- App bytes: **108753**.
- Production sequence: **3** (previously sequence 2 / V1.1.3).
- Test remains sequence **3** / V2.0.3, selecting the same app file.

Promotion changes the production manifest's pointer and channel metadata. It
does not rebuild or edit the app artifact. Channel-specific behavior still
comes from each installed launcher: PROD uses WakeWindowShared, while TEST
defaults to demo and displays Wake Window TEST. Both retain the footer's channel.

Evidence: the user reported successful PROD launch and approved the restored
native time picker. They subsequently authorized the current V2.0.3 release
for production. Automated checks pass; their authorization is not a claim that
every checklist step or both phones' complete regression coverage was reported.

Both phones receive production independently on their next launch. Confirm
**2.0.3 · PRODUCTION** in each footer. GitHub may briefly serve an earlier cached
manifest. Existing launchers need no replacement. Code rollback remains
available on a phone that retained its previous cached version; rollback does
not undo sleep records, and V1 ignores V2 appointments/pins.
