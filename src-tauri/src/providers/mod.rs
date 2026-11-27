//! Hosting provider detection from remote URLs.
//!
//! Providers are kept separate from the git engine: the engine only knows URLs,
//! while this module maps a URL to a host kind and web URLs. API integrations
//! (currently GitHub / GitHub Enterprise) live in their own modules.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProviderKind {
    GitHub,
    GitHubEnterprise,
    GitLab,
    Bitbucket,
    Generic,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HostedRepository {
    pub kind: ProviderKind,
    pub host: String,
    /// Owner or group path (`group/subgroup` on GitLab).
    pub owner: String,
    pub name: String,
    /// Browser URL of the repository.
    pub web_url: String,
    pub protocol: String,
}

impl HostedRepository {
    pub fn branch_url(&self, branch: &str) -> String {
        match self.kind {
            ProviderKind::GitLab => format!("{}/-/tree/{branch}", self.web_url),
            ProviderKind::Bitbucket => format!("{}/branch/{branch}", self.web_url),
            _ => format!("{}/tree/{branch}", self.web_url),
        }
    }

    pub fn compare_url(&self, base: &str, head: &str) -> String {
        match self.kind {
            ProviderKind::GitLab => format!(
                "{}/-/merge_requests/new?merge_request[source_branch]={head}&merge_request[target_branch]={base}",
                self.web_url
            ),
            ProviderKind::Bitbucket => format!("{}/pull-requests/new?source={head}&dest={base}", self.web_url),
            _ => format!("{}/compare/{base}...{head}?expand=1", self.web_url),
        }
    }

    pub fn commit_url(&self, sha: &str) -> String {
        match self.kind {
            ProviderKind::GitLab => format!("{}/-/commit/{sha}", self.web_url),
            ProviderKind::Bitbucket => format!("{}/commits/{sha}", self.web_url),
            _ => format!("{}/commit/{sha}", self.web_url),
        }
    }
}

/// Split a remote URL into (protocol, host, path).
pub fn split_remote_url(url: &str) -> Option<(String, String, String)> {
    let url = url.trim();
    if let Some((scheme, rest)) = url.split_once("://") {
        let rest = rest.split_once('@').map(|(_, r)| r).unwrap_or(rest);
        let (authority, path) = rest.split_once('/')?;
        let host = authority.split(':').next()?.to_ascii_lowercase();
        let proto = match scheme {
            "http" | "https" => "https",
            "ssh" | "git+ssh" | "ssh+git" => "ssh",
            "git" => "git",
            _ => return None,
        };
        return Some((proto.into(), host, path.to_string()));
    }
    // scp-like: user@host:owner/repo.git
    if url.starts_with('/') || url.starts_with('.') {
        return None;
    }
    let (left, path) = url.split_once(':')?;
    let host = left.rsplit('@').next()?.to_ascii_lowercase();
    if host.is_empty() || path.starts_with('/') && path.len() < 2 {
        return None;
    }
    Some(("ssh".into(), host, path.trim_start_matches('/').to_string()))
}

/// Detect the provider for a remote URL. `enterprise_hosts` are hosts of
/// GitHub Enterprise accounts the user signed in to.
pub fn parse_remote(url: &str, enterprise_hosts: &[String]) -> Option<HostedRepository> {
    let (protocol, host, path) = split_remote_url(url)?;
    let path = path.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    if segments.len() < 2 {
        return None;
    }
    let kind = if host == "github.com" || host == "ssh.github.com" {
        ProviderKind::GitHub
    } else if enterprise_hosts.iter().any(|h| h.eq_ignore_ascii_case(&host)) {
        ProviderKind::GitHubEnterprise
    } else if host == "gitlab.com" || host.starts_with("gitlab.") {
        ProviderKind::GitLab
    } else if host == "bitbucket.org" {
        ProviderKind::Bitbucket
    } else {
        ProviderKind::Generic
    };
    let web_host = if host == "ssh.github.com" { "github.com".to_string() } else { host.clone() };
    let (owner, name) = match kind {
        // GitLab supports nested groups.
        ProviderKind::GitLab | ProviderKind::Generic => {
            let name = segments.last()?.to_string();
            (segments[..segments.len() - 1].join("/"), name)
        }
        _ => (segments[0].to_string(), segments[1].to_string()),
    };
    Some(HostedRepository { kind, web_url: format!("https://{web_host}/{owner}/{name}"), host: web_host, owner, name, protocol })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn github_urls() {
        for u in [
            "https://github.com/desktop/desktop.git",
            "git@github.com:desktop/desktop.git",
            "ssh://git@github.com/desktop/desktop",
            "https://user:token@github.com/desktop/desktop/",
        ] {
            let r = parse_remote(u, &[]).unwrap();
            assert_eq!(r.kind, ProviderKind::GitHub, "{u}");
            assert_eq!(r.owner, "desktop");
            assert_eq!(r.name, "desktop");
            assert_eq!(r.web_url, "https://github.com/desktop/desktop");
        }
    }

    #[test]
    fn other_providers() {
        let gl = parse_remote("git@gitlab.com:group/sub/proj.git", &[]).unwrap();
        assert_eq!(gl.kind, ProviderKind::GitLab);
        assert_eq!(gl.owner, "group/sub");
        assert!(gl.compare_url("main", "feat").contains("merge_requests/new"));
        let bb = parse_remote("https://bitbucket.org/team/repo.git", &[]).unwrap();
        assert_eq!(bb.kind, ProviderKind::Bitbucket);
        let ghe = parse_remote("https://ghe.corp.example/org/repo.git", &["ghe.corp.example".into()]).unwrap();
        assert_eq!(ghe.kind, ProviderKind::GitHubEnterprise);
        let gen = parse_remote("ssh://git@git.example.org:2222/srv/project.git", &[]).unwrap();
        assert_eq!(gen.kind, ProviderKind::Generic);
        assert_eq!(gen.host, "git.example.org");
        assert!(parse_remote("/srv/git/local.git", &[]).is_none());
    }
}
