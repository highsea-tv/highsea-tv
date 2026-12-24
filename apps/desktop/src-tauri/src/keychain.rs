// SPDX-License-Identifier: AGPL-3.0-only
// Device tokens, one per server, in the OS's own store (ADR 0058): Keychain on macOS, Credential
// Manager on Windows, the Secret Service on Linux, through keyring's `v1` mode
// (https://docs.rs/keyring/4.2.0/keyring/). The page never sees a token: the Rust side adds it to
// each request. Behind a trait, so tests use the memory store.
//
// The keychain's service is the app's identifier, read at runtime (lib.rs: `Manager::config()`'s
// `identifier`, https://docs.rs/tauri/2.12.4/tauri/trait.Manager.html#method.config), the same
// identifier the app's data folder is named after
// (https://docs.rs/tauri/2.12.4/tauri/path/struct.PathResolver.html#method.app_data_dir). So a
// build run with `--config '{"identifier":"tv.highsea.desktop.test"}'` keeps its tokens apart
// from the app's: keyring names an entry by its service and user
// (https://docs.rs/keyring/4.2.0/keyring/struct.Entry.html#method.new), and only an entry with
// both the same is the same credential. The released app's identifier is `tv.highsea.desktop`,
// the service it has always used, so its tokens stay where they are.
use std::collections::HashMap;
use std::sync::Mutex;

pub trait Tokens: Send + Sync {
    fn get(&self, server: &str) -> Option<String>;
    fn set(&self, server: &str, token: &str) -> Result<(), String>;
    fn delete(&self, server: &str);
    /// Saves a token as this build's own entry, in place of one another version made.
    fn replace(&self, server: &str, token: &str) -> Result<(), String> {
        self.set(server, token)
    }
}

/// The OS's store, under the app's identifier as the service; each server's id is the account.
pub struct Keychain {
    service: String,
}

impl Keychain {
    pub fn new(identifier: &str) -> Self {
        Self {
            service: identifier.to_owned(),
        }
    }
}

impl Tokens for Keychain {
    fn get(&self, server: &str) -> Option<String> {
        keyring::Entry::new(&self.service, server)
            .and_then(|e| e.get_password())
            .ok()
    }

    fn set(&self, server: &str, token: &str) -> Result<(), String> {
        keyring::Entry::new(&self.service, server)
            .and_then(|e| e.set_password(token))
            .map_err(|e| e.to_string())
    }

    fn delete(&self, server: &str) {
        #[cfg(target_os = "macos")]
        let _ = mac::delete(&self.service, server);
        // nothing to delete is as good as deleted
        #[cfg(not(target_os = "macos"))]
        if let Ok(e) = keyring::Entry::new(&self.service, server) {
            let _ = e.delete_credential();
        }
    }

    #[cfg(target_os = "macos")]
    fn replace(&self, server: &str, token: &str) -> Result<(), String> {
        // keyring's write finds the entry and reads it first, which is what asks; with no entry
        // there it makes one, which this build then owns
        mac::delete(&self.service, server)?;
        self.set(server, token)
    }
}

/// Deleting an entry another version of the app made. keyring deletes with `SecItemDelete`, which
/// refuses that (errSecInvalidOwnerEdit) even after Always Allow, so a sign-out left the entry
/// behind. `SecKeychainItemDelete` on the entry's reference
/// (https://developer.apple.com/documentation/security/seckeychainitemdelete(_:)) doesn't, and
/// finding the reference reads no token, so neither asks (measured in ADR 0058 § 2026-12-24).
#[cfg(target_os = "macos")]
mod mac {
    use security_framework::item::{ItemClass, ItemSearchOptions, Limit, Reference, SearchResult};
    use security_framework::os::macos::keychain::{SecKeychain, SecPreferencesDomain};

    /// errSecItemNotFound (https://developer.apple.com/documentation/security/errsecitemnotfound)
    const NOT_FOUND: i32 = -25300;

    fn find(service: &str, server: &str) -> Result<Vec<SearchResult>, String> {
        // the keychain keyring uses: the account's default
        let keychain = SecKeychain::default_for_domain(SecPreferencesDomain::User)
            .map_err(|e| e.to_string())?;
        let found = ItemSearchOptions::new()
            .keychains(&[keychain])
            .class(ItemClass::generic_password())
            .service(service)
            .account(server)
            .load_refs(true)
            .limit(Limit::All)
            .search();
        match found {
            Ok(items) => Ok(items),
            Err(e) if e.code() == NOT_FOUND => Ok(Vec::new()),
            Err(e) => Err(e.to_string()),
        }
    }

    pub fn delete(service: &str, server: &str) -> Result<(), String> {
        for item in find(service, server)? {
            if let SearchResult::Ref(Reference::KeychainItem(item)) = item {
                item.delete();
            }
        }
        // `SecKeychainItem::delete` doesn't say whether it worked
        if find(service, server)?.is_empty() {
            Ok(())
        } else {
            Err("the entry is still there".into())
        }
    }
}

/**
 * The keychain read once per server and run (HT-180): every API call, poster and stream asked the
 * keychain for the token, each a call into the OS's store, and a first read took 5.4 s in
 * HT-180's timing. Every write and delete goes through here too, so what's remembered is what the
 * store holds; a token the app didn't write (another copy of the app) is read at the next start.
 */
pub struct Remembered<T: Tokens> {
    store: T,
    known: Mutex<HashMap<String, Option<String>>>,
    /// Held through each change to the store, so one started earlier can't land after a later one.
    changing: Mutex<()>,
}

impl<T: Tokens> Remembered<T> {
    pub fn new(store: T) -> Self {
        Self {
            store,
            known: Mutex::new(HashMap::new()),
            changing: Mutex::new(()),
        }
    }
}

/// The Mac app's update hands its tokens to the next version (handover.rs).
#[cfg(any(target_os = "macos", all(test, unix)))]
impl<T: Tokens> Remembered<T> {
    /// The tokens this run knows, by server. The store isn't asked: once the update is in place,
    /// macOS no longer lets this version read its own entries.
    pub fn held(&self) -> HashMap<String, String> {
        let known = self.known.lock().unwrap();
        known
            .iter()
            .filter_map(|(server, t)| Some((server.clone(), t.clone()?)))
            .collect()
    }

    /// Tokens the version before handed over, known from here on without asking the store.
    pub fn take(&self, tokens: &HashMap<String, String>) {
        let mut known = self.known.lock().unwrap();
        for (server, token) in tokens {
            known.insert(server.clone(), Some(token.clone()));
        }
    }

    /// Saves the tokens taken as this version's own entries, leaving out any the person has signed
    /// out of or in to again since. Answers what couldn't be saved.
    pub fn keep(&self, tokens: &HashMap<String, String>) -> Vec<String> {
        let mut failed = Vec::new();
        for (server, token) in tokens {
            let _changing = self.changing.lock().unwrap();
            let still = self.known.lock().unwrap().get(server) == Some(&Some(token.clone()));
            if still && let Err(e) = self.store.replace(server, token) {
                failed.push(e);
            }
        }
        failed
    }
}

impl<T: Tokens> Tokens for Remembered<T> {
    fn get(&self, server: &str) -> Option<String> {
        if let Some(t) = self.known.lock().unwrap().get(server) {
            return t.clone();
        }
        // read outside the lock: another server's token needn't wait on this one's
        let t = self.store.get(server);
        self.known
            .lock()
            .unwrap()
            .entry(server.to_owned())
            .or_insert(t)
            .clone()
    }

    fn set(&self, server: &str, token: &str) -> Result<(), String> {
        let _changing = self.changing.lock().unwrap();
        self.store.set(server, token)?;
        self.known
            .lock()
            .unwrap()
            .insert(server.to_owned(), Some(token.to_owned()));
        Ok(())
    }

    fn delete(&self, server: &str) {
        let _changing = self.changing.lock().unwrap();
        self.store.delete(server);
        self.known.lock().unwrap().insert(server.to_owned(), None);
    }
}

#[cfg(test)]
#[derive(Default)]
pub struct Memory(Mutex<HashMap<String, String>>);

#[cfg(test)]
impl Tokens for Memory {
    fn get(&self, server: &str) -> Option<String> {
        self.0.lock().unwrap().get(server).cloned()
    }

    fn set(&self, server: &str, token: &str) -> Result<(), String> {
        self.0
            .lock()
            .unwrap()
            .insert(server.to_owned(), token.to_owned());
        Ok(())
    }

    fn delete(&self, server: &str) {
        self.0.lock().unwrap().remove(server);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_one_token_per_server() {
        let m = Memory::default();
        m.set("srv_a", "one").unwrap();
        m.set("srv_b", "two").unwrap();
        m.set("srv_a", "three").unwrap();
        assert_eq!(m.get("srv_a").as_deref(), Some("three"));
        assert_eq!(m.get("srv_b").as_deref(), Some("two"));
        m.delete("srv_a");
        assert_eq!(m.get("srv_a"), None);
        m.delete("srv_a");
    }

    /// The store, counting its reads, and whether a write fails.
    #[derive(Default)]
    struct Counted {
        inner: Memory,
        reads: std::sync::atomic::AtomicUsize,
        refuse: bool,
    }

    impl Tokens for Counted {
        fn get(&self, server: &str) -> Option<String> {
            self.reads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.inner.get(server)
        }
        fn set(&self, server: &str, token: &str) -> Result<(), String> {
            if self.refuse {
                return Err("refused".into());
            }
            self.inner.set(server, token)
        }
        fn delete(&self, server: &str) {
            self.inner.delete(server)
        }
    }

    #[test]
    fn reads_the_store_once_per_server() {
        let store = Counted::default();
        store.inner.set("srv_a", "one").unwrap();
        let tokens = Remembered::new(store);
        for _ in 0..50 {
            assert_eq!(tokens.get("srv_a").as_deref(), Some("one"));
            assert_eq!(tokens.get("srv_b"), None);
        }
        let reads = || tokens.store.reads.load(std::sync::atomic::Ordering::SeqCst);
        assert_eq!(reads(), 2);
        // what it writes and deletes it knows without reading again
        tokens.set("srv_b", "two").unwrap();
        assert_eq!(tokens.get("srv_b").as_deref(), Some("two"));
        tokens.delete("srv_a");
        assert_eq!(tokens.get("srv_a"), None);
        assert_eq!(tokens.store.inner.get("srv_a"), None);
        assert_eq!(reads(), 2);
    }

    #[test]
    fn a_write_the_store_refuses_isnt_remembered() {
        let tokens = Remembered::new(Counted {
            refuse: true,
            ..Default::default()
        });
        assert!(tokens.set("srv_a", "one").is_err());
        assert_eq!(tokens.get("srv_a"), None);
    }

    #[cfg(unix)]
    #[test]
    fn an_update_hands_its_tokens_to_the_next_version_without_reading_the_store() {
        let old = Remembered::new(Counted::default());
        old.set("srv_a", "one").unwrap();
        old.set("srv_b", "two").unwrap();
        old.delete("srv_b");
        assert_eq!(old.get("srv_c"), None);
        let left = old.held();
        assert_eq!(left, HashMap::from([("srv_a".into(), "one".into())]));

        let new = Remembered::new(Counted::default());
        new.take(&left);
        assert_eq!(new.get("srv_a").as_deref(), Some("one"));
        assert!(new.keep(&left).is_empty());
        assert_eq!(new.store.inner.get("srv_a").as_deref(), Some("one"));
        assert_eq!(new.store.reads.load(std::sync::atomic::Ordering::SeqCst), 0);
    }

    #[cfg(unix)]
    #[test]
    fn a_sign_out_or_in_before_the_tokens_are_kept_wins() {
        let left = HashMap::from([
            ("srv_a".to_owned(), "one".to_owned()),
            ("srv_b".to_owned(), "two".to_owned()),
        ]);
        let new = Remembered::new(Counted::default());
        new.take(&left);
        new.delete("srv_a");
        new.set("srv_b", "newer").unwrap();
        assert!(new.keep(&left).is_empty());
        assert_eq!(new.store.inner.get("srv_a"), None);
        assert_eq!(new.store.inner.get("srv_b").as_deref(), Some("newer"));
    }

    #[cfg(unix)]
    #[test]
    fn a_token_the_store_refuses_still_works_for_this_run() {
        let left = HashMap::from([("srv_a".to_owned(), "one".to_owned())]);
        let new = Remembered::new(Counted {
            refuse: true,
            ..Default::default()
        });
        new.take(&left);
        assert_eq!(new.keep(&left), ["refused"]);
        assert_eq!(new.get("srv_a").as_deref(), Some("one"));
    }

    /// A test build's tokens stay apart from the app's, which keeps the service it always had.
    /// Only names are compared: nothing here reads or writes the OS's store.
    #[test]
    fn the_service_is_the_apps_identifier() {
        let app: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let released = Keychain::new(app["identifier"].as_str().unwrap());
        assert_eq!(released.service, "tv.highsea.desktop");
        let test = Keychain::new("tv.highsea.desktop.test");
        assert_eq!(test.service, "tv.highsea.desktop.test");
        assert_ne!(test.service, released.service);
    }
}
