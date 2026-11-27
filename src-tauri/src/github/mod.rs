//! GitHub and GitHub Enterprise integration (REST API v3 + OAuth device flow).
//!
//! Tokens are read from the keyring inside Rust and never sent to the webview.

pub mod api;
pub mod oauth;

/// Endpoints for an account.
#[derive(Debug, Clone)]
pub struct Endpoint {
    pub web_url: String,
    pub api_url: String,
    pub enterprise: bool,
}

impl Endpoint {
    pub fn dotcom() -> Self {
        Self { web_url: "https://github.com".into(), api_url: "https://api.github.com".into(), enterprise: false }
    }

    /// Build endpoints from a GitHub Enterprise Server address such as `ghe.example.com`.
    pub fn enterprise(address: &str) -> crate::error::AppResult<Self> {
        let address = address.trim().trim_end_matches('/');
        let with_scheme = if address.contains("://") { address.to_string() } else { format!("https://{address}") };
        let url = url::Url::parse(&with_scheme)
            .map_err(|_| crate::error::AppError::invalid("Enter a valid GitHub Enterprise address, e.g. github.example.com"))?;
        if url.scheme() != "https" {
            return Err(crate::error::AppError::invalid("GitHub Enterprise must be reached over HTTPS."));
        }
        let host = url.host_str().ok_or_else(|| crate::error::AppError::invalid("Missing host name"))?;
        if host.eq_ignore_ascii_case("github.com") || host.eq_ignore_ascii_case("api.github.com") {
            return Ok(Self::dotcom());
        }
        let origin = match url.port() {
            Some(p) => format!("https://{host}:{p}"),
            None => format!("https://{host}"),
        };
        // GHE.com (data residency) uses api.<subdomain>.ghe.com; GHES uses /api/v3.
        let api_url = if host.ends_with(".ghe.com") { format!("https://api.{host}") } else { format!("{origin}/api/v3") };
        Ok(Self { web_url: origin, api_url, enterprise: true })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enterprise_endpoints() {
        let e = Endpoint::enterprise("ghe.corp.example").unwrap();
        assert_eq!(e.web_url, "https://ghe.corp.example");
        assert_eq!(e.api_url, "https://ghe.corp.example/api/v3");
        let c = Endpoint::enterprise("octo.ghe.com").unwrap();
        assert_eq!(c.api_url, "https://api.octo.ghe.com");
        assert!(!Endpoint::enterprise("https://github.com").unwrap().enterprise);
        assert!(Endpoint::enterprise("http://insecure.example").is_err());
    }
}
