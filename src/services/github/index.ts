// GitHub / GitHub Enterprise API. Tokens stay in the Rust backend.
import { call } from "@/services/ipc";
import type { Account, AccountStatus, DeviceFlowStart, GitHubRepository, Organization, PullRequest } from "@/types";

export const github = {
  deviceStart: (enterprise?: string) => call<DeviceFlowStart>("github_device_start", { enterprise }),
  deviceComplete: (request: { deviceCode: string; interval: number; expiresIn: number; enterprise?: string; opId: string }) =>
    call<Account>("github_device_complete", { request }),
  signInWithToken: (token: string, enterprise?: string) => call<Account>("github_sign_in_token", { token, enterprise }),
  signOut: (accountId: string) => call<void>("github_sign_out", { accountId }),
  checkAccounts: () => call<AccountStatus[]>("github_check_accounts"),
  repositories: (accountId: string) => call<GitHubRepository[]>("github_repositories", { accountId }),
  organizations: (accountId: string) => call<Organization[]>("github_organizations", { accountId }),
  publish: (request: {
    repo: string;
    accountId: string;
    organization?: string | null;
    name: string;
    description: string;
    private: boolean;
    opId: string;
  }) => call<GitHubRepository>("github_publish", { request }),
  repository: (repo: string) => call<GitHubRepository>("github_repository", { repo }),
  pullRequests: (repo: string, prState = "open", withChecks = true) =>
    call<PullRequest[]>("github_pull_requests", { repo, prState, withChecks }),
  createPullRequest: (request: { repo: string; title: string; body: string; head: string; base: string; draft: boolean }) =>
    call<PullRequest>("github_create_pull_request", { request }),
};
