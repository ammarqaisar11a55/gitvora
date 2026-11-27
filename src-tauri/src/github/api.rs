//! Minimal GitHub REST client.

use reqwest::{header, Client, Method, RequestBuilder, StatusCode};
use serde::{de::DeserializeOwned, Deserialize, Serialize};

use crate::error::{AppError, AppResult, ErrorKind};

pub const USER_AGENT: &str = concat!("Gitvora/", env!("CARGO_PKG_VERSION"));

pub struct GitHubClient<'a> {
    http: &'a Client,
    api_url: String,
    token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubUser {
    pub login: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(alias = "avatar_url")]
    pub avatar_url: Option<String>,
    #[serde(default, alias = "html_url")]
    pub html_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RawOwner {
    pub login: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RawRepo {
    pub name: String,
    pub full_name: String,
    pub owner: RawOwner,
    pub private: bool,
    #[serde(default)]
    pub fork: bool,
    #[serde(default)]
    pub archived: bool,
    pub html_url: String,
    pub clone_url: String,
    pub ssh_url: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub default_branch: Option<String>,
    #[serde(default)]
    pub updated_at: Option<String>,
    #[serde(default)]
    pub pushed_at: Option<String>,
    #[serde(default)]
    pub parent: Option<Box<RawRepo>>,
    #[serde(default)]
    pub permissions: Option<serde_json::Value>,
    #[serde(default)]
    pub stargazers_count: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Repository {
    pub name: String,
    pub full_name: String,
    pub owner: String,
    pub owner_avatar_url: Option<String>,
    pub private: bool,
    pub fork: bool,
    pub archived: bool,
    pub html_url: String,
    pub clone_url: String,
    pub ssh_url: String,
    pub description: Option<String>,
    pub default_branch: Option<String>,
    pub updated_at: Option<String>,
    pub parent_full_name: Option<String>,
    pub can_push: Option<bool>,
    pub stars: Option<u64>,
}

impl From<RawRepo> for Repository {
    fn from(r: RawRepo) -> Self {
        let can_push = r.permissions.as_ref().and_then(|p| p.get("push")).and_then(|v| v.as_bool());
        Self {
            name: r.name,
            full_name: r.full_name,
            owner: r.owner.login,
            owner_avatar_url: r.owner.avatar_url,
            private: r.private,
            fork: r.fork,
            archived: r.archived,
            html_url: r.html_url,
            clone_url: r.clone_url,
            ssh_url: r.ssh_url,
            description: r.description,
            default_branch: r.default_branch,
            updated_at: r.pushed_at.or(r.updated_at),
            parent_full_name: r.parent.map(|p| p.full_name),
            can_push,
            stars: r.stargazers_count,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
struct RawPull {
    number: u64,
    title: String,
    state: String,
    #[serde(default)]
    draft: bool,
    html_url: String,
    user: Option<RawOwner>,
    created_at: String,
    updated_at: String,
    head: RawPullRef,
    base: RawPullRef,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    merged_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct RawPullRef {
    #[serde(rename = "ref")]
    ref_name: String,
    sha: String,
    #[serde(default)]
    repo: Option<RawPullRepo>,
}

#[derive(Debug, Clone, Deserialize)]
struct RawPullRepo {
    full_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequest {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub draft: bool,
    pub merged: bool,
    pub html_url: String,
    pub author: Option<String>,
    pub author_avatar_url: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub head_ref: String,
    pub head_sha: String,
    pub head_repo: Option<String>,
    pub base_ref: String,
    pub body: Option<String>,
    /// Combined CI status for the head commit: success, failure, pending or none.
    pub checks: Option<String>,
}

impl From<RawPull> for PullRequest {
    fn from(p: RawPull) -> Self {
        Self {
            number: p.number,
            title: p.title,
            state: p.state,
            draft: p.draft,
            merged: p.merged_at.is_some(),
            html_url: p.html_url,
            author: p.user.as_ref().map(|u| u.login.clone()),
            author_avatar_url: p.user.and_then(|u| u.avatar_url),
            created_at: p.created_at,
            updated_at: p.updated_at,
            head_ref: p.head.ref_name,
            head_sha: p.head.sha,
            head_repo: p.head.repo.map(|r| r.full_name),
            base_ref: p.base.ref_name,
            body: p.body,
            checks: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Organization {
    pub login: String,
    #[serde(default, alias = "avatar_url")]
    pub avatar_url: Option<String>,
}

#[derive(Deserialize)]
struct ApiErrorBody {
    message: Option<String>,
    errors: Option<Vec<serde_json::Value>>,
}

impl<'a> GitHubClient<'a> {
    pub fn new(http: &'a Client, api_url: &str, token: &str) -> Self {
        Self { http, api_url: api_url.trim_end_matches('/').to_string(), token: token.to_string() }
    }

    fn request(&self, method: Method, path: &str) -> RequestBuilder {
        let url = if path.starts_with("https://") { path.to_string() } else { format!("{}{}", self.api_url, path) };
        self.http
            .request(method, url)
            .header(header::USER_AGENT, USER_AGENT)
            .header(header::ACCEPT, "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .bearer_auth(&self.token)
    }

    async fn send<T: DeserializeOwned>(&self, rb: RequestBuilder) -> AppResult<(T, Option<String>)> {
        let resp = rb.send().await?;
        let status = resp.status();
        let next = resp.headers().get(header::LINK).and_then(|v| v.to_str().ok()).and_then(parse_next_link);
        if status.is_success() {
            Ok((resp.json::<T>().await?, next))
        } else {
            let body = resp.json::<ApiErrorBody>().await.ok();
            Err(api_error(status, body))
        }
    }

    pub async fn current_user(&self) -> AppResult<GitHubUser> {
        Ok(self.send(self.request(Method::GET, "/user")).await?.0)
    }

    pub async fn primary_email(&self) -> Option<String> {
        #[derive(Deserialize)]
        struct Email {
            email: String,
            primary: bool,
        }
        let (emails, _) = self.send::<Vec<Email>>(self.request(Method::GET, "/user/emails")).await.ok()?;
        emails.into_iter().find(|e| e.primary).map(|e| e.email)
    }

    /// All repositories the user can access (owned, collaborator, org member).
    pub async fn repositories(&self, max: usize) -> AppResult<Vec<Repository>> {
        let mut out = Vec::new();
        let mut url = "/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member".to_string();
        loop {
            let (page, next): (Vec<RawRepo>, _) = self.send(self.request(Method::GET, &url)).await?;
            out.extend(page.into_iter().map(Repository::from));
            match next {
                // Only follow pagination links on the same API origin (the token is attached).
                Some(n) if out.len() < max && n.starts_with(&format!("{}/", self.api_url)) => url = n,
                _ => break,
            }
        }
        Ok(out)
    }

    pub async fn organizations(&self) -> AppResult<Vec<Organization>> {
        Ok(self.send(self.request(Method::GET, "/user/orgs?per_page=100")).await?.0)
    }

    pub async fn repository(&self, owner: &str, name: &str) -> AppResult<Repository> {
        let (r, _): (RawRepo, _) = self.send(self.request(Method::GET, &format!("/repos/{owner}/{name}"))).await?;
        Ok(r.into())
    }

    pub async fn create_repository(
        &self,
        org: Option<&str>,
        name: &str,
        description: &str,
        private: bool,
    ) -> AppResult<Repository> {
        let path = match org {
            Some(o) => format!("/orgs/{o}/repos"),
            None => "/user/repos".to_string(),
        };
        let body = serde_json::json!({ "name": name, "description": description, "private": private, "auto_init": false });
        let (r, _): (RawRepo, _) = self.send(self.request(Method::POST, &path).json(&body)).await?;
        Ok(r.into())
    }

    pub async fn pull_requests(&self, owner: &str, name: &str, state: &str) -> AppResult<Vec<PullRequest>> {
        let state = match state {
            "closed" | "all" => state,
            _ => "open",
        };
        let path = format!("/repos/{owner}/{name}/pulls?state={state}&per_page=50&sort=updated&direction=desc");
        let (prs, _): (Vec<RawPull>, _) = self.send(self.request(Method::GET, &path)).await?;
        Ok(prs.into_iter().map(PullRequest::from).collect())
    }

    /// Combined commit status + check runs summarized as one word.
    pub async fn commit_checks(&self, owner: &str, name: &str, sha: &str) -> Option<String> {
        #[derive(Deserialize)]
        struct Combined {
            state: String,
            total_count: u64,
        }
        #[derive(Deserialize)]
        struct CheckRuns {
            total_count: u64,
            check_runs: Vec<CheckRun>,
        }
        #[derive(Deserialize)]
        struct CheckRun {
            status: String,
            conclusion: Option<String>,
        }
        let combined = self
            .send::<Combined>(self.request(Method::GET, &format!("/repos/{owner}/{name}/commits/{sha}/status")))
            .await
            .ok()
            .map(|r| r.0);
        let runs = self
            .send::<CheckRuns>(self.request(Method::GET, &format!("/repos/{owner}/{name}/commits/{sha}/check-runs?per_page=100")))
            .await
            .ok()
            .map(|r| r.0);
        let mut states: Vec<&str> = Vec::new();
        if let Some(c) = &combined {
            if c.total_count > 0 {
                states.push(match c.state.as_str() {
                    "success" => "success",
                    "pending" => "pending",
                    _ => "failure",
                });
            }
        }
        if let Some(r) = &runs {
            if r.total_count > 0 {
                for run in &r.check_runs {
                    states.push(if run.status != "completed" {
                        "pending"
                    } else {
                        match run.conclusion.as_deref() {
                            Some("success") | Some("neutral") | Some("skipped") => "success",
                            _ => "failure",
                        }
                    });
                }
            }
        }
        if states.is_empty() {
            None
        } else if states.contains(&"failure") {
            Some("failure".into())
        } else if states.contains(&"pending") {
            Some("pending".into())
        } else {
            Some("success".into())
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn create_pull_request(
        &self,
        owner: &str,
        name: &str,
        title: &str,
        body: &str,
        head: &str,
        base: &str,
        draft: bool,
    ) -> AppResult<PullRequest> {
        let payload = serde_json::json!({ "title": title, "body": body, "head": head, "base": base, "draft": draft });
        let (p, _): (RawPull, _) =
            self.send(self.request(Method::POST, &format!("/repos/{owner}/{name}/pulls")).json(&payload)).await?;
        Ok(p.into())
    }
}

/// Extract the `rel="next"` URL from a Link header.
pub fn parse_next_link(link: &str) -> Option<String> {
    link.split(',').find_map(|part| {
        let mut pieces = part.split(';');
        let url = pieces.next()?.trim().trim_start_matches('<').trim_end_matches('>');
        pieces.any(|p| p.trim() == "rel=\"next\"").then(|| url.to_string())
    })
}

fn api_error(status: StatusCode, body: Option<ApiErrorBody>) -> AppError {
    let message = body.as_ref().and_then(|b| b.message.clone()).unwrap_or_else(|| status.to_string());
    let extra = body
        .and_then(|b| b.errors)
        .map(|errs| {
            errs.iter().filter_map(|e| e.get("message").and_then(|m| m.as_str()).map(String::from)).collect::<Vec<_>>().join("; ")
        })
        .filter(|s| !s.is_empty());
    let full = match extra {
        Some(e) => format!("{message}: {e}"),
        None => message,
    };
    match status {
        StatusCode::UNAUTHORIZED => AppError::new(
            ErrorKind::Authentication,
            "GitHub rejected the stored credentials. Sign in again from Settings › Accounts.",
        )
        .with_detail(full),
        StatusCode::NOT_FOUND => {
            AppError::new(ErrorKind::RepositoryNotFound, "Not found on GitHub (or you lack access).").with_detail(full)
        }
        StatusCode::FORBIDDEN => AppError::api(format!("GitHub refused the request: {full}")),
        StatusCode::UNPROCESSABLE_ENTITY => AppError::invalid(full),
        _ => AppError::api(full),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn next_links() {
        let h =
            r#"<https://api.github.com/user/repos?page=2>; rel="next", <https://api.github.com/user/repos?page=5>; rel="last""#;
        assert_eq!(parse_next_link(h).as_deref(), Some("https://api.github.com/user/repos?page=2"));
        assert_eq!(parse_next_link(r#"<https://x?page=1>; rel="prev""#), None);
    }
}
