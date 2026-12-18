# Updater signature fixture

Made with the real Tauri CLI 2.11.5 and a throwaway key generated for this purpose. Only the
throwaway public key is kept (`throwaway-key.pub`); it is not ChemDraft's updater key.

- `package.bin.versioned.sig`: `tauri signer sign --app-version 1.2.3 package.bin`
- `package.bin.unversioned.sig`: `tauri signer sign package.bin` (no version in the trusted comment)

`app_update_install.rs` checks both with minisign-verify 0.2.5 and tauri-plugin-updater 2.12.0's
trusted-comment rule; `tools/release/updater-signature.test.ts` checks them with the release tools.
