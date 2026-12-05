export interface UpsertPrCommentOptions {
  token: string;
  repo: string;
  prNumber: number;
  body: string;
  marker?: string;
  apiBaseUrl?: string;
}

export interface UpsertPrCommentResult {
  action: 'created' | 'updated';
  commentId: number;
  htmlUrl: string;
}

interface GitHubIssueComment {
  id: number;
  body?: string;
  html_url?: string;
}

const DEFAULT_MARKER = '<!-- arch-swarm-diff -->';

function buildHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'arch-swarm-cli',
    'Content-Type': 'application/json'
  };
}

async function readErrorBody(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.length > 300 ? `${text.slice(0, 300)}...` : text;
  } catch {
    return '';
  }
}

/**
 * Creates or updates a sticky Pull Request comment identified by `marker`
 * using the GitHub REST API via native Node 20+ fetch.
 */
export async function upsertPrComment(
  options: UpsertPrCommentOptions
): Promise<UpsertPrCommentResult> {
  const {
    token,
    repo,
    prNumber,
    body,
    marker = DEFAULT_MARKER,
    apiBaseUrl = process.env.GITHUB_API_URL || 'https://api.github.com'
  } = options;

  if (!token) {
    throw new Error('Missing GitHub token for posting PR comment.');
  }
  const [owner, name] = repo.split('/');
  if (!owner || !name) {
    throw new Error(`Invalid GitHub repository format "${repo}". Expected "owner/repo".`);
  }
  if (!Number.isInteger(prNumber) || prNumber <= 0) {
    throw new Error(`Invalid PR number: ${prNumber}`);
  }

  const normalizedBase = apiBaseUrl.replace(/\/+$/, '');
  const headers = buildHeaders(token);
  const finalBody = body.includes(marker) ? body : `${marker}\n${body}`;

  let existingComment: GitHubIssueComment | undefined;
  const maxPages = 5;

  for (let page = 1; page <= maxPages; page += 1) {
    const listUrl = `${normalizedBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${prNumber}/comments?per_page=100&page=${page}`;
    const listRes = await fetch(listUrl, { method: 'GET', headers });

    if (!listRes.ok) {
      const detail = await readErrorBody(listRes);
      throw new Error(
        `Failed to list PR comments (${listRes.status} ${listRes.statusText}): ${detail}`
      );
    }

    const comments = (await listRes.json()) as GitHubIssueComment[];
    existingComment = comments.find((c) => typeof c.body === 'string' && c.body.includes(marker));
    if (existingComment || comments.length < 100) {
      break;
    }
  }

  if (existingComment) {
    const patchUrl = `${normalizedBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/comments/${existingComment.id}`;
    const patchRes = await fetch(patchUrl, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ body: finalBody })
    });

    if (!patchRes.ok) {
      const detail = await readErrorBody(patchRes);
      throw new Error(
        `Failed to update PR comment #${existingComment.id} (${patchRes.status} ${patchRes.statusText}): ${detail}`
      );
    }

    const updated = (await patchRes.json()) as GitHubIssueComment;
    return {
      action: 'updated',
      commentId: updated.id,
      htmlUrl: updated.html_url ?? ''
    };
  }

  const createUrl = `${normalizedBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${prNumber}/comments`;
  const createRes = await fetch(createUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ body: finalBody })
  });

  if (!createRes.ok) {
    const detail = await readErrorBody(createRes);
    throw new Error(
      `Failed to create PR comment (${createRes.status} ${createRes.statusText}): ${detail}`
    );
  }

  const created = (await createRes.json()) as GitHubIssueComment;
  return {
    action: 'created',
    commentId: created.id,
    htmlUrl: created.html_url ?? ''
  };
}
