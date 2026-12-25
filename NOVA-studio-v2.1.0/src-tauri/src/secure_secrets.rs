use keyring::{Entry, Error as KeyringError};
use tauri::async_runtime;

const KEYRING_SERVICE: &str = "ai.nova.studio";
const MAX_ACCOUNT_LENGTH: usize = 180;

fn valid_account_suffix(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && !value.starts_with('.')
        && !value.ends_with('.')
        && !value.contains("..")
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

fn validate_account(account: &str) -> Result<(), String> {
    if account.len() > MAX_ACCOUNT_LENGTH {
        return Err("Keychain account is outside the NOVA namespace.".to_string());
    }

    let allowed = account == "nova.api.active"
        || account == "nova.api.oauth.kilo"
        || account
            .strip_prefix("nova.api.profile.")
            .is_some_and(valid_account_suffix)
        || account
            .strip_prefix("nova.mcp.server.")
            .is_some_and(valid_account_suffix);

    if allowed {
        Ok(())
    } else {
        Err("Keychain account is outside the NOVA namespace.".to_string())
    }
}

fn read_password_result(
    result: Result<String, KeyringError>,
) -> Result<Option<String>, String> {
    match result {
        Ok(secret) => Ok(Some(secret)),
        Err(KeyringError::NoEntry) => Ok(None),
        Err(error) => Err(format!("OS Keychain read failed: {error}")),
    }
}

#[tauri::command]
pub async fn get_app_secret(account: String) -> Result<Option<String>, String> {
    validate_account(&account)?;
    async_runtime::spawn_blocking(move || {
        let entry = Entry::new(KEYRING_SERVICE, &account)
            .map_err(|error| format!("OS Keychain entry creation failed: {error}"))?;
        read_password_result(entry.get_password())
    })
    .await
    .map_err(|error| format!("OS Keychain worker failed: {error}"))?
}

#[tauri::command]
pub async fn set_app_secret(account: String, secret: String) -> Result<(), String> {
    validate_account(&account)?;
    async_runtime::spawn_blocking(move || {
        let entry = Entry::new(KEYRING_SERVICE, &account)
            .map_err(|error| format!("OS Keychain entry creation failed: {error}"))?;
        entry
            .set_password(&secret)
            .map_err(|error| format!("OS Keychain write failed: {error}"))
    })
    .await
    .map_err(|error| format!("OS Keychain worker failed: {error}"))?
}

#[tauri::command]
pub async fn delete_app_secret(account: String) -> Result<(), String> {
    validate_account(&account)?;
    async_runtime::spawn_blocking(move || {
        let entry = Entry::new(KEYRING_SERVICE, &account)
            .map_err(|error| format!("OS Keychain entry creation failed: {error}"))?;
        match entry.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(error) => Err(format!("OS Keychain delete failed: {error}")),
        }
    })
    .await
    .map_err(|error| format!("OS Keychain worker failed: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::{read_password_result, validate_account};
    use keyring::Error as KeyringError;

    #[test]
    fn only_nova_api_and_mcp_accounts_are_allowed() {
        for account in [
            "nova.api.active",
            "nova.api.oauth.kilo",
            "nova.api.profile.profile-123",
            "nova.mcp.server.550e8400-e29b-41d4-a716-446655440000",
        ] {
            assert!(validate_account(account).is_ok(), "{account}");
        }

        for account in [
            "other.application.password",
            "nova.api.profile.",
            "nova.api.profile../outside",
            "nova.mcp.server.",
            "nova.mcp.server.bad/name",
            "nova.mcp.server.bad\\nname",
        ] {
            assert!(validate_account(account).is_err(), "{account:?}");
        }
    }

    #[test]
    fn keychain_missing_entry_is_not_confused_with_storage_failure() {
        assert_eq!(read_password_result(Err(KeyringError::NoEntry)).unwrap(), None);
        assert!(read_password_result(Err(KeyringError::Invalid(
            "service".to_string(),
            "invalid".to_string(),
        )))
        .is_err());
        assert_eq!(
            read_password_result(Ok("stored-secret".to_string())).unwrap(),
            Some("stored-secret".to_string())
        );
    }
}
